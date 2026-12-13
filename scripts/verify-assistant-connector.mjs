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
 * Add --reviews to exercise grants and individual approvals with Playwright Chromium.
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

/** Real OAuth client and a separate browser session on the disposable workspace. */
async function connectionInfo(call) {
  const { body } = await call("tools/call", { name: "find_projects", arguments: { limit: 1 } });
  return JSON.parse(body.result.content[1].text).sastraConnection;
}

// Stand in for an MCP Apps host, with a real sandboxed iframe and OAuth
// connection. Only the iframe sees the private metadata in this workflow.
async function exerciseCard(browser, call, html, draft, choice, expected, legacy = false) {
  const host = await browser.newPage();
  let calls = 0;
  await host.exposeFunction("invoke", async params => {
    calls++;
    return (await call("tools/call", params)).body.result;
  });
  await host.evaluate(({ html, draft, legacy }) => {
    const frame = document.createElement("iframe");
    frame.sandbox = "allow-scripts";
    frame.width = "365";
    frame.height = "650";
    const send = message => frame.contentWindow.postMessage({ jsonrpc: "2.0", ...message }, "*");
    window.addEventListener("message", async ({ source, data }) => {
      if (source !== frame.contentWindow) return;
      if (legacy && data.method === "ui/initialize") {
        frame.contentWindow.postMessage({ legacyDraft: draft }, "*");
        return;
      }
      if (data.method === "ui/initialize") send({ id: data.id, result: { protocolVersion: "2026-01-26" } });
      if (data.method === "ui/notifications/initialized") send({ method: "ui/notifications/tool-result", params: draft });
      if (data.method === "tools/call") send({ id: data.id, result: await window.invoke(data.params) });
    });
    const shim = `<script>
      window.addEventListener("message", ({data}) => {
        if (data.legacyDraft) {
          window.openai = {
            toolOutput: data.legacyDraft.structuredContent,
            toolResponseMetadata: {mcp_tool_result:data.legacyDraft},
            callTool: (name, args) => new Promise(resolve => {
              window.addEventListener("message", e => resolve(e.data.result), {once:true});
              parent.postMessage({method:"tools/call", params:{name, arguments:args}}, "*");
            })
          };
          window.dispatchEvent(new Event("openai:set_globals"));
        }
      });
    </script>`;
    frame.srcdoc = legacy ? html.replace("<head>", "<head>" + shim) : html;
    document.body.append(frame);
  }, { html, draft, legacy });
  const frame = host.frameLocator("iframe");
  const { expect } = await import("@playwright/test");
  if (draft.structuredContent.reviewType === "direct_message") {
    await expect(frame.locator("dl")).toContainText("Mina Patel (mina@example.test)");
    await expect(frame.locator("dl")).toContainText("@Mina Patel, here is the artwork.");
    await expect(frame.locator("dl")).toContainText(/Proof\.(txt|tif)/);
    await expect(frame.getByRole("heading")).toContainText("Review private message");
  } else if (draft.structuredContent.reviewType === "project_file") {
    await expect(frame.locator("dl")).toContainText("Proof.txt");
    await expect(frame.locator("dl")).toContainText("All active workspace members");
  } else {
    await expect(frame.locator("dl")).toContainText("Layout Coordinator");
    await expect(frame.locator("dl")).toContainText("/api/files/");
  }
  await frame.locator("#send").evaluate(button => button.click());
  check(calls === 0, "rendering and scripted clicks do not send decisions");
  await frame.getByRole("button", { name: choice }).click();
  await expect(frame.getByRole("status")).toContainText(expected);
  check(calls === 1, "a click submits a single decision from the card");
  await host.close();
}

async function verifyReviews({ baseUrl, email, password, sql, admin, project, call, tool, tools, objects }) {
  const { chromium, expect } = await import("@playwright/test");
  const browser = await chromium.launch();
  try {
    const owner = await browser.newContext();
    const page = await owner.newPage();
    const login = await page.request.post(baseUrl + "/api/auth/sign-in/email", {
      headers: { origin: baseUrl }, data: { email, password },
    });
    check(login.ok(), "the owner signs into Sastra independently of MCP");
    const settings = baseUrl + "/settings/assistant-connector";
    await page.goto(settings);
    const editPermissions = page.getByRole("button", { name: /Edit permissions/ }).filter({ hasText: REDIRECT_HOST });
    await editPermissions.click();
    await expect(page.getByRole("button", { name: /Hide permissions/ }).filter({ hasText: REDIRECT_HOST }))
      .toHaveAttribute("aria-expanded", "true");
    for (const name of ["Channel messages", "Project file links", "Create personal tasks automatically", "Budget lines"]) {
      await page.getByRole("switch", { name, exact: true }).click();
    }
    await page.getByRole("button", { name: "Save permissions" }).click();
    await expect(page.getByText(/Permissions saved/)).toBeVisible();
    const listed = await call("tools/list", {});
    check(JSON.stringify(listed.body.result.tools) === JSON.stringify(tools),
      "a cached tool list stays valid after granting chat");
    const { enabledOptionalTools } = await connectionInfo(call);
    check(enabledOptionalTools.includes("propose_channel_message") && !enabledOptionalTools.includes("propose_draft_email") &&
      !enabledOptionalTools.includes("propose_assign_task"), "a saved project lookup reports live grants for this connection");
    const denied = await call("tools/call", { name: "find_tasks", arguments: {} });
    check(denied.body.result?.isError, "granting chat and personal creation does not grant task lookup");

    await sql`insert into "user" (id,name,email) values ('layout','Mina Patel','mina@example.test')`;
    const [role] = await sql`insert into project_roles (key,label) values ('test-layout','Layout Coordinator') returning id`;
    await sql`insert into project_people (project_id,user_id) values (${project.id},'layout')`;
    await sql`insert into project_members (project_id,user_id,project_role_id) values (${project.id},'layout',${role.id})`;
    const [file] = await sql`insert into files (r2_key, original_name, mime_type, status)
      values ('private-storage-key','Final.pdf','application/pdf','ready') returning id`;
    await sql`insert into file_attachments (file_id,target_type,target_id) values (${file.id},'project',${project.id})`;
    const team = await tool("get_project_team", { project: project.slug });
    const person = team.people.find(p => p.workRoles.includes("Layout Coordinator"));
    const channels = await tool("list_channels", {});
    const channel = channels.channels.find(c => c.project === project.slug);
    const roster = await tool("list_channel_members", { channelId: channel.channelId });
    check(person?.id === "layout" && roster.members.some(m => m.id === person.id) &&
      !JSON.stringify([team, roster]).includes("mina@example.test"), "work roles match channel IDs without exposing email");
    const files = await tool("find_project_files", { project: project.slug, query: "Final" });
    check(files.files[0]?.location === baseUrl + "/api/files/" + file.id + "/download" &&
      !JSON.stringify(files).includes("private-storage-key"), "file lookup only gives the authenticated link");

    const args = { channelId: channel.channelId, mentionUserIds: [person.id], project: project.slug,
      message: "Here is the final layout.", fileLocation: files.files[0].location, requestKey: "layout-post-1" };
    const propose = (changes = {}) => tool("propose_channel_message", { ...args, ...changes });
    const status = async requestId => (await tool("get_action_status", { requestId })).status;
    const sent = async () => (await sql`select id from chat_messages where content like '%Here is the final layout.%'`).length;
    const [pending, duplicate] = await Promise.all([propose(), propose()]);
    check(pending.status === "pending" && pending.requestId === duplicate.requestId && await sent() === 0,
      "simultaneous retries create only one review and do not send");
    const conflict = await call("tools/call", { name: "propose_channel_message", arguments: { ...args, message: "Different text" } });
    check(conflict.body.result?.isError, "a retry cannot replace the reviewed text");
    const decide = async (request, button, expected) => {
      await page.goto(request.reviewUrl);
      await page.reload();
      const card = page.getByRole("article").and(page.locator("#request-" + request.requestId));
      await expect(card).toContainText("Layout Coordinator");
      await expect(card).toContainText(args.fileLocation);
      await card.getByRole("button", { name: button }).click();
      await expect.poll(() => status(request.requestId)).toBe(expected);
    };
    await decide(pending, "Approve and send", "applied");
    const retry = await propose();
    const notices = await sql`select id from notifications where user_id = 'layout' and type = 'mention'`;
    check(retry.status === "applied" && await sent() === 1 && notices.length === 1,
      "approval delivers one message and one notification even after retry");
    const declined = await propose({ requestKey: "layout-post-2" });
    await decide(declined, "Decline", "declined");
    const review = async requestId => (await call("tools/call", {
      name: "review_channel_message", arguments: { requestId },
    })).body.result;
    const submit = async (requestId, proof) => (await call("tools/call", {
      name: "submit_channel_review", arguments: { requestId, proof, decision: "approve" },
    })).body.result;
    const fileArgs = { project: project.slug, requestKey: "upload-file-01", fileName: "Proof.txt",
      encoding: "utf8", content: "Private layout proof" };
    const upload = async (args = {}) => (await call("tools/call", { name: "propose_project_file_content",
      arguments: { ...fileArgs, ...args } })).body.result;
    check((await upload()).isError && !objects.size, "file lookup does not authorize uploads");
    const old = await propose({ requestKey: "card-before-enable" });
    const before = await review(old.requestId);
    check(!before._meta?.sastraChannelReview && !before.structuredContent.reviewCardAvailable &&
      (await submit(old.requestId, "approve")).isError, "channel access alone cannot authorize card decisions");
    await page.reload();
    await editPermissions.click();
    await page.getByRole("switch", { name: "Review channel posts in your assistant" }).click();
    await page.getByRole("switch", { name: "Project file uploads" }).click();
    await page.getByRole("switch", { name: "Review uploads in your assistant" }).click();
    await page.getByRole("button", { name: "Save permissions" }).click();
    await expect(page.getByText(/Permissions saved/)).toBeVisible();
    const opened = await review(old.requestId);
    const card = opened._meta?.sastraChannelReview;
    check(card?.requestId === old.requestId && opened.structuredContent.status === "pending" &&
      !JSON.stringify([opened.content, opened.structuredContent]).includes(card.proof),
      "enabling cards preserves the pending message and hides its proof from the model");
    const fresh = (await call("tools/call", { name: "propose_channel_message",
      arguments: { ...args, requestKey: "card-new" } })).body.result;
    const other = fresh.structuredContent.requestId;
    check((await submit(other, card.proof)).isError && (await submit(old.requestId, "bad")).isError &&
      await status(other) === "pending" && await status(old.requestId) === "pending",
      "a card cannot approve another draft or accept a forged decision");
    const uri = tools.find(t => t.name === "review_channel_message")._meta.ui.resourceUri;
    const [resource] = (await call("resources/read", { uri })).body.result.contents;
    check(resource.mimeType === "text/html;profile=mcp-app" && !resource.text.includes(card.proof),
      "the shared resource contains no request details");
    await exerciseCard(browser, call, resource.text, fresh, "Decline", "Declined", true);
    await exerciseCard(browser, call, resource.text, opened, "Approve and send", "Posted to the channel.");
    const deliveries = await sql`select user_id from chat_messages where client_nonce = ${old.requestId}`;
    const mentions = await sql`select id from notifications where user_id = 'layout' and type = 'mention'`;
    check((await submit(old.requestId, card.proof)).isError && deliveries.length === 1 &&
      deliveries[0].user_id === admin.id && mentions.length === 2 && await status(other) === "declined" &&
      await sent() === 2, "inline approval posts as the owner once, respects decline and rejects replay");
    const descriptor = tools.find(t => t.name === "propose_project_file");
    const [fileResource] = (await call("resources/read", { uri: descriptor._meta.ui.resourceUri })).body.result.contents;
    const fileSchema = descriptor.inputSchema.properties.file;
    check(descriptor._meta["openai/fileParams"][0] === "file" &&
      ["download_url","file_id","mime_type","file_name"].every(k => fileSchema.properties[k]) &&
      fileSchema.required.slice().sort().join() === "download_url,file_id" &&
      tools.find(t => t.name === "submit_file_review")._meta.ui.visibility.join() === "app",
      "ChatGPT can discover the native attachment schema and isolated file review");
    const staged = await upload();
    const requestId = staged.structuredContent?.requestId;
    const inspect = baseUrl + "/api/assistant-connector/uploads/" + requestId;
    const reviewDownload = await page.request.get(inspect);
    check(requestId && (await upload()).structuredContent.requestId === requestId && objects.size === 1 &&
      (await upload({ content: "replaced" })).isError && !JSON.stringify(staged).includes(fileArgs.content) &&
      (await reviewDownload.text()) === fileArgs.content && reviewDownload.headers()["content-disposition"].startsWith("attachment") &&
      (await page.request.get(baseUrl + "/api/files/" + requestId + "/download")).status() === 404 &&
      (await tool("find_project_files", { project: project.slug, query: "Proof.txt" })).files.length === 0,
      "only the owner review path serves a staged file and retries cannot replace its bytes");
    const reopened = (await call("tools/call", { name: "review_project_file", arguments: { requestId } })).body.result;
    check((await submit(requestId, reopened._meta.sastraFileReview.proof)).isError,
      "a channel review cannot submit a file decision");
    await exerciseCard(browser, call, fileResource.text, reopened, "Approve and attach", "File attached");
    const uploaded = await tool("get_action_status", { requestId });
    const links = await tool("find_project_files", { project: project.slug, query: "Proof.txt" });
    check(uploaded.status === "applied" && links.files.length === 1 && links.files[0].location === uploaded.fileLocation &&
      uploaded.fileLocation === baseUrl + "/api/files/" + requestId + "/download" &&
      (await page.request.get(inspect)).status() === 404 && await sent() === 2,
      "an approved file yields its authenticated project link without sending a message");
    const declinedFile = await upload({ requestKey: "declined-file" });
    await exerciseCard(browser, call, fileResource.text, declinedFile, "Decline", "Declined");
    check(objects.size === 1, "declining removes the temporary object while keeping the approved file");
    const changed = await upload({ requestKey: "changed-file" });
    const changedId = changed.structuredContent.requestId;
    objects.set("/workspace/connector-uploads/" + changedId, Buffer.from("Another layout proof"));
    await exerciseCard(browser, call, fileResource.text, changed, "Approve and attach", "Check the request");
    check(await status(changedId) === "failed" && objects.size === 1, "altered file bytes cannot be attached");
    const dm = async (name, args) => (await call("tools/call", { name, arguments: args })).body.result;
    const privateMessage = { recipientId: person.id, message: "Mina, here is the artwork.", requestKey: "private-upload" };
    const directArgs = { ...fileArgs, ...privateMessage };
    const directFile = "propose_direct_message_file_content";
    check((await dm(directFile, directArgs)).isError && (await dm("propose_direct_message", privateMessage)).isError,
      "channel and file permissions cannot draft private messages");
    await page.reload();
    await editPermissions.click();
    await page.getByRole("switch", { name: "Private messages and attachments" }).click();
    await page.getByRole("button", { name: "Save permissions" }).click();
    await expect(page.getByText(/Permissions saved/)).toBeVisible();
    // Exercise a real, uncompressed 5.3 MiB TIFF through the portable MCP input.
    const { default: sharp } = await import("sharp");
    const artwork = await sharp({ create: { width: 1600, height: 1158, channels: 3, background: "white" } })
      .tiff({ compression: "none" }).toBuffer();
    const tiffArgs = { ...directArgs, fileName: "Proof.tif", encoding: "base64", content: artwork.toString("base64") };
    const directDraft = await dm(directFile, tiffArgs);
    const privateId = directDraft.structuredContent.requestId;
    const privatePath = baseUrl + "/api/assistant-connector/uploads/" + privateId;
    const privateMessages = () => sql`select m.id,m.user_id,m.channel_id,a.file_id from chat_messages m
      join chat_channels c on c.id=m.channel_id left join file_attachments a on a.target_type='message' and a.target_id=m.id
      where c.kind='direct' and m.content='@Mina Patel, here is the artwork.'`;
    check(!directDraft._meta?.sastraDirectReview && (await privateMessages()).length === 0 &&
      artwork.length > 5 * 1024 * 1024 && (await (await page.request.get(privatePath)).body()).equals(artwork) &&
      (await dm("propose_direct_message", { ...privateMessage, recipientId: admin.id, requestKey: "to-self-test" })).isError,
      "a pending private upload is inspectable, excludes self and needs a separate inline grant");
    await page.reload();
    const privateArticle = page.locator("#request-" + privateId);
    await expect(privateArticle.getByRole("link", { name: "Download file for review" })).toBeVisible();
    await expect(privateArticle.getByRole("button", { name: "Approve and send" })).toBeVisible();
    await editPermissions.click();
    await page.getByRole("switch", { name: "Review private messages in your assistant" }).click();
    await page.getByRole("button", { name: "Save permissions" }).click();
    await expect(page.getByText(/Permissions saved/)).toBeVisible();
    const dmReview = await dm("review_direct_message", { requestId: privateId });
    const dmProof = dmReview._meta.sastraDirectReview.proof;
    const directTool = tools.find(t => t.name === "propose_direct_message_file");
    const [privateResource] = (await call("resources/read", { uri: directTool._meta.ui.resourceUri })).body.result.contents;
    check(directTool._meta["openai/fileParams"][0] === "file" &&
      tools.find(t => t.name === "submit_direct_review")._meta.ui.visibility.join() === "app" &&
      (await submit(privateId, dmProof)).isError && (await dm("submit_file_review",
        { requestId: privateId, decision: "approve", proof: dmProof })).isError,
      "only the private review can submit a DM approval");
    await exerciseCard(browser, call, privateResource.text, dmReview, "Approve and send", "Private message sent.");
    const [delivery] = await privateMessages();
    const members = await sql`select user_id from chat_channel_members where channel_id=${delivery.channel_id}`;
    const attached = await sql`select target_type from file_attachments where file_id=${privateId}`;
    const alerts = await sql`select user_id,type from notifications where data->>'messageId'=${delivery.id}`;
    const repeated = await dm(directFile, tiffArgs);
    check(repeated.structuredContent.status === "applied" && !repeated.structuredContent.fileLocation &&
      delivery.user_id === admin.id && delivery.file_id === privateId && attached.length === 1 &&
      attached[0].target_type === "message" && members.length === 2 && members.every(m => [person.id, admin.id].includes(m.user_id)) &&
      alerts.length === 1 && alerts[0].type === "mention" && alerts[0].user_id === person.id && (await privateMessages()).length === 1 &&
      (await page.request.get(privatePath)).status() === 404,
      "the message, single attachment and one notification stay in the reviewed two-person conversation across retries");
    const conversation = await owner.newPage();
    await conversation.goto(baseUrl + "/chat/" + delivery.channel_id);
    await expect(conversation.locator("span.conversation-mention").filter({ hasText: "@Mina Patel" }).first()).toBeVisible();
    await expect(conversation.getByText("Proof.tif", { exact: true }).first()).toBeVisible();
    await conversation.close();
    const copied = await dm("propose_direct_message", { ...privateMessage, requestKey: "private-copy",
      projectFileId: links.files[0].fileId });
    await exerciseCard(browser, call, privateResource.text, copied, "Approve and send", "Private message sent.");
    const sentCopies = await privateMessages();
    check(sentCopies.length === 2 && sentCopies.every(m => m.channel_id === delivery.channel_id &&
      m.file_id !== links.files[0].fileId) && (await tool("find_project_files", { project: project.slug, query: "Proof.txt" })).files.length === 1 &&
      (await dm("propose_direct_message", { ...privateMessage, requestKey: "private-reuse", projectFileId: privateId })).isError,
      "a project file sends as a separate private copy and a DM cannot be used as a project source");
    const outdated = await dm(directFile, { ...directArgs, requestKey: "changed-recipient" });
    await sql`update "user" set name='Mina Renamed' where id='layout'`;
    await exerciseCard(browser, call, privateResource.text, outdated, "Approve and send", "Check the request");
    check(await status(outdated.structuredContent.requestId) === "failed" && (await privateMessages()).length === 2 &&
      !objects.has("/workspace/connector-uploads/" + outdated.structuredContent.requestId),
      "a recipient identity change discards the pending file without a partial delivery");
    await sql`update "user" set name='Mina Patel' where id='layout'`;
    const stale = await propose({ requestKey: "layout-post-3" });
    const staleCard = await review(stale.requestId);
    await sql`delete from project_members where project_id = ${project.id} and user_id = 'layout'`;
    await exerciseCard(browser, call, resource.text, staleCard, "Approve and send", "Check the request");
    check(await status(stale.requestId) === "failed" && await sent() === 2, "declined and stale role requests never deliver");
    const personal = { requestKey: "personal-task-1", title: "Check the layout" };
    const task = await tool("create_personal_task", personal);
    await tool("create_personal_task", personal);
    const created = await sql`select id from tasks where title = ${personal.title} and assigned_to = ${admin.id} and project_id is null`;
    check(task.status === "applied" && created.length === 1, "the personal permission creates one standalone task on retry");
    const extra = await call("tools/call", { name: "create_personal_task", arguments: {
      ...personal, requestKey: "other-person", assigneeId: person.id,
    } });
    check(extra.body.result?.isError, "automatic tasks cannot be assigned to another person");
    const budget = await tool("propose_add_budget_line", { requestKey: "budget-request", project: project.slug,
      label: "Layout proof", group: "book_publishing", unit: "pages", quantity: 10, unitPrice: 0.25, partnerUnitPrice: 0.5 });
    check((await review(budget.requestId)).isError && (await submit(budget.requestId, card.proof)).isError,
      "channel cards cannot review or apply a budget request");
    await page.reload();
    const cost = page.getByRole("article").and(page.locator("#request-" + budget.requestId));
    await expect(cost).toContainText("USD 2.50");
    await expect(cost).toContainText("USD 5.00");
    await cost.getByRole("button", { name: "Approve and apply" }).click();
    await expect.poll(() => status(budget.requestId)).toBe("applied");
    const [line] = await sql`select amount from budget_items where project_id = ${project.id} and label = 'Layout proof'`;
    check(line?.amount === "2.50", "a reviewed budget line uses the previewed amount");
    const textDraft = await dm("propose_direct_message", { ...privateMessage, requestKey: "review-dm-text" });
    const textId = textDraft.structuredContent.requestId;
    await page.goto(textDraft.structuredContent.reviewUrl);
    await page.reload();
    const textReview = page.locator("#request-" + textId);
    await expect(textReview.getByRole("link", { name: "Download file for review" })).toHaveCount(0);
    await textReview.getByRole("button", { name: "Decline" }).click();
    await expect.poll(() => status(textId)).toBe("declined");
    check((await privateMessages()).length === 2, "declining a text-only private message in Sastra does not notify the recipient");
    const waiting = await propose({ requestKey: "layout-post-4", mentionUserIds: [] });
    const openCard = await review(waiting.requestId);
    await page.reload();
    await editPermissions.click();
    await page.getByRole("switch", { name: "Review channel posts in your assistant" }).click();
    await page.getByRole("button", { name: "Save permissions" }).click();
    await expect(page.getByText(/Permissions saved/)).toBeVisible();
    check((await submit(waiting.requestId, openCard._meta.sastraChannelReview.proof)).isError &&
      await status(waiting.requestId) === "pending", "turning off cards invalidates an open card and preserves the draft");
    await page.reload();
    await editPermissions.click();
    const revoked = await dm(directFile, { ...directArgs, requestKey: "revoke-dm", project: undefined });
    const revokedId = revoked.structuredContent.requestId;
    await page.getByRole("switch", { name: "Private messages and attachments" }).click();
    await page.getByRole("switch", { name: "Channel messages", exact: true }).click();
    await page.getByRole("button", { name: "Save permissions" }).click();
    await expect.poll(() => status(waiting.requestId)).toBe("cancelled");
    check((await dm("submit_direct_review", { requestId: revokedId, decision: "approve",
      proof: revoked._meta.sastraDirectReview.proof })).isError &&
      (await page.request.get(baseUrl + "/api/assistant-connector/uploads/" + revokedId)).status() === 404 &&
      (await privateMessages()).length === 2, "revoking DM access retires the review card and its private preview");
    const after = await call("tools/list", {});
    const restricted = await call("tools/call", { name: "propose_channel_message",
      arguments: { ...args, requestKey: "layout-post-revoked" } });
    const rosterDenied = await call("tools/call", { name: "list_channels", arguments: {} });
    check(JSON.stringify(after.body.result.tools) === JSON.stringify(tools) &&
      restricted.body.result?.isError && rosterDenied.body.result?.isError &&
      !(await connectionInfo(call)).enabledOptionalTools.includes("propose_channel_message"),
      "removing chat immediately blocks requests and channel reads even with a cached list");
  } finally {
    await browser.close();
  }
}

async function main() {
  assertNoLocalEnvFiles();
  const serverUrl = resolveServerUrl();
  const state = makeTempDir("sastra-connector-");
  let database = null;
  let server = null;
  let sql = null;
  // Minimal local object store for the real S3 upload/download lifecycle.
  const objects = new Map();
  const storage = http.createServer(async (req, res) => {
    const path = req.url.split("?")[0];
    if (req.method === "PUT") {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      objects.set(path, Buffer.concat(chunks));
    } else if (req.method === "DELETE") {
      objects.delete(path);
    } else if (req.method === "GET" && objects.has(path)) {
      res.setHeader("Content-Length", objects.get(path).length);
      res.end(objects.get(path));
      return;
    } else res.statusCode = 404;
    res.end();
  });
  await new Promise(resolve => storage.listen(0, "127.0.0.1", resolve));

  const cleanup = async () => {
    await sql?.end({ timeout: 5 }).catch(() => {});
    await stopServer(server);
    storage.close();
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
      S3_ENDPOINT: "http://127.0.0.1:" + storage.address().port,
      S3_BUCKET: "workspace", S3_ACCESS_KEY_ID: randomToken(12), S3_SECRET_ACCESS_KEY: randomToken(32),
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
    check(tools.some(t => t.name === "propose_channel_message" && t.annotations?.readOnlyHint === false) &&
      tools.some(t => t.name === "list_channels" && t.annotations?.readOnlyHint === true) &&
      tools.find(t => t.name === "propose_channel_message")._meta.ui.resourceUri ===
        tools.find(t => t.name === "review_channel_message")._meta.ui.resourceUri &&
      JSON.stringify(tools.find(t => t.name === "submit_channel_review")._meta.ui.visibility) === '["app"]',
      "first discovery advertises the chat workflow with an app-only decision tool");
    const info = await connectionInfo(call);
    check(info.enabledOptionalTools.length === 0 && Boolean(Date.parse(info.connectedAt)),
      "a new connection has no extra permissions");
    for (const [name, args] of [
      ["list_channels", {}], ["get_project_team", { project: project.slug }],
      ["find_project_files", { project: project.slug }],
      ["create_personal_task", { title: "Check the layout", requestKey: "permission-test" }],
      ["propose_channel_message", { channelId: project.id, message: "Example", requestKey: "permission-chat" }],
    ]) {
      const { body } = await call("tools/call", { name, arguments: args });
      check(body.result?.isError && body.result.content[0].text.includes("This connection needs"),
        "a new connection cannot use " + name);
    }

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

    if (process.argv.includes("--reviews")) {
      await verifyReviews({ baseUrl, email, password, sql, admin, project, call, tool, tools, objects });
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
