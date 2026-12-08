import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";

import { buildQuotationWorkbook } from "@/lib/budget/export";
import type { BudgetLine, BudgetSettings } from "@/lib/budget/queries";

const settings = { currency: "CAD", partnerName: "Example Turntable Archive" } as BudgetSettings;
const items = [
  { group: "book_publishing", label: "Photo caption review", unit: "pages", quantity: "146", unitPrice: "2.35", amount: "343.10" },
  { group: "book_publishing", label: "Rights clearance", unit: "flat", quantity: "1", unitPrice: "418.27", amount: "418.27" },
  { group: "additional_media", label: "Foley recording", unit: "flat", quantity: "1", unitPrice: "192.50", amount: "192.50" },
  { group: "additional_media", label: "Audio script review", unit: "words", quantity: "6129", unitPrice: "0.08", amount: "490.32" },
] as BudgetLine[];

describe("quotation workbook", () => {
  it("preserves line amounts and the grand total after serializing the editable workbook", async () => {
    const workbook = buildQuotationWorkbook(settings, items, "The Example Sound Atlas");
    const saved = new ExcelJS.Workbook();
    await saved.xlsx.load(await workbook.xlsx.writeBuffer() as ArrayBuffer);
    const sheet = saved.getWorksheet("Quotation")!;
    const lineAmounts: number[] = [];
    let total: ExcelJS.CellFormulaValue | undefined;
    sheet.eachRow(row => {
      const amount = row.getCell("I").value as ExcelJS.CellFormulaValue | null;
      if (amount && typeof amount === "object" && "formula" in amount) {
        if (amount.formula.includes("*")) lineAmounts.push(amount.result as number);
        if (row.getCell("G").value === "TOTAL") total = amount;
      }
    });
    expect(lineAmounts).toEqual([343.1, 418.27, 192.5, 490.32]);
    expect(total?.result).toBeCloseTo(1444.19, 2);
    expect(total?.formula).toMatch(/^SUM\(/);
    sheet.eachRow(row => {
      if (row.getCell("B").value !== "Photo caption review") return;
      expect((row.getCell("I").value as ExcelJS.CellFormulaValue).formula).toMatch(/^ROUND\(E\d+\*G\d+,2\)$/);
    });
  });

  it("exports printing-only options without an empty costs section and keeps project prices editable", async () => {
    const workbook = buildQuotationWorkbook(settings, [], "Example book", {}, undefined, [
      { label: "Printing and shipping", quantity: 1000, partnerAmountCents: 143542, shippingCostCents: 20000 },
      { label: "Printing and shipping", quantity: 2000, partnerAmountCents: 211325, shippingCostCents: 30000 },
    ]);
    const saved = new ExcelJS.Workbook();
    await saved.xlsx.load(await workbook.xlsx.writeBuffer() as ArrayBuffer);
    const sheet = saved.getWorksheet("Quotation")!;
    const labels: string[] = [];
    const projectPrices: number[] = [];
    sheet.eachRow((row) => {
      row.eachCell((cell) => {
        if (typeof cell.value === "string") labels.push(cell.value);
      });
      if (row.getCell("B").value !== "Printing and shipping") return;
      const price = row.getCell("I").value as ExcelJS.CellFormulaValue;
      expect(price.formula).toBe(row.getCell("G").address);
      projectPrices.push(price.result as number);
    });
    expect(labels).not.toContain("ITEMIZED COSTS");
    expect(labels).not.toContain("PROJECT COSTS BEFORE PRINTING");
    expect(labels.join("\n")).not.toContain("project costs above");
    expect(labels).toContain("PRINTING AND SHIPPING OPTIONS — CHOOSE ONE QUANTITY");
    expect(projectPrices).toEqual([1435.42, 2113.25]);
  });
});
