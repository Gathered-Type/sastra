import "server-only";
import { createHash } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { files } from "@/lib/db/schema";
import { headObject, validateUpload } from "@/lib/r2";
import { RequestError } from "@/lib/connector/operations";

// Private inputs never become downloadable attachments. Only an approved,
// hash-checked copy may become visible on a project, agreement or message.
export function assistantInputKey(userId: string, id: string) {
  return "assistant-inputs/" + createHash("sha256").update(userId).digest("hex") + "/" + id;
}

export async function assistantInput(userId: string, id: string) {
  const [file] = await db.select().from(files).where(and(
    eq(files.id, id), eq(files.r2Key, assistantInputKey(userId, id)),
    eq(files.status, "pending"), isNull(files.uploadedBy), eq(files.purpose, "workspace_attachment"),
    gt(files.createdAt, new Date(Date.now() - 86400000)),
  ));
  if (!file) throw new RequestError("Attach the original file again.");
  const head = await headObject(file.r2Key);
  const mime = head.contentType?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (mime !== file.mimeType.split(";")[0].trim().toLowerCase() || head.size !== file.sizeBytes ||
      validateUpload(mime, head.size) || mime === "image/svg+xml") {
    throw new RequestError("The file changed. Attach the original again.");
  }
  return file;
}
