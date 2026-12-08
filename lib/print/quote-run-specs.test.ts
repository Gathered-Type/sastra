import { describe, expect, it } from "vitest";

import {
  quoteHasProductionSpecs,
  quoteRunSpecPatch,
  runQuotedTextPages,
} from "./quote-run-specs";

describe("quoteRunSpecPatch", () => {
  it("converts quote millimetres to run inches and carries reviewed specs", () => {
    const quote = {
      trimWidthMm: "132.00",
      trimHeightMm: "198.00",
      textPages: 120,
      coverPages: null,
      textSpec: "24 pp 4/4 + 96 pp K/K; Offset 105g matte stock",
      coverSpec: "4/0; Coated 290g C1S with satin varnish",
      binding: "PUR bound softcover",
      deliveryLocation: "Sample Dispatch Bay",
    };

    expect(quoteRunSpecPatch(quote)).toEqual({
      trimWidthIn: "5.20",
      trimHeightIn: "7.80",
      quotedTextPages: 120,
      textPaper: quote.textSpec,
      coverPaper: quote.coverSpec,
      binding: quote.binding,
      deliveryLocation: quote.deliveryLocation,
    });
    expect(quoteHasProductionSpecs(quote)).toBe(true);
  });

  it("does not erase run specs when an accepted quote omits them", () => {
    const quote = {
      trimWidthMm: null,
      trimHeightMm: null,
      textPages: null,
      coverPages: null,
      textSpec: null,
      coverSpec: null,
      binding: null,
      deliveryLocation: null,
    };

    expect(quoteRunSpecPatch(quote)).toEqual({});
    expect(quoteHasProductionSpecs(quote)).toBe(false);
  });
});

describe("runQuotedTextPages", () => {
  const quote = (reviewStatus: string, textPages: number | null) => ({
    reviewStatus,
    textPages,
  });

  it("uses an unreviewed quote's pages when the run has none recorded", () => {
    expect(
      runQuotedTextPages({ quotedTextPages: null }, [
        quote("rejected", 200),
        quote("suggested", 84),
      ])
    ).toBe(84);
  });

  it("prefers the accepted quote and treats zero as unknown", () => {
    expect(
      runQuotedTextPages({ quotedTextPages: 90 }, [
        quote("suggested", 84),
        quote("accepted", 96),
      ])
    ).toBe(96);
    expect(runQuotedTextPages({ quotedTextPages: 0 }, [])).toBeNull();
  });
});
