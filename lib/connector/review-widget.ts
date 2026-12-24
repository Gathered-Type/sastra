import "server-only";

import type { McpServer } from "@modelcontextprotocol/server";

import { cardTypes, type CardType } from "./review-proof";

const resources = {
  project_setup: "ui://sastra/project-setup-review-v1.html",
  action: "ui://sastra/action-review-v2.html",
  create_project: "ui://sastra/new-project-review-v1.html",
  create_task: "ui://sastra/new-task-review-v1.html",
  direct_message: "ui://sastra/direct-review-v1.html",
  channel_message: "ui://sastra/channel-review-v1.html",
  project_file: "ui://sastra/file-review-v1.html",
};
export function reviewUri(operation: CardType) {
  return operation in resources ? resources[operation as keyof typeof resources] : resources.action;
}
const mimeType = "text/html;profile=mcp-app";

export function registerReviewResource(server: McpServer) {
  const ui = { prefersBorder: true, csp: { connectDomains: [], resourceDomains: [] } };
  // Preserve the existing channel URI for clients with cached descriptors.
  for (const [operation, uri] of Object.entries(resources)) {
    server.registerResource("Sastra review " + operation, uri, { mimeType, _meta: { ui } }, async () => ({
      contents: [{ uri, mimeType, text: html, _meta: {
        ui, "openai/widgetPrefersBorder": true, "openai/widgetCSP": { connect_domains: [], resource_domains: [] },
      } }],
    }));
  }
}

const labels = {
  wiki_change: { heading: "Review wiki or dictionary change", action: "Apply change", pending: "Saving…", done: "Workspace knowledge updated.",
    detail: "Dictionary edits and published pages are shared with the workspace. Draft edits remain unpublished." },
  project_plan: { heading: "Review project plan", action: "Create project", pending: "Creating…", done: "Project created.",
    detail: "Creates the project, standard workflow and estimated costs. No invoice, funding or agreement will be recorded." },
  work_change: { heading: "Review project work", action: "Apply change", pending: "Saving…", done: "Project work updated.",
    detail: "Check the action and affected people. Changes may notify teammates." },
  finance_change: { heading: "Review project records", action: "Apply change", pending: "Saving…", done: "Project records updated.",
    detail: "Check the amounts and record type. No money or email will be sent." },
  communication_change: { heading: "Review conversation", action: "Save change", pending: "Saving…", done: "Conversation updated.",
    detail: "Changes are visible to others with access to this conversation." },
  send_invoice: { heading: "Review invoice delivery", action: "Send invoice", pending: "Sending…", done: "Invoice sent.",
    detail: "Send the invoice PDF and email immediately.", confirm: "Send invoice" },
  copy_project: { heading: "Review new project", action: "Create copy", pending: "Creating…", done: "Project created.",
    detail: "This creates a separate project with the structure shown above." },
  project_setup: {
    heading: "Review project setup", action: "Apply setup", pending: "Saving…", done: "Project setup saved.",
    detail: "Review every change above. Use the Sastra link to inspect a file. No email, invoice or payment will be sent."
  },
  update_task: {
    heading: "Review task changes", action: "Save changes", pending: "Saving…", done: "Task updated.",
    detail: "Changing a due date may notify the assignee."
  },
  assign_task: {
    heading: "Review assignment", action: "Assign task", pending: "Assigning…", done: "Task assigned.",
    detail: "Sastra will notify the new assignee."
  },
  set_task_status: {
    heading: "Review task status", action: "Change status", pending: "Saving…", done: "Task status updated.",
    detail: "This can update timers or start the next stage of work."
  },
  set_project_completion_date: {
    heading: "Review proposed completion", action: "Set proposed date", pending: "Saving…", done: "Proposed date saved.",
    detail: "This changes the date used in the funding proposal. Signed deadlines stay in effect."
  },
  add_budget_line: {
    heading: "Review budget line", action: "Add budget line", pending: "Adding…", done: "Budget line added.",
    detail: "Check both amounts. This adds a cost to the budget. No payment will be made."
  },
  log_correspondence: {
    heading: "Review correspondence record", action: "Log correspondence", pending: "Saving…", done: "Correspondence logged.",
    detail: "This saves a past exchange in Sastra. No email will be sent."
  },
  draft_email: {
    heading: "Review outgoing email", action: "Send email", pending: "Sending…", done: "Email sent.",
    detail: "This sends the email immediately from the shared mailbox.", confirm: "Send email"
  },
  create_project: {
    heading: "Review new project", action: "Create project", pending: "Creating…", done: "Project created.",
    detail: "This creates a project in Sastra. Tasks, agreements and payments need separate steps."
  },
  create_task: {
    heading: "Review new task", action: "Create task", pending: "Creating…", done: "Task created.",
    detail: "If you assign this task to a teammate, Sastra will notify them."
  },
  direct_message: {
    heading: "Review private message", action: "Approve and send", pending: "Sending…", done: "Private message sent.",
    detail: "Only you and this teammate can see the private message. Use the Sastra review link to inspect any attachment.", confirm: "Send private message"
  },
  project_file: {
    heading: "Review project file", action: "Approve and attach", pending: "Attaching…", done: "File attached to the project.",
    detail: "Use the Sastra review link to inspect the file. Attaching it won’t send a message.", confirm: "Attach project file"
  },
  channel_message: {
    heading: "Review channel post", action: "Approve and send", pending: "Sending…", done: "Posted to the channel.",
    detail: "Everyone in the channel can read this post. It will be sent under your name.", confirm: "Send channel post"
  }
} satisfies Record<CardType, {
  heading: string; action: string; pending: string; done: string; detail: string; confirm?: string;
}>;

export function reviewLabels(operation: CardType) {
  const { metadata, tool } = cardTypes[operation];
  return { ...labels[operation], metadata, tool };
}

// A static, sandboxed MCP App. All workspace data goes through textContent.
// No cookies, network requests, persistent storage or model-supplied HTML.
const html = String.raw`<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Review request</title>
<style>
:root{color-scheme:light dark;--ink:#211f1c;--muted:#69645e;--line:#dedad4;--paper:#f8f7f4;--accent:#913714}
@media(prefers-color-scheme:dark){:root{--ink:#fcfaf6;--muted:#c1bab3;--line:#504c46;--paper:#2d2a27;--accent:#ffac81}}
body{margin:0;color:var(--ink);font:14px/1.5 system-ui,sans-serif}
main{padding:18px;overflow-wrap:anywhere}
header{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap}
strong{font:bold 21px Georgia,serif;color:var(--accent)}
h1{font-size:16px;margin:0}
dl{display:grid;grid-template-columns:minmax(0,32%) minmax(0,1fr);gap:7px 12px;margin:14px 0 0}
dt{color:var(--muted);font-size:13px}
dd{margin:0;white-space:pre-wrap;unicode-bidi:plaintext}
dt.message{grid-column:1/-1;margin-top:7px}
dt.message+dd{grid-column:1/-1;padding:12px;border:1px solid var(--line);background:var(--paper);border-radius:10px}
p{margin:12px 0 0;color:var(--muted);font-size:13px}
footer:not([hidden]){display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;margin-top:14px}
button{font:inherit;font-weight:600;min-height:44px;padding:8px 14px;border-radius:10px;cursor:pointer;background:transparent;color:inherit;border:1px solid var(--line)}
#send{background:#9b3812;color:white;border-color:transparent}
button:disabled{opacity:.6;cursor:wait}
button:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
</style></head>
<body><main>
<header><strong>Sastra</strong><h1>Review request</h1></header>
<dl></dl>
<p role="status">Waiting for the request. If it doesn’t appear, use the Sastra review link.</p>
<footer hidden>
<button id="decline">Decline</button>
<button id="send" data-agent-confirm="Send channel post">Approve and send</button>
</footer>
</main>
<script>
(() => {
  const status = document.querySelector("p");
  const footer = document.querySelector("footer");
  const buttons = document.querySelectorAll("button");
  const fallback = "Check the request in Sastra before trying again.";
  const expired = "This approval has expired. Ask your assistant to check the request status before trying again.";
  const types = ${JSON.stringify(Object.fromEntries((Object.keys(cardTypes) as CardType[]).map(key => [key, reviewLabels(key)])))};
  let card, type, busy = false, ready = false, timer;
  function post(message) {
    if (window.parent !== window) window.parent.postMessage({ jsonrpc: "2.0", ...message }, "*");
  }
  function size() {
    if (ready) post({method:"ui/notifications/size-changed", params:{height:document.body.offsetHeight}});
  }
  function finish(message) {
    clearTimeout(timer);
    footer.hidden = true;
    status.textContent = message;
  }
  function render(data, meta) {
    if (card || !data?.requestId) return;
    if (!Object.hasOwn(types, data.reviewType)) return finish("Request status · " + data.status);
    type = types[data.reviewType];
    document.querySelector("h1").textContent = type.heading;
    const send = document.querySelector("#send");
    send.textContent = type.action;
    send.dataset.agentConfirm = type.confirm ?? type.action;
    if (data.status !== "pending") return finish("Request status · " + data.status);
    if (!data.reviewCardAvailable) return finish(data.chatReviewAvailable ?
      "You can reply to your assistant or use the Sastra review link." :
      "Review in Sastra. To use buttons here, enable review in your assistant for this connection.");
    const draft = meta?.[type.metadata];
    if (!draft || draft.requestId !== data.requestId || !draft.proof || !draft.preview?.length) return;
    card = draft;
    for (const field of card.preview) {
      const label = document.createElement("dt");
      const value = document.createElement("dd");
      if (field.label === "Message" || field.value.includes("\n")) label.className = "message";
      label.textContent = field.label;
      value.textContent = field.value;
      document.querySelector("dl").append(label, value);
    }
    if (Date.now() >= card.until) return finish(expired);
    timer = setTimeout(() => finish(expired), card.until - Date.now());
    status.textContent = type.detail;
    footer.hidden = false;
  }
  function result(response) {
    const data = response?.structuredContent ?? response;
    if (response?.isError || data?.requestId !== card.requestId) return finish(fallback);
    finish(data.status === "applied" ? type.done :
      data.status === "declined" ? (type.confirm ? "Declined. Nothing was sent." : "Declined. No changes were made.") : fallback);
  }
  async function decide(event, decision) {
    if (!event.isTrusted || busy || !card || footer.hidden) return;
    if (Date.now() >= card.until) return finish(expired);
    busy = true;
    buttons.forEach(button => button.disabled = true);
    status.textContent = decision === "approve" ? type.pending : "Declining…";
    clearTimeout(timer);
    timer = setTimeout(() => finish(fallback), 30000);
    const args = {requestId:card.requestId, decision, proof:card.proof};
    const name = type.tool;
    if (ready) {
      post({id:2, method:"tools/call", params:{name, arguments:args}});
    } else if (window.openai?.callTool) {
      try { result(await window.openai.callTool(name, args)); }
      catch { finish(fallback); }
    } else finish(fallback);
  }
  document.querySelector("#send").onclick = event => decide(event, "approve");
  document.querySelector("#decline").onclick = event => decide(event, "decline");
  window.addEventListener("message", event => {
    const msg = event.data;
    if (window.parent === window || event.source !== window.parent || msg?.jsonrpc !== "2.0") return;
    if (msg.id === 1 && msg.result && !ready) {
      ready = true;
      post({method:"ui/notifications/initialized", params:{}});
      size();
    } else if (ready && msg.method === "ui/notifications/tool-result") {
      render(msg.params?.structuredContent, msg.params?._meta);
    } else if (busy && msg.id === 2 && !msg.method) result(msg.result);
  });
  function legacy() {
    const meta = window.openai?.toolResponseMetadata;
    render(window.openai?.toolOutput, meta?.mcp_tool_result?._meta ?? meta?.call_tool_result?._meta ?? meta);
  }
  window.addEventListener("openai:set_globals", legacy);
  legacy();
  new ResizeObserver(size).observe(document.body);
  post({id:1, method:"ui/initialize", params:{appInfo:{name:"Sastra", version:"1.0.0"},
    appCapabilities:{}, protocolVersion:"2026-01-26"}});
})();
</script></body></html>`;
