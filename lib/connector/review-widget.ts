import "server-only";

import type { McpServer } from "@modelcontextprotocol/server";

export const reviewUri = {
  direct_message: "ui://sastra/direct-review-v1.html",
  channel_message: "ui://sastra/channel-review-v1.html",
  project_file: "ui://sastra/file-review-v1.html",
};
const mimeType = "text/html;profile=mcp-app";

export function registerReviewResource(server: McpServer) {
  const ui = { prefersBorder: true, csp: { connectDomains: [], resourceDomains: [] } };
  // Preserve the existing channel URI for clients with cached descriptors.
  for (const [operation, uri] of Object.entries(reviewUri)) {
    server.registerResource("Sastra review " + operation, uri, { mimeType, _meta: { ui } }, async () => ({
      contents: [{ uri, mimeType, text: html, _meta: {
        ui, "openai/widgetPrefersBorder": true, "openai/widgetCSP": { connect_domains: [], resource_domains: [] },
      } }],
    }));
  }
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
dl{margin:14px 0 0}
dt{float:left;clear:left;color:var(--muted);font-size:13px}
dd{margin:0 0 7px 104px;white-space:pre-wrap;unicode-bidi:plaintext}
dt.message{float:none;margin:14px 0 5px}
dt.message+dd{margin:0;padding:12px;border:1px solid var(--line);background:var(--paper);border-radius:10px}
p{margin:12px 0 0;color:var(--muted);font-size:13px}
footer:not([hidden]){display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;margin-top:14px}
button{font:inherit;font-weight:600;min-height:42px;padding:8px 14px;border-radius:10px;cursor:pointer;background:transparent;color:inherit;border:1px solid var(--line)}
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
  const expired = "This card has expired. Ask to reopen this request or use the Sastra review link.";
  let card, direct = false, upload = false, busy = false, ready = false, timer;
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
    direct = data.reviewType === "direct_message";
    upload = data.reviewType === "project_file";
    document.querySelector("h1").textContent = direct ? "Review private message" : upload ? "Review project file" : "Review channel post";
    if (direct) document.querySelector("#send").dataset.agentConfirm = "Send private message";
    if (upload) {
      const send = document.querySelector("#send");
      send.textContent = "Approve and attach";
      send.dataset.agentConfirm = "Attach project file";
    }
    if (data.status !== "pending") return finish("Request status · " + data.status);
    if (!data.reviewCardAvailable) return finish(direct ?
      "Review in Sastra or enable “Review private messages in your assistant” for this connection." :
      "Review in Sastra. To use cards here, enable review in your assistant for this connection.");
    const draft = direct ? meta?.sastraDirectReview : upload ? meta?.sastraFileReview : meta?.sastraChannelReview;
    if (!draft || draft.requestId !== data.requestId || !draft.proof || !draft.preview?.length) return;
    card = draft;
    for (const field of card.preview) {
      const label = document.createElement("dt");
      const value = document.createElement("dd");
      if (field.label === "Message") label.className = "message";
      label.textContent = field.label;
      value.textContent = field.value;
      document.querySelector("dl").append(label, value);
    }
    if (Date.now() >= card.until) return finish(expired);
    timer = setTimeout(() => finish(expired), card.until - Date.now());
    status.textContent = direct ?
      "Only you and this teammate can see the private message. Use the Sastra review link to inspect any attachment." :
      upload ? "Use the Sastra review link to inspect the file. Attaching it won’t send a message." :
      "Everyone in the channel can read this post. It will be sent under your name.";
    footer.hidden = false;
  }
  function result(response) {
    const data = response?.structuredContent ?? response;
    if (response?.isError || data?.requestId !== card.requestId) return finish(fallback);
    finish(data.status === "applied" ? (direct ? "Private message sent." : upload ? "File attached to the project." : "Posted to the channel.") :
      data.status === "declined" ? "Declined. Nothing was sent." : fallback);
  }
  async function decide(event, decision) {
    if (!event.isTrusted || busy || !card || footer.hidden) return;
    if (Date.now() >= card.until) return finish(expired);
    busy = true;
    buttons.forEach(button => button.disabled = true);
    status.textContent = decision === "approve" ? (upload ? "Attaching…" : "Sending…") : "Declining…";
    clearTimeout(timer);
    timer = setTimeout(() => finish(fallback), 30000);
    const args = {requestId:card.requestId, decision, proof:card.proof};
    const name = direct ? "submit_direct_review" : upload ? "submit_file_review" : "submit_channel_review";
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
