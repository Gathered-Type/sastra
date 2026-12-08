type OrganizationIdentity = { orgName?: string | null; legalName?: string | null };

function filenamePart(value: string, maxBytes: number): string {
  const safe = value.normalize("NFC").trim()
    .replace(/[^\p{L}\p{N}\p{M}-]+/gu, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  let result = "";
  let bytes = 0;
  const encoder = new TextEncoder();
  for (const character of safe) {
    bytes += encoder.encode(character).length;
    if (bytes > maxBytes) break;
    result += character;
  }
  return result.replace(/-$/, "");
}

/** Keep the workspace's organization name recognizable, including non-Latin names. */
export function generatedDocumentFilename(
  issuer: OrganizationIdentity | null | undefined,
  stem: string,
  extension: "pdf" | "xlsx",
): string {
  const organization = filenamePart(issuer?.orgName ?? "", 96) || filenamePart(issuer?.legalName ?? "", 96);
  const document = filenamePart(stem, 140) || "document";
  return `${organization ? `${organization}-` : ""}${document}.${extension}`;
}

/** ASCII headers with an RFC 5987 filename for names written in any language. */
export function fileContentDisposition(filename: string, disposition: "inline" | "attachment" = "attachment"): string {
  const safe = filename.replace(/[\p{Cc}"\\/]/gu, "-");
  const ascii = safe.normalize("NFKD").replace(/[^\x20-\x7e]/g, "").replace(/^-+/, "") || "download";
  const basic = `${disposition}; filename="${ascii}"`;
  if (safe === ascii) return basic;
  const encoded = encodeURIComponent(safe).replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${basic}; filename*=UTF-8''${encoded}`;
}
