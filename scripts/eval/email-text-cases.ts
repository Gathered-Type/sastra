/**
 * Committed email-text extraction cases for the live eval (`pnpm eval`). These
 * are synthetic/sample printer emails (no private data), so they're safe to
 * commit. Each case's `expected` lists the tiers the model should return; the
 * eval matches by quantity and compares the listed fields only.
 */

export type ExpectedQuote = {
  quantityCps?: number | null;
  unitPrice?: string | null;
  invoiceNumber?: string | null;
  issueDate?: string | null;
  textPages?: number | null;
  deliveryLocation?: string | null;
};

export type EmailTextCase = {
  name: string;
  text: string;
  expected: ExpectedQuote[];
};

export const EMAIL_TEXT_CASES: EmailTextCase[] = [
  {
    name: "three-tier-plain",
    text: `
Sample Tile Pattern Primer
Trim size: 162 x 244 mm portrait
208 PP text + 4 pp Cover
Text: Print 2/2 on 105 gsm recycled offset
Cover: Print 4c/0c on 310 gsm card with gloss varnish.
Binding Section-sewn softcover
Deliver to Example Freight Staging Desk
780 cps @ USD 3.24 per cpy.
1850 cps @ USD 2.59 per cpy.
3330 cps @ USD 2.03 per cpy
`,
    expected: [
      { quantityCps: 780, unitPrice: "3.240", textPages: 208, deliveryLocation: "Example Freight Staging Desk" },
      { quantityCps: 1850, unitPrice: "2.590" },
      { quantityCps: 3330, unitPrice: "2.030" },
    ],
  },
  {
    name: "forwarded-quoted-tiers",
    text: `
---------- Forwarded message ---------
From: Print Desk <desk@example.test>
Subject: Updated quote for Sample Tile Pattern Primer

> Sample Tile Pattern Primer
> Trim size: 162 x 244 mm portrait
> 208 PP text + 4 pp Cover
> Deliver to Example Freight Staging Desk
> 780 cps @ USD 3.24 per cpy.
> 1850 cps @ USD 2.59 per cpy.
> 3330 cps @ USD 2.03 per cpy
`,
    expected: [
      { quantityCps: 780, unitPrice: "3.240" },
      { quantityCps: 1850, unitPrice: "2.590" },
      { quantityCps: 3330, unitPrice: "2.030" },
    ],
  },
  {
    name: "single-final-invoice",
    text: `
INVOICE No: #31092203
Issued in: 2031/9/22
Sample Bookbinding Diagrams   1750   2.80   4,900.00
Deposit                                     -1,715.00
                                    Total:   3,185.00
Trim size: 122 x 184 mm portrait
224 PP text + 4 pp Cover
Deliver to Sample Dispatch Bay
Payment term: 35% deposit (USD1715.00) and 65% (3185.00) balance on approved completion
`,
    expected: [
      {
        quantityCps: 1750,
        unitPrice: "2.800",
        invoiceNumber: "31092203",
        issueDate: "2031-09-22",
        textPages: 224,
        deliveryLocation: "Sample Dispatch Bay",
      },
    ],
  },
];
