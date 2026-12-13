import { requireMcpAuth } from "@better-auth/mcp";

import { auth } from "@/lib/auth/auth";
import { checkConnectorAccess } from "@/lib/connector/access";
import { connectorResourceUrl } from "@/lib/connector/config";
import { createRateLimiter } from "@/lib/connector/rate-limit";
import { connectorHandler, type ConnectorRequestContext } from "@/lib/connector/server";
import { getConnectorSettings } from "@/lib/connector/settings";
import { logger } from "@/lib/logger";
import { hasTrustedRequestOrigin } from "@/lib/security/request-origin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Generous for one person's assistant, small enough to stop a runaway loop. */
const allowRequest = createRateLimiter({ windowMs: 60_000, max: 120 });

function rpcError(status: number, message: string, headers?: HeadersInit) {
  return Response.json(
    { jsonrpc: "2.0", error: { code: -32000, message }, id: null },
    { status, headers }
  );
}

/**
 * Verifies the bearer token (signature, issuer, expiry, and that it was issued
 * for this endpoint), then applies Sastra's own checks before any tool runs.
 */
const resource = connectorResourceUrl();
const protectedHandler = resource && requireMcpAuth(
  auth,
  async (request, claims) => {
    const userId = typeof claims.sub === "string" ? claims.sub : "";
    const clientId = typeof claims.azp === "string" ? claims.azp : "";
    // A token without a teammate behind it is never valid here.
    if (!userId || !clientId) return rpcError(403, "This token cannot use the connector.");

    const access = await checkConnectorAccess({ userId, clientId });
    if (!access.ok) {
      logger.warn("Assistant connector access refused", {
        reason: access.reason,
        userId,
        clientId,
      });
      // Not an OAuth challenge: signing in again cannot fix these.
      return rpcError(
        403,
        access.reason === "disconnected"
          ? "This assistant was disconnected. Connect it again from the assistant."
          : "Your account cannot use the connector. Ask a workspace admin."
      );
    }

    const limit = allowRequest(`${userId}:${clientId}`);
    if (!limit.allowed) {
      return rpcError(429, "Too many requests. Wait a moment and try again.", {
        "Retry-After": String(limit.retryAfterSeconds),
      });
    }

    const settings = await getConnectorSettings();
    const context: ConnectorRequestContext = {
      userId,
      clientId,
      consentId: access.consentId,
      connectedAt: access.connectedAt,
      permissions: access.permissions,
      revision: access.revision,
      timezone: settings.timezone,
      sponsorshipsEnabled: settings.sponsorshipsEnabled,
    };
    return connectorHandler(context.permissions).fetch(request, {
      authInfo: {
        // Tools never need the token itself, so it is not passed on.
        token: "",
        clientId,
        scopes: typeof claims.scope === "string" ? claims.scope.split(" ") : [],
        expiresAt: typeof claims.exp === "number" ? claims.exp : undefined,
        extra: { connector: context },
      },
    });
  },
  { resource }
);

async function handle(request: Request): Promise<Response> {
  const settings = await getConnectorSettings();
  // While the module is off, the endpoint does not exist.
  if (!settings.enabled || !protectedHandler) return new Response("Not found", { status: 404 });

  // Assistants call from their servers and send no Origin. A browser page on
  // another site must never be able to drive this endpoint.
  if (!hasTrustedRequestOrigin(request)) {
    return rpcError(403, "Requests from this origin are not allowed.");
  }

  const response = await protectedHandler(request);
  // Answers hold project and payment data. Nothing may cache them.
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export const POST = handle;
// The connector is stateless, so there is no stream to open or session to end.
// Routing these through the same checks still gives an unauthenticated client
// the sign-in challenge it needs to discover the authorization server.
export const GET = handle;
export const DELETE = handle;
