import "server-only";

import { and, eq, inArray, isNull, like, lt, or } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import { canAccessFile } from "@/lib/chat/access";
import { resolveDirectChannel } from "@/lib/chat/direct-channel";
import { notifyDirectDelivery } from "@/lib/chat/post";
import { MAX_FILE_BYTES, validateUpload } from "@/lib/files/upload-rules";
import { db } from "@/lib/db";
import { chatMessages, connectorActions as actions, files, fileAttachments, projects } from "@/lib/db/schema";
import { canMutateAttachmentTarget } from "@/lib/files/target-access";
import { assertStorageAvailable } from "@/lib/hosted/storage-usage";
import { deleteObject, getObjectBuffer, putObject } from "@/lib/r2";
import { RequestError } from "./operations";
import { digest } from "./upload-input";

// Both IDs are the server-generated request UUID. No presigned PUT or mutable
// client-supplied key is involved. Pending files have no browser uploader.
const key = (id: string) => "connector-uploads/" + id;
const staged = (id: string) => and(eq(files.id, id), eq(files.r2Key, key(id)),
  eq(files.purpose, "workspace_attachment"), isNull(files.uploadedBy));

export async function discardUpload(id: string) {
  const [claimed] = await db.update(files).set({ status: "failed" })
    .where(and(staged(id), inArray(files.status, ["pending", "failed"]))).returning({ id: files.id });
  if (!claimed) return;
  await deleteObject(key(id));
  await db.delete(files).where(and(staged(id), eq(files.status, "failed")));
}

export async function cleanupUploads(now: Date) {
  const rows = await db.select({ id: files.id, key: files.r2Key }).from(files)
    .where(and(or(like(files.r2Key, "connector-uploads/%"), like(files.r2Key, "assistant-inputs/%")), isNull(files.uploadedBy),
      inArray(files.status, ["pending", "failed"]), lt(files.createdAt, new Date(now.getTime() - 86400000))))
    .orderBy(files.createdAt).limit(200);
  let failed = 0;
  for (const row of rows) {
    try {
      if (row.key.startsWith("assistant-inputs/")) {
        await deleteObject(row.key);
        await db.delete(files).where(and(eq(files.id, row.id), eq(files.r2Key, row.key), isNull(files.uploadedBy)));
      } else await discardUpload(row.id);
    } catch { failed++; }
  }
  return { removed: rows.length - failed, failed };
}

export async function stageBytes(id: string, bytes: Buffer, metadata: Record<string, unknown>) {
  const space = await assertStorageAvailable(bytes.length);
  if (!space.ok) throw new RequestError(space.error);
  await db.insert(files).values({ id, r2Key: key(id), originalName: String(metadata.name),
    mimeType: String(metadata.mime), sizeBytes: bytes.length, status: "pending" });
  await putObject(key(id), bytes, String(metadata.mime));
}

export async function stageUpload(id: string, bytes: Buffer, metadata: Record<string, unknown>) {
  try {
    await stageBytes(id, bytes, metadata);
    const [pending] = await db.update(actions).set({ status: "pending" })
      .where(and(eq(actions.id, id), eq(actions.status, "uploading"))).returning();
    if (!pending) throw new RequestError("Access changed during upload.");
    return pending;
  } catch (error) {
    await db.update(actions).set({ status: "failed", decidedAt: new Date() })
      .where(and(eq(actions.id, id), eq(actions.status, "uploading")));
    await discardUpload(id).catch(() => {}); // Nightly cleanup retries failed storage calls.
    throw error;
  }
}

export async function readStagedFile(id: string, metadata: Record<string, unknown>) {
  const [file] = await db.select().from(files).where(and(staged(id), eq(files.status, "pending")));
  if (!file || file.originalName !== metadata.name || file.sizeBytes !== metadata.size ||
    file.mimeType !== metadata.mime) throw new Error("File metadata changed");
  const bytes = await getObjectBuffer(file.r2Key, { maxBytes: file.sizeBytes });
  if (bytes.length !== file.sizeBytes || digest(bytes) !== metadata.sha256) throw new Error("File changed");
  return { file, bytes };
}

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function verifyUpload(id: string, metadata: Record<string, unknown>) {
  const { file } = await readStagedFile(id, metadata);
  const space = await assertStorageAvailable(file.sizeBytes, { excludeFileId: id });
  if (!space.ok) throw new Error("Storage full");
}

export async function publishUpload(tx: Transaction, id: string, actorId: string, targetType: "project" | "message" | "rights_item", targetId: string, label?: "license" | "mou") {
  const [ready] = await tx.update(files).set({ status: "ready", uploadedBy: actorId })
    .where(and(staged(id), eq(files.status, "pending"))).returning({ id: files.id });
  if (!ready) throw new Error("File unavailable");
  await tx.insert(fileAttachments).values({ fileId: id, targetType, targetId, label });
}

export async function attachUpload(id: string, args: Record<string, unknown>, actor: { id: string; role?: string | null }) {
  const projectId = String(args.projectId);
  if (!await canMutateAttachmentTarget("project", projectId, actor)) throw new Error("Project unavailable");
  await verifyUpload(id, args);
  await db.transaction(async tx => {
    const [project] = await tx.select({ id: projects.id }).from(projects).where(eq(projects.id, projectId)).for("share");
    if (!project) throw new Error("Project unavailable");
    await publishUpload(tx, id, actor.id, "project", projectId);
  });
  return id;
}

// Only an accessible project attachment can be a source. Never add a DM
// attachment to the original row, which would affect its download audience.
export async function projectSource(userId: string, fileId: string) {
  const [source] = await db.select({ file: files, project: projects.slug }).from(files)
    .innerJoin(fileAttachments, eq(fileAttachments.fileId, files.id))
    .innerJoin(projects, eq(projects.id, fileAttachments.targetId))
    .where(and(eq(files.id, fileId), eq(fileAttachments.targetType, "project"),
      eq(files.status, "ready"), eq(files.purpose, "workspace_attachment")))
    .orderBy(projects.id).limit(1);
  if (!source || !await canAccessFile(fileId, userId)) throw new RequestError("Choose an accessible project file.");
  return source;
}

export async function copyProjectFile(userId: string, fileId: string) {
  const { file } = await projectSource(userId, fileId);
  return copyAttachment(file);
}

export async function copyAttachment(file: typeof files.$inferSelect) {
  const mime = file.mimeType.split(";")[0].trim().toLowerCase();
  if (mime === "image/svg+xml" || validateUpload(mime, file.sizeBytes)) throw new RequestError("Unsupported attachment.");
  const bytes = await getObjectBuffer(file.r2Key, { maxBytes: MAX_FILE_BYTES });
  if (bytes.length !== file.sizeBytes) throw new RequestError("File size changed.");
  return { bytes, metadata: { name: file.originalName, mime, size: bytes.length, sha256: digest(bytes) } };
}

export async function sendDirectMessage(id: string, args: Record<string, unknown>, actor: { id: string; name: string }) {
  const recipientId = String(args.recipientId);
  const content = typeof args.message === "string" ? args.message : undefined;
  if (args.attachment) await verifyUpload(id, args.attachment as Record<string, unknown>);
  const messageId = uuidv7();
  // A private file and its message must become visible together, or neither.
  const channelId = await db.transaction(async tx => {
    const channelId = await resolveDirectChannel(tx, actor.id, recipientId,
      { name: String(args.recipientName), email: String(args.recipientEmail) });
    await tx.insert(chatMessages).values({ id: messageId, channelId, userId: actor.id, content, status: "sent", clientNonce: id });
    if (args.attachment) await publishUpload(tx, id, actor.id, "message", messageId);
    return channelId;
  });
  // The preview has one verified mention. Keep the single DM alert private, with email disabled.
  await notifyDirectDelivery(recipientId, channelId, messageId, actor.id, actor.name, content, true);
  return messageId;
}
