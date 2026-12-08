import { NextResponse } from "next/server";
import { and, eq, isNull } from "drizzle-orm";

import { getSession } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { files, invoices } from "@/lib/db/schema";
import { fileContentDisposition, generatedDocumentFilename } from "@/lib/files/document-name";
import { recordR2Operation } from "@/lib/ai/usage";
import { canAccessFile } from "@/lib/chat/access";
import { getObjectBuffer, presignGet } from "@/lib/r2";
import { isAdminAssured } from "@/lib/auth/assurance";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session?.user.isActive) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const [file] = await db.select().from(files).where(eq(files.id, id)).limit(1);
  if (!file || file.status !== "ready") {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (!(await canAccessFile(file.id, session.user.id))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  if (
    file.purpose === "donation_import" &&
    !(await isAdminAssured(
      session.user.id,
      request.headers.get("cookie")
    ))
  ) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  // Old generated invoices get the same download name as new ones without
  // rewriting their immutable PDF or changing uploaded source filenames.
  let downloadName = file.originalName;
  if (file.mimeType === "application/pdf") {
    const [invoice] = await db.select({ invoiceNumber: invoices.invoiceNumber, issuerSnapshot: invoices.issuerSnapshot })
      .from(invoices).where(and(eq(invoices.renderedFileId, file.id), isNull(invoices.sourceFileId))).limit(1);
    if (invoice?.invoiceNumber) downloadName = generatedDocumentFilename(invoice.issuerSnapshot, `invoice-${invoice.invoiceNumber}`, "pdf");
  }
  // `?inline=1` serves the object inline — used for
  // images and chat media. Default hands out an attachment download.
  const inline = new URL(request.url).searchParams.get("inline") === "1";
  await recordR2Operation({
    classType: "B",
    operationName: "GetObject",
    actorUserId: session.user.id,
    userId: session.user.id,
    entityType: "file",
    entityId: file.id,
    metadata: {
      source: "file_download_redirect",
      inline,
    },
  }).catch(() => {});
  if (inline && file.mimeType === "application/pdf") {
    // Keep PDF frames on the app origin; a storage redirect is blocked by frame-src.
    const content = await getObjectBuffer(file.r2Key);
    return new Response(new Uint8Array(content), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": fileContentDisposition(downloadName, "inline"),
        "Content-Length": String(content.length),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
  const url = inline
    // A video may be paused or need another Range request after five minutes.
    // Match private wiki playback; each new URL still requires file access above.
    ? await presignGet(file.r2Key, undefined, /^(audio|video)\//.test(file.mimeType) ? 60 * 60 : 300)
    : await presignGet(file.r2Key, downloadName);
  const res = NextResponse.redirect(url);
  if (inline) res.headers.set("Cache-Control", file.mimeType.startsWith("audio/") ? "private, no-store" : "private, max-age=300");
  return res;
}
