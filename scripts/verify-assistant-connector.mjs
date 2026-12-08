#!/usr/bin/env node
/**
 * End-to-end check of the assistant connector's access boundary.
 *
 * It starts the production build against a throwaway local database, then acts
 * as an external assistant: discovers the authorization server, registers,
 * signs a teammate in, asks for approval, exchanges the code for a token, and
 * calls every tool over MCP. Along the way it proves the rules that matter:
 *
 *   - the connector does not exist while the module is off;
 *   - only a manager can approve, and only for an allowed return host;
 *   - tool answers carry project-linked payment amounts but never the donor
 *     name or notes that an imported donation copies into the same ledgers;
 *   - disconnecting, lowering a role, or disabling the module ends access on
 *     the next request.
 *
 * Run from a checkout without local `.env` files, against a local Postgres:
 *
 *   SASTRA_DISPOSABLE_DATABASE=true \
 *   SASTRA_BROWSER_DATABASE_SERVER_URL=postgres://postgres:<password>@127.0.0.1:<port>/postgres \
 *   node scripts/verify-assistant-connector.mjs
 *
 * Set SASTRA_BROWSER_REUSE_BUILD=true to reuse an existing `.next` build, and
 * SASTRA_CONNECTOR_DEDICATED_READ_ROLE=true to read through
 * `ASSISTANT_DATABASE_RO_URL` instead of the app's own connection.
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import postgres from "postgres";

import {
  assertNoLocalEnvFiles,
  cleanEnv,
  createDisposableDatabase,
  dropDisposableDatabase,
  freePort,
  makeTempDir,
  randomToken,
  removeTempDir,
  resolveServerUrl,
  runSync,
  startServer,
  stopServer,
  waitForReady,
} from "./browser-tests-lib.mjs";

const require = createRequire(import.meta.url);

/** Markers that must never appear in any connector answer. */
const DONOR_NAME = "Zebulon Quillfeather-Private";
const DONOR_NOTE = "DONOR-NOTE-do-not-share";
const INTERNAL_NOTE = "INTERNAL-NOTE-do-not-share";
const SECRETS = [DONOR_NAME, DONOR_NOTE, INTERNAL_NOTE, "donor-key-zq"];

const REDIRECT_URI = "https://assistant.example.test/oauth/callback";
const REDIRECT_HOST = "assistant.example.test";

let passed = 0;
function check(condition, label, detail = "") {
  if (!condition) {
    throw new Error(`FAILED: ${label}${detail ? ` — ${detail}` : ""}`);
  }
  passed += 1;
  console.log(`  ok  ${label}`);
}

function cookieHeader(response, existing = "") {
  const jar = new Map(
    existing
      .split("; ")
      .filter(Boolean)
      .map((pair) => [pair.slice(0, pair.indexOf("=")), pair])
  );
  for (const value of response.headers.getSetCookie()) {
    const pair = value.split(";", 1)[0];
    jar.set(pair.slice(0, pair.indexOf("=")), pair);
  }
  return [...jar.values()].join("; ");
}

/**
 * A top-level browser navigation. Node's `fetch` always labels its requests
 * `sec-fetch-mode: cors`, which the authorization endpoint answers with JSON
 * instead of the redirect a real browser receives.
 */
function navigate(url, cookie) {
  return new Promise((resolve, reject) => {
    const request = http.get(
      url,
      {
        headers: {
          accept: "text/html",
          "sec-fetch-mode": "navigate",
          ...(cookie ? { cookie } : {}),
        },
        agent: false,
      },
      (response) => {
        response.resume();
        resolve({ status: response.statusCode, location: response.headers.location ?? "" });
      }
    );
    request.on("error", reject);
  });
}

async function main() {
  assertNoLocalEnvFiles();
  const serverUrl = resolveServerUrl();
  const state = makeTempDir("sastra-connector-");
  let database = null;
  let server = null;
  let sql = null;

  const cleanup = async () => {
    await sql?.end({ timeout: 5 }).catch(() => {});
    await stopServer(server);
    if (database) await dropDisposableDatabase(serverUrl, database.name).catch(() => {});
    removeTempDir(state);
  };

  try {
    database = await createDisposableDatabase(serverUrl);
    const port = await freePort();
    // Plain HTTP on loopback is the one non-HTTPS origin the MCP authorization
    // rules accept, so the whole flow can run without a certificate.
    const baseUrl = `http://localhost:${port}`;
    const email = `connector-${randomToken(6).toLowerCase()}@example.test`;
    const password = randomToken(18);
    const baseEnv = {
      DATABASE_URL: database.url,
      // By default the connector reads on the app's own connection inside a
      // read-only transaction, as it does on an install with no separate
      // read-only database role. Set the flag to exercise that role's path.
      ...(process.env.SASTRA_CONNECTOR_DEDICATED_READ_ROLE === "true"
        ? { ASSISTANT_DATABASE_RO_URL: database.url }
        : {}),
      SASTRA_DISPOSABLE_DATABASE: "true",
      BETTER_AUTH_URL: baseUrl,
      BETTER_AUTH_SECRET: randomToken(32),
      AUTH_PROVISIONING_SECRET: randomToken(32),
      ENABLE_INITIAL_ADMIN_BOOTSTRAP: "true",
      MIGRATE_ON_START: "false",
      NEXT_TELEMETRY_DISABLED: "1",
    };
    const env = cleanEnv(baseEnv);
    runSync(process.execPath, ["scripts/migrate.mjs"], env, "Database migration");
    runSync(process.execPath, ["scripts/bootstrap-workspace.mjs"], env, "Workspace bootstrap");
    if (process.env.SASTRA_BROWSER_REUSE_BUILD === "true" && existsSync(".next/BUILD_ID")) {
      console.log("Reusing the existing production build.");
    } else {
      runSync(process.execPath, ["scripts/build.mjs"], env, "Production build");
    }
    server = startServer(env, port);
    await waitForReady(`http://127.0.0.1:${port}`, server);
    runSync(
      process.execPath,
      [require.resolve("tsx/cli"), "test/browser/provision.ts"],
      cleanEnv({
        ...baseEnv,
        SASTRA_BROWSER_BASE_URL: baseUrl,
        SASTRA_BROWSER_ORIGIN: baseUrl,
        SASTRA_BROWSER_EMAIL: email,
        SASTRA_BROWSER_PASSWORD: password,
        SASTRA_BROWSER_STATE: state,
      }),
      "Fixture provisioning"
    );

    sql = postgres(database.url, { max: 1, prepare: false });
    const [admin] = await sql`select id from "user" where email = ${email}`;
    const [project] = await sql`select id, slug, title from projects where slug = 'browser-test-book'`;
    await seedFinance(sql, project.id, admin.id);

    const api = (path, init = {}) =>
      fetch(`${baseUrl}${path}`, { redirect: "manual", ...init });
    const mcp = (token, body) =>
      api("/api/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      });

    console.log("\nModule off: the connector does not exist");
    check((await mcp(null, { jsonrpc: "2.0", id: 1, method: "ping" })).status === 404, "endpoint answers 404");
    check((await api("/.well-known/oauth-protected-resource/api/mcp")).status === 404, "resource metadata answers 404");
    check((await api("/.well-known/oauth-authorization-server/api/auth")).status === 404, "authorization metadata answers 404");
    check((await api("/api/auth/jwks")).status === 404, "signing keys answer 404");
    check(
      (
        await api("/api/auth/oauth2/register", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ client_name: "Probe", redirect_uris: [REDIRECT_URI] }),
        })
      ).status === 404,
      "registration answers 404"
    );

    await sql`update workspace_settings set enabled_modules = array_append(enabled_modules, 'assistant-connector') where id = 'workspace'`;

    console.log("\nDiscovery");
    const challenge = await mcp(null, { jsonrpc: "2.0", id: 1, method: "tools/list" });
    check(challenge.status === 401, "a request without a token is refused with 401");
    const wwwAuthenticate = challenge.headers.get("www-authenticate") ?? "";
    const metadataUrl = /resource_metadata="([^"]+)"/.exec(wwwAuthenticate)?.[1];
    check(
      metadataUrl === `${baseUrl}/.well-known/oauth-protected-resource/api/mcp`,
      "the challenge points at the resource metadata",
      wwwAuthenticate
    );
    const resourceMetadata = await (await api(new URL(metadataUrl).pathname)).json();
    check(resourceMetadata.resource === `${baseUrl}/api/mcp`, "resource metadata names this endpoint");
    check(
      resourceMetadata.authorization_servers?.[0] === `${baseUrl}/api/auth`,
      "resource metadata names the authorization server"
    );
    const serverMetadata = await (await api("/.well-known/oauth-authorization-server/api/auth")).json();
    check(serverMetadata.issuer === `${baseUrl}/api/auth`, "issuer matches the discovery path");
    check(serverMetadata.code_challenge_methods_supported?.includes("S256"), "PKCE S256 is advertised");
    check(serverMetadata.client_id_metadata_document_supported === true, "Client ID Metadata Documents are advertised");
    check(!serverMetadata.grant_types_supported?.includes("client_credentials"), "no machine-only grant is offered");
    check((await api("/.well-known/openid-configuration/api/auth")).status === 200, "OpenID discovery alias answers");

    console.log("\nRegistration and sign-in");
    const registration = await api(new URL(serverMetadata.registration_endpoint).pathname, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_name: "Verification Assistant",
        redirect_uris: [REDIRECT_URI],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
      }),
    });
    check(registration.ok, "an assistant can register itself", `HTTP ${registration.status}`);
    const client = await registration.json();

    const verifier = randomBytes(48).toString("base64url");
    const authorizeQuery = new URLSearchParams({
      response_type: "code",
      client_id: client.client_id,
      redirect_uri: REDIRECT_URI,
      scope: "openid offline_access",
      state: "verify-state",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      resource: `${baseUrl}/api/mcp`,
    }).toString();
    const authorizePath = `${new URL(serverMetadata.authorization_endpoint).pathname}?${authorizeQuery}`;

    const anonymous = await navigate(`${baseUrl}${authorizePath}`);
    check(
      anonymous.status === 302 && new URL(anonymous.location, baseUrl).pathname === "/login",
      "a signed-out teammate is sent to the login page",
      `${anonymous.status} ${anonymous.location}`
    );

    const signIn = async (address, secret) => {
      const response = await api("/api/auth/sign-in/email", {
        method: "POST",
        headers: { "content-type": "application/json", origin: baseUrl },
        body: JSON.stringify({ email: address, password: secret }),
      });
      if (!response.ok) throw new Error(`Sign-in failed (HTTP ${response.status}).`);
      return cookieHeader(response);
    };
    const adminCookie = await signIn(email, password);

    const toConsent = await navigate(`${baseUrl}${authorizePath}`, adminCookie);
    const consentUrl = new URL(toConsent.location, baseUrl);
    check(
      toConsent.status === 302 && consentUrl.pathname === "/connect",
      "a signed-in teammate is sent to the approval page",
      `${toConsent.status} ${toConsent.location}`
    );
    const signedQuery = consentUrl.search.slice(1);
    const consent = (cookie, accept = true) =>
      api("/api/auth/oauth2/consent", {
        method: "POST",
        headers: { "content-type": "application/json", origin: baseUrl, cookie },
        body: JSON.stringify({ accept, oauth_query: signedQuery }),
      });

    console.log("\nWho may approve");
    check((await consent(adminCookie)).status === 403, "approval is refused while the return host is not allowed");

    await sql`update workspace_settings set assistant_connector_hosts = array[${REDIRECT_HOST}] where id = 'workspace'`;
    await sql`update "user" set role = 'member' where id = ${admin.id}`;
    const memberCookie = await signIn(email, password);
    check((await consent(memberCookie)).status === 403, "a member cannot approve an assistant");
    await sql`update "user" set role = 'super_admin' where id = ${admin.id}`;

    const tampered = await api("/api/auth/oauth2/consent", {
      method: "POST",
      headers: { "content-type": "application/json", origin: baseUrl, cookie: adminCookie },
      body: JSON.stringify({
        accept: true,
        oauth_query: signedQuery.replace(
          encodeURIComponent(REDIRECT_URI),
          encodeURIComponent(`https://${REDIRECT_HOST}/other`)
        ),
      }),
    });
    check(!tampered.ok, "a changed approval request is rejected");

    const approved = await consent(await signIn(email, password));
    check(approved.ok, "a manager can approve an allowed assistant", `HTTP ${approved.status}`);
    const callback = new URL((await approved.json()).url);
    check(
      callback.origin + callback.pathname === REDIRECT_URI && callback.searchParams.get("state") === "verify-state",
      "the answer returns to the registered address"
    );
    check(callback.searchParams.get("iss") === serverMetadata.issuer, "the answer names the issuer");

    const tokenResponse = await api(new URL(serverMetadata.token_endpoint).pathname, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: callback.searchParams.get("code"),
        redirect_uri: REDIRECT_URI,
        client_id: client.client_id,
        code_verifier: verifier,
        resource: `${baseUrl}/api/mcp`,
      }),
    });
    check(tokenResponse.ok, "the code is exchanged for tokens", `HTTP ${tokenResponse.status}`);
    const tokens = await tokenResponse.json();
    const claims = JSON.parse(Buffer.from(tokens.access_token.split(".")[1], "base64url").toString());
    check(claims.aud === `${baseUrl}/api/mcp` || claims.aud?.includes?.(`${baseUrl}/api/mcp`), "the token is bound to this endpoint");
    check(typeof tokens.refresh_token === "string", "a refresh token is issued");

    console.log("\nTools");
    check((await mcp("not-a-real-token", { jsonrpc: "2.0", id: 1, method: "tools/list" })).status === 401, "a made-up token is refused");
    const sessionJwt = await api("/api/auth/token", { headers: { cookie: adminCookie } });
    check(!sessionJwt.ok, "a browser session cannot mint a token of its own");

    const call = async (method, params) => {
      const response = await mcp(tokens.access_token, { jsonrpc: "2.0", id: 7, method, params });
      const text = await response.text();
      if (!response.ok) throw new Error(`${method} failed (HTTP ${response.status}): ${text.slice(0, 300)}`);
      // Clients from the 2025 protocol era get their answer as one SSE event.
      const json = (response.headers.get("content-type") ?? "").includes("text/event-stream")
        ? text
            .split("\n")
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trim())
            .join("")
        : text;
      return { text, body: JSON.parse(json) };
    };
    const initialized = await call("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "verify-assistant-connector", version: "1.0.0" },
    });
    check(initialized.body.result?.serverInfo?.name === "sastra", "the server answers the handshake");

    const listed = await call("tools/list", {});
    const tools = listed.body.result.tools;
    check(
      tools.map((tool) => tool.name).sort().join() === "find_projects,get_project_payments,get_project_status",
      "exactly the three lookup tools are offered"
    );
    check(
      tools.every((tool) => tool.annotations?.readOnlyHint === true && tool.annotations?.destructiveHint === false),
      "every tool is marked read-only"
    );

    const transcript = [];
    const tool = async (name, args) => {
      const { text, body } = await call("tools/call", { name, arguments: args });
      transcript.push(text);
      if (body.result?.isError) throw new Error(`${name} returned an error: ${text.slice(0, 400)}`);
      return body.result.structuredContent;
    };

    const found = await tool("find_projects", { titles: [`${project.title} (Some Author)`, "A Book That Does Not Exist"] });
    check(found.projects.length === 1 && found.projects[0].project === project.slug, "a title from an email finds the project");
    check(found.titlesWithoutMatch.join() === "A Book That Does Not Exist", "an unknown title is reported, not guessed");
    check(found.projects[0].partners.some((partner) => partner.name === "Example Partner Press"), "the funding partner is listed");
    const byPartner = await tool("find_projects", { partner: "example partner" });
    check(byPartner.projects.some((entry) => entry.project === project.slug), "a partner name finds its projects");

    const status = await tool("get_project_status", { projects: [project.slug, "no-such-project"] });
    check(status.projects[0].progress.tasksTotal === 14, "task progress is reported");
    check(status.notFound.join() === "no-such-project", "an unknown identifier is reported");
    check(status.projects[0].release.recorded === false, "release is reported as not recorded");

    const payments = await tool("get_project_payments", { projects: [project.slug] });
    const record = payments.projects[0];
    check(record.expectedPayments.length === 2, "expected payments are listed");
    check(
      record.outstandingExpected.length === 1 && record.outstandingExpected[0].amount === "1500.00" && record.outstandingExpected[0].currency === "USD",
      "the outstanding amount is exact",
      JSON.stringify(record.outstandingExpected)
    );
    check(
      record.expectedPayments.some((payment) => payment.status === "received" && payment.amount === "2000.00"),
      "a received payment is reported with its amount"
    );
    check(
      record.fundingReceivedTotal.some((total) => total.amount === "2250.00"),
      "funding received is totalled exactly",
      JSON.stringify(record.fundingReceivedTotal)
    );
    check(record.invoices.length === 1 && record.invoices[0].status === "sent", "the project invoice is listed without void ones");

    const everything = transcript.join("\n");
    for (const secret of SECRETS) {
      check(!everything.includes(secret), `no answer contains "${secret.slice(0, 12)}…"`);
    }

    console.log("\nAccess ends on the next request");
    const stillWorks = () => mcp(tokens.access_token, { jsonrpc: "2.0", id: 9, method: "tools/list", params: {} });
    await sql`update "user" set role = 'member' where id = ${admin.id}`;
    check((await stillWorks()).status === 403, "a lowered role loses access");
    await sql`update "user" set role = 'super_admin' where id = ${admin.id}`;
    check((await stillWorks()).status === 200, "restoring the role restores access");

    const consents = await sql`delete from oauth_consent where user_id = ${admin.id} returning id`;
    check(consents.length === 1 && (await stillWorks()).status === 403, "a disconnected assistant loses access");

    await sql`update workspace_settings set enabled_modules = array_remove(enabled_modules, 'assistant-connector') where id = 'workspace'`;
    check((await stillWorks()).status === 404, "disabling the module removes the endpoint");
    const refresh = await api(new URL(serverMetadata.token_endpoint).pathname, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: tokens.refresh_token,
        client_id: client.client_id,
        resource: `${baseUrl}/api/mcp`,
      }),
    });
    check(refresh.status === 404, "a disabled module issues no new tokens");

    console.log(`\nAssistant connector verified: ${passed} checks passed.`);
  } finally {
    await cleanup();
  }
}

/** Project-linked finance rows, with donor details in every free-text field. */
async function seedFinance(sql, projectId, adminId) {
  await sql`insert into project_budget_settings (project_id, partner_name) values (${projectId}, 'Example Partner Press')`;
  const [receipt] = await sql`
    insert into funding_receipts (project_id, amount, expected_net_amount, actual_net_amount, currency, received_date, source, note, recorded_by)
    values (${projectId}, 2000, 2000, 2000, 'USD', current_date - 30, ${DONOR_NAME}, ${DONOR_NOTE}, ${adminId})
    returning id`;
  await sql`
    insert into funding_receipts (project_id, amount, currency, received_date, source, note)
    values (${projectId}, 250, 'USD', current_date - 5, ${DONOR_NAME}, ${DONOR_NOTE})`;
  await sql`
    insert into mou_payments (project_id, amount, currency, funding_basis, due_date, notes, public_description, paid_at, receipt_id)
    values (${projectId}, 2000, 'USD', 'mou', current_date - 40, ${INTERNAL_NOTE}, 'First installment', now() - interval '30 days', ${receipt.id})`;
  await sql`
    insert into mou_payments (project_id, amount, currency, funding_basis, due_date, notes, public_description)
    values (${projectId}, 1500, 'USD', 'mou', current_date + 30, ${INTERNAL_NOTE}, 'Final installment')`;
  await sql`
    insert into invoices (project_id, invoice_number, recipient_name, recipient_email, amount, currency, issue_date, description, notes, status)
    values
      (${projectId}, 'VERIFY-001', ${DONOR_NAME}, 'private@example.test', 1500, 'USD', current_date, 'Final installment', ${INTERNAL_NOTE}, 'sent'),
      (${projectId}, 'VERIFY-000', ${DONOR_NAME}, 'private@example.test', 9999, 'USD', current_date, 'Voided', ${INTERNAL_NOTE}, 'void')`;
  const [imported] = await sql`
    insert into donation_imports (source_filename, file_hash, created_by)
    values ('verify.csv', ${randomToken(16)}, ${adminId}) returning id`;
  const [donation] = await sql`
    insert into donations (import_id, source_row_number, row_fingerprint, donor, donor_key, amount, source_status, donation_date, source_date_time, notes)
    values (${imported.id}, 1, ${randomToken(16)}, ${DONOR_NAME}, 'donor-key-zq', 2000, 'succeeded', current_date - 30, 'verify', ${DONOR_NOTE})
    returning id`;
  await sql`
    insert into donation_allocations (donation_id, project_id, funding_receipt_id, amount, note)
    values (${donation.id}, ${projectId}, ${receipt.id}, 2000, ${DONOR_NOTE})`;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
