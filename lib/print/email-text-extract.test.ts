import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ ai: vi.fn() }));
vi.mock("@/lib/ai/openrouter", () => ({ aiStructured: m.ai }));
vi.mock("@/lib/document-learning/service", () => ({ localDocumentGuidance: async () => "" }));
vi.mock("./extract", () => ({ upsertEmailSuggestedQuote: vi.fn() }));
import { extractTextQuoteSuggestions } from "./email-text-extract";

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
