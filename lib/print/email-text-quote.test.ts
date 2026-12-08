import { describe, expect, it } from "vitest";

import { parsedTextQuotes, quoteExtractionText } from "./email-text-quote";
import { reusedQuoteFlag, withQuoteSourceFlag } from "./estimate-intake";

const olderQuote = [
  "From: Example Rights Contact <rights-contact@example.test>",
  "Date: March 19, 2031",
  "Subject: Re: Example Ink Atlas",
  "1250 cps @ USD 2.08 per cpy.",
  "3750 cps @ USD 1.18 per cpy.",
].join("\n");

describe("printer email quote source text", () => {
  it("preserves reused planning prices and specifications when AI is unavailable, without mistaking matching specs for permission to reuse prices", () => {
    const note = `Example Fish Census uses the same specifications as Example Water Atlas. Please re-use the quote below:
Example Fish Census
Size: 182 × 257 mm
Cover pages: 4
Estimated target-language pages: 144 (budget estimate only; final layout pending).
Text paper: Print 2/2 on 95 gsm cream offset
Cover paper: Print 4c/0c on 245 gsm textured card with aqueous coating
Binding: Thread-sewn softcover
Delivery: Delivery to Example Receiving Counter
625 cps @ USD 4.36 per cpy, Total USD 2725
1720 cps @ USD 2.15 per cpy, Total USD 3698
2860 cps @ USD 1.63 per cpy, Total USD 4661.80`;
    const quotes = parsedTextQuotes(note);
    expect(quotes.map(quote => [quote.quantityCps, quote.unitPrice, quote.totalAmount])).toEqual([
      [625, "4.360", "2725.00"], [1720, "2.150", "3698.00"], [2860, "1.630", "4661.80"],
    ]);
    expect(quotes[0]).toMatchObject({ textPages: 144, coverPages: 4, trimWidthMm: "182.00", trimHeightMm: "257.00",
      textSpec: "Print 2/2 on 95 gsm cream offset", binding: "Thread-sewn softcover", deliveryLocation: "Example Receiving Counter" });
    expect(quotes[0].coverSpec).toContain("245 gsm");
    const flags = withQuoteSourceFlag([], note);
    expect(flags).toEqual([expect.objectContaining({ kind: "reused_quote", note: expect.stringContaining("Example Water Atlas") })]);
    expect(withQuoteSourceFlag(flags, note)).toHaveLength(1);
    expect(reusedQuoteFlag("Use the same specs as Example Water Atlas. Please request a new price.")).toBeNull();
    expect(reusedQuoteFlag("Do not reuse the quote. Request a fresh price.")).toBeNull();
    expect(reusedQuoteFlag("625 copies at USD 4.36", true)).toHaveProperty("kind", "reused_quote");
  });
  it("does not refresh old quote tiers from a routine reply's quoted history", () => {
    const body = [
      "Hello ExampleEditor,",
      "",
      "The sample text proof will be ready for approval next week.",
      "",
      olderQuote,
    ].join("\n");

    expect(quoteExtractionText(body)).not.toContain("1250 cps");
    expect(parsedTextQuotes(body)).toEqual([]);
  });

  it("extracts a new price in the latest reply without rereading older tiers", () => {
    const body = [
      "The revised price is 2750 cps @ USD 1.73 per cpy.",
      "",
      olderQuote,
    ].join("\n");

    expect(parsedTextQuotes(body).map((quote) => quote.quantityCps)).toEqual([2750]);
  });

  it("preserves the full body for a deliberate forwarded quote", () => {
    const body = ["FYI", "", "---------- Forwarded message ----------", olderQuote].join(
      "\n"
    );

    expect(
      parsedTextQuotes(body, { includeQuotedHistory: true }).map(
        (quote) => quote.quantityCps
      )
    ).toEqual([1250, 3750]);
  });
});
