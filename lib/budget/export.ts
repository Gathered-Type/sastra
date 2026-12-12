import "server-only";

import ExcelJS from "exceljs";
import { documentColors, type DocumentColors } from "@/lib/workspace/document-colors";

import type { BudgetLine, BudgetSettings } from "@/lib/budget/queries";
import { budgetGroupLabel, formatAdministrationFeeLabel, sumAmountCents } from "@/lib/budget/compute";
import { partnerFeeCents, type PartnerFeeSchedule, type PartnerPrintOption } from "./print-options";

export type QuotationBranding = {
  accentColor?: string | null;
  colors?: DocumentColors;
  orgName?: string | null;
  preparedByNote?: string | null;
  logo?: { buffer: Buffer; extension: "png" | "jpeg" } | null;
};

const DEFAULT_ACCENT = "FFB65C3A";
const BODY_FONT: Partial<ExcelJS.Font> = { name: "Arial", size: 10, color: { argb: "FF1D2939" } };
const LABEL_FONT: Partial<ExcelJS.Font> = { ...BODY_FONT, size: 9, bold: true, color: { argb: "FF47576B" } };
const HEADER_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEAF0F5" } };
const GROUP_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF4F6F8" } };
const THIN_RULE: Partial<ExcelJS.Border> = { style: "thin", color: { argb: "FFD4DEE7" } };
const RIGHT_ALIGNED: Partial<ExcelJS.Alignment> = { horizontal: "right", vertical: "middle" };
const TOP_WRAPPED: Partial<ExcelJS.Alignment> = { vertical: "top", wrapText: true };

// Excel does not autofit merged cells. Leave room for wrapped labels and descriptions.
function textRowHeight(text: string, charactersPerLine: number): number {
  const lines = text.split(/\r?\n/).reduce((total, line) => total + Math.max(1, Math.ceil(line.length / charactersPerLine)), 0);
  return Math.min(409, 6 + lines * 13);
}

/** Drop the in-app status suffix (e.g. "(finalized)") from a line label. */
function cleanLabel(label: string): string {
  return label.replace(
    /\s*\((?:finalized|estimate|awaiting quote)\)\s*$/i,
    ""
  );
}

/** Normalize a "#RRGGBB" (or "RRGGBB") value into ExcelJS "FFRRGGBB" argb. */
function toArgb(hex: string | null | undefined): string {
  const match = /^#?([0-9a-fA-F]{6})$/.exec((hex ?? "").trim());
  return match ? `FF${match[1].toUpperCase()}` : DEFAULT_ACCENT;
}

/** Read intrinsic pixel dimensions from a PNG or JPEG buffer (best-effort). */
function imageSize(
  buffer: Buffer,
  extension: "png" | "jpeg"
): { width: number; height: number } | null {
  try {
    if (extension === "png") {
      // IHDR width/height live at bytes 16–24 (8-byte sig + 4 len + 4 type).
      return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
    }
    // JPEG: walk the segment markers to the first Start-Of-Frame.
    let offset = 2;
    while (offset < buffer.length) {
      if (buffer[offset] !== 0xff) {
        offset++;
        continue;
      }
      const marker = buffer[offset + 1];
      if (marker >= 0xc0 && marker <= 0xc3) {
        return {
          height: buffer.readUInt16BE(offset + 5),
          width: buffer.readUInt16BE(offset + 7),
        };
      }
      offset += 2 + buffer.readUInt16BE(offset + 2);
    }
  } catch {
    // fall through
  }
  return null;
}

/**
 * Build a printable, branded .xlsx with partner and project details, itemized
 * costs, and any alternative printing quantities. Totals stay live formulas
 * (with cached results) so the file opens with the in-app numbers and remains
 * editable in Excel.
 */
export function buildQuotationWorkbook(
  settings: BudgetSettings,
  items: BudgetLine[],
  projectTitle: string,
  branding: QuotationBranding = {},
  projectKind?: string | null,
  printOptions: Pick<PartnerPrintOption, "quantity" | "label" | "partnerAmountCents" | "shippingCostCents" | "sourceQuoteId">[] = [],
  fee?: PartnerFeeSchedule | null,
): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  wb.creator = branding.orgName || "Sastra";
  const ws = wb.addWorksheet("Quotation", {
    views: [{ showGridLines: false }],
    // Keep the AMOUNT/TOTAL columns on the page when printed or previewed.
    pageSetup: {
      orientation: "portrait",
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      horizontalCentered: true,
      margins: {
        left: 0.5,
        right: 0.5,
        top: 0.6,
        bottom: 0.6,
        header: 0.3,
        footer: 0.3,
      },
    },
  });

  ws.columns = [
    { key: "A", width: 2 },
    { key: "B", width: 34 },
    { key: "C", width: 2 },
    { key: "D", width: 2 },
    { key: "E", width: 9 },
    { key: "F", width: 10 },
    { key: "G", width: 13 },
    { key: "H", width: 2 },
    { key: "I", width: 18 },
    { key: "J", width: 2 },
  ];

  const colors = branding.colors ? documentColors(branding.accentColor || "#B65C3A", branding.colors) : null;
  const accent = toArgb(colors?.accentColor ?? branding.accentColor);
  const totalFill: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: accent } };
  const totalFont: Partial<ExcelJS.Font> = {
    ...BODY_FONT, bold: true, size: 12,
    color: { argb: toArgb(documentColors(`#${accent.slice(2)}`).tableHeaderTextColor) },
  };
  const headerFill: ExcelJS.Fill = colors
    ? { type: "pattern", pattern: "solid", fgColor: { argb: toArgb(colors.tableHeaderColor) } }
    : HEADER_FILL;
  const headerFont: Partial<ExcelJS.Font> = colors
    ? { ...LABEL_FONT, color: { argb: toArgb(colors.tableHeaderTextColor) } }
    : LABEL_FONT;
  const moneyFmt =
    settings.currency === "USD"
      ? '"$"#,##0.00_);("$"#,##0.00);"$"0.00_)'
      : `#,##0.00" ${settings.currency}"`;
  const unitPriceFmt = moneyFmt.replaceAll("0.00", "0.00##");
  const qtyFmt = '_(* #,##0_);_(* (#,##0);_(* "-"??_);_(@_)';
  const hasPrintOptions = printOptions.length > 0;

  function textCell(row: number, start: string, end: string, value: string, font = BODY_FONT) {
    ws.mergeCells(`${start}${row}:${end}${row}`);
    const cell = ws.getCell(`${start}${row}`);
    cell.value = value;
    cell.font = font;
    cell.alignment = { vertical: "middle", wrapText: true };
    return cell;
  }

  function headerRow(row: number, height = 23) {
    ws.getRow(row).height = height;
    for (const column of "BCDEFGHI") {
      const cell = ws.getCell(`${column}${row}`);
      cell.fill = headerFill;
      cell.font = headerFont;
      cell.border = { bottom: THIN_RULE };
    }
  }

  function addAdministrationFee(rowNumber: number, label: string, feeCents: number) {
    textCell(rowNumber, "B", "H", label);
    const amount = ws.getCell(`I${rowNumber}`);
    amount.value = feeCents / 100;
    amount.font = BODY_FONT;
    amount.numFmt = moneyFmt;
    amount.alignment = RIGHT_ALIGNED;
    ws.getRow(rowNumber).height = 19;
  }

  function addTotalRow(rowNumber: number, label: string, value: ExcelJS.CellFormulaValue, kind: "total" | "subtotal" = "total") {
    const font = kind === "total" ? totalFont : { ...BODY_FONT, bold: true };
    const fill = kind === "total" ? totalFill : HEADER_FILL;
    textCell(rowNumber, "B", "H", label, font).fill = fill;
    const amount = ws.getCell(`I${rowNumber}`);
    amount.value = value;
    amount.numFmt = moneyFmt;
    amount.font = font;
    amount.fill = fill;
    amount.alignment = { ...RIGHT_ALIGNED, shrinkToFit: true };
    ws.getRow(rowNumber).height = kind === "total" ? 27 : 23;
  }

  function addQuoteSummaryHeading(rowNumber: number) {
    ws.getRow(rowNumber++).height = 13;
    const heading = textCell(rowNumber, "B", "I", "QUOTE SUMMARY", { ...BODY_FONT, bold: true, size: 12 });
    heading.border = { top: THIN_RULE };
    ws.getRow(rowNumber).height = 23;
    return rowNumber + 1;
  }

  function addProjectTotal(
    rowNumber: number,
    components: string[],
    projectSubtotalCents: number,
    feeCents: number,
    choice?: string,
  ) {
    let totalComponents = components;
    if (fee) {
      if (!choice) {
        addTotalRow(rowNumber, "PROJECT SUBTOTAL BEFORE FEE", {
          formula: components.length ? `ROUND(SUM(${components.join(",")}),2)` : "0",
          result: projectSubtotalCents / 100,
        }, "subtotal");
        totalComponents = [`I${rowNumber++}`];
      }
      const label = formatAdministrationFeeLabel(fee.deductionBps);
      addAdministrationFee(rowNumber, choice ? `${label} · ${choice}` : label, feeCents);
      totalComponents = [...totalComponents, `I${rowNumber++}`];
    }
    addTotalRow(rowNumber, choice ? `PROJECT TOTAL FOR ${choice.toUpperCase()}` : "PROJECT TOTAL", {
      formula: totalComponents.length ? `ROUND(SUM(${totalComponents.join(",")}),2)` : "0",
      result: (projectSubtotalCents + feeCents) / 100,
    });
    return rowNumber + 1;
  }

  // ── Header: org name, title, optional logo, prepared-by ──────────────────
  ws.getRow(1).height = 10;
  const headingEnd = branding.logo ? "G" : "I";
  if (branding.orgName) {
    textCell(2, "B", headingEnd, branding.orgName, { ...BODY_FONT, bold: true });
    ws.getRow(2).height = textRowHeight(branding.orgName, 52);
  } else {
    ws.getRow(2).height = 9;
  }
  textCell(3, "B", headingEnd, "Project quotation", { ...BODY_FONT, bold: true, size: 22 });
  ws.getRow(3).height = 31;
  if (branding.preparedByNote) {
    textCell(4, "B", headingEnd, branding.preparedByNote, { ...LABEL_FONT, bold: false });
  }
  ws.getRow(4).height = branding.preparedByNote ? textRowHeight(branding.preparedByNote, 58) : 9;
  ws.getRow(5).height = 7;
  for (const column of "BCDEFGHI") {
    ws.getCell(`${column}5`).border = { bottom: { style: "medium", color: { argb: accent } } };
  }
  ws.getRow(6).height = 11;

  if (branding.logo) {
    const dims = imageSize(branding.logo.buffer, branding.logo.extension);
    const maxW = 132;
    const maxH = 49;
    let width = maxW;
    let height = maxH;
    if (dims && dims.width > 0 && dims.height > 0) {
      const scale = Math.min(maxW / dims.width, maxH / dims.height);
      width = Math.round(dims.width * scale);
      height = Math.round(dims.height * scale);
    }
    const imageId = wb.addImage({
      buffer: branding.logo.buffer as unknown as ExcelJS.Buffer,
      extension: branding.logo.extension,
    });
    // The logo sits within H:I, inside the print area even at its maximum width.
    ws.addImage(imageId, {
      tl: { col: 7, row: 1 } as ExcelJS.Anchor,
      ext: { width, height },
      editAs: "oneCell",
    });
  }

  // ── Partner and project details ──────────────────────────────────────────
  const contactName = [
    settings.partnerContactFirstName,
    settings.partnerContactLastName,
  ]
    .filter(Boolean)
    .join(" ");
  const partnerDetails = [settings.partnerName, contactName, settings.partnerContactEmail, settings.partnerContact]
    .filter((value): value is string => Boolean(value));
  const description = settings.workDescription?.trim();
  const normalizedTitle = projectTitle.trim().replace(/\s+/g, " ").toLowerCase();
  const projectDetails = [projectTitle];
  if (description && description.replace(/\s+/g, " ").toLowerCase() !== normalizedTitle) {
    projectDetails.push(description);
  }
  let row = 7;
  const projectStart = partnerDetails.length ? "E" : "B";
  if (partnerDetails.length) textCell(row, "B", "C", "PREPARED FOR", LABEL_FONT);
  textCell(row++, projectStart, "I", "PROJECT", LABEL_FONT);
  const sectionName = { ...BODY_FONT, bold: true, size: 12 };
  for (let index = 0; index < Math.max(partnerDetails.length, projectDetails.length); index++, row++) {
    const partner = partnerDetails[index];
    const project = projectDetails[index];
    const font = index === 0 ? sectionName : BODY_FONT;
    if (partner) textCell(row, "B", "C", partner, font).alignment = TOP_WRAPPED;
    if (project) textCell(row, projectStart, "I", project, font).alignment = TOP_WRAPPED;
    ws.getRow(row).height = Math.max(
      index === 0 ? 22 : 19,
      textRowHeight(partner ?? "", index === 0 ? 28 : 34),
      textRowHeight(project ?? "", partnerDetails.length ? 43 : 71),
    );
  }
  ws.getRow(row++).height = 12;

  const subtotalCents = sumAmountCents(items);
  let sharedCostsRow: number | undefined;
  if (items.length || !hasPrintOptions) {
    // ── Itemized costs ───────────────────────────────────────────────────────
    textCell(row, "B", "D", "ITEMIZED COSTS", LABEL_FONT);
    headerRow(row);
    if (!hasPrintOptions) ws.pageSetup.printTitlesRow = `${row}:${row}`;
    for (const [col, label] of [
      ["E", "QTY"],
      ["F", "UNIT"],
      ["G", "UNIT PRICE"],
      ["I", "AMOUNT"],
    ] as const) {
      const cell = ws.getCell(`${col}${row}`);
      cell.value = label;
      cell.alignment = { horizontal: "center", vertical: "middle" };
    }
    row++;

    const subtotalCells: string[] = [];
    const order = ["book_publishing", "additional_media"] as const;

    for (const group of order) {
      const groupItems = items.filter((i) => i.group === group);
      if (groupItems.length === 0) continue;

      textCell(row, "B", "I", budgetGroupLabel(group, projectKind), { ...BODY_FONT, bold: true }).fill = GROUP_FILL;
      ws.getRow(row++).height = 20;

      const firstDataRow = row;
      for (const it of groupItems) {
        const label = cleanLabel(it.label);
        textCell(row, "B", "D", label);
        const qty = ws.getCell(`E${row}`);
        qty.value = Number(it.quantity);
        qty.font = BODY_FONT;
        qty.numFmt = qtyFmt;
        qty.alignment = RIGHT_ALIGNED;
        const unit = ws.getCell(`F${row}`);
        unit.value = it.unit;
        unit.font = BODY_FONT;
        unit.alignment = { horizontal: "center", vertical: "middle" };
        const price = ws.getCell(`G${row}`);
        price.value = Number(it.unitPrice);
        price.font = BODY_FONT;
        price.numFmt = unitPriceFmt;
        price.alignment = RIGHT_ALIGNED;
        const amount = ws.getCell(`I${row}`);
        amount.value = { formula: `ROUND(E${row}*G${row},2)`, result: Number(it.amount) };
        amount.font = BODY_FONT;
        amount.numFmt = moneyFmt;
        amount.alignment = RIGHT_ALIGNED;
        ws.getRow(row++).height = textRowHeight(label, 43);
      }
      const lastDataRow = row - 1;

      ws.getCell(`G${row}`).value = "SUBTOTAL";
      ws.getCell(`G${row}`).font = LABEL_FONT;
      ws.getCell(`G${row}`).alignment = RIGHT_ALIGNED;
      for (const column of "GHI") ws.getCell(`${column}${row}`).border = { top: THIN_RULE };
      const sub = ws.getCell(`I${row}`);
      const subResult = groupItems.reduce((s, i) => s + Number(i.amount), 0);
      sub.value = {
        formula: `SUM(I${firstDataRow}:I${lastDataRow})`,
        result: subResult,
      };
      sub.numFmt = moneyFmt;
      sub.font = { ...BODY_FONT, bold: true };
      sub.alignment = RIGHT_ALIGNED;
      subtotalCells.push(`I${row}`);
      ws.getRow(row++).height = 20;
      ws.getRow(row++).height = 7;
    }

    if (hasPrintOptions) {
      sharedCostsRow = row;
      addTotalRow(row++, "SHARED PROJECT COSTS SUBTOTAL", {
        formula: subtotalCells.length ? `SUM(${subtotalCells.join(",")})` : "0",
        result: subtotalCents / 100,
      }, "subtotal");
    } else {
      if (fee) row = addQuoteSummaryHeading(row);
      row = addProjectTotal(row, subtotalCells, subtotalCents, partnerFeeCents(fee, subtotalCents));
    }
  }

  if (hasPrintOptions) {
    if (sharedCostsRow !== undefined) ws.getRow(row++).height = 11;
    const usesTierShipping = printOptions.some(option => option.shippingCostCents !== undefined);
    const printing = usesTierShipping ? "printing and shipping" : "printing";
    const hasAlternatives = printOptions.length > 1;
    const heading = `${printing.toUpperCase()}${hasAlternatives ? " OPTIONS — CHOOSE ONE OPTION" : ""}`;
    textCell(row, "B", "I", heading, { ...BODY_FONT, bold: true, size: 12 });
    ws.getRow(row++).height = 24;
    textCell(row, "B", "D", "PRINT OPTION", LABEL_FONT);
    headerRow(row);
    for (const [column, label] of [["E", "COPIES"], ["G", "PER COPY"], ["I", "AMOUNT"]] as const) {
      const cell = ws.getCell(`${column}${row}`);
      cell.value = label;
      cell.alignment = { horizontal: "center", vertical: "middle" };
    }
    row++;
    const sortedOptions = [...printOptions].sort((a, b) => a.quantity - b.quantity);
    const quantities = new Map<number, number>();
    for (const { quantity } of sortedOptions) quantities.set(quantity, (quantities.get(quantity) ?? 0) + 1);
    const pricedOptions = sortedOptions.map((option, index) => {
      const optionName = (quantities.get(option.quantity) ?? 0) > 1 ? `Option ${index + 1}` : null;
      const displayLabel = optionName ? `${optionName} · ${option.label}` : option.label;
      textCell(row, "B", "D", displayLabel);
      ws.getCell(`E${row}`).value = option.quantity;
      ws.getCell(`E${row}`).numFmt = qtyFmt;
      ws.getCell(`G${row}`).value = { formula: `I${row}/E${row}`, result: option.partnerAmountCents / 100 / option.quantity };
      ws.getCell(`G${row}`).numFmt = moneyFmt;
      ws.getCell(`I${row}`).value = option.partnerAmountCents / 100;
      ws.getCell(`I${row}`).numFmt = moneyFmt;
      for (const column of ["E", "G", "I"]) {
        const cell = ws.getCell(`${column}${row}`);
        cell.font = BODY_FONT;
        cell.alignment = RIGHT_ALIGNED;
      }
      ws.getRow(row).height = Math.max(20, textRowHeight(displayLabel, 48));

      const optionSubtotalCents = subtotalCents + option.partnerAmountCents;
      const feeCents = partnerFeeCents(fee, optionSubtotalCents, option.sourceQuoteId);
      const components = [`I${row++}`];
      if (sharedCostsRow !== undefined) components.unshift(`I${sharedCostsRow}`);
      const copies = `${option.quantity.toLocaleString("en-US")} ${option.quantity === 1 ? "copy" : "copies"}`;
      const choice = hasAlternatives ? `${copies}${optionName ? ` (${optionName})` : ""}` : undefined;
      return { components, optionSubtotalCents, feeCents, choice };
    });

    row = addQuoteSummaryHeading(row);
    for (const [index, option] of pricedOptions.entries()) {
      if (index > 0) ws.getRow(row++).height = 7;
      row = addProjectTotal(row, option.components, option.optionSubtotalCents, option.feeCents, option.choice);
    }
  }

  ws.pageSetup.printArea = `A1:J${ws.lastRow?.number ?? 1}`;
  return wb;
}
