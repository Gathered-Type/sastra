import { describe, expect, it } from "vitest";

import { normalizePrintQuoteExtract } from "./extract-schema";

const valid = {
  kind: "final_invoice",
  invoiceNumber: "EXAMPLE-FINAL-1",
  issueDate: "2034-02-22",
  title: "Sample Enamel Tile Workbook",
  quantityCps: 1275,
  unitPrice: 4.18,
  totalAmount: 5329.5,
  depositAmount: 2131.8,
  balanceAmount: 3197.7,
  currency: "USD",
  trimWidthMm: 165,
  trimHeightMm: 230,
  textPages: 208,
  coverPages: 8,
  textSpec: "115 gsm white offset",
  coverSpec: "290 gsm coated board",
  binding: "Thread sewn",
  deliveryLocation: "Example Dispatch Desk",
  paymentTerms: "40% deposit, 60% balance",
};

describe("normalizePrintQuoteExtract", () => {
  it("normalizes a well-formed extraction into the parser shape", () => {
    const out = normalizePrintQuoteExtract(valid);
    expect(out.kind).toBe("final_invoice");
    expect(out.quantityCps).toBe(1275);
    expect(out.unitPrice).toBe("4.180");
    expect(out.totalAmount).toBe("5329.50");
    expect(out.issueDate).toBe("2034-02-22");
    expect(out.currency).toBe("USD");
    expect(out.trimWidthMm).toBe("165.00");
  });

  it("tolerates numeric-string values from the model", () => {
    const out = normalizePrintQuoteExtract({
      ...valid,
      quantityCps: "1275",
      unitPrice: "4.18",
    });
    expect(out.quantityCps).toBe(1275);
    expect(out.unitPrice).toBe("4.180");
  });

  it("maps empty strings and nulls to nulls", () => {
    const out = normalizePrintQuoteExtract({
      ...valid,
      invoiceNumber: "",
      totalAmount: null,
    });
    expect(out.invoiceNumber).toBe(null);
    expect(out.totalAmount).toBe(null);
  });

  it("falls back to 'quote' for an unknown kind", () => {
    const out = normalizePrintQuoteExtract({ ...valid, kind: "purchase_order" });
    expect(out.kind).toBe("quote");
  });

  it("derives a missing staged balance and respects a deposit-invoice filename", () => {
    const out = normalizePrintQuoteExtract(
      {
        ...valid,
        kind: "invoice",
        totalAmount: 2840,
        depositAmount: 994,
        balanceAmount: null,
        paymentTerms:
          "35% deposit (USD 994) and 65% balance after proof approval",
      },
      {
        sourceFileName:
          "Deposit INVOICE - Sample Exhibit Labels FO-1937.pdf",
      }
    );

    expect(out.kind).toBe("deposit_invoice");
    expect(out.depositAmount).toBe("994.00");
    expect(out.balanceAmount).toBe("1846.00");
  });

  it("corrects an AI balance that repeats the invoice grand total", () => {
    const out = normalizePrintQuoteExtract({
      ...valid,
      totalAmount: 2840,
      depositAmount: 994,
      balanceAmount: 2840,
    });
    expect(out.balanceAmount).toBe("1846.00");
  });

  it("throws on fundamentally malformed output (array)", () => {
    expect(() => normalizePrintQuoteExtract([1, 2, 3])).toThrow(/malformed/i);
  });

  it("throws when a field has a wholly unexpected type", () => {
    expect(() =>
      normalizePrintQuoteExtract({ ...valid, quantityCps: { nested: true } })
    ).toThrow(/malformed/i);
  });
});
