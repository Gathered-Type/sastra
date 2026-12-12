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
  it("adds the fee to the editable grand total and preserves the line amounts", async () => {
    const workbook = buildQuotationWorkbook(settings, items, "The Example Sound Atlas", {}, undefined, [], {
      deductionBps: 1250, base: { subtotalCents: 144419, feeCents: 20632 }, options: {},
    });
    const saved = new ExcelJS.Workbook();
    await saved.xlsx.load(await workbook.xlsx.writeBuffer() as ArrayBuffer);
    const sheet = saved.getWorksheet("Quotation")!;
    const lineAmounts: number[] = [];
    let total: ExcelJS.CellFormulaValue | undefined;
    let fee: ExcelJS.Cell | undefined;
    let feeLabel: ExcelJS.Cell | undefined;
    sheet.eachRow(row => {
      const label = row.getCell("B");
      const amount = row.getCell("I").value as ExcelJS.CellFormulaValue | null;
      if (label.value === "Administration Fee (12.5%)") {
        fee = row.getCell("I");
        feeLabel = label;
      }
      if (amount && typeof amount === "object" && "formula" in amount) {
        if (/^ROUND\(E\d+\*G\d+,2\)$/.test(amount.formula)) lineAmounts.push(amount.result as number);
        if (label.value === "PROJECT TOTAL") total = amount;
      }
    });
    expect(lineAmounts).toEqual([343.1, 418.27, 192.5, 490.32]);
    expect(total?.result).toBe(1650.51);
    expect(total?.formula).toMatch(/^ROUND\(SUM\(/);
    expect(total?.formula).toContain(fee?.address);
    expect(fee?.value).toBe(206.32);
    sheet.eachRow(row => {
      if (row.getCell("B").value !== "Photo caption review") return;
      expect((row.getCell("I").value as ExcelJS.CellFormulaValue).formula).toMatch(/^ROUND\(E\d+\*G\d+,2\)$/);
      expect(feeLabel?.font).toEqual(row.getCell("B").font);
      expect(fee?.font).toEqual(row.getCell("I").font);
      expect(fee?.numFmt).toBe(row.getCell("I").numFmt);
    });
  });

  it("puts the administration fee in the project summary and totals it with the print option", async () => {
    const workbook = buildQuotationWorkbook(settings, items, "Example book", {}, undefined, [
      { sourceQuoteId: "print", label: "Printing", quantity: 1000, partnerAmountCents: 50000 },
    ], {
      deductionBps: 1250,
      base: { subtotalCents: 144419, feeCents: 20632 },
      options: { print: { subtotalCents: 194419, feeCents: 27775 } },
    });
    const saved = new ExcelJS.Workbook();
    await saved.xlsx.load(await workbook.xlsx.writeBuffer() as ArrayBuffer);
    const sheet = saved.getWorksheet("Quotation")!;
    const total = sheet.lastRow!;
    const rows = sheet.getRows(1, total.number)!;
    const summary = rows.find(row => row.getCell("B").value === "QUOTE SUMMARY")!;
    const printRow = rows.find(row => row.getCell("B").value === "Printing")!;
    const shared = rows.find(row => row.getCell("B").value === "SHARED PROJECT COSTS SUBTOTAL")!;
    const printAmount = printRow.getCell("I");
    const subtotal = sheet.getRow(total.number - 2).getCell("I");
    const feeAmount = sheet.getRow(total.number - 1).getCell("I");
    expect(printRow.number).toBeLessThan(summary.number);
    expect(summary.number).toBeLessThan(total.number - 2);
    expect(printAmount.value).toBe(500);
    expect(feeAmount.value).toBe(277.75);
    expect(subtotal.value).toEqual({
      formula: `ROUND(SUM(${shared.getCell("I").address},${printAmount.address}),2)`,
      result: 1944.19,
    });
    expect(total.getCell("B").value).toBe("PROJECT TOTAL");
    expect(total.getCell("I").value).toEqual({
      formula: `ROUND(SUM(${subtotal.address},${feeAmount.address}),2)`,
      result: 2221.94,
    });
  });

  it("exports printing-only options without an empty costs section and keeps project prices editable", async () => {
    const workbook = buildQuotationWorkbook(settings, [], "Example book", {}, undefined, [
      { sourceQuoteId: "small", label: "Printing and shipping", quantity: 1000, partnerAmountCents: 143542, shippingCostCents: 20000 },
      { sourceQuoteId: "large", label: "Printing and shipping", quantity: 2000, partnerAmountCents: 211325, shippingCostCents: 30000 },
    ]);
    const saved = new ExcelJS.Workbook();
    await saved.xlsx.load(await workbook.xlsx.writeBuffer() as ArrayBuffer);
    const sheet = saved.getWorksheet("Quotation")!;
    const rows = sheet.getRows(1, sheet.rowCount)!;
    const labels: string[] = [];
    const projectPrices: number[] = [];
    sheet.eachRow((row) => {
      row.eachCell((cell) => {
        if (typeof cell.value === "string") labels.push(cell.value);
      });
      if (row.getCell("B").value !== "Printing and shipping") return;
      const quantity = Number(row.getCell("E").value);
      const totalRow = rows.find(candidate => candidate.getCell("B").value === `PROJECT TOTAL FOR ${quantity.toLocaleString("en-US")} COPIES`)!;
      const price = totalRow.getCell("I").value as ExcelJS.CellFormulaValue;
      expect(price.formula).toBe(`ROUND(SUM(${row.getCell("I").address}),2)`);
      projectPrices.push(price.result as number);
    });
    expect(labels).not.toContain("ITEMIZED COSTS");
    expect(labels).not.toContain("SHARED PROJECT COSTS SUBTOTAL");
    expect(labels).not.toContain("PROJECT TOTAL");
    expect(labels).toContain("PRINTING AND SHIPPING OPTIONS — CHOOSE ONE OPTION");
    expect(labels).toContain("PROJECT TOTAL FOR 1,000 COPIES");
    expect(labels).toContain("PROJECT TOTAL FOR 2,000 COPIES");
    expect(projectPrices).toEqual([1435.42, 2113.25]);
  });
});
