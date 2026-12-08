import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/guards";
import { can } from "@/lib/auth/policy";
import { db } from "@/lib/db";
import { wikiMedia, wikiPages } from "@/lib/db/schema";
import { uploadContentType, validateUpload, MAX_FILE_BYTES } from "@/lib/files/upload-rules";
import { assertStorageAvailable } from "@/lib/hosted/storage-usage";
import { deleteObject, headObject, presignPut } from "@/lib/r2";
import { hasTrustedRequestOrigin } from "@/lib/security/request-origin";

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start"), pageId: z.string().uuid(), fileName: z.string().trim().min(1).max(300), contentType: z.string().max(150), sizeBytes: z.number().int().positive().max(MAX_FILE_BYTES) }),
  z.object({ action: z.literal("complete"), mediaId: z.string().uuid() }),
]);

export async function POST(request: Request) {
  const session = await getSession();
  if (!session?.user.isActive) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!can(session.user, "wiki.edit")) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  if (!hasTrustedRequestOrigin(request)) return NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose a supported file up to 50 MB." }, { status: 400 });
  if (parsed.data.action === "start") {
    const input = parsed.data;
    const type = uploadContentType({ name: input.fileName, type: input.contentType });
    const error = validateUpload(type, input.sizeBytes);
    if (error) return NextResponse.json({ error }, { status: 400 });
    const [page] = await db.select({ id: wikiPages.id }).from(wikiPages).where(and(eq(wikiPages.id, input.pageId), isNull(wikiPages.deletedAt))).limit(1);
    if (!page) return NextResponse.json({ error: "Wiki page not found" }, { status: 404 });
    const space = await assertStorageAvailable(input.sizeBytes);
    if (!space.ok) return NextResponse.json({ error: space.error }, { status: 413 });
    const mediaId = randomUUID();
    const key = `wiki/files/${mediaId}`;
    try {
      const uploadUrl = await presignPut(key, type);
      await db.insert(wikiMedia).values({ id: mediaId, pageId: page.id, kind: "file", r2Key: key, originalName: input.fileName, mimeType: type, sizeBytes: input.sizeBytes, createdBy: session.user.id, orphanedAt: new Date() });
      return NextResponse.json({ mediaId, uploadUrl });
    } catch {
      return NextResponse.json({ error: "Private file storage is unavailable. Try again." }, { status: 503 });
    }
  }
  const [media] = await db.select().from(wikiMedia).where(and(eq(wikiMedia.id, parsed.data.mediaId), eq(wikiMedia.kind, "file"), eq(wikiMedia.createdBy, session.user.id))).limit(1);
  if (!media?.r2Key) return NextResponse.json({ error: "File not found" }, { status: 404 });
  const [page] = await db.select({ id: wikiPages.id }).from(wikiPages).where(and(eq(wikiPages.id, media.pageId), isNull(wikiPages.deletedAt))).limit(1);
  if (!page) return NextResponse.json({ error: "Wiki page not found" }, { status: 404 });
  try {
    const stored = await headObject(media.r2Key);
    if (stored.size !== media.sizeBytes || validateUpload(media.mimeType ?? "", stored.size) || stored.contentType !== media.mimeType) throw new Error("Invalid stored file");
    await db.update(wikiMedia).set({ status: "ready", updatedAt: new Date(), errorMessage: null }).where(eq(wikiMedia.id, media.id));
    return NextResponse.json({ mediaId: media.id });
  } catch {
    await deleteObject(media.r2Key).catch(() => undefined);
    await db.update(wikiMedia).set({ status: "failed", updatedAt: new Date(), errorMessage: "File verification failed" }).where(eq(wikiMedia.id, media.id));
    return NextResponse.json({ error: "The file could not be verified. Try uploading it again." }, { status: 400 });
  }
}
