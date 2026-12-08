import { describe, expect, it } from "vitest";

import {
  blueprintBudgetTotals,
  blueprintUnitNames,
  projectBlueprintSchema,
} from "./project-blueprint";

describe("project blueprints", () => {
  it("generates numbered units and totals internal and partner video costs", () => {
    const blueprint = projectBlueprintSchema.parse({
      title: "Example Exhibit Clips",
      kind: "video_series",
      videoProductionMode: "original",
      unitCount: 17,
      unitName: "Clip",
      partnerName: "Example Model Museum",
      budgetLines: [
        {
          label: "Models and shot lists",
          category: "video_series",
          unit: "flat",
          quantity: 17,
          unitPrice: 7.8,
          partnerUnitPrice: 11.5,
        },
        {
          label: "Tabletop stop-motion animation",
          category: "video_series",
          unit: "flat",
          quantity: 17,
          unitPrice: 23.5,
          partnerUnitPrice: 32,
        },
        {
          label: "Foley and scene assembly",
          category: "video_series",
          unit: "flat",
          quantity: 17,
          unitPrice: 11.4,
          partnerUnitPrice: 16.25,
        },
        {
          label: "Exhibit playback checks",
          category: "video_series",
          unit: "flat",
          quantity: 17,
          unitPrice: 4.2,
          partnerUnitPrice: 7.75,
        },
      ],
    });

    expect(blueprint.status).toBe("proposal");
    expect(blueprintUnitNames(blueprint)).toHaveLength(17);
    expect(blueprintUnitNames(blueprint).at(-1)).toBe("Clip 17");
    expect(blueprintBudgetTotals(blueprint.budgetLines)).toEqual({
      internalCents: 79_730,
      partnerCents: 114_750,
    });
  });

  it("totals word-driven and flat lines in an article budget", () => {
    const blueprint = projectBlueprintSchema.parse({
      title: "Sample Weaving Pattern Book",
      kind: "article",
      unitCount: 9,
      unitName: "Article",
      workflow: "article_translation",
      wordCount: 7_560,
      partnerName: "Example Thread Workshop",
      budgetLines: [
        {
          label: "Translate planting notes",
          category: "translation",
          unit: "words",
          quantity: 7_560,
          unitPrice: 0.072,
          partnerUnitPrice: 0.096,
        },
        {
          label: "Check botanical terminology",
          category: "editing",
          unit: "words",
          quantity: 7_560,
          unitPrice: 0.016,
          partnerUnitPrice: 0.031,
        },
        {
          label: "Proofread captions",
          category: "proofreading",
          unit: "words",
          quantity: 7_560,
          unitPrice: 0.0065,
          partnerUnitPrice: 0.012,
        },
        {
          label: "Index and package the field cards",
          category: "project_management",
          unit: "project",
          quantity: 1,
          unitPrice: 115,
          partnerUnitPrice: 184,
        },
      ],
    });

    expect(blueprintBudgetTotals(blueprint.budgetLines)).toEqual({
      internalCents: 82_942,
      partnerCents: 123_484,
    });
  });

  it("rejects a partial unit-title list", () => {
    expect(() =>
      projectBlueprintSchema.parse({
        title: "Article batch",
        kind: "article",
        unitCount: 2,
        unitTitles: ["Only one"],
        budgetLines: [
          {
            label: "Translation",
            category: "translation",
            unit: "words",
            quantity: 1_000,
            unitPrice: 0.03,
          },
        ],
      })
    ).toThrow(/exactly unitCount/i);
  });
});
