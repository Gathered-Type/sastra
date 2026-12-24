import { createHash } from "node:crypto";
import { z } from "zod";
import { MAX_FILE_BYTES, uploadContentType, validateUpload } from "@/lib/files/upload-rules";
import { directFields, project, requestKey, RequestError } from "./operations";

const fileName = z.string().trim().min(3).max(200).describe("Filename including the extension.");
export const suppliedFile = z.strictObject({
  project, requestKey, fileName: fileName.optional().describe("Use when the attachment has no filename."),
  file: z.strictObject({
    download_url: z.string().min(1).max(8192), file_id: z.string().min(1).max(512),
    mime_type: z.string().max(256).optional(), file_name: z.string().max(300).optional(),
  }),
});
const inlineLimit = 512 * 1024;
// Binary-capable clients can send a layout image without a public URL.
// Keep the decoded buffer and its larger JSON representation bounded.
export const directBinaryLimit = 7 * 1024 * 1024;
export const generatedFile = z.strictObject({
  project, requestKey, fileName, encoding: z.enum(["utf8", "base64"]),
  content: z.string().min(1).max(4 * Math.ceil(inlineLimit / 3)),
});

export const suppliedDirectFile = suppliedFile.omit({ project: true }).extend(directFields);
export const generatedDirectFile = generatedFile.omit({ project: true }).extend({
  ...directFields, content: z.string().min(1).max(4 * Math.ceil(directBinaryLimit / 3)),
});

export const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

// File parameters are still untrusted tool inputs. Do not act as a general
// URL reader or forward credentials, even when a signed URL redirects.
async function download(raw: string) {
  const url = URL.parse(raw);
  if (!url || url.protocol !== "https:" || url.port || url.username || url.password ||
    !url.hostname.endsWith(".oaiusercontent.com")) {
    throw new RequestError("Use a ChatGPT file attachment or provide the file contents directly.");
  }
  const response = await fetch(url, { cache: "no-store", redirect: "error", credentials: "omit",
    signal: AbortSignal.timeout(30_000) });
  if (response.status !== 200 || !response.body || Number(response.headers.get("content-length")) > MAX_FILE_BYTES) {
    await response.body?.cancel();
    throw new RequestError("Check that the attachment is available and under 50 MB.");
  }
  const reader = response.body.getReader();
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_FILE_BYTES) throw new RequestError("This attachment exceeds 50 MB.");
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return Buffer.concat(chunks);
}

export async function readUpload(input: z.infer<typeof suppliedFile> | z.infer<typeof generatedFile> |
  z.infer<typeof suppliedDirectFile> | z.infer<typeof generatedDirectFile> |
  (z.infer<typeof generatedFile> & { slot: "license" | "mou" }) |
  (Pick<z.infer<typeof generatedFile>, "fileName" | "content" | "encoding"> & { binary: boolean })) {
  const name = ("file" in input ? input.file.file_name || input.fileName : input.fileName)?.trim().normalize("NFC");
  if (!name || name.startsWith(".") || name.length > 200 || !/\.[a-z0-9]+$/i.test(name) ||
    /[\\/<>:"|?*\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(name)) {
    throw new RequestError("Provide a plain filename with an extension, without a path.");
  }
  const mime = uploadContentType({ name, type: "" });
  const invalid = validateUpload(mime, 1);
  if (invalid || mime === "image/svg+xml") throw new RequestError("Choose a supported document, image or publishing file.");
  let bytes: Buffer;
  if ("file" in input) {
    bytes = await download(input.file.download_url);
  } else {
    if (input.encoding === "utf8" && !mime.startsWith("text/")) throw new RequestError("Use base64 for binary files.");
    bytes = Buffer.from(input.content, input.encoding);
    const directBinary = ("recipientId" in input || "slot" in input || ("binary" in input && input.binary)) && input.encoding === "base64";
    if (bytes.length > (directBinary ? directBinaryLimit : inlineLimit)) {
      throw new RequestError(directBinary ? "Binary attachments are limited to 7 MB." : "Direct file contents are limited to 512 KB.");
    }
    if (input.encoding === "base64" && bytes.toString("base64") !== input.content) throw new RequestError("Invalid base64.");
  }
  const error = validateUpload(mime, bytes.length);
  if (error) throw new RequestError(error);
  return { bytes, metadata: { name, mime, size: bytes.length, sha256: digest(bytes) } };
}
