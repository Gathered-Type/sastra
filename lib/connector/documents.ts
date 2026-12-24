import "server-only";

import { and, eq } from "drizzle-orm";
import { canAccessFile } from "@/lib/chat/access";
import { db } from "@/lib/db";
import { emailMessages, fileAttachments, files, projects, rightsItems } from "@/lib/db/schema";
import { getObjectBuffer } from "@/lib/r2";
import { RequestError } from "./operations";
import { projectSource } from "./uploads";
import type { ConnectorRequestContext } from "./server";

export async function emailFile(userId: string, fileId: string) {
  const [file] = await db.select({ file: files }).from(files)
    .innerJoin(fileAttachments, eq(fileAttachments.fileId, files.id))
    .innerJoin(emailMessages, eq(emailMessages.id, fileAttachments.targetId))
    .where(and(eq(files.id, fileId), eq(fileAttachments.targetType, "email_message"),
      eq(files.status, "ready"), eq(files.purpose, "workspace_attachment")));
  if (!file || !await canAccessFile(fileId, userId)) throw new RequestError("Choose a correspondence attachment.");
  return file.file;
}

export async function readDocument(context: Pick<ConnectorRequestContext, "userId" | "permissions">,
  input: { fileId: string; source: "project" | "agreement" | "email"; offset?: number; page?: number }) {
  const { userId, permissions } = context;
  const { source, fileId, offset = 0, page = 1 } = input;
  if (!permissions.includes(({ project: "files", agreement: "setup", email: "email" })[source])) {
    throw new RequestError("Enable access for this document's source in AI connector settings.");
  }
  async function agreementFile() {
    const [row] = await db.select({ file: files }).from(files).innerJoin(fileAttachments, eq(fileAttachments.fileId, files.id))
      .innerJoin(rightsItems, eq(fileAttachments.targetId, rightsItems.id)).innerJoin(projects, eq(projects.id, rightsItems.projectId))
      .where(and(eq(files.id, fileId), eq(fileAttachments.targetType, "rights_item"),
        eq(files.status, "ready"), eq(files.purpose, "workspace_attachment")));
    if (!row || !await canAccessFile(fileId, userId)) throw new RequestError("Choose a document from get_project_setup.");
    return row.file;
  }
  const file = source === "project" ? (await projectSource(userId, fileId)).file :
    source === "email" ? await emailFile(userId, fileId) : await agreementFile();
  return extractDocument(file, page, offset);
}

export async function extractDocument(file: typeof files.$inferSelect, page: number, offset: number) {
  const limit = 12 * 1024 * 1024;
  if (file.sizeBytes > limit) throw new RequestError("Text extraction supports documents up to 12 MB.");
  const bytes = await getObjectBuffer(file.r2Key, { maxBytes: limit });
  const mime = file.mimeType.split(";")[0];
  let text: string;
  let pageCount = 1;
  if (mime === "application/pdf") {
    const pdf = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const task = pdf.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true });
    try {
      const doc = await task.promise;
      pageCount = doc.numPages;
      const content = await (await doc.getPage(page)).getTextContent();
      text = content.items.map(i => "str" in i ? i.str + (i.hasEOL ? "\n" : " ") : "").join("").trim();
    } finally { await task.destroy(); }
  } else if (mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
    const mammoth = await import("mammoth");
    text = (await mammoth.extractRawText({ buffer: bytes })).value;
  } else if (mime.startsWith("text/")) text = bytes.toString("utf8");
  else throw new RequestError("Choose a text file, DOCX or PDF with a text layer.");
  if (!text.trim()) throw new RequestError("No readable text found. Inspect the original before relying on it.");
  return { name: file.originalName, page, pageCount, text: text.slice(offset, offset + 16000),
    nextOffset: text.length > offset + 16000 ? offset + 16000 : null };
}
