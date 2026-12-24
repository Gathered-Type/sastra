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
import net from "node:net";
import { createInterface } from "node:readline";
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
  if (draft.structuredContent.reviewType === "create_project") {
    await expect(frame.getByRole("heading")).toContainText("Review new project");
    await expect(frame.locator("dl")).toContainText("Map of the Hills");
  } else if (draft.structuredContent.reviewType === "create_task") {
    await expect(frame.getByRole("heading")).toContainText("Review new task");
    await expect(frame.locator("dl")).toContainText("Check the index");
  } else if (draft.structuredContent.reviewType === "direct_message") {
    await expect(frame.locator("dl")).toContainText("Mina Patel (mina@example.test)");
    await expect(frame.locator("dl")).toContainText("@Mina Patel, here is the artwork.");
    await expect(frame.locator("dl")).toContainText(/Proof\.(txt|tif)/);
    await expect(frame.getByRole("heading")).toContainText("Review private message");
  } else if (draft.structuredContent.reviewType === "project_file") {
    await expect(frame.locator("dl")).toContainText("Proof.txt");
    await expect(frame.locator("dl")).toContainText("All active workspace members");
  } else if (draft.structuredContent.reviewType === "channel_message") {
    await expect(frame.locator("dl")).toContainText("Layout Coordinator");
    await expect(frame.locator("dl")).toContainText("/api/files/");
  } else {
    for (const { value } of draft._meta.sastraActionReview.preview) {
      await expect(frame.locator("dl")).toContainText(value);
    }
  }
  await frame.locator("#send").evaluate(button => button.click());
  check(calls === 0, "rendering and scripted clicks do not send decisions");
  await frame.getByRole("button", { name: choice }).click();
  await expect(frame.getByRole("status")).toContainText(expected);
  check(calls === 1, "a click submits a single decision from the card");
  await host.close();
}

const approvalButtons = "Approval buttons in the assistant";
const approvalReplies = "Buttons and replies for new projects and tasks";
const sastraOnly = "Review in Sastra";
async function chooseMethod(page, name) {
  await page.getByRole("combobox", { name: "How you approve" }).click();
  await page.getByRole("option", { name, exact: true }).click();
}

async function verifyReviews({ baseUrl, email, password, sql, admin, project, call, tool, tools, objects, deliveries }) {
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
    await expect(page.getByRole("switch")).toHaveCount(4);
    for (const name of ["Messages and email", "Files and knowledge", "Agreements and finances"]) {
      await page.getByRole("switch", { name, exact: true }).click();
    }
    await chooseMethod(page, sastraOnly);
    await page.getByRole("button", { name: "Save permissions" }).click();
    await expect(page.getByText(/Permissions saved/)).toBeVisible();
    const listed = await call("tools/list", {});
    check(JSON.stringify(listed.body.result.tools) === JSON.stringify(tools),
      "a cached tool list stays valid after granting chat");
    const { enabledOptionalTools } = await connectionInfo(call);
    check(enabledOptionalTools.includes("propose_channel_message") && enabledOptionalTools.includes("propose_draft_email") && enabledOptionalTools.includes("get_project_setup") &&
      !enabledOptionalTools.includes("propose_assign_task"), "a saved project lookup reports live grants for this connection");
    const denied = await call("tools/call", { name: "find_tasks", arguments: {} });
    check(denied.body.result?.isError, "the other three groups cannot change project tasks");

    await sql`insert into "user" (id,name,email) values ('layout','Mina Patel','mina@example.test')`;
    const [role] = await sql`insert into project_roles (key,label) values ('test-layout','Layout Coordinator') returning id`;
    await sql`insert into project_people (project_id,user_id) values (${project.id},'layout')`;
    await sql`insert into project_members (project_id,user_id,project_role_id) values (${project.id},'layout',${role.id})`;
    const { default: PDFDocument } = await import("pdfkit");
    const doc = new PDFDocument();
    const chunks = [];
    const done = new Promise(resolve => doc.on("end", resolve));
    doc.on("data", data => chunks.push(data));
    doc.text("Check the original license.");
    doc.end();
    await done;
    const originalPdf = Buffer.concat(chunks);
    objects.set("/workspace/connector-license", originalPdf);
    const [pdfSource] = await sql`insert into files (r2_key, original_name, mime_type, size_bytes, status)
      values ('connector-license','License.pdf','application/pdf',${originalPdf.length},'ready') returning id`;
    await sql`insert into file_attachments (file_id,target_type,target_id) values (${pdfSource.id},'project',${project.id})`;
    const readPdf = await tool("read_document", { source: "project", fileId: pdfSource.id });
    check(readPdf.text.includes("Check the original license"), "PDF text extraction reads the uploaded license");
    await sql`delete from files where id = ${pdfSource.id}`;
    objects.delete("/workspace/connector-license");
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
    check(enabledOptionalTools.includes("propose_project_file_content") && !objects.size, "files covers staging and lookup without writing anything");
    const old = await propose({ requestKey: "card-before-enable" });
    const before = await review(old.requestId);
    check(!before._meta?.sastraChannelReview && !before.structuredContent.reviewCardAvailable &&
      (await submit(old.requestId, "approve")).isError, "channel access alone cannot authorize card decisions");
    await page.reload();
    await editPermissions.click();
    await chooseMethod(page, approvalButtons);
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
    const chatDeliveries = await sql`select user_id from chat_messages where client_nonce = ${old.requestId}`;
    const mentions = await sql`select id from notifications where user_id = 'layout' and type = 'mention'`;
    check((await submit(old.requestId, card.proof)).isError && chatDeliveries.length === 1 &&
      chatDeliveries[0].user_id === admin.id && mentions.length === 2 && await status(other) === "declined" &&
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
    await page.reload();
    await editPermissions.click();
    await chooseMethod(page, sastraOnly);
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
      "a pending private upload is inspectable, excludes self and respects Sastra-only review");
    await page.reload();
    const privateArticle = page.locator("#request-" + privateId);
    await expect(privateArticle.getByRole("link", { name: "Download file for review" })).toBeVisible();
    await expect(privateArticle.getByRole("button", { name: "Approve and send" })).toBeVisible();
    await editPermissions.click();
    await chooseMethod(page, approvalButtons);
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
    check((await tool("get_channel_messages", { channelId: delivery.channel_id })).messages.length === 0 &&
      (await tool("get_channel_messages", { channelId: channel.channelId })).messages.some(m => m.body.includes("final layout")) &&
      (await dm("read_document", { source: "project", fileId: privateId })).isError &&
      (await tool("read_document", { source: "project", fileId: links.files[0].fileId })).text === fileArgs.content,
      "channel and file tools return accessible project content without exposing DMs or their attachments");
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
    check((await dm("create_personal_task", { title: "Must not run", requestKey: "no-automatic" })).isError,
      "group access does not enable automatic tasks");
    // Simulate a pre-upgrade connection with only the old individual grants.
    await sql`update connector_grants set permissions = array['personal','chat','budget','files','inlineChat']`;
    const upgraded = (await connectionInfo(call)).enabledOptionalTools;
    check(upgraded.includes("propose_work_change") && upgraded.includes("propose_finance_change") &&
      upgraded.includes("propose_direct_message") && upgraded.includes("propose_project_file") &&
      !upgraded.includes("submit_chat_decision"), "legacy grants expand immediately without granting reply approval");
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
    await chooseMethod(page, sastraOnly);
    await page.getByRole("button", { name: "Save permissions" }).click();
    await expect(page.getByText(/Permissions saved/)).toBeVisible();
    check((await submit(waiting.requestId, openCard._meta.sastraChannelReview.proof)).isError &&
      await status(waiting.requestId) === "pending", "turning off cards invalidates an open card and preserves the draft");
    await page.reload();
    await editPermissions.click();
    await chooseMethod(page, approvalButtons);
    await page.getByRole("button", { name: "Save permissions" }).click();
    await expect(page.getByText(/Permissions saved/)).toBeVisible();
    await page.reload();
    await editPermissions.click();
    const revoked = await dm(directFile, { ...directArgs, requestKey: "revoke-dm", project: undefined });
    const revokedId = revoked.structuredContent.requestId;
    await page.getByRole("switch", { name: "Messages and email" }).click();
    await page.getByRole("switch", { name: "Projects and tasks" }).click();
    await chooseMethod(page, sastraOnly);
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

    await verifyChatDecisions({ browser, call, tools, page, editPermissions, expect, invoke: dm, tool, sql, admin, deliveries, objects });
  } finally {
    await browser.close();
  }
}

async function verifyChatDecisions({ browser, call, tools, page, editPermissions, expect, invoke, tool, sql, admin, deliveries, objects }) {
  console.log("\nChat decisions for new projects and tasks");
  const changePermissions = async (...names) => {
    await page.reload();
    await editPermissions.click();
    for (const name of names) {
      if ([approvalButtons, approvalReplies, sastraOnly].includes(name)) await chooseMethod(page, name);
      else await page.getByRole("switch", { name, exact: true }).click();
    }
    await page.getByRole("button", { name: "Save permissions" }).click();
    await expect(page.getByText(/Permissions saved/)).toBeVisible();
  };
  const submitChat = (review, changes = {}) => invoke("submit_chat_decision", {
    requestId: review.requestId, reviewRef: review.chatReview?.reviewRef ?? "fake",
    title: review.chatReview?.proposed.title ?? "The Garden Atlas", decision: "approve", ...changes,
  });
  const reopen = requestId => tool("get_action_status", { requestId });
  const status = async requestId => (await reopen(requestId)).status;
  await changePermissions("Projects and tasks", "Messages and email");
  const book = { requestKey: "garden-atlas", title: "The Garden Atlas", kind: "book", dueDate: "2031-05-08" };
  const beforeProposal = Date.now();
  const pending = await tool("propose_create_project", book);
  const deadline = Date.parse(pending.expiresAt);
  const day = 24 * 60 * 60 * 1000;
  check(deadline >= beforeProposal + day && deadline <= Date.now() + day,
    "an approval request lasts 24 hours from creation");
  check(pending.status === "pending" && pending.reviewUrl && !pending.chatReview &&
    (await submitChat(pending)).isError, "ordinary project and task grants cannot approve in chat");
  await changePermissions(approvalButtons);
  const cardDraft = await invoke("propose_create_project", { ...book, title: "Map of the Hills", requestKey: "hill-map-book" });
  const proof = cardDraft._meta?.sastraProjectCreationReview?.proof;
  const uri = tools.find(t => t.name === "propose_create_project")._meta.ui.resourceUri;
  const [resource] = (await call("resources/read", { uri })).body.result.contents;
  const cardDeadline = Date.parse(cardDraft.structuredContent.expiresAt);
  check(cardDraft._meta.sastraProjectCreationReview.until === cardDeadline && proof.startsWith(cardDeadline + "."),
    "both the displayed card and its signed decision last until the request deadline");
  check(proof && !cardDraft.structuredContent.chatReview &&
    !JSON.stringify([cardDraft.content, cardDraft.structuredContent]).includes(proof) &&
    tools.find(t => t.name === "submit_project_creation_review")._meta.ui.visibility.join() === "app" &&
    (await submitChat(cardDraft, { title: "Map of the Hills", reviewRef: proof })).isError,
    "button-only access keeps the proof out of model results and disables typed decisions");
  await exerciseCard(browser, call, resource.text, cardDraft, "Create project", "Project created.");
  const cardProject = await reopen(cardDraft.structuredContent.requestId);
  const taskDraft = await invoke("propose_create_task", { project: cardProject.project, title: "Check the index", requestKey: "hill-index" });
  const taskUri = tools.find(t => t.name === "review_new_task")._meta.ui.resourceUri;
  const [taskResource] = (await call("resources/read", { uri: taskUri })).body.result.contents;
  await exerciseCard(browser, call, taskResource.text, taskDraft, "Decline", "Declined.", true);
  check(cardProject.status === "applied" && cardProject.project && await status(taskDraft.structuredContent.requestId) === "declined",
    "a project click returns its identifier and a separate task decline creates no task");

  const dialog = async (requestId, round = {}, elicitation = { form: {} }) => {
    const { body } = await call("tools/call", { name: "review_new_project", arguments: { requestId },
      _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientCapabilities": { elicitation } }, ...round });
    return body.result;
  };
  const prompt = await dialog(pending.requestId);
  const question = prompt?.inputRequests?.review;
  check(prompt?.resultType === "input_required" && question?.method === "elicitation/create" &&
    question.params.message.includes(book.title) && question.params.message.includes(book.dueDate) && prompt.requestState?.startsWith(deadline + "."),
    "a form-capable client receives the saved project preview and a signed dialog");
  const cancelled = await dialog(pending.requestId, {
    requestState: prompt.requestState, inputResponses: { review: { action: "cancel" } },
  });
  check(cancelled.structuredContent?.status === "pending" && cancelled.structuredContent.expiresAt === pending.expiresAt &&
    cancelled.structuredContent.reviewTool === "review_new_project",
    "a dismissed dialog can reopen the original request without restarting its clock");
  const second = await tool("propose_create_project", { ...book, title: "River Valley", requestKey: "valley-book" });
  const accept = requestState => dialog(second.requestId, {
    requestState, inputResponses: { review: { action: "accept", content: { decision: "approve" } } },
  });
  const onlyUrl = await dialog(second.requestId, {}, { url: {} });
  check(onlyUrl.structuredContent?.reviewCardAvailable && onlyUrl.structuredContent.reviewUrl,
    "a URL-only client gets the card and review link without an unsupported form");
  const secondPrompt = await dialog(second.requestId, {}, {});
  check((await accept(prompt.requestState)).isError && await status(second.requestId) === "pending" &&
    (await accept(secondPrompt.requestState)).structuredContent?.status === "applied",
    "a native dialog can only apply the project it showed");
  await changePermissions(approvalReplies);
  const reopenedBook = await reopen(pending.requestId);
  check(reopenedBook.chatReview?.validUntil === pending.expiresAt && reopenedBook.chatReview.reviewRef.startsWith(deadline + "."),
    "typed approval uses the same deadline even after reopening and changing review method");
  check(reopenedBook.chatReview?.proposed.dueDate === book.dueDate &&
    (await submitChat(reopenedBook, { title: "Different book" })).isError &&
    !(await sql`select id from projects where title = ${book.title}`).length,
    "a pending project can be reopened and must match the title shown for approval");
  const another = await tool("propose_create_project", { ...book, requestKey: "garden-second", kind: "article" });
  check((await submitChat(another, { reviewRef: reopenedBook.chatReview.reviewRef })).isError &&
    (await submitChat(another, { decision: "decline" })).structuredContent.status === "declined",
    "same-title requests cannot share a review reference and declining creates nothing");
  const replies = await Promise.all([submitChat(reopenedBook), submitChat(reopenedBook)]);
  const applied = replies.find(reply => reply.structuredContent?.status === "applied")?.structuredContent;
  const records = await sql`select id, slug, created_by from projects where title = ${book.title}`;
  const [audit] = await sql`select data from activity_log where entity_id = ${pending.requestId} and action = 'applied'`;
  check(records.length === 1 && records[0].created_by === admin.id && records[0].id === applied?.resultId &&
    records[0].slug === applied?.project && audit?.data.source === "chat" && replies.some(reply => reply.isError),
    "concurrent chat approvals create one project as the OAuth owner and return its identifier");
  const taskArgs = { requestKey: "garden-proof", title: "Check proofs", project: applied.project, assigneeId: "layout" };
  const followUp = await tool("propose_create_task", taskArgs);
  check(followUp.chatReview && (await submitChat(reopenedBook, { requestId: followUp.requestId, title: taskArgs.title })).isError,
    "project approval cannot create follow-up tasks");
  const reviewTask = await reopen(followUp.requestId);
  await changePermissions(approvalButtons);
  check((await submitChat(reviewTask)).isError && await status(followUp.requestId) === "pending",
    "revoking chat approval preserves a pending task and blocks the old decision");
  await changePermissions(approvalReplies);
  const current = await reopen(followUp.requestId);
  check((await submitChat(reviewTask)).isError && !JSON.stringify(current).includes("mina@example.test"),
    "re-enabling chat approval requires a fresh review and keeps the assignee email private");
  const createdTask = (await submitChat(current)).structuredContent;
  const [savedTask] = await sql`select id, assigned_to from tasks where project_id = ${applied.resultId} and title = ${taskArgs.title}`;
  check(createdTask?.status === "applied" && savedTask?.id === createdTask.resultId && savedTask.assigned_to === "layout",
    "an independently approved task lands on the created project with the reviewed assignee");
  const staleTask = await tool("propose_create_task", { ...taskArgs, requestKey: "garden-revision", title: "Revise proofs" });
  await sql`update "user" set name = 'New reviewer' where id = 'layout'`;
  check((await submitChat(staleTask)).isError && await status(staleTask.requestId) === "failed" &&
    !(await sql`select id from tasks where project_id = ${applied.resultId} and title = 'Revise proofs'`).length,
    "a changed assignee blocks creation and reports failure instead of success");
  const costRequest = await tool("propose_add_budget_line", { requestKey: "garden-cost", project: applied.project,
    label: book.title, group: "book_publishing", unit: "flat", quantity: 1, unitPrice: 2, partnerUnitPrice: 3 });
  check(!costRequest.chatReview && (await submitChat(reopenedBook, { requestId: costRequest.requestId })).isError &&
    await status(costRequest.requestId) === "pending", "chat decisions cannot apply a budget line");
  console.log("\nApproval buttons for edits, costs and correspondence");

  const actionUri = tools.find(t => t.name === "propose_update_task")._meta.ui.resourceUri;
  const [actionResource] = (await call("resources/read", { uri: actionUri })).body.result.contents;
  const click = async (draft, label, result) => {
    const data = draft.structuredContent;
    const card = draft._meta?.sastraActionReview;
    check(card?.proof && data?.status === "pending" && !data.chatReview &&
      !JSON.stringify([draft.content, data]).includes(card.proof) &&
      tools.find(t => t.name === data.reviewTool)?._meta.ui.resourceUri === actionUri,
      label + " requires a private click and can be reopened");
    await exerciseCard(browser, call, actionResource.text, draft, label, result);
    return reopen(data.requestId);
  };
  const cost = await invoke(costRequest.reviewTool, { requestId: costRequest.requestId });
  const line = await click(cost, "Add budget line", "Budget line added.");
  const [amount] = await sql`select amount, partner_unit_price from budget_items where id = ${line.resultId}`;
  check(Number(amount.amount) === 2 && Number(amount.partner_unit_price) === 3, "approved budget preserves both rates");
  const taskId = createdTask.resultId;
  const edit = await invoke("propose_update_task", { requestKey: "update-proof", taskId, title: "Review proofs", priority: "high" });
  const assignment = await invoke("propose_assign_task", { requestKey: "assign-proof", taskId, assigneeId: admin.id });
  await click(edit, "Save changes", "Task updated.");
  check((await invoke("submit_assign_task_review", { requestId: assignment.structuredContent.requestId,
    decision: "approve", proof: assignment._meta.sastraActionReview.proof })).isError &&
    await status(assignment.structuredContent.requestId) === "failed", "a changed task blocks the older assignment card");
  await click(await invoke("propose_assign_task", { requestKey: "reassign-proof", taskId, assigneeId: admin.id }),
    "Assign task", "Task assigned.");
  await click(await invoke("propose_set_task_status", { requestKey: "status-proof", taskId, status: "review" }),
    "Change status", "Task status updated.");
  const [changed] = await sql`select assigned_to, status, title, priority from tasks where id = ${taskId}`;
  check(changed.title === "Review proofs" && changed.priority === "high" && changed.assigned_to === admin.id &&
    changed.status === "review", "task changes, assignment and status each apply without a browser session");
  await click(await invoke("propose_set_project_completion_date", { requestKey: "date-atlas", project: applied.project,
    completionDate: "2031-05-02" }), "Set proposed date", "Proposed date saved.");
  const [date] = await sql`select proposed_completion_date::text as value from projects where id = ${applied.resultId}`;
  check(date.value === "2031-05-02", "the project keeps the proposed completion date");
  const email = { requestKey: "atlas-letter", to: "atlas@example.test", subject: "Atlas proofs", body: "Please check the atlas." };
  await changePermissions(sastraOnly);
  const outgoing = await invoke("propose_draft_email", email);
  check(outgoing.structuredContent.status === "pending" && !outgoing._meta?.sastraActionReview,
    "Sastra-only review disables email approval in the assistant");
  await changePermissions(approvalButtons);
  const log = await click(await invoke("propose_log_correspondence", { requestKey: "log-atlas", project: applied.project,
    direction: "inbound", from: email.to, subject: email.subject, body: "We checked the proofs." }),
    "Log correspondence", "Correspondence logged.");
  const [thread] = await sql`select project_id, owner_user_id from email_threads where id = ${log.resultId}`;
  const sent = () => deliveries.filter(mail => mail.includes("RCPT TO:<atlas@example.test>"));
  check(thread.project_id === applied.resultId && thread.owner_user_id === admin.id && !sent().length,
    "logging correspondence creates a project record without sending");

  const message = await invoke(outgoing.structuredContent.reviewTool, { requestId: outgoing.structuredContent.requestId });
  const decision = { requestId: message.structuredContent.requestId, decision: "approve", proof: message._meta.sastraActionReview.proof };
  check(!(await submitChat(message.structuredContent, { reviewRef: decision.proof })).structuredContent &&
    (await invoke("submit_log_correspondence_review", decision)).isError && !sent().length,
    "neither a typed reply nor the record button can send a message");
  await click(message, "Send email", "Email sent.");
  check((await invoke("submit_draft_email_review", decision)).isError && sent().length === 1 &&
    sent()[0].includes(email.body) && sent()[0].includes(email.subject) && sent()[0].match(/RCPT TO:/g).length === 1,
    "one email click delivers the reviewed message once to the loopback mailbox");

  console.log("\nProject setup from a license, an MoU and a budget email");
  const project = applied.project;
  const setup = changes => invoke("propose_project_setup", { project, ...changes });
  const upload = { project, slot: "license", requestKey: "atlas-license", fileName: "Atlas-license.pdf", encoding: "base64",
    content: Buffer.from("%PDF-1.7\n% Local fixture\n%%EOF").toString("base64") };
  const uploadTool = "propose_agreement_file_content";
  await changePermissions("Agreements and finances", sastraOnly);
  check((await invoke("get_project_setup", { project })).isError && (await invoke(uploadTool, upload)).isError &&
    (await setup({ requestKey: "no-grant", agreement: { slot: "license", number: "A-42" } })).isError,
    "messaging, file and project grants cannot read or write the setup");
  await changePermissions("Agreements and finances");
  const readSetup = () => tool("get_project_setup", { project });
  const original = await readSetup();
  const staged = await invoke(uploadTool, upload);
  const fileRequestId = staged.structuredContent.requestId;
  const download = new URL("/api/assistant-connector/uploads/" + fileRequestId, page.url()).href;
  const response = await page.request.get(download);
  check(!original.rights && !(await readSetup()).rights && !staged.structuredContent.chatReview &&
    !staged.structuredContent.reviewCardAvailable && response.ok() && (await response.body()).toString("base64") === upload.content &&
    !JSON.stringify(staged).includes(upload.content), "previewing a PDF keeps it private and creates no rights record");
  await changePermissions(approvalButtons);
  const setupUri = tools.find(t => t.name === "propose_project_setup")._meta.ui.resourceUri;
  const [setupResource] = (await call("resources/read", { uri: setupUri })).body.result.contents;
  const stagedCard = await invoke("review_project_setup", { requestId: fileRequestId });
  const proofFor = draft => ({ requestId: draft.structuredContent.requestId, decision: "approve", proof: draft._meta.sastraActionReview.proof });
  check((await invoke("submit_file_review", proofFor(stagedCard))).isError &&
    (await submitChat(stagedCard.structuredContent, { reviewRef: proofFor(stagedCard).proof })).isError &&
    stagedCard._meta.sastraActionReview.preview.some(f => f.value.includes("Rights & MOUs → License")),
    "a setup requires its own approval with the correct file destination");
  await exerciseCard(browser, call, setupResource.text, stagedCard, "Apply setup", "Project setup saved.");
  const filed = await readSetup();
  const [link] = await sql`select target_type, target_id, label from file_attachments where file_id = ${fileRequestId}`;
  check(filed.rights.licenseStatus === "not_started" && !filed.rights.licenseSignedDate && !filed.rights.commercialGranted &&
    filed.documents.length === 1 && link.target_type === "rights_item" && link.target_id === filed.rights.id && link.label === "license" &&
    !(await sql`select id from file_attachments where file_id = ${fileRequestId} and target_type = 'project'`).length &&
    (await invoke(uploadTool, upload)).structuredContent.agreementFileId === fileRequestId,
    "filing creates a license slot exactly once without granting publishing rights or placing it in Files");
  const decline = await invoke(uploadTool, { ...upload, slot: "mou", requestKey: "decline-atlas", fileName: "Draft.pdf" });
  await exerciseCard(browser, call, setupResource.text, decline, "Decline", "Declined.");
  check(!(await sql`select id from files where id = ${decline.structuredContent.requestId}`).length &&
    (await readSetup()).documents.length === 1, "declining removes the staged document and preserves the license");
  const agreement = { slot: "license", number: "A-42", publisher: "Dewdrop Press", status: "in_progress",
    effectiveDate: "2030-02-01", completeByDate: "2031-05-31", termMonths: 36, formatPrint: true,
    contact: { name: "Sample Editor", email: "editor@example.test" }, territory: "Worldwide",
    copyrightNotice: "Copyright Dewdrop Press", notes: "Awaiting a second signature." };
  check((await setup({ requestKey: "unsigned-atlas", agreement: { ...agreement, status: "signed" } })).isError &&
    (await setup({ requestKey: "cross-line", budget: { currency: "USD", lines: [{ lineId: applied.resultId, unitPrice: 4 }] } })).isError &&
    (await setup({ requestKey: "invent-receipt", budget: { currency: "USD", expectedPayments: [
      { amount: 200, paid: true, fundingBasis: "mou", trigger: "on_signing" }] } })).isError,
    "setup refuses unsupported signature claims, foreign line IDs and receipt flags");
  const terms = { requestKey: "atlas-terms", source: "License A-42, clause 8 and budget email of March 3",
    details: { targetLanguage: "Welsh", dueDate: "2031-05-31" }, agreement,
    obligations: [{ label: "Report sales", text: "Provide annual sales totals.", kind: "analytics_report",
      cadence: "annual", firstDueDate: "2032-02-01", clauseRef: "8" }],
    budget: { currency: "USD", wordCount: 3000, partner: { name: "River Foundation", contact: { name: "Sample Partner", email: "partner@example.test" } },
      lines: [{ lineId: line.resultId, unitPrice: 8, partnerUnitPrice: 10 },
        { label: "Budgeted advance", unit: "flat", quantity: 1, unitPrice: 200, partnerUnitPrice: 200 },
        { category: "translation", unitPrice: 0.05, partnerUnitPrice: 0.08 }] },
    tasks: [{ title: "Confirm publisher signature", dueDate: "2030-03-01" }] };
  const proposal = await setup(terms);
  const shown = JSON.stringify(proposal._meta?.sastraActionReview?.preview);
  check(shown?.includes("Budgeted advance") && shown.includes("Dewdrop Press") && shown.includes("2032-02-01") &&
    shown.includes("150.00 internal") && shown.includes("240.00 for partner") && (await readSetup()).lines.length === 1,
    "one private review shows the terms, reminder and both calculated amounts before any write");
  await exerciseCard(browser, call, setupResource.text, proposal, "Apply setup", "Project setup saved.");
  const saved = await readSetup();
  check(saved.rights.licenseStatus === "in_progress" && !saved.rights.licenseSignedDate && saved.rights.licenseExpiresDate === "2033-02-01" &&
    !saved.rights.notes && !JSON.stringify(saved).includes("Awaiting a second signature.") &&
    (await sql`select notes from rights_items where id = ${saved.rights.id}`)[0].notes.includes("A-42") && saved.publisherNames[0].name === agreement.publisher && saved.contacts[0].email === agreement.contact.email &&
    saved.project.targetLanguage === "Welsh" && saved.budget.partnerName === "River Foundation" && saved.licenseFees.length === 0 &&
    saved.lines.length === 3 && saved.lines.some(l => l.id === line.resultId && Number(l.unitPrice) === 8) &&
    saved.tasks.some(t => t.title === "Report sales") && saved.tasks.some(t => t.title === "Confirm publisher signature") &&
    (await setup(terms)).structuredContent.status === "applied",
    "the review updates existing lines, creates reminders and keeps an estimated advance out of the payment ledger");
  const pendingSetup = await setup({ requestKey: "pending-change", details: { targetLanguage: "French" },
    agreement: { slot: "mou", publisher: "Do not save" } });
  await sql`update budget_items set amount = 9 where id = ${line.resultId}`;
  check((await invoke("submit_project_setup_review", proofFor(pendingSetup))).isError &&
    (await readSetup()).project.targetLanguage === "Welsh" && !(await sql`select id from rights_holders where name = 'Do not save'`).length,
    "stale approvals cannot write even part of a setup");
  const schedule = { project, requestKey: "atlas-mou", fileName: "River-MoU.pdf", fileBase64: upload.content, agreement: { slot: "mou", status: "signed", signedDate: "2030-03-02",
    signatureEvidence: "Both parties signed page 3.", publisher: "River Foundation" },
    budget: { currency: "USD", expectedPayments: [{ amount: 1200, trigger: "on_signing", fundingBasis: "mou", dueDate: "2030-03-04", paymentDueDate: "2030-04-04" }] } };
  const native = async (args, round = {}) => (await call("tools/call", { name: "propose_project_setup", arguments: args,
    _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientCapabilities": { elicitation: { form: {} } } }, ...round })).body.result;
  // A source URL can contain private mailbox identifiers. Preserve the full
  // financial edit and hide the path only in the source reference.
  const description = "USD 200 is budgeted for the advance. Payment is unconfirmed.";
  const ref = "Budget email https://mail.google.com/mail/u/?authuser=private%40example.test#all/abc";
  const partnerReview = await native({ project, requestKey: "review-partner-only", source: ref,
    budget: { currency: "USD", partner: { name: "River Foundation", contact: { name: "Sample Partner", email: "partner@example.test" } },
      workDescription: description } });
  const partnerPrompt = partnerReview.inputRequests.review.params;
  check(partnerPrompt.message.includes(book.title) && !partnerPrompt.message.includes("(" + project + ")") &&
    partnerPrompt.message.includes("partner@example.test") && partnerPrompt.message.includes(description) &&
    partnerPrompt.message.indexOf("Source · Budget email Gmail") > partnerPrompt.message.indexOf(description) &&
    !partnerPrompt.message.includes("https://") && !partnerPrompt.message.includes("Unset →") &&
    partnerPrompt.requestedSchema.properties.decision.oneOf[0].title === "Save funding details",
    "the funding dialog keeps the amount, payment uncertainty and contact without leaking the mailbox URL");
  const promptMou = await native(schedule);
  const accepted = await native(schedule, { requestState: promptMou.requestState,
    inputResponses: { review: { action: "accept", content: { decision: "approve" } } } });
  const funded = await readSetup();
  const mouText = promptMou.inputRequests.review.params.message;
  check(mouText.includes("1200.00") && mouText.includes("Rights & MOUs → MoU") &&
    mouText.includes(schedule.fileName) && mouText.includes("/settings/assistant-connector#request-") &&
    !mouText.includes("SHA-256") && accepted.structuredContent?.status === "applied" &&
    funded.rights.agreementType === "mou_plus_license" && funded.rights.mouStatus === "signed" &&
    funded.rights.licenseHolderId === saved.rights.licenseHolderId && funded.expectedPayments.length === 1 &&
    funded.documents.some(d => d.name === schedule.fileName && d.slot === "mou" && d.fileId === accepted.structuredContent.agreementFileId) &&
    funded.expectedPayments[0].paymentDueDate === "2030-04-04" && !funded.expectedPayments[0].paidAt && !(await sql`select id from funding_receipts where project_id = ${applied.resultId}`).length,
    "a native dialog layers a signed MoU and a promise without replacing the license or recording a receipt");
  const confirmedFee = await setup({ requestKey: "atlas-fee", agreement: { slot: "license", fee: {
    amount: 180, currency: "USD", dueDate: "2031-05-01", recurs: false } },
    royalties: { percentage: 5, dueMonth: 4, dueDay: 1, frequency: "annual", recipientEmail: "rights@example.test" } });
  await exerciseCard(browser, call, setupResource.text, confirmedFee, "Apply setup", "Project setup saved.");
  const fees = await readSetup();
  check(fees.licenseFees.length === 1 && !fees.licenseFees[0].paidAt && Number(fees.licenseFees[0].amount) === 180 &&
    fees.project.requiresRoyalties && fees.tasks.some(t => t.title.startsWith("Pay license fee")) &&
    fees.tasks.some(t => t.title.startsWith("Send annual royalty")), "confirmed payables and royalties create their own unpaid reminders");

  const shared = { requestKey: "shared-test-mou", project: cardProject.project,
    agreement: { slot: "mou", status: "signed", signedDate: "2031-06-01", signatureEvidence: "Both signed page 2.", publisher: "Hill Fund" },
    budget: { currency: "USD", partner: { name: "Hill Fund", contact: { name: "Quill Example", email: "hill@example.test" } },
      expectedPayments: [{ amount: 350, trigger: "on_signing", fundingBasis: "mou" },
        { amount: 650, trigger: "on_completion", fundingBasis: "mou" }] },
    sharedMou: { name: "Paired book fund", total: 1000, allocations: [{ project, amount: 600 }, { project: cardProject.project, amount: 400 }] } };
  check((await setup({ ...shared, sharedMou: { ...shared.sharedMou, total: 990 } })).isError,
    "shared allocations and installments must both reconcile before review");
  const sharedDraft = await setup(shared);
  await exerciseCard(browser, call, setupResource.text, sharedDraft, "Apply setup", "Project setup saved.");
  const firstLink = (await readSetup()).sharedFunding[0];
  const secondLink = (await tool("get_project_setup", { project: cardProject.project })).sharedFunding[0];
  check(firstLink.id === secondLink.id && Number(firstLink.allocation) === 600 && Number(secondLink.allocation) === 400 &&
    (await sql`select id from mou_payments where shared_mou_group_id = ${firstLink.id}`).length === 2 &&
    (await setup({ ...shared, requestKey: "repeat-shared-test" })).isError,
    "a shared MoU links both titles with one payment schedule and resists duplicate setup");

  console.log("\nGrouped operations and source documents");
  const work = async (change, key = change.type) => invoke("propose_work_change", { project, requestKey: "work-" + key, change });
  const finance = async change => invoke("propose_finance_change", { project, requestKey: "finance-" + change.type, change });
  const approvedWork = async change => click(await work(change), "Apply change", "Project work updated.");
  const approvedFinance = async change => click(await finance(change), "Apply change", "Project records updated.");
  const roles = (await tool("get_project_work", { project })).roles;
  await approvedWork({ type: "add_member", memberId: "layout", roleId: roles[0].id });
  await approvedWork({ type: "comment", taskId, body: "Check the margins." });
  const details = await tool("get_project_work", { project, taskId });
  check(details.comments[0].content === "Check the margins." &&
    (await tool("get_project_work", { project })).members.some(m => m.memberId === "layout") &&
    (await work({ type: "replace_dependencies", taskId, dependsOnIds: [taskId] })).isError &&
    (await invoke("propose_work_change", { project: cardProject.project, requestKey: "wrong-project", change: { type: "remove_task", taskId } })).isError,
    "reviewed membership and comments persist while cross-project deletions and cyclic dependencies are denied");
  const staleRemove = await work({ type: "remove_task", taskId });
  await sql`update tasks set title = 'Do not delete' where id = ${taskId}`;
  check((await invoke("submit_work_change_review", proofFor(staleRemove))).isError &&
    (await tool("get_project_work", { project, taskId })).task.title === "Do not delete",
    "a changed task invalidates a destructive approval");
  await approvedWork({ type: "recurring_task", title: "Weekly review", frequency: "weekly", anchorDate: "2031-07-01" });
  await approvedWork({ type: "project_status", status: "active" });
  check((await tool("get_project_work", { project })).recurring.some(r => r.title === "Weekly review"),
    "recurring work uses the normal project services without a browser session");
  const printRun = await approvedFinance({ type: "create_print_run", title: "First edition", kind: "first_print", quantityTarget: 500 });
  const feeChange = { type: "mark_paid", ledger: "license_fee", paymentId: fees.licenseFees[0].id, evidence: "Receipt 1" };
  await approvedFinance(feeChange);
  const receipt = { type: "record_receipt", receivedDate: "2030-01-01", currency: "USD", amount: 81, actualNetAmount: 79,
    source: "Direct contribution", evidence: "Receipt 2" };
  await approvedFinance(receipt);
  const recordsAfter = await tool("get_project_finance", { project });
  check(recordsAfter.runs.some(r => r.id === printRun.resultId) && (await readSetup()).licenseFees[0].paidAt &&
    recordsAfter.receipts.some(r => Number(r.net) === 79) && !(JSON.stringify(recordsAfter).includes("Direct contribution")) &&
    (await finance(receipt)).structuredContent.status === "applied" &&
    (await invoke("propose_finance_change", { project, change: receipt, requestKey: "duplicate-receipt" })).isError,
    "printing, a paid license fee and a confirmed receipt are separate, redacted and safe to retry");
  const copy = await click(await invoke("propose_copy_project", { project, requestKey: "copy-atlas", title: "New edition",
    status: "planning", copyBudget: true }), "Create copy", "Project created.");
  const copiedSetup = await tool("get_project_setup", { project: copy.project });
  check(!copiedSetup.rights && !copiedSetup.expectedPayments.length && !copiedSetup.tasks.length && copiedSetup.lines.length > 0,
    "a copy reuses estimates without duplicating rights, work or funding");
  const planInput = { currency: "USD", requestKey: "plan-podcast", plan: { title: "Weekly audio", kind: "podcast",
    unitCount: 2, unitTitles: ["Intro", "End"], budgetLines: [
      { label: "Translation", category: "translation", unit: "words", quantity: 100, unitPrice: 1, partnerUnitPrice: 2 }] } };
  const planned = await click(await invoke("propose_project_plan", planInput), "Create project", "Project created.");
  const plannedSetup = await tool("get_project_setup", { project: planned.project });
  check(plannedSetup.lines.some(l => Number(l.amount) === 100) &&
    (await invoke("propose_project_plan", { ...planInput, requestKey: "currency-mismatch", currency: "EUR" })).isError,
    "one approval creates a project with an estimated budget in workspace currency");
  await click(await invoke("propose_work_change", { project: planned.project, requestKey: "add-episodes",
    change: { type: "create_episodes", count: 2 } }), "Apply change", "Project work updated.");
  check((await tool("get_project_work", { project: planned.project })).chapters.length === 4, "the episodic workflow adds two more units");
  const wiki = async (change, key = change.type) => invoke("propose_wiki_change", { requestKey: "wiki-" + key, change });
  const approveWiki = async change => click(await wiki(change), "Apply change", "Workspace knowledge updated.");
  const subject = await approveWiki({ type: "create_subject", title: "Contracts" });
  const pageId = (await approveWiki({ type: "create_page", subjectId: subject.resultId, title: "How to file" })).resultId;
  const outdated = await wiki({ type: "publish_page", pageId }, "old");
  await approveWiki({ type: "append_to_draft", pageId, body: "Review the signature first." });
  check((await tool("get_wiki", { pageId })).text.includes("signature") &&
    (await invoke("submit_wiki_change_review", proofFor(outdated))).isError, "publication is tied to the exact reviewed wiki draft");
  await approveWiki({ type: "publish_page", pageId });
  check((await tool("get_wiki", { pageId })).publishedAt, "the reviewed page is published");
  await sql`update workspace_settings set org_name = 'Example', contact_email = 'billing@example.test',
    payment_instructions = 'Contact billing for details.' where id = 'workspace'`;
  const issued = await approvedFinance({ type: "invoice_costs", budgetItemIds: [line.resultId],
    recipientName: "Example Press", recipientEmail: "press@example.test", dueDate: "2031-02-01" });
  check(issued.resultId && (await tool("get_project_finance", { project })).invoices.some(i => i.id === issued.resultId),
    "issuing a reviewed cost invoice produces an invoice record without sending email");
  const invoiceEmails = () => deliveries.filter(mail => mail.includes("RCPT TO:<press@example.test>"));
  const sendInput = { project, invoiceId: issued.resultId, recipientEmail: "press@example.test",
    subject: "Invoice for review", body: "Please see the attached invoice.", requestKey: "send-cost-invoice" };
  const unsent = await invoke("propose_send_invoice", sendInput);
  check(!invoiceEmails().length, "preparing an invoice email does not send it");
  await click(unsent, "Send invoice", "Invoice sent.");
  check((await tool("propose_send_invoice", sendInput)).status === "applied" &&
    invoiceEmails().length === 1 && invoiceEmails()[0].includes("application/pdf"),
    "only a separate review delivers the invoice PDF, exactly once");
  const partner = await approvedFinance({ type: "save_partner", name: "Orchard House" });
  await approvedFinance({ type: "add_partner_contact", partnerId: partner.resultId, firstName: "Fern", email: "fern@example.test" });
  check((await tool("find_contacts", { query: "fern@example.test" })).partners.some(p => p.partnerId === partner.resultId),
    "the approved partner contact is searchable by email");
  const pledge = { type: "create_sponsorship", title: "School library", recipientName: "Orchard House", currency: "USD",
    lines: [{ project, description: "School library books", quantity: 50, unitPrice: 2 }] };
  await sql`update workspace_settings set enabled_modules = array_append(enabled_modules, 'sponsorships') where id = 'workspace'`;
  const sponsored = await approvedFinance(pledge);
  check((await tool("get_project_finance", { project })).sponsorship.some(s => s.id === sponsored.resultId),
    "the approved sponsorship appears against the right book");
  const series = await approvedFinance({ type: "create_book_series", name: "Garden Guides" });
  await approvedFinance({ type: "series_goal", seriesId: series.resultId, estimatedCost: 850, goal: 800, scope: "Printing", currency: "USD" });
  check((await tool("get_project_finance", { project })).series.some(s => s.id === series.resultId && Number(s.goal) === 800),
    "a series goal is visible without disclosing any donor records");
  const term = await approveWiki({ type: "add_term", term: "Imprint" });
  await approveWiki({ type: "replace_aliases", termId: term.resultId, aliases: ["Label"] });
  check((await tool("get_wiki", {})).terms.some(t => t.id === term.resultId && t.aliases.includes("Label")), "reviewed dictionary aliases persist");
  await approvedWork({ type: "schedule_project", startDate: "2028-01-01", estimatedDurationMonths: 9 });
  check((await tool("get_project_work", { project })).schedule.estimatedDurationMonths === 9, "project scheduling saves the reviewed estimate");
  const emailData = await tool("search_correspondence", { project, threadId: log.resultId });
  check(emailData.messages[0].text.includes("checked the proofs"), "the agent can read a captured thread");
  const changeThread = await invoke("propose_communication_change", { requestKey: "file-thread", change: {
    type: "thread_status", threadId: log.resultId, status: "done" } });
  await click(changeThread, "Save change", "Conversation updated.");
  const bytes = Buffer.from("Use the new grant terms.");
  objects.set("/workspace/mail-terms", bytes);
  const [source] = await sql`insert into files (r2_key, original_name, mime_type, size_bytes, status)
    values ('mail-terms','Grant.txt','text/plain',${bytes.length},'ready') returning id`;
  await sql`insert into file_attachments (file_id,target_type,target_id) values (${source.id},'email_message',${emailData.messages[0].id})`;
  const reread = await tool("search_correspondence", { threadId: log.resultId });
  const originalText = await tool("read_document", { source: "email", fileId: reread.attachments[0].fileId });
  const emailProposal = await setup({ requestKey: "grant-source", emailAttachmentId: source.id, agreement: { slot: "mou" } });
  await exerciseCard(browser, call, setupResource.text, emailProposal, "Apply setup", "Project setup saved.");
  const filedTerms = (await readSetup()).documents.find(d => d.name === "Grant.txt");
  check(reread.threads[0].status === "done" && originalText.text === bytes.toString() && filedTerms.fileId !== source.id &&
    (await tool("read_document", { source: "agreement", fileId: filedTerms.fileId })).text === originalText.text,
    "the original email attachment is copied to the agreement only after review");
  await changePermissions("Messages and email");
  check((await invoke("search_correspondence", { threadId: log.resultId })).isError &&
    (await invoke("read_document", { source: "email", fileId: source.id })).isError &&
    (await setup({ requestKey: "revoked-source", emailAttachmentId: source.id, agreement: { slot: "license" } })).isError,
    "revoking messaging blocks correspondence reads and attachment copies even with all other groups");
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

  // Loopback-only SMTP sink. Capture the envelope and message without delivery.
  const deliveries = [];
  const smtp = net.createServer(socket => {
    const lines = [];
    let reading = false;
    socket.write("220 localhost\r\n");
    createInterface({ input: socket }).on("line", line => {
      if (reading && line !== ".") return void lines.push(line);
      if (reading) {
        deliveries.push(lines.join("\n"));
        reading = false;
      } else if (line === "DATA") {
        reading = true;
        return void socket.write("354 Continue\r\n");
      } else if (line.startsWith("RCPT TO:")) lines.push(line);
      else if (line === "QUIT") return void socket.end("221 Bye\r\n");
      socket.write("250 OK\r\n");
    });
  });
  await new Promise(resolve => smtp.listen(0, "127.0.0.1", resolve));

  const cleanup = async () => {
    await sql?.end({ timeout: 5 }).catch(() => {});
    await stopServer(server);
    storage.close();
    smtp.close();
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
      CORRESPONDENCE_ADDRESS: "office@example.test",
      SMTP_HOST: "127.0.0.1", SMTP_PORT: String(smtp.address().port),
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
    const mcp = async (token, body) => {
      const send = () => api("/api/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...(body.params?._meta?.["io.modelcontextprotocol/protocolVersion"] ? {
            "MCP-Protocol-Version": body.params._meta["io.modelcontextprotocol/protocolVersion"],
            "Mcp-Method": body.method, "Mcp-Name": body.params.name,
          } : {}),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      });
      // The full review suite can exceed one connection's one-minute allowance.
      const response = await send();
      const seconds = Number(response.headers.get("retry-after"));
      if (response.status !== 429 || !(seconds > 0 && seconds <= 60)) return response;
      await response.body?.cancel();
      await new Promise(resolve => setTimeout(resolve, seconds * 1000));
      return send();
    };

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

    // Leave room for the review click and status checks in the server's
    // 120-call window. A Retry-After during a click can outlast the card UI.
    let windowStart = 0;
    let callsInWindow = 0;
    const call = async (method, params) => {
      if (callsInWindow >= 110 && params?.name?.startsWith("propose_")) {
        const remaining = windowStart + 60_000 - Date.now();
        if (remaining > 0) await new Promise(resolve => setTimeout(resolve, remaining));
        callsInWindow = 0;
      }
      const response = await mcp(tokens.access_token, { jsonrpc: "2.0", id: 7, method, params });
      if (++callsInWindow === 1) windowStart = Date.now();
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
      await verifyReviews({ baseUrl, email, password, sql, admin, project, call, tool, tools, objects, deliveries });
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
