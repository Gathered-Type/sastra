import type { Attachment } from "@/lib/files/queries";

export type ChatImage = {
  attachmentId: string;
  fileId: string;
  name: string;
  sizeBytes: number;
  src: string;
  downloadUrl: string;
};

const CHAT_PREVIEW_IMAGE_TYPES = new Set([
  "image/apng",
  "image/avif",
  "image/bmp",
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/svg+xml",
  "image/webp",
]);

export function canPreviewChatImage(mimeType: string): boolean {
  return CHAT_PREVIEW_IMAGE_TYPES.has(mimeType.split(";", 1)[0].trim().toLowerCase());
}

/** Keep the message's image order, independently of documents and voice clips. */
export function chatMessageImages(attachments: readonly Attachment[]): ChatImage[] {
  return attachments
    .filter((attachment) => canPreviewChatImage(attachment.mimeType))
    .map((attachment) => ({
      attachmentId: attachment.attachmentId,
      fileId: attachment.fileId,
      name: attachment.originalName,
      sizeBytes: attachment.sizeBytes,
      src: `/api/files/${attachment.fileId}/download?inline=1`,
      downloadUrl: `/api/files/${attachment.fileId}/download`,
    }));
}
