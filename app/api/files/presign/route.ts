import { randomUUID } from "crypto";
import { NextResponse } from "next/server";
import { z } from "zod";

import { assistantInputKey } from "@/lib/assistant/attachment";
import { canUseConnector } from "@/lib/connector/config";
import { getSession } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { files } from "@/lib/db/schema";
import { buildKey, presignPut, validateUpload } from "@/lib/r2";
import { assertStorageAvailable } from "@/lib/hosted/storage-usage";

const schema = z.object({
  assistant: z.boolean().optional(),
  fileName: z.string().min(1).max(300),
  contentType: z.string().min(1).max(150),
  sizeBytes: z.number().int().positive(),
});

export async function POST(request: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const { fileName, contentType, sizeBytes, assistant } = parsed.data;
  if (assistant && (!canUseConnector(session.user) || /[\\/\p{Cc}\u2028-\u202e\u2066-\u2069]/u.test(fileName) || contentType === "image/svg+xml")) {
    return NextResponse.json({ error: "Choose a supported file and check your access." }, { status: 403 });
  }

  const invalid = validateUpload(contentType, sizeBytes);
  if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });
  const space = await assertStorageAvailable(sizeBytes);
  if (!space.ok) return NextResponse.json({ error: space.error }, { status: 413 });

  const fileId = randomUUID();
  const key = assistant ? assistantInputKey(session.user.id, fileId) : buildKey(fileId, fileName);

  await db.insert(files).values({
    id: fileId,
    r2Key: key,
    originalName: fileName,
    mimeType: contentType,
    sizeBytes,
    status: "pending",
    uploadedBy: assistant ? null : session.user.id,
  });

  const uploadUrl = await presignPut(key, contentType);
  return NextResponse.json({ fileId, uploadUrl });
}
