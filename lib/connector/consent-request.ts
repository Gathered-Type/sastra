import "server-only";

import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";

import { auth } from "@/lib/auth/auth";

type PageSearchParams = Record<string, string | string[] | undefined>;

/**
 * The assistant's connection request as Sastra signed it, or null when the
 * page URL was changed or has expired. Only the signed parameters are kept, so
 * nothing else in the URL can influence what the approval page shows.
 */
export async function verifiedConsentRequest(
  searchParams: PageSearchParams
): Promise<URLSearchParams | null> {
  const all = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams)) {
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) {
      all.append(key, item);
    }
  }
  const signedNames = new Set(["sig", "ba_param", ...all.getAll("ba_param")]);
  const signed = new URLSearchParams([...all].filter(([key]) => signedNames.has(key)));
  const { secret } = await auth.$context;
  if (!(await verifyOAuthQueryParams(signed.toString(), secret))) return null;
  return signed;
}
