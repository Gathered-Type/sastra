import { describe, expect, it } from "vitest";

import { looksLikePrintProofAttachment } from "./proof-attachment";

describe("looksLikePrintProofAttachment", () => {
  it("recognizes an explicitly named proof PDF", () => {
    expect(
      looksLikePrintProofAttachment({
        fileName: "Example Ink Atlas revised proof.pdf",
        mimeType: "application/pdf",
        newestBodyText: "Please check the example file.",
      })
    ).toBe(true);
  });

  it("recognizes a generically named PDF when the current reply delivers a proof", () => {
    expect(
      looksLikePrintProofAttachment({
        fileName: "Example Ink Atlas-revised-cover.pdf",
        mimeType: "application/pdf",
        newestBodyText:
          "Please approve the sample cover proof in the attached PDF.",
      })
    ).toBe(true);
  });

  it("does not promote an invoice or quoted proof history", () => {
    expect(
      looksLikePrintProofAttachment({
        fileName: "invoice-3000-copies.pdf",
        mimeType: "application/pdf",
        newestBodyText: "The sample invoice is attached for payment approval.",
      })
    ).toBe(false);
    expect(
      looksLikePrintProofAttachment({
        fileName: "book.pdf",
        mimeType: "application/pdf",
        newestBodyText: "Sample acknowledgement with a reply pending.",
      })
    ).toBe(false);
  });

  it("never labels non-PDF attachments as proofs", () => {
    expect(
      looksLikePrintProofAttachment({
        fileName: "cover-proof.jpg",
        mimeType: "image/jpeg",
        newestBodyText: "Attached proof for approval.",
      })
    ).toBe(false);
  });
});
