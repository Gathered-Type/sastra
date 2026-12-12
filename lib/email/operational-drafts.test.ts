import { describe, expect, it } from "vitest";

import {
  buildExternalEmailDraftMessages,
  buildOperationalDraftSystemPrompt,
  establishedThreadClosing,
  fundingProposalFallback,
  invoiceEmailFallback,
  printRfqFallback,
  wireRequestFallback,
} from "./operational-drafts";

const identity = {
  senderName: "Example Coordinator",
  organizationName: "Example Publishing",
};

describe("operational email drafts", () => {
  it("does not tell an invoice-only partner that they must sign an agreement", () => {
    const draft = invoiceEmailFallback({ ...identity, invoiceNumber: "INV-93", projectTitles: ["Field Guide"], paymentTrigger: "on_signing", fundingBasis: "invoice_only" });
    expect(draft.body).toContain("first installment for Field Guide");
    expect(draft.body).not.toMatch(/signing|MoU/);
  });

  it("makes shared invoice drafts self-contained without inventing payment terms", () => {
    const draft = invoiceEmailFallback({ ...identity, invoiceNumber: "INV-42", projectTitles: ["Article series", "Video series"], agreementName: "Example Exhibit MoU", amountLabel: "USD 5,300.00", paymentTrigger: "on_signing", evidence: [{ requirement: "Delivery list", url: "https://example.test/delivery" }, { requirement: "Missing", url: "" }] });
    expect(draft.subject).toBe("Invoice INV-42: Article series; Video series");
    expect(draft.body).toContain("invoice INV-42 for USD 5,300.00");
    expect(draft.body).toContain("signing installment for Article series; Video series under Example Exhibit MoU");
    expect(draft.body).toContain("Delivery list: https://example.test/delivery");
    expect(draft.body).not.toContain("Missing");
    expect(draft.body).toContain("Example Coordinator\nExample Publishing");
    expect(draft.body).not.toContain("due");
  });

  it("keeps optional invoice details out when not supplied", () => {
    const draft = invoiceEmailFallback({ ...identity, invoiceNumber: "INV-43", projectTitles: ["Sample Block Printing Handbook"], paymentTrigger: "on_completion" });
    expect(draft.body).toContain("final installment for Sample Block Printing Handbook");
    expect(draft.body).not.toContain("undefined");
    expect(draft.body).not.toContain("Delivery evidence");
    expect(draft.body).not.toContain("under ");
  });
  it("front-loads the funding amount, attachment, optional date, and next step", () => {
    const draft = fundingProposalFallback({
      ...identity,
      recipientFirstName: "Mara",
      projectTitle: "Sample Block Printing Handbook",
      totalLabel: "$7,183",
      completionLabel: "Feb 6, 2039",
    });
    expect(draft.subject).toBe("Funding proposal: Sample Block Printing Handbook");
    expect(draft.body.indexOf("$7,183")).toBeLessThan(draft.body.indexOf("attached quotation"));
    expect(draft.body).toContain("complete the work by Feb 6, 2039");
    expect(draft.body).toContain("prepare an MoU");
    expect(draft.body).toContain("Example Coordinator\nExample Publishing");
  });

  it("omits an unavailable proposal completion date", () => {
    const draft = fundingProposalFallback({
      ...identity,
      projectTitle: "Sample Block Printing Handbook",
      totalLabel: "$7,183",
    });
    expect(draft.body).not.toContain("complet");
    expect(draft.body).not.toContain("undefined");
  });

  it("renders a compact RFQ list and asks for both price forms", () => {
    const pageCountLine = "Estimated target-language text pages: 112 (estimate for quote request; final page count pending after layout/proof).";
    const draft = printRfqFallback({
      ...identity,
      contactName: "Lina",
      projectTitle: "Sample Block Printing Handbook",
      runTitle: "First edition",
      pageCountLine,
      trimSize: "7 x 10 in",
      coverPages: 4,
      quantities: [425, 810, 1350],
      textPaper: "110gsm recycled stock",
      coverPaper: "280gsm uncoated card",
      binding: "perfect bound",
      deliveryLocation: "Example Distribution Center",
    });
    expect(draft.subject).toBe("Print quote request: Sample Block Printing Handbook");
    expect(draft.body).toContain(`- ${pageCountLine}`);
    expect(draft.body).toContain("- Quantities: 425, 810, 1350 copies");
    expect(draft.body).toContain("total price and price per copy for every quantity");
    expect(draft.body).toContain("Example Coordinator\nExample Publishing");
  });

  it("builds a direct wire request and omits an unknown needed-by date", () => {
    const draft = wireRequestFallback({
      ...identity,
      amount: "$836.45",
      projectTitle: "Sample Block Printing Handbook",
      payee: "Example Print Co",
      paymentStage: "deposit",
      purpose: "first-edition print run",
      confirmationRecipient: "printer@example.test",
    });
    expect(draft.subject).toBe("Wire request: $836.45 for Sample Block Printing Handbook");
    expect(draft.body).toContain("deposit payment to Example Print Co: $836.45");
    expect(draft.body).toContain("The invoice is attached");
    expect(draft.body).toContain("confirmation to printer@example.test");
    expect(draft.body).not.toContain("complete the wire by");
  });

  it("grounds generated drafts in sender identity and supplied facts", () => {
    const prompt = buildOperationalDraftSystemPrompt(identity);
    expect(prompt).toContain("Put the request and the most useful facts first");
    expect(prompt).toContain("near 50 characters");
    expect(prompt).toContain("never invent");
    expect(prompt).toContain("Example Coordinator and Example Publishing");
  });
});

describe("assistant external-email drafting", () => {
  it("uses the sender and workspace sign-off for a new message", () => {
    const messages = buildExternalEmailDraftMessages({
      ...identity,
      from: "team@example.test",
      to: "partner@example.test",
      intent: "Ask whether the sample form is ready.",
    });
    expect(messages[0].content).toContain("on behalf of Example Coordinator at Example Publishing");
    expect(messages[0].content).toContain("Best,\nExample Coordinator\nExample Publishing");
    expect(messages[1].content).toContain("Ask whether the sample form is ready.");
  });

  it("mirrors an established closing on replies", () => {
    const threadMessages = [
      {
        direction: "outbound",
        fromAddr: "team@example.test",
        body: "That works for us.\n\nKind regards,\nMaren\nExample Publishing",
      },
    ];
    expect(establishedThreadClosing(threadMessages)).toBe(
      "Kind regards,\nMaren\nExample Publishing"
    );
    const messages = buildExternalEmailDraftMessages({
      ...identity,
      from: "team@example.test",
      to: "partner@example.test",
      intent: "Confirm receipt.",
      threadSubject: "Re: Agreement",
      threadMessages,
    });
    expect(messages[0].content).toContain(
      "Mirror this established thread closing exactly:\nKind regards,\nMaren\nExample Publishing"
    );
    expect(messages[0].content).not.toContain("Best,\nExample Coordinator");
  });
});
