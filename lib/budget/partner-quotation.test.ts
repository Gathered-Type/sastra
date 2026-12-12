import { expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
import type { BudgetLine, BudgetPresentation, BudgetSettings } from "./queries";

const fixture = vi.hoisted(() => ({
  data: {} as { settings: BudgetSettings; items: BudgetLine[]; presentation: BudgetPresentation },
}));
vi.mock("./queries", () => ({ getBudgetData: async () => fixture.data }));
vi.mock("@/lib/workspace/queries", () => ({ getWorkspaceSettings: async () => ({ orgName: "Example organization" }), getDocumentLogoFile: async () => null }));
vi.mock("@/lib/r2", () => ({ getObjectBuffer: vi.fn() }));
import { buildPartnerQuotationBuffer } from "./quotation-file";

// The actual partner export must not leak private finance or add alternative print quantities.
it.each([false, true])("exports private-safe quantity prices with the separate fee set to %s", async (showAdministrationFee) => {
  fixture.data = {
    settings: { currency: "USD", partnerContact: "PRIVATE CONTACT", workDescription: "Public work" } as BudgetSettings,
    items: [
      { category: "translation", group: "book_publishing", label: "INTERNAL LABEL", partnerLabel: "Translation", partnerVisible: true, quantity: "10000", unit: "words", unitPrice: "0.03", partnerUnitPrice: "0.04", amount: "300", notes: "PRIVATE NOTES" },
      { category: "print_ship", group: "book_publishing", label: "PRIVATE PRINTER", partnerVisible: true, quantity: "1", unit: "flat", unitPrice: "3218", amount: "3218" },
      { category: "custom", group: "book_publishing", label: "HIDDEN", partnerVisible: false, quantity: "1", unit: "flat", unitPrice: "100", amount: "100" },
    ] as BudgetLine[],
    presentation: { mode: "itemized", showAdministrationFee, deductionBps: 1250, printOptions: [
      { sourceQuoteId: "private-quote-1", quantity: 1000, printingCostCents: 156000, partnerAmountCents: 180000, label: "Paperback printing", currency: "USD" },
      { sourceQuoteId: "private-quote-middle", quantity: 2000, printingCostCents: 216000, partnerAmountCents: 250000, label: "Paperback printing", currency: "USD" },
      { sourceQuoteId: "private-quote-2", quantity: 3000, printingCostCents: 321800, partnerAmountCents: 310000, label: "Paperback printing", currency: "USD" },
    ] } as BudgetPresentation,
  };
  const buffer = await buildPartnerQuotationBuffer("project", "Example book");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  const sheet = workbook.getWorksheet("Quotation")!;
  const rows = sheet.getRows(1, sheet.rowCount)!;
  const summary = rows.find(row => row.getCell("B").value === "QUOTE SUMMARY")!;
  const choices: { quantity: number; perCopy: ExcelJS.CellFormulaValue; printing: number; project: ExcelJS.CellFormulaValue }[] = [];
  let basePrice: ExcelJS.Cell | undefined;
  const fees: number[] = [];
  sheet.eachRow((row) => {
    if (row.getCell("B").value === "SHARED PROJECT COSTS SUBTOTAL") basePrice = row.getCell("I");
    if (row.getCell("B").value !== "Paperback printing") return;
    expect(row.number).toBeLessThan(summary.number);
    const quantity = row.getCell("E").value as number;
    const copies = `${quantity.toLocaleString("en-US")} copies`;
    const printAmount = row.getCell("I");
    const totalRow = rows.find(candidate => candidate.getCell("B").value === `PROJECT TOTAL FOR ${copies.toUpperCase()}`)!;
    expect(totalRow.number).toBeGreaterThan(summary.number);
    const project = totalRow.getCell("I").value as ExcelJS.CellFormulaValue;
    const components = [basePrice?.address, printAmount.address];
    if (showAdministrationFee) {
      const feeRow = sheet.getRow(totalRow.number - 1);
      expect(feeRow.getCell("B").value).toBe(`Administration Fee (12.5%) · ${copies}`);
      expect(feeRow.getCell("B").font).toEqual(row.getCell("B").font);
      const amount = feeRow.getCell("I");
      fees.push(amount.value as number);
      components.push(amount.address);
    }
    expect(project.formula).toBe(`ROUND(SUM(${components.join(",")}),2)`);
    choices.push({ quantity, perCopy: row.getCell("G").value as ExcelJS.CellFormulaValue, printing: printAmount.value as number, project });
  });
  expect(fees).toEqual(showAdministrationFee ? [40, 25.72, 500] : []);
  expect(choices.map((row) => [row.quantity, row.printing, row.project.result])).toEqual([
    [1000, 1800, showAdministrationFee ? 2240 : 2200],
    [2000, 2500, showAdministrationFee ? 2925.72 : 2900],
    [3000, 3100, showAdministrationFee ? 4000 : 3500],
  ]);
  for (const row of choices) {
    expect(row.perCopy.formula).toMatch(/^I\d+\/E\d+$/);
    expect(row.perCopy.result).toBeCloseTo(row.printing / row.quantity, 10);
  }
  expect((basePrice?.value as ExcelJS.CellFormulaValue)?.result).toBe(400);
  const content = JSON.stringify(sheet.model);
  for (const privateText of ["INTERNAL LABEL", "PRIVATE", "HIDDEN", "private-quote", "printingCostCents", "1560", "3218", "donation"]) expect(content).not.toContain(privateText);
  expect(content).toContain("Public work");
  expect(content).not.toContain('"PROJECT TOTAL"');
});
