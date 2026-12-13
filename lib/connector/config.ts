/**
 * Pure configuration for the assistant connector: an MCP endpoint that
 * lets an approved external AI assistant look up project status and
 * project-linked payments and request permitted actions. No server-only imports, so the auth config, routes,
 * and tests can all share it.
 */

import { ROLE_RANK, asTeamRole, type TeamRole } from "@/lib/auth/policy";

export const CONNECTOR_MODULE = "assistant-connector" as const;

/** Path of the MCP endpoint under the app origin. */
export const CONNECTOR_PATH = "/api/mcp";

export const CONNECTOR_LOGIN_PAGE = "/login";
export const CONNECTOR_CONSENT_PAGE = "/connect";

/**
 * The connector returns payment amounts, which are manager-only inside the
 * app. The same floor applies to approving an assistant and to every request.
 */
export const CONNECTOR_MIN_ROLE: TeamRole = "manager";

export function canUseConnector(
  user: { role?: string | null; isActive?: boolean | null } | null | undefined
): boolean {
  if (!user || user.isActive === false) return false;
  const role = asTeamRole(user.role);
  return role !== null && ROLE_RANK[role] >= ROLE_RANK[CONNECTOR_MIN_ROLE];
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * The connector's public URL, which is also the audience every access token is
 * bound to. Null when the deployment URL cannot be a valid MCP resource: the
 * authorization spec requires HTTPS, with plain HTTP allowed only on loopback
 * for local development.
 */
export function connectorResourceUrl(
  env: Record<string, string | undefined> = process.env
): string | null {
  const base = env.BETTER_AUTH_URL?.trim();
  if (!base) return null;
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  const secure =
    url.protocol === "https:" ||
    (url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname));
  if (!secure) return null;
  return `${url.origin}${CONNECTOR_PATH}`;
}

/** Lower-cased hostname from an admin's input, or null when it is not one. */
export function normalizeConnectorHost(input: string): string | null {
  const raw = input.trim().toLowerCase();
  if (!raw || raw.length > 253) return null;
  let host = raw;
  if (/^[a-z][a-z0-9+.-]*:\/\//.test(raw)) {
    try {
      host = new URL(raw).hostname;
    } catch {
      return null;
    }
  } else {
    host = raw.replace(/\/.*$/, "").replace(/:\d+$/, "");
  }
  if (LOOPBACK_HOSTS.has(host)) return host;
  // Letters, digits, and hyphens in dot-separated labels, with a top-level name.
  return /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(
    host
  )
    ? host
    : null;
}

/**
 * Where an assistant's sign-in answer is sent. Tokens follow this address, so
 * its host is the one an admin must have allowed. A private-use scheme has no
 * host and can never be allowed.
 */
export function redirectHost(redirectUri: string | null | undefined): string | null {
  if (!redirectUri) return null;
  try {
    const url = new URL(redirectUri);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

/** Exact host match only: allowing `example.com` does not allow its subdomains. */
export function isConnectorHostAllowed(
  redirectUri: string | null | undefined,
  allowedHosts: readonly string[]
): boolean {
  const host = redirectHost(redirectUri);
  return host !== null && allowedHosts.includes(host);
}
