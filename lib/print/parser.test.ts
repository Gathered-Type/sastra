import { describe, expect, it } from "vitest";

import {
  extractLatestProofUrl,
  parsePrinterQuoteText,
  parsePrinterQuoteTextVariants,
  resolveFinalPrintPaymentAmount,
} from "@/lib/print/parser";

const finalInvoice = `
INVOICE No: #31092203
Issued in: 2031/9/22
Job Description                    ISBN                    Po No.       Qty (cps)        Unite Price (USD) Total Amount (USD)
Sample Bookbinding Diagrams                                                   1750                  2.80             4,900.00
Deposit                                                                                                                    -1,715.00
                                                                                                                 Total:     3,185.00
Spec:
Sample Bookbinding Diagrams
Trim size: 122 x 184 mm portrait
224 PP text + 4 pp Cover
Text: Print 1/1 on 105 gsm natural offset
Cover: Print 4c/0c on 280 gsm card with aqueous coating.
Binding Thread-sewn hardcover
Deliver to Sample Dispatch Bay
Payment term: 35% deposit (USD1715.00) and 65% (3185.00) balance on approved completion
`;

describe("parsePrinterQuoteText", () => {
  it("extracts invoice, quantity, price, specs, and payment terms", () => {
    const parsed = parsePrinterQuoteText(finalInvoice);
    expect(parsed.kind).toBe("final_invoice");
    expect(parsed.invoiceNumber).toBe("31092203");
    expect(parsed.issueDate).toBe("2031-09-22");
    expect(parsed.title).toBe("Sample Bookbinding Diagrams");
    expect(parsed.quantityCps).toBe(1750);
    expect(parsed.unitPrice).toBe("2.800");
    expect(parsed.totalAmount).toBe("4900.00");
    expect(parsed.depositAmount).toBe("1715.00");
    expect(parsed.balanceAmount).toBe("3185.00");
    expect(parsed.trimWidthMm).toBe("122.00");
    expect(parsed.trimHeightMm).toBe("184.00");
    expect(parsed.textPages).toBe(224);
    expect(parsed.coverPages).toBe(4);
    expect(parsed.deliveryLocation).toBe("Sample Dispatch Bay");
  });

  it("derives the remaining balance from a deposit invoice's grand total", () => {
    const parsed = parsePrinterQuoteText(`
INVOICE No: #FO-1937
Issued in: 2032/11/8
Job Description ISBN Po No. Qty (cps) Unite Price (USD) Total Amount (USD)
Sample Exhibit Labels 1250 2.272 2,840.00
Total: 2,840.00
Payment term: 35% deposit (USD 994) and 65% balance after proof approval
`);

    expect(parsed.kind).toBe("deposit_invoice");
    expect(parsed.totalAmount).toBe("2840.00");
    expect(parsed.depositAmount).toBe("994.00");
    expect(parsed.balanceAmount).toBe("1846.00");
  });

  it("never uses a staged grand total as the final payment", () => {
    expect(
      resolveFinalPrintPaymentAmount({
        totalAmount: "2840.00",
        depositAmount: "994.00",
        balanceAmount: null,
      })
    ).toBe("1846.00");
    expect(
      resolveFinalPrintPaymentAmount({
        totalAmount: "2840.00",
        depositAmount: "994.00",
        balanceAmount: "2840.00",
      })
    ).toBe("1846.00");
  });

  it("finds the latest proof link", () => {
    expect(
      extractLatestProofUrl(
        "first https://we.tl/t/old then latest https://we.tl/t/SYNTHETICPROOF0002"
      )
    ).toBe("https://we.tl/t/SYNTHETICPROOF0002");
  });

  it("extracts copied printer email quantity tiers", () => {
    const parsed = parsePrinterQuoteTextVariants(`
Example Weather Log
Trim size: 148 x 223 mm portrait
176 PP text + 4 pp Cover
Text: Print 2/2 on 115 gsm white offset
Cover: Print 4c/0c on 270 gsm card with matte film.
Binding Thread-sewn softcover
Deliver to Example Intake Bay
650 cps @ USD 3.12 per cpy.
1750 cps @ USD 2.24 per cpy.
2750 cps @ USD 1.73 per cpy
`);

    expect(parsed).toHaveLength(3);
    expect(parsed.map((quote) => quote.quantityCps)).toEqual([650, 1750, 2750]);
    expect(parsed.map((quote) => quote.unitPrice)).toEqual([
      "3.120",
      "2.240",
      "1.730",
    ]);
    expect(parsed.map((quote) => quote.totalAmount)).toEqual([
      "2028.00",
      "3920.00",
      "4757.50",
    ]);
    expect(parsed[0].textPages).toBe(176);
    expect(parsed[0].trimWidthMm).toBe("148.00");
    expect(parsed[0].deliveryLocation).toBe("Example Intake Bay");
  });

  it("reads a per-copy price smushed against the unit (e.g. 2.16per cpy)", () => {
    // A sample quote where a tier's price has no space
    // before "per". The regex must still recover 2.16 so the AI backfill has a
    // value to fill from when the model drops it.
    const parsed = parsePrinterQuoteTextVariants(`
Example Ink Atlas
216 PP text + 4 pp Cover
Deliver to Sample Dispatch Bay
1100 cps @ USD 2.64 per cpy
2200 cps @ USD 2.16per cpy
3300 cps @ USD 1.87 per copy
4400 cps @ USD 1.68 per cpy.
`);

    const quantities = parsed.map((quote) => quote.quantityCps);
    for (const q of [1100, 2200, 3300, 4400]) expect(quantities).toContain(q);
    // The smushed 2,200 tier keeps its price rather than dropping to null.
    const tier2200 = parsed.find((quote) => quote.quantityCps === 2200);
    expect(tier2200?.unitPrice).toBe("2.160");
    expect(tier2200?.totalAmount).toBe("4752.00");
  });

  it("extracts tiers and specs from quoted forwarded email text", () => {
    const parsed = parsePrinterQuoteTextVariants(`
---------- Forwarded message ---------
From: Workshop <workshop@example.test>
Subject: Re: Example Weather Log pricing

> Example Weather Log
> Trim size: 148 x 223 mm portrait
> 176 PP text + 4 pp Cover
> Text: Print 2/2 on 115 gsm white offset
> Cover: Print 4c/0c on 270 gsm card with matte film.
> Binding Thread-sewn softcover
> Deliver to Example Intake Bay
> 650 cps @ USD 3.12 per cpy.
> 1750 cps @ USD 2.24 per cpy.
> 2750 cps @ USD 1.73 per cpy
`);

    expect(parsed).toHaveLength(3);
    expect(parsed.map((quote) => quote.quantityCps)).toEqual([650, 1750, 2750]);
    expect(parsed[0].textPages).toBe(176);
    expect(parsed[0].coverPages).toBe(4);
    expect(parsed[0].textSpec).toBe(
      "Print 2/2 on 115 gsm white offset"
    );
    expect(parsed[0].coverSpec).toBe(
      "Print 4c/0c on 270 gsm card with matte film."
    );
    expect(parsed[0].binding).toBe("Thread-sewn softcover");
    expect(parsed[0].deliveryLocation).toBe("Example Intake Bay");
  });

  it("does not take a greeting, sign-off, or email sentence as the book title", () => {
    const tiers = "Size: 125 mm x 190mm\n1400 cps @ USD 2.42 per cpy.";
    for (const opening of [
      "Hello sample editor,",
      "Regards,",
      "Hello sample editor,\nThe example prices follow:",
    ]) {
      const [parsed] = parsePrinterQuoteTextVariants(`${opening}\n${tiers}`);
      expect(parsed.title).toBeNull();
      expect(parsed.quantityCps).toBe(1400);
    }
    const [titled] = parsePrinterQuoteTextVariants(
      `Hello sample editor,\nHere is the sample quote.\nThanks for the Sample Map\n${tiers}`
    );
    expect(titled.title).toBe("Thanks for the Sample Map");
  });

  it("extracts legacy quote specs with units on both trim dimensions", () => {
    const [parsed] = parsePrinterQuoteTextVariants(`
The Example Foldout
Size: 132 mm x 198mm, 120 PP
Color: Cover:4/0,Inside:24 pp 4/4+ 96pp K/K
Paper: Cover: Coated-
290g C1S 4C+ Satin varnish/0c on outside
        Inside: Offset 105g matte stock
Finish: PUR bound softcover
Delivery to Sample Dispatch Bay
6500 cps @ USD 1.28 per cpy.
`);

    expect(parsed.title).toBe("The Example Foldout");
    expect(parsed.quantityCps).toBe(6_500);
    expect(parsed.unitPrice).toBe("1.280");
    expect(parsed.totalAmount).toBe("8320.00");
    expect(parsed.trimWidthMm).toBe("132.00");
    expect(parsed.trimHeightMm).toBe("198.00");
    expect(parsed.textPages).toBe(120);
    expect(parsed.textSpec).toBe(
      "24 pp 4/4+ 96pp K/K; Offset 105g matte stock"
    );
    expect(parsed.coverSpec).toBe(
      "4/0; Coated- 290g C1S 4C+ Satin varnish/0c on outside"
    );
    expect(parsed.binding).toBe("PUR bound softcover");
    expect(parsed.deliveryLocation).toBe("Sample Dispatch Bay");
  });
});
