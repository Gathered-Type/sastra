import { describe, expect, it } from "vitest";

import { isStandalonePaymentDocument, looksLikeEmailRightsDocument } from "./rights-review";

describe("email rights document candidate gate", () => {
  it("accepts signed agreements and payment receipts", () => {
    expect(
      looksLikeEmailRightsDocument({
        subject: "Fwd: Document signed: Portuguese audio license",
        bodyText: "The sample agreement is signed.",
        fileName: "completed-document.pdf",
        mimeType: "application/pdf",
      })
    ).toBe(true);
    expect(
      looksLikeEmailRightsDocument({
        subject: "Fwd: Payment Receipt",
        bodyText: "Example Scan Desk confirmed a card payment.",
        fileName: "receipt.pdf",
        mimeType: "application/pdf",
      })
    ).toBe(true);
  });

  it("avoids a second extraction on receipts while keeping potential agreements", () => {
    const receipt = {
      subject: "Re: Payment",
      fileName: "payment_receipt_42.pdf",
      bodyText: "Paid.\n\nOn Tuesday Alex wrote:\n> Please send an agreement.",
    };
    expect(isStandalonePaymentDocument(receipt)).toBe(true);
    expect(looksLikeEmailRightsDocument({ ...receipt, mimeType: "application/pdf" })).toBe(true);
    expect(isStandalonePaymentDocument({ ...receipt, bodyText: "See attached grant schedule" })).toBe(false);
    expect(isStandalonePaymentDocument({ ...receipt, fileName: "signed_MoU_receipt.pdf" })).toBe(false);
    expect(isStandalonePaymentDocument({ ...receipt, fileName: "scan.pdf" })).toBe(false);
  });

  it("rejects ordinary PDFs and non-PDF attachments", () => {
    expect(
      looksLikeEmailRightsDocument({
        subject: "Project update",
        bodyText: "The sample manuscript is ready.",
        fileName: "interior-proof.pdf",
        mimeType: "application/pdf",
      })
    ).toBe(false);
    expect(
      looksLikeEmailRightsDocument({
        subject: "Payment receipt",
        fileName: "receipt.png",
        mimeType: "image/png",
      })
    ).toBe(false);
  });
});
