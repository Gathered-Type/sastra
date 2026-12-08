import { describe, expect, it } from "vitest";

import { crossCheckQuotes, currencyStatedIn, selfCheckFlags } from "./cross-check";
import type { ParsedPrinterQuote } from "./parser";

function quote(overrides: Partial<ParsedPrinterQuote> = {}): ParsedPrinterQuote {
  return {
    kind: "quote",
    invoiceNumber: null,
    issueDate: null,
    title: null,
    quantityCps: null,
    unitPrice: null,
    totalAmount: null,
    depositAmount: null,
    balanceAmount: null,
    currency: "USD",
    trimWidthMm: null,
    trimHeightMm: null,
    textPages: null,
    coverPages: null,
    textSpec: null,
    coverSpec: null,
    binding: null,
    deliveryLocation: null,
    paymentTerms: null,
    latestProofUrl: null,
    ...overrides,
  };
}

describe("selfCheckFlags", () => {
  it("flags a total that doesn't match quantity × unit price", () => {
    const flags = selfCheckFlags(
      quote({ quantityCps: 750, unitPrice: "2.480", totalAmount: "2200.00" })
    );
    expect(flags.map((f) => f.kind)).toContain("computed_total_mismatch");
  });

  it("does not flag a consistent total", () => {
    const flags = selfCheckFlags(
      quote({ quantityCps: 750, unitPrice: "2.480", totalAmount: "1860.00" })
    );
    expect(flags).toHaveLength(0);
  });

  it("flags a staged payment split that does not add up to the total", () => {
    const flags = selfCheckFlags(
      quote({
        totalAmount: "2840.00",
        depositAmount: "994.00",
        balanceAmount: "1801.00",
      })
    );
    expect(flags.map((flag) => flag.kind)).toContain("payment_split_mismatch");
  });

  it("flags an assumed currency when none was stated", () => {
    const flags = selfCheckFlags(quote({ currency: "USD" }), {
      currencyStated: false,
    });
    expect(flags.map((f) => f.kind)).toContain("currency_defaulted");
  });

  it("does not flag currency when the source stated one", () => {
    const flags = selfCheckFlags(quote({ currency: "USD" }), {
      currencyStated: true,
    });
    expect(flags.map((f) => f.kind)).not.toContain("currency_defaulted");
  });

  it("flags an ambiguous source date", () => {
    const flags = selfCheckFlags(quote({ issueDate: "2034-10-04" }), {
      rawIssueDate: "04/10/2034",
    });
    expect(flags.map((f) => f.kind)).toContain("ambiguous_date");
  });
});

describe("crossCheckQuotes", () => {
  it("flags fields where AI and the regex parser disagree, matched by quantity", () => {
    const ai = [quote({ quantityCps: 750, unitPrice: "2.480", totalAmount: "1860.00" })];
    const regex = [quote({ quantityCps: 750, unitPrice: "2.520", totalAmount: "1890.00" })];
    const [flags] = crossCheckQuotes(ai, regex);
    const fields = flags.map((f) => f.field);
    expect(fields).toContain("unitPrice");
    expect(fields).toContain("totalAmount");
    expect(flags.every((f) => f.kind === "regex_disagrees")).toBe(true);
  });

  it("matches tiers by quantity across a multi-tier list", () => {
    const ai = [
      quote({ quantityCps: 750, unitPrice: "2.480" }),
      quote({ quantityCps: 1500, unitPrice: "2.090" }),
    ];
    const regex = [
      quote({ quantityCps: 1500, unitPrice: "9.990" }), // disagrees
      quote({ quantityCps: 750, unitPrice: "2.480" }), // agrees
    ];
    const result = crossCheckQuotes(ai, regex);
    expect(result[0]).toHaveLength(0); // 750 tier agrees
    expect(result[1].map((f) => f.field)).toContain("unitPrice"); // 1500 tier disagrees
  });

  it("flags a balance where the AI and pattern parser disagree", () => {
    const ai = [quote({ quantityCps: 750, balanceAmount: "1801.00" })];
    const regex = [quote({ quantityCps: 750, balanceAmount: "1846.00" })];
    const [flags] = crossCheckQuotes(ai, regex);
    expect(flags.map((flag) => flag.field)).toContain("balanceAmount");
  });

  it("emits no flags when there's no regex counterpart", () => {
    const ai = [quote({ quantityCps: 750, unitPrice: "2.480" })];
    expect(crossCheckQuotes(ai, [])).toEqual([[]]);
  });
});

describe("currencyStatedIn", () => {
  it("detects currency tokens and symbols", () => {
    expect(currencyStatedIn("750 cps @ USD 2.48")).toBe(true);
    expect(currencyStatedIn("Total: $2,400.00")).toBe(true);
    expect(currencyStatedIn("Price per copy 2.48")).toBe(false);
    expect(currencyStatedIn(null)).toBe(false);
  });
});
