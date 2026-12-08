/**
 * Standard OAuth authorization parameters. Only these are carried forward, so
 * a restarted request is validated from the beginning like any other.
 */
const AUTHORIZATION_PARAMETERS = [
  "response_type",
  "client_id",
  "redirect_uri",
  "scope",
  "state",
  "code_challenge",
  "code_challenge_method",
  "resource",
  "nonce",
] as const;

/**
 * When the login page was opened by an assistant's connection request, returns
 * the path that restarts that request once the teammate is signed in.
 * Otherwise null. The result is always a path on this app.
 */
export function assistantConnectionReturnPath(
  searchParams: Pick<URLSearchParams, "get" | "getAll" | "has">
): string | null {
  if (!searchParams.has("sig") || !searchParams.get("client_id")) return null;
  if (searchParams.get("response_type") !== "code") return null;
  const query = new URLSearchParams();
  for (const name of AUTHORIZATION_PARAMETERS) {
    for (const value of searchParams.getAll(name)) query.append(name, value);
  }
  return `/api/auth/oauth2/authorize?${query.toString()}`;
}
