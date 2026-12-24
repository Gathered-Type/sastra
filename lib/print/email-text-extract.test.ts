import { beforeEach, expect, it, vi } from "vitest";
import { printRuns } from "@/lib/db/schema";

const m = vi.hoisted(() => ({ ai: vi.fn(), select: vi.fn(), insert: vi.fn(), job: vi.fn(), relink: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { select: m.select, insert: m.insert } }));
vi.mock("./extraction-jobs", async (original) => ({
  ...await original<typeof import("./extraction-jobs")>(),
  getOrCreateExtractionJob: m.job,
}));
vi.mock("@/lib/ai/openrouter", () => ({ aiStructured: m.ai }));
vi.mock("@/lib/document-learning/service", () => ({ localDocumentGuidance: async () => "" }));
vi.mock("./relink-text-quotes", () => ({ relinkTextQuotes: m.relink }));
vi.mock("./extract", () => ({ upsertEmailSuggestedQuote: vi.fn() }));
import { extractTextQuoteSuggestions, runTextQuoteExtraction } from "./email-text-extract";

beforeEach(() => vi.clearAllMocks());
const scope = { projectId: "project", runId: "request", actorUserId: "manager" };

it("reads an explicitly pasted price format that the automatic pattern gate does not understand, without inventing a total", async () => {
  m.ai.mockResolvedValue({ quotes: [{ kind: "quote", quantityCps: 800, unitPrice: 2, totalAmount: null, currency: "EUR" }] });
  const result = await extractTextQuoteSuggestions({ ...scope, bodyText: "Print quantity: 800. Price per book: EUR 2.00." });
  expect(m.ai).toHaveBeenCalledTimes(1);
  expect(result.usedAi).toBe(true);
  expect(result.quotes[0].quote).toMatchObject({ quantityCps: 800, unitPrice: "2.000", totalAmount: null, currency: "EUR" });
});

it("retains the reused prices and marks the fallback for review when AI is unavailable", async () => {
  m.ai.mockRejectedValue(new Error("Provider unavailable"));
  const result = await extractTextQuoteSuggestions({ ...scope, bodyText: `The sample booklet has the same specs as Example Book, so reuse the quote:
680 cps @ USD 4.15 per cpy
1420 cps @ USD 3.25 per cpy
2860 cps @ USD 1.75 per cpy` });
  expect(result.usedAi).toBe(false);
  expect(result.quotes.map(item => item.quote.unitPrice)).toEqual(["4.150", "3.250", "1.750"]);
  expect(result.quotes.every(item => item.flags.some(flag => flag.kind === "ai_failed") && item.flags.some(flag => flag.kind === "reused_quote"))).toBe(true);
});

it("keeps alternatives the model missed and leaves the comparison book's quantity out of the request", async () => {
  m.ai.mockResolvedValue({ quotes: [], planning: { quantities: [1000], referenceTitle: "The Orchard Atlas" } });
  const result = await extractTextQuoteSuggestions({ ...scope, includePlanning: true,
    bodyText: "The Orchard Atlas used 500 copies. For the new book, 1,000 copies or 2,000 copies with the same specs as The Orchard Atlas." });
  expect(result.quotes).toEqual([]);
  expect(result.planning).toEqual({ quantities: [1000, 2000], referenceTitle: "The Orchard Atlas" });
});

it.each([
  ["160 pages, 1k or 2,000 copies, probably same size print spetcs as The Orchard Atlas", { quantities: [1000, 2000], referenceTitle: "The Orchard Atlas" }],
  ["1000 or 2000.", { quantities: [1000, 2000], referenceTitle: null }],
  ["Finished size 6.25 × 9 inches and 120 pages", { quantities: [], referenceTitle: null }],
])("reads explicit planning quantities when the AI provider is unavailable (%s)", async (bodyText, plan) => {
  m.ai.mockRejectedValue(new Error("Provider unavailable"));
  const result = await extractTextQuoteSuggestions({ ...scope, includePlanning: true, bodyText });
  expect(result.quotes.every(({ quote }) => !quote.unitPrice && !quote.totalAmount)).toBe(true);
  expect(result.planning).toEqual(plan);
});

it("repairs only the missing price after a successful job, preserving corrected and reviewed quantities", async () => {
  const source = { sourceThreadId: "thread", sourceMessageId: "message" };
  const input = {
    ...scope, ...source,
    bodyText: "Trail Map Workbook\nSize: 170 x 240 mm\n850 cps @ USD 3.15 per cpy\n1650 cps @ USD2.42 per cpy\n3250 cps @ USD 1.64 per cpy",
  };
  m.job.mockResolvedValue({ isNew: false, job: { status: "succeeded", runId: scope.runId } });
  const run = { id: scope.runId, projectId: scope.projectId, contactId: null };
  const existing = [
    { quantity: 850, messageId: "later" },
    { quantity: 1600, messageId: source.sourceMessageId, originalQuantity: "1650" },
  ];
  m.select.mockImplementation(() => ({
    from: (table: unknown) => ({
      where: () => table === printRuns ? { limit: async () => [run] } : existing,
    }),
  }));
  const values = vi.fn(() => ({
    onConflictDoNothing: () => ({ returning: async () => [{ id: "recovered" }] }),
  }));
  m.insert.mockReturnValue({ values });

  expect(await runTextQuoteExtraction(input)).toEqual({ created: 0 });
  expect(m.insert).not.toHaveBeenCalled();
  const repair = { ...input, restoreMissingTiers: true };
  expect(await runTextQuoteExtraction(repair)).toEqual({ created: 1 });
  expect(values).toHaveBeenCalledWith([expect.objectContaining({
    ...source, runId: run.id, reviewStatus: "suggested", quantityCps: 3250,
    unitPrice: "1.640", totalAmount: "5330.00", title: "Trail Map Workbook",
    reviewFlags: expect.arrayContaining([expect.objectContaining({ kind: "regex_recovered" })]),
  })]);
  existing.push({ quantity: 3250, messageId: source.sourceMessageId });
  expect(await runTextQuoteExtraction(repair)).toEqual({ created: 0 });
  expect(values).toHaveBeenCalledTimes(1);
  expect(m.ai).not.toHaveBeenCalled();
});

it("moves pending prices only on manual reprocessing and never copies them when the link is ambiguous", async () => {
  const source = { sourceThreadId: "thread", sourceMessageId: "message" };
  const input = { ...scope, ...source, bodyText: "750 cps @ USD 3.20 per cpy" };
  const run = { id: scope.runId, projectId: scope.projectId, contactId: null };
  const job = { ...source, status: "succeeded", projectId: "original", runId: "old-run" };
  m.job.mockResolvedValue({ isNew: false, job });
  m.select.mockImplementation(() => ({
    from: (table: unknown) => ({
      where: () => table === printRuns ? { limit: async () => [run] } : [{ quantity: 750 }],
    }),
  }));

  expect(await runTextQuoteExtraction(input)).toEqual({ created: 0 });
  expect(m.relink).not.toHaveBeenCalled();

  const repair = { ...input, restoreMissingTiers: true };
  m.relink.mockResolvedValueOnce(null);
  expect(await runTextQuoteExtraction(repair)).toEqual({ created: 0, relinkBlocked: true });
  m.relink.mockResolvedValueOnce({ moved: 1, previousProjectSlug: "old-book" });
  expect(await runTextQuoteExtraction(repair)).toEqual({
    created: 0, moved: 1, previousProjectSlug: "old-book",
  });
  expect(m.relink).toHaveBeenCalledWith(job, run, source.sourceThreadId, source.sourceMessageId);
  expect(m.insert).not.toHaveBeenCalled();
  expect(m.ai).not.toHaveBeenCalled();
});
