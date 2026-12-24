/**
 * Which emailed PDFs are worth reading as a printer's quote or invoice.
 *
 * Printers and the team also email whole books, covers, and endpapers in the
 * same threads. Reading a 130-page book as a quote cost about 90 times as much
 * as reading an invoice, and found nothing. Only files that arrive by email
 * are screened; a file a manager chooses to read is always read.
 *
 * Pure so the rules stay testable.
 */
import { noul } from "@typesafe-ai/sdk";

/** Real invoices and quotes have one or two pages; book interiors start at 75. */
export const QUOTE_MAX_PAGES = 30;

/**
 * Below this Jev probability the file is not read. On 31 real attachments,
 * jev-1.16.0 gave every invoice 0.97 or more and everything else 0.01 or less.
 */
export const QUOTE_SKIP_MAX = 0.15;

const PRESCREEN_CHARS = 3_000;

export function quotePrescreenState(file: { name: string; pages: number | null; text: string }) {
  return { fileName: file.name, pages: file.pages, text: file.text.slice(0, PRESCREEN_CHARS) };
}

export function quotePrescreenQuestions() {
  return {
    isQuoteOrInvoice: noul(
      "Is the PDF a price quote, an invoice, or a payment request from a printing company?",
      {
        true: "Its text lists prices, quantities, totals, a deposit, or bank details for a print order, or its name says quote, quotation, or invoice.",
        false: "It is the book itself or artwork for it: pages, a cover, endpapers, a proof, or a sample.",
      }
    ),
  };
}

/** A missing judgment reads the file, as every Jev check does. */
export function shouldSkipQuoteFile(
  judgment: { isQuoteOrInvoice: { noul: number } } | null | undefined
): boolean {
  const probability = judgment?.isQuoteOrInvoice?.noul;
  return typeof probability === "number" && probability < QUOTE_SKIP_MAX;
}
