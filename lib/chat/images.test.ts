import { describe, expect, it } from "vitest";

import type { Attachment } from "@/lib/files/queries";
import { chatMessageImages } from "./images";

function attachment(id: string, mimeType: string, name = "image.png"): Attachment {
  return {
    attachmentId: `attachment-${id}`,
    fileId: id,
    originalName: name,
    mimeType,
    sizeBytes: 1234,
    label: null,
    notes: null,
  };
}

describe("chatMessageImages", () => {
  it("builds one message gallery in attachment order using browser-previewable images", () => {
    const images = chatMessageImages([
      attachment("document", "application/pdf", "proof.pdf"),
      attachment("first", "image/png"),
      attachment("voice", "audio/webm", "recording.webm"),
      attachment("design", "image/vnd.adobe.photoshop", "cover.psd"),
      attachment("scan", "image/tiff", "cover.tiff"),
      attachment("second", "image/jpeg"),
    ]);

    expect(images.map((image) => image.fileId)).toEqual(["first", "second"]);
    expect(images[1]).toEqual({
      attachmentId: "attachment-second",
      fileId: "second",
      name: "image.png",
      sizeBytes: 1234,
      src: "/api/files/second/download?inline=1",
      downloadUrl: "/api/files/second/download",
    });
  });
});
