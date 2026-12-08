import "server-only";

import {
  oauthProviderAuthServerMetadata,
  oauthProviderOpenIdConfigMetadata,
} from "@better-auth/oauth-provider";

import { auth } from "@/lib/auth/auth";
import { getConnectorSettings } from "./settings";

/**
 * OAuth discovery documents for the assistant connector.
 *
 * Assistants look for these at fixed `/.well-known/` paths on the app's origin,
 * outside `/api/auth`, so each needs its own route. They are public metadata:
 * endpoint URLs and supported features, never data. While the module is off
 * they answer 404 like the rest of the connector.
 */
type Handler = (request: Request) => Promise<Response> | Response;

function whenEnabled(handler: Handler): Handler {
  return async (request) => {
    const settings = await getConnectorSettings();
    if (!settings.enabled) return new Response("Not found", { status: 404 });
    return handler(request);
  };
}

const PUBLIC_METADATA = { "Access-Control-Allow-Origin": "*" };

/** RFC 8414 authorization server metadata. */
export const authorizationServerMetadata = whenEnabled(
  oauthProviderAuthServerMetadata(auth, { headers: PUBLIC_METADATA })
);

/** OpenID Connect discovery, for assistants that look there first. */
export const openIdConfiguration = whenEnabled(
  oauthProviderOpenIdConfigMetadata(auth, { headers: PUBLIC_METADATA })
);

/** RFC 9728 protected resource metadata, served by the MCP auth plugin. */
export const protectedResourceMetadata = whenEnabled((request) => auth.handler(request));
