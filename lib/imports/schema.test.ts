import { describe, expect, it } from "vitest";

import {
  EXTRACTION_JSON_SCHEMA,
  fillMouPaymentAmounts,
  gateExtractionFormats,
  normalizeExtraction,
} from "@/lib/imports/schema";
import { groupForCategory } from "@/lib/budget/compute";

function schemaComplexity(value: unknown): {
  properties: number;
  optional: number;
  unions: number;
} {
  if (!value || typeof value !== "object") {
    return { properties: 0, optional: 0, unions: 0 };
  }
  const node = value as Record<string, unknown>;
  let properties = 0;
  let optional = 0;
  let unions = Array.isArray(node.type) || Array.isArray(node.anyOf) ? 1 : 0;
  if (node.type === "object" && node.properties) {
    const fields = node.properties as Record<string, unknown>;
    const required = new Set(
      Array.isArray(node.required)
        ? node.required.filter((field): field is string => typeof field === "string")
        : []
    );
    properties += Object.keys(fields).length;
    optional += Object.keys(fields).filter((field) => !required.has(field)).length;
  }
  for (const child of Object.values(node)) {
    if (!child || typeof child !== "object") continue;
    const nested = schemaComplexity(child);
    properties += nested.properties;
    optional += nested.optional;
    unions += nested.unions;
  }
  return { properties, optional, unions };
}

describe("EXTRACTION_JSON_SCHEMA", () => {
  it("keeps Anthropic's compiled grammar free of optional and union parameters", () => {
    const complexity = schemaComplexity(EXTRACTION_JSON_SCHEMA);
    expect(complexity.properties).toBeGreaterThan(0);
    expect(complexity.optional).toBe(0);
    expect(complexity.unions).toBe(0);
  });
});

describe("normalizeExtraction", () => {
  it("normalizes an outgoing invoice for reviewed receipt matching", () => {
    const out = normalizeExtraction({
      documentKind: "invoice",
      invoice: {
        direction: "outgoing",
        invoiceNumber: "00614",
        issueDate: "04/22/2032",
        dueDate: "",
        issuerName: "Workspace Publisher",
        recipientName: "Funding Partner",
        recipientEmail: "finance@example.org",
        projectTitle: "The Example Crane Survey",
        amount: "$14,760",
        currency: "usd",
        description: "Translation and printing",
      },
      agreementType: "mou_only",
      projects: [{ title: "The Example Crane Survey" }],
    });

    expect(out.documentKind).toBe("invoice");
    expect(out.invoice).toMatchObject({
      direction: "outgoing",
      invoiceNumber: "00614",
      issueDate: "2032-04-22",
      dueDate: null,
      amount: 14760,
      currency: "USD",
    });
  });

  it("keeps legacy agreement imports compatible", () => {
    const out = normalizeExtraction({
      agreementType: "mou_only",
      projects: [{ title: "Existing agreement" }],
    });
    expect(out.documentKind).toBe("agreement");
    expect(out.invoice).toBeNull();
  });

  it("coerces numeric strings (with $, commas) into numbers", () => {
    const out = normalizeExtraction({
      agreementType: "mou_only",
      agreementTotalAmount: "14,160",
      paymentProjectIndex: "0",
      mouPaymentSchedule: [
        {
          trigger: "on_signing",
          amount: "7,080",
          dueDate: "",
          notes: "First payment",
        },
      ],
      projects: [
        {
          title: "X",
          wordCount: "37450",
          maxCopies: "1,750",
          completeWithinMonths: "14",
          licenseTermMonths: "42",
          renewalMonths: "18",
          renewalNoticeDays: "45",
          totalAmount: "3,285",
          episodeCount: "17",
          budgetLines: [
            { label: "Editing", category: "editing", unit: "words", quantity: "37,450", unitPrice: "$0.024", amount: "898.80" },
          ],
        },
      ],
    });
    expect(out.agreementTotalAmount).toBe(14160);
    expect(out.paymentProjectIndex).toBe(0);
    expect(out.mouPaymentSchedule[0].amount).toBe(7080);
    expect(out.projects[0].wordCount).toBe(37450);
    expect(out.projects[0]).toMatchObject({
      maxCopies: 1750,
      completeWithinMonths: 14,
      licenseTermMonths: 42,
      renewalMonths: 18,
      renewalNoticeDays: 45,
      totalAmount: 3285,
      episodeCount: 17,
    });
    const line = out.projects[0].budgetLines[0];
    expect(line.quantity).toBe(37450);
    expect(line.unitPrice).toBe(0.024);
    expect(line.amount).toBe(898.8);
  });

  it("maps unknown category → custom and unknown unit → flat", () => {
    const out = normalizeExtraction({
      agreementType: "mou_only",
      projects: [
        {
          title: "X",
          budgetLines: [
            { label: "Misc", category: "marketing", unit: "each", quantity: null, unitPrice: null, amount: 500 },
          ],
        },
      ],
    });
    expect(out.projects[0].budgetLines[0].category).toBe("custom");
    expect(out.projects[0].budgetLines[0].unit).toBe("flat");
  });

  it("preserves a stated total when extracted quantity arithmetic conflicts", () => {
    const out = normalizeExtraction({
      agreementType: "mou_only",
      projects: [
        {
          title: "X",
          budgetLines: [
            {
              label: "Print and ship 1,750 saddle-stitched catalogs",
              category: "print_ship",
              unit: "pages",
              quantity: 36,
              unitPrice: 2475,
              amount: 2475,
            },
          ],
        },
      ],
    });

    expect(out.projects[0].budgetLines[0]).toMatchObject({
      unit: "flat",
      quantity: 1,
      unitPrice: 2475,
      amount: 2475,
    });
    expect(out.projects[0].budgetLines[0].notes).toContain(
      "stated total was preserved as a flat amount"
    );
  });

  it("keeps consistent extracted quantity arithmetic intact", () => {
    const out = normalizeExtraction({
      agreementType: "mou_only",
      projects: [
        {
          title: "X",
          budgetLines: [
            {
              label: "Editing",
              category: "editing",
              unit: "words",
              quantity: 37450,
              unitPrice: 0.024,
              amount: 898.8,
            },
          ],
        },
      ],
    });

    expect(out.projects[0].budgetLines[0]).toMatchObject({
      unit: "words",
      quantity: 37450,
      unitPrice: 0.024,
      amount: 898.8,
      notes: null,
    });
  });

  it("represents an extracted total without a rate as one flat amount", () => {
    const out = normalizeExtraction({
      agreementType: "mou_only",
      projects: [
        {
          title: "X",
          budgetLines: [
            {
              label: "Printing",
              category: "print_ship",
              unit: "pages",
              quantity: null,
              unitPrice: null,
              amount: 2475,
            },
          ],
        },
      ],
    });

    expect(out.projects[0].budgetLines[0]).toMatchObject({
      unit: "flat",
      quantity: 1,
      unitPrice: 2475,
      amount: 2475,
      notes: null,
    });
  });

  it("treats empty strings / missing as null", () => {
    const out = normalizeExtraction({
      agreementType: "mou_only",
      partnerOrg: "",
      contactEmail: null,
      projects: [{ title: "X", description: "", territory: undefined }],
    });
    expect(out.partnerOrg).toBeNull();
    expect(out.contactEmail).toBeNull();
    expect(out.projects[0].description).toBeNull();
    expect(out.projects[0].territory).toBeNull();
  });

  it("normalizes free-text dates to yyyy-mm-dd without timezone drift", () => {
    const out = normalizeExtraction({
      agreementType: "mou_only",
      signedDate: "November 24, 2038",
      projects: [
        { title: "Marsh Sketch Cards", startDate: "2039-03-19", publicationDate: "when the library opens" },
      ],
    });
    expect(out.signedDate).toBe("2038-11-24");
    expect(out.projects[0].startDate).toBe("2039-03-19");
    expect(out.projects[0].publicationDate).toBeNull();
  });

  it("defaults formats to false and respects true", () => {
    const out = normalizeExtraction({
      agreementType: "mou_only",
      projects: [{ title: "X", formats: { print: true } }],
    });
    expect(out.projects[0].formats).toEqual({
      print: true,
      ebook: false,
      audio: false,
      video: false,
    });
  });

  it("falls back to mou_only for an invalid agreement type and rounds ints", () => {
    const out = normalizeExtraction({
      agreementType: "something_else",
      projects: [{ title: "X", maxCopies: 1000.6, wordCount: 37449.4 }],
    });
    expect(out.agreementType).toBe("mou_only");
    expect(out.projects[0].maxCopies).toBe(1001);
    expect(out.projects[0].wordCount).toBe(37449);
  });

  it("defaults projects to an empty array", () => {
    const out = normalizeExtraction({ agreementType: "mou_plus_license" });
    expect(out.projects).toEqual([]);
  });

  it("captures license holder, partner-update date, and computes the due date", () => {
    const out = normalizeExtraction({
      agreementType: "mou_plus_license",
      signedDate: "2042-10-31",
      partnerOrg: "Example Marsh Museum",
      projects: [
        {
          title: "Sample Shadow Puppets",
          licenseHolder: "Example Sound Archive",
          completeWithinMonths: 4,
          partnerUpdateDate: "2043-01-19",
          publicationDate: "",
        },
      ],
    });
    expect(out.projects[0].licenseHolder).toBe("Example Sound Archive");
    expect(out.projects[0].completeWithinMonths).toBe(4);
    expect(out.projects[0].partnerUpdateDate).toBe("2043-01-19");
    expect(out.projects[0].publicationDate).toBe("2043-02-28");
  });

  it("prefers an explicit publication date over the computed one", () => {
    const out = normalizeExtraction({
      agreementType: "mou_only",
      signedDate: "2031-05-22",
      projects: [{ title: "X", completeWithinMonths: 14, publicationDate: "2032-02-17" }],
    });
    expect(out.projects[0].publicationDate).toBe("2032-02-17");
  });

  it("anchors the due date to the start date when there is no signed date", () => {
    // A license with an Effective Date in startDate but no separate signedDate:
    // "within 18 months of the Effective Date" should compute off startDate.
    const out = normalizeExtraction({
      agreementType: "license_only",
      projects: [
        { title: "X", startDate: "2030-04-17", completeWithinMonths: 14, publicationDate: "" },
      ],
    });
    expect(out.projects[0].publicationDate).toBe("2031-06-17"); // start + 14mo
  });

  it("captures license term, auto-renew, renewal terms, and copyright", () => {
    const out = normalizeExtraction({
      agreementType: "license_only",
      projects: [
        {
          title: "X",
          licenseTermMonths: 27,
          autoRenews: true,
          renewalMonths: 9,
          renewalNoticeDays: 21,
          copyrightHolder: "Example Film Library",
          copyrightNotice: "© 2039 Example Film Library. Used with permission.",
        },
      ],
    });
    const p = out.projects[0];
    expect(p.licenseTermMonths).toBe(27);
    expect(p.autoRenews).toBe(true);
    expect(p.renewalMonths).toBe(9);
    expect(p.renewalNoticeDays).toBe(21);
    expect(p.copyrightHolder).toBe("Example Film Library");
    expect(p.copyrightNotice).toBe("© 2039 Example Film Library. Used with permission.");
  });

  it("retains a podcast license's sample delivery, reporting date, and single payment", () => {
    const out = normalizeExtraction({
      agreementType: "license_only",
      signedDate: "2033-10-26",
      partnerOrg: "Sundial Signal Cooperative",
      projects: [
        {
          title: "Station Bells at Dawn",
          kind: "podcast",
          territory: "Ireland",
          formats: { audio: true },
          obligations: [
            {
              clauseRef: "Annex C, item 2",
              kind: "sample_delivery",
              cadence: "standing",
              label: "Archive deposit",
              text: "Deposit an uncompressed pilot in the cooperative archive.",
            },
            {
              clauseRef: "9(d)",
              kind: "analytics_report",
              cadence: "annual",
              firstDueDate: "2035-04-14",
              label: "Annual download summary",
              text: "Provide a download summary each April to the archive committee.",
            },
          ],
        },
      ],
      mouPaymentSchedule: [
        { trigger: "custom", amount: 760.4, dueDate: "2034-02-17", notes: "Pay when the pilot is archived" },
      ],
    });
    expect(out.projects[0]).toMatchObject({
      kind: "podcast",
      territory: "Ireland",
      obligations: [
        {
          clauseRef: "Annex C, item 2",
          kind: "sample_delivery",
          cadence: "standing",
          firstDueDate: null,
          label: "Archive deposit",
          text: "Deposit an uncompressed pilot in the cooperative archive.",
        },
        {
          clauseRef: "9(d)",
          cadence: "annual",
          firstDueDate: "2035-04-14",
        },
      ],
    });
    expect(out.mouPaymentSchedule).toMatchObject([
      { trigger: "custom", amount: 760.4, dueDate: "2034-02-17" },
    ]);
  });

  it("drops obligations with empty text and defaults invalid kind/cadence", () => {
    const out = normalizeExtraction({
      agreementType: "mou_only",
      projects: [
        {
          title: "X",
          kind: "movie",
          obligations: [
            { clauseRef: "1", kind: "bogus", cadence: "hourly", label: "Real", text: "keep me" },
            { clauseRef: "2", kind: "attribution", cadence: "standing", label: "Empty", text: "" },
          ],
        },
      ],
    });
    expect(out.projects[0].kind).toBeNull(); // invalid kind → null
    expect(out.projects[0].obligations).toHaveLength(1);
    expect(out.projects[0].obligations[0].kind).toBe("other"); // invalid → other
    expect(out.projects[0].obligations[0].cadence).toBe("standing"); // invalid → standing
  });

  it("keeps monthly/annual report cadences (recurring reminders)", () => {
    const out = normalizeExtraction({
      agreementType: "mou_only",
      projects: [
        {
          title: "X",
          obligations: [
            { clauseRef: "5", kind: "analytics_report", cadence: "monthly", label: "Monthly report", text: "monthly stats" },
            { clauseRef: "6", kind: "analytics_report", cadence: "annual", label: "Annual report", text: "annual summary" },
          ],
        },
      ],
    });
    expect(out.projects[0].obligations.map((o) => o.cadence)).toEqual([
      "monthly",
      "annual",
    ]);
    expect(out.projects[0].obligations.map((o) => o.firstDueDate)).toEqual([
      null,
      null,
    ]);
  });

  it("preserves an agreement-stated first report deadline", () => {
    const out = normalizeExtraction({
      agreementType: "license_only",
      projects: [
        {
          title: "X",
          obligations: [
            {
              clauseRef: "7",
              kind: "analytics_report",
              cadence: "annual",
              firstDueDate: "October 21, 2035",
              label: "Annual report",
              text: "Submit the example archive summary by September 12 each year.",
            },
          ],
        },
      ],
    });

    expect(out.projects[0].obligations[0].firstDueDate).toBe("2035-10-21");
  });

  it("normalizes extracted MoU payment schedule rows", () => {
    const out = normalizeExtraction({
      agreementType: "mou_only",
      mouPaymentSchedule: [
        {
          trigger: "on_completion",
          amount: "$700",
          dueDate: "Mar. 14 2038",
          notes: "example final payment",
        },
      ],
      projects: [{ title: "X" }],
    });
    expect(out.mouPaymentSchedule).toEqual([
      {
        deliveryRequirements: [],
        sourceClause: null,
        trigger: "on_completion",
        amount: 700,
        dueDate: "2038-03-14",
        notes: "example final payment",
      },
    ]);
  });

  it("promotes a legacy per-project payment schedule without duplicating it", () => {
    const out = normalizeExtraction({
      agreementType: "mou_only",
      projects: [
        {
          title: "Legacy project",
          totalAmount: 500,
          mouPaymentSchedule: [
            {
              trigger: "on_signing",
              amount: 500,
              dueDate: "2025-01-01",
              notes: "legacy",
            },
          ],
        },
      ],
    });
    expect(out.agreementTotalAmount).toBe(500);
    expect(out.paymentProjectIndex).toBe(0);
    expect(out.mouPaymentSchedule).toHaveLength(1);
  });

  it("keeps one shared payment schedule for a print, audio, and article commission", () => {
    const out = normalizeExtraction({
      agreementType: "mou_only",
      partnerOrg: "Glass Marsh Society",
      signedDate: "2034-04-23",
      agreementTotalAmount: "12639",
      paymentProjectIndex: "",
      mouPaymentSchedule: [
        { trigger: "on_signing", amount: "3600", notes: "Research allocation" },
        { trigger: "custom", amount: "2705", dueDate: "2034-09-09", notes: "Pay after recording review" },
        { trigger: "on_completion", amount: "6334", notes: "Pay after acceptance of the commissioned works" },
      ],
      projects: [
        {
          title: "How Mudflats Change",
          kind: "article",
          totalAmount: "1765",
          completeWithinMonths: "4",
          rightsGrantedByAgreement: false,
        },
        {
          title: "Night Buoys",
          kind: "podcast",
          episodeCount: "7",
          episodeCountMode: "additional",
          totalAmount: "4391",
          publicationDate: "2035-08-15",
          rightsGrantedByAgreement: true,
          formats: { audio: true },
        },
        {
          title: "Dune Plot Fieldbook",
          kind: "book",
          totalAmount: "6483",
          completeWithinMonths: "10",
          rightsGrantedByAgreement: true,
          formats: { print: true },
        },
      ],
    });

    expect(out.projects.map(({ kind, publicationDate }) => [kind, publicationDate])).toEqual([
      ["article", "2034-08-23"],
      ["podcast", "2035-08-15"],
      ["book", "2035-02-23"],
    ]);
    expect(out.projects[1]).toMatchObject({ episodeCount: 7, episodeCountMode: "additional" });
    expect(out.projects.reduce((sum, project) => sum + (project.totalAmount ?? 0), 0)).toBe(12639);
    expect(out.mouPaymentSchedule.map(({ amount }) => amount)).toEqual([3600, 2705, 6334]);
    expect(out.paymentProjectIndex).toBeNull();
  });

  it("splits a grant application budget table into one project per line-item", () => {
    const out = normalizeExtraction({
      documentKind: "agreement",
      agreementType: "mou_only",
      partnerOrg: "Example Cogwheel Fund",
      signedDate: "", // the requested funds have yet to be awarded
      documentTitle: "Example Workshop Proposal",
      agreementTotalAmount: "35980",
      projects: [
        {
          title: "Film eleven sample repair demonstrations",
          kind: "video_series",
          episodeCount: "11",
          totalAmount: "7940",
          budgetLines: [
            { label: "Demonstration filming", category: "video_series", unit: "flat", amount: "7940" },
          ],
        },
        {
          title: "Draft the example park bulletin",
          kind: "article",
          totalAmount: "3275",
          budgetLines: [
            { label: "Research and draft the dispatch", category: "custom", unit: "flat", amount: "3275" },
          ],
        },
        {
          title: "Translate the Sample Folding Card Atlas",
          kind: "book",
          totalAmount: "18450",
          budgetLines: [
            { label: "Atlas translation", category: "translation", unit: "flat", amount: "18450" },
          ],
        },
        {
          title: "Index a sample picture collection",
          kind: "other",
          totalAmount: "6315",
          budgetLines: [
            { label: "Photo indexing", category: "custom", unit: "flat", amount: "6315" },
          ],
        },
      ],
    });

    expect(out.projects).toHaveLength(4);
    expect(out.projects.map((project) => project.kind)).toEqual([
      "video_series", "article", "book", "other",
    ]);
    expect(out.projects.map((project) => project.totalAmount)).toEqual([
      7940, 3275, 18450, 6315,
    ]);
    expect(out.projects.reduce((sum, project) => sum + (project.totalAmount ?? 0), 0)).toBe(35980);
    expect(out.agreementTotalAmount).toBe(35980);
    expect(out.signedDate).toBeNull();
    expect(out.projects[0].budgetLines[0].amount).toBe(7940);
    expect(out.projects[0].episodeCount).toBe(11);
  });

  it("is idempotent — re-normalizing its own output does not throw (getImport round-trip)", () => {
    // getImport() re-runs normalizeExtraction on the STORED extraction every time
    // the review page loads. A normalized agreement stores invoice: null, which
    // must survive a second pass (regression: the review page crashed with a
    // ZodError "invoice: expected object, received null").
    const first = normalizeExtraction({
      documentKind: "agreement",
      agreementType: "mou_only",
      partnerOrg: "Example Exhibit Fund",
      projects: [{ title: "Grant work", totalAmount: "36000" }],
    });
    expect(first.invoice).toBeNull();
    expect(() => normalizeExtraction(first)).not.toThrow();
    const second = normalizeExtraction(first);
    expect(second).toEqual(first);
  });

  it("re-normalizes a stored invoice extraction without dropping the invoice", () => {
    const first = normalizeExtraction({
      documentKind: "invoice",
      invoice: {
        direction: "outgoing",
        invoiceNumber: "00614",
        issueDate: "04/22/2032",
        amount: "500",
        currency: "USD",
      },
      projects: [{ title: "Invoice work" }],
    });
    expect(first.invoice?.invoiceNumber).toBe("00614");
    const second = normalizeExtraction(first);
    expect(second.invoice).toMatchObject({ invoiceNumber: "00614", issueDate: "2032-04-22" });
    expect(second).toEqual(first);
  });

  it("splits overlapping fee groups and reconciles the rounding remainder", () => {
    const projects = [
      { title: "Tidepool Signals", kind: "podcast" },
      { title: "North Pier Field Notes", kind: "book" },
      { title: "Cedar Flags", kind: "article" },
    ];
    const out = normalizeExtraction({
      agreementType: "license_only",
      agreementTotalAmount: "422.83",
      sharedFees: [
        {
          label: "Map verification",
          category: "custom",
          amount: "285.14",
          appliesToTitles: ["Cedar Flags", "Tidepool Signals"],
        },
        {
          label: "Archive registration",
          category: "custom",
          amount: "137.69",
          appliesToTitles: [],
        },
      ],
      projects: projects.map((project) => ({ ...project, currency: "CAD" })),
    });

    expect(out.projects.map(({ budgetLines }) => budgetLines.map(({ amount }) => amount))).toEqual([
      [142.57, 45.9],
      [45.9],
      [142.57, 45.89],
    ]);
    expect(out.projects.reduce((sum, project) => sum + (project.totalAmount ?? 0), 0))
      .toBeCloseTo(422.83, 2);
    expect(out.projects.every(({ currency }) => currency === "CAD")).toBe(true);
  });
});

describe("gateExtractionFormats", () => {
  it("zeroes format rights for a funding MoU with a separate unsecured license, but keeps copies + budget", () => {
    const gated = gateExtractionFormats(
      normalizeExtraction({
        agreementType: "mou_plus_license",
        signedDate: "2041-11-26",
        partnerOrg: "Example Magnet Museum",
        projects: [
          {
            title: "Sample Semaphore Display",
            licenseHolder: "Example Bird Sound Archive",
            rightsGrantedByAgreement: false,
            maxCopies: 360,
            formats: { audio: true, video: true },
            budgetLines: [
              { label: "Caption review", category: "custom", unit: "flat", amount: 237.85 },
              { label: "Sound mix", category: "custom", unit: "flat", amount: 613.2 },
            ],
          },
        ],
      })
    );
    expect(gated.projects[0].formats).toEqual({
      print: false,
      ebook: false,
      audio: false,
      video: false,
    });
    expect(gated.projects[0].maxCopies).toBe(360);
    expect(gated.projects[0].budgetLines.map(({ label, amount }) => [label, amount])).toEqual([
      ["Caption review", 237.85],
      ["Sound mix", 613.2],
    ]);
  });

  it("keeps formats for a public-domain mou_only (no external license needed)", () => {
    const gated = gateExtractionFormats(
      normalizeExtraction({
        agreementType: "mou_only",
        projects: [{ title: "X", licenseHolder: "", rightsGrantedByAgreement: true, formats: { print: true } }],
      })
    );
    expect(gated.projects[0].formats.print).toBe(true);
  });

  it("keeps formats for a signed license_only", () => {
    const gated = gateExtractionFormats(
      normalizeExtraction({
        agreementType: "license_only",
        signedDate: "2025-01-01",
        projects: [{ title: "X", rightsGrantedByAgreement: true, formats: { print: true, ebook: true } }],
      })
    );
    expect(gated.projects[0].formats.print).toBe(true);
  });

  it("keeps formats for a license_only even without a detected signed date", () => {
    // The document IS the license; it grants the formats it names regardless of
    // whether a signature date was parsed out.
    const gated = gateExtractionFormats(
      normalizeExtraction({
        agreementType: "license_only",
        projects: [{ title: "X", rightsGrantedByAgreement: true, formats: { print: true } }],
      })
    );
    expect(gated.projects[0].formats.print).toBe(true);
  });
});

describe("podcast license extraction (episodes, non-commercial, split total)", () => {
  it("keeps episodeCount and nonCommercialOnly", () => {
    const out = normalizeExtraction({
      agreementType: "license_only",
      projects: [
        {
          title: "What the Rain Gauge Heard",
          kind: "podcast",
          episodeCount: 19,
          nonCommercialOnly: true,
        },
      ],
    });
    expect(out.projects[0].episodeCount).toBe(19);
    expect(out.projects[0].nonCommercialOnly).toBe(true);
  });

  it("defaults episodeCount null and nonCommercialOnly false when absent", () => {
    const out = normalizeExtraction({
      agreementType: "license_only",
      projects: [{ title: "A book" }],
    });
    expect(out.projects[0].episodeCount).toBeNull();
    expect(out.projects[0].episodeCountMode).toBe("total");
    expect(out.projects[0].nonCommercialOnly).toBe(false);
  });

  it("splits a known total across equal payment tranches", () => {
    const filled = fillMouPaymentAmounts(
      normalizeExtraction({
        agreementType: "license_only",
        agreementTotalAmount: 612.72,
        mouPaymentSchedule: [
          { trigger: "custom", amount: null, dueDate: "2035-08-09", notes: "Trailer approval" },
          { trigger: "custom", amount: null, dueDate: "2036-03-26", notes: "Audio master delivery" },
          { trigger: "on_completion", amount: null, dueDate: "", notes: "Archive handoff" },
        ],
        projects: [{ title: "Bridges at Low Water" }],
      })
    );
    expect(filled.mouPaymentSchedule.map((m) => m.amount)).toEqual([
      204.24, 204.24, 204.24,
    ]);
  });

  it("does not override tranche amounts the model already provided", () => {
    const filled = fillMouPaymentAmounts(
      normalizeExtraction({
        agreementType: "license_only",
        agreementTotalAmount: 900,
        mouPaymentSchedule: [
          { trigger: "on_signing", amount: 600, dueDate: "", notes: "" },
          { trigger: "on_completion", amount: null, dueDate: "", notes: "" },
        ],
        projects: [
          {
            title: "X",
          },
        ],
      })
    );
    expect(filled.mouPaymentSchedule.map((m) => m.amount)).toEqual([
      600, null,
    ]);
  });

  it("fills percentage installments despite a separate known fee in the schedule", () => {
    const filled = fillMouPaymentAmounts(normalizeExtraction({
      agreementTotalAmount: 8884.25,
      projects: [{ title: "Paper Observatory", currency: "USD" }],
      mouPaymentSchedule: [
        { trigger: "custom", dueDate: "2032-12-11", amount: null, notes: "28% of the total payment after pilot review" },
        { trigger: "custom", dueDate: "2032-10-21", amount: 318.04, notes: "Archive access fee" },
        { trigger: "on_completion", amount: null, notes: "Remaining 72% of the total payment on delivery" },
      ],
    }));
    expect(filled.mouPaymentSchedule.map((row) => row.amount)).toEqual([2487.59, 318.04, 6396.66]);
  });
});

describe("groupForCategory", () => {
  it("routes media categories to additional_media", () => {
    expect(groupForCategory("audiobook")).toBe("additional_media");
    expect(groupForCategory("video_series")).toBe("additional_media");
  });
  it("routes everything else to book_publishing", () => {
    expect(groupForCategory("translation")).toBe("book_publishing");
    expect(groupForCategory("print_ship")).toBe("book_publishing");
    expect(groupForCategory("custom")).toBe("book_publishing");
  });
});
