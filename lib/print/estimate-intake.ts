import type { PrintReviewFlag } from "./review-flags";

export type PrintEstimateNote = {
  quantities: number[];
  referenceTitle: string | null;
};

const copyNumber = /(?<![\p{L}\p{N}$.–—-])(?:\d+(?:\.\d+)?k|\d{1,3}(?:,\d{3}(?!\d))+|\d+)(?![\p{L}\p{N}]|\.\d|,\d{3}(?!\d))/giu;
const listSeparator = /^(?:\s*[,;/]\s*(?:(?:and|or)\s+)?|\s+(?:and|or)\s+)$/i;
const copyUnit = /^\s*(?:copies|copy|cps)\b/i;

function literalCopyLists(text: string): number[][] {
  const lists: number[][] = [];
  let group: number[] = [];
  let groupStart = 0;
  let end = 0;
  let lastUnitEnd = 0;
  for (const match of text.matchAll(copyNumber)) {
    const start = match.index;
    if (!group.length || !listSeparator.test(text.slice(end, start))) {
      group = [];
      groupStart = start;
    }
    const token = match[0].toLowerCase();
    group.push(token.endsWith("k") ? Number(token.slice(0, -1)) * 1000 : Number(token.replaceAll(",", "")));
    end = start + token.length;
    const unit = text.slice(end).match(copyUnit);
    if (unit) {
      const previous = lists.at(-1);
      if (previous && listSeparator.test(text.slice(lastUnitEnd, groupStart))) previous.push(...group);
      else lists.push(group);
      lastUnitEnd = end + unit[0].length;
      group = [];
    }
  }
  if (group.length && !text.slice(0, groupStart).trim() && /^[.!?]?$/.test(text.slice(end).trim())) lists.push(group);
  return lists;
}

/** Keep literal quantities available when AI is unavailable or misses a tier. */
export function readPrintEstimateNote(text: string, extracted?: Partial<PrintEstimateNote>): PrintEstimateNote {
  const valid = (quantity: number) => Number.isInteger(quantity) && quantity > 0 && quantity <= 10_000_000;
  const modelQuantities = Array.isArray(extracted?.quantities) ? extracted.quantities.filter(valid) : [];
  const stated = literalCopyLists(text)
    .filter(list => !modelQuantities.length || list.some(quantity => modelQuantities.includes(quantity)))
    .flat();
  const quantities = [...new Set([...stated, ...modelQuantities])]
    .filter(valid);
  const statedReference = text.match(/\b(?:same|similar)\s+(?=[^\n.!?]{0,48}\b(?:size|specs|specifications|dimensions|paper|binding)\b)[^\n.!?]{1,60}?\b(?:as|to)\s+([^\n,;.!?]{1,200})/i)?.[1];
  const modelReference = typeof extracted?.referenceTitle === "string" ? extracted.referenceTitle.trim().slice(0, 200) : "";
  return { quantities, referenceTitle: modelReference || statedReference?.trim() || null };
}

export function pastedEstimateSourceText(notes: string | null): string | null {
  const match = notes?.match(/^(?:Reused|Pasted) quote for budget planning\.\n\n([\s\S]+)$/);
  return match?.[1] ?? null;
}

/** Explicit reuse language, not an assumption based on matching specifications. */
export function reusedQuoteFlag(text: string, explicitlyReused = false): PrintReviewFlag | null {
  const negated = /\b(?:do\s+not|don't|cannot|can't|not)\s+re[- ]?us(?:e|ed|ing)\b/i.test(text);
  const reuse = !negated && /\bre[- ]?us(?:e|ed|ing)\b[^\n.!?]{0,120}\b(?:quotes?|prices?|pricing|costs?)\b/i.test(text);
  if (!explicitlyReused && !reuse) return null;
  const reference = text.match(/\bsame\s+(?:specs|specifications)\s+as\s+([^\n,.;:]{1,160})/i)?.[1]?.trim();
  return {
    field: "_source",
    kind: "reused_quote",
    note: reference
      ? `Price reused from ${reference}. Check that the specifications still match.`
      : "Price reused from another book. Check that the specifications still match.",
  };
}

export function withQuoteSourceFlag(flags: PrintReviewFlag[], text: string, explicitlyReused = false): PrintReviewFlag[] {
  const flag = reusedQuoteFlag(text, explicitlyReused);
  return flag && !flags.some(item => item.kind === flag.kind) ? [...flags, flag] : flags;
}
