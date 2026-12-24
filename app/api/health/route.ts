import { existsSync } from "node:fs";

// Liveness probe for container healthchecks (Coolify/Docker). Public + no DB hit
// so it reflects "the web server is up", not transient DB blips. Returns 200 "OK".
// While scripts/serve.sh drains a stopping container it returns 503, which tells a
// proxy to send visitors to the new version. Requests are still answered until then.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DRAINING = "/tmp/sastra-draining";

export function GET() {
  const draining = existsSync(DRAINING);
  return new Response(draining ? "Stopping" : "OK", {
    status: draining ? 503 : 200,
    headers: { "content-type": "text/plain", "cache-control": "no-store" },
  });
}
