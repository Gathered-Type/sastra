import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ file: vi.fn(), cue: vi.fn(), jev: vi.fn(), ai: vi.fn() }));
vi.mock("@/lib/imports/file-access", () => ({ getAccessibleExtractionFile: mocks.file, getEmailExtractionFile: mocks.file }));
vi.mock("@/lib/r2", () => ({ presignGet: vi.fn().mockResolvedValue("https://storage.invalid/fixture") }));
vi.mock("@/lib/ai/openrouter", () => ({ aiStructuredFromDocument: mocks.ai }));
vi.mock("@/lib/ai/typesafe", () => ({ jevJudge: mocks.jev, JEV_VERSION_1_16: "jev-1.16.0" }));
vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/document-learning/source", () => ({ documentCue: mocks.cue }));
vi.mock("@/lib/document-learning/service", () => ({ localDocumentGuidance: vi.fn().mockResolvedValue("") }));
vi.mock("@/lib/print/budget-sync", () => ({}));
vi.mock("@/lib/print/extraction-jobs", () => ({}));

import { runPrintQuoteExtraction } from "./extract";

const emailed = { fileId: "file", projectId: "project", sourceMessageId: "message", sourceThreadId: "thread" };
const judged = (noul: number) => ({ answers: { isQuoteOrInvoice: { noul } } });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.file.mockResolvedValue({ r2Key: "key", originalName: "Lantern Psalms final.pdf", mimeType: "application/pdf" });
  mocks.cue.mockResolvedValue({ text: "Chapter one", pages: 2 });
  mocks.ai.mockResolvedValue({ data: {} });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }));
});

it("does not pay to read an emailed book, by length or by a clear no", async () => {
  mocks.cue.mockResolvedValueOnce({ text: "", pages: 132 });
  await runPrintQuoteExtraction(emailed);
  expect(mocks.jev).not.toHaveBeenCalled();

  mocks.jev.mockResolvedValueOnce(judged(0.01));
  await runPrintQuoteExtraction(emailed);
  expect(mocks.ai).not.toHaveBeenCalled();
});

it("reads the file when it may be an invoice, when there is no judgment, and when a manager chose it", async () => {
  mocks.jev.mockResolvedValueOnce(judged(0.4)).mockResolvedValueOnce(null);
  await runPrintQuoteExtraction(emailed);
  await runPrintQuoteExtraction(emailed);
  expect(mocks.ai).toHaveBeenCalledTimes(2);

  mocks.cue.mockResolvedValueOnce({ text: "", pages: 132 });
  await runPrintQuoteExtraction({ ...emailed, actorUserId: "manager" });
  expect(mocks.ai).toHaveBeenCalledTimes(3);
});
