import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  select: vi.fn(), update: vi.fn(), transaction: vi.fn(), send: vi.fn(),
  syncTask: vi.fn(), storage: vi.fn(), role: vi.fn(), advancePaidRun: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ db: { select: m.select, update: m.update, transaction: m.transaction } }));
vi.mock("@/lib/auth/guards", () => ({ requireRole: m.role }));
vi.mock("@/lib/workspace/queries", () => ({ getWorkspaceSettings: async () => ({ orgName: "Test Press" }) }));
vi.mock("@/lib/gmail", () => ({ sendEmail: m.send }));
vi.mock("@/lib/r2", () => ({ getObjectBuffer: m.storage }));
vi.mock("@/lib/print/payment-tasks", () => ({ syncPrintPaymentTaskStatus: m.syncTask }));
vi.mock("@/lib/print/run-status", () => ({ advancePrintRunStatus: vi.fn(), advanceFullyPaidPrintRunStatus: m.advancePaidRun }));
vi.mock("@/lib/print/email-link", () => ({ linkPrintThread: vi.fn() }));
vi.mock("@/lib/activity/log", () => ({ logActivity: vi.fn() }));
vi.mock("@/lib/email/draft-store", () => ({ removeEmailDraftForUser: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/ai/openrouter", () => ({}));
vi.mock("@/lib/blockers/engine", () => ({ scheduleHealthRecompute: vi.fn() }));
vi.mock("@/lib/budget/queries", () => ({}));
vi.mock("@/lib/budget/approval-service", () => ({ syncBudgetApprovalState: vi.fn() }));
vi.mock("@/lib/document-learning/service", () => ({}));
vi.mock("@/lib/document-learning/source", () => ({}));
vi.mock("@/lib/imports/file-access", () => ({}));
vi.mock("@/lib/notifications", () => ({}));
vi.mock("@/lib/print/budget-sync", () => ({ syncPrintEstimateToBudget: vi.fn() }));
vi.mock("@/lib/print/email-text-extract", () => ({}));
vi.mock("@/lib/print/extract", () => ({}));
vi.mock("@/lib/print/queries", () => ({}));

import { draftFullWireRequest, sendWireRequest, markPrintPaymentWireSent, undoPrintPaymentWireSent, markPrintPaymentPaid } from "./actions";

const run = { id: "run", title: "First print" };
const quote = { id: "order", kind: "deposit_invoice", reviewStatus: "accepted", totalAmount: "2186.75", currency: "USD" };
const deposit = { id: "deposit", runId: run.id, projectId: "project", quoteId: quote.id, kind: "deposit", amount: "1370.42", currency: "USD", status: "planned", paidAt: null, wireRequestedAt: null };
const final = { ...deposit, id: "final", kind: "final", amount: "816.33" };
const schedule = [deposit, final];
const context = { payment: deposit, run, projectTitle: "Example book", contact: null, settings: { financialEmail: "finance@example.test" } };
const pdf = { id: "pdf", r2Key: "test/invoice.pdf", originalName: "Example invoice.pdf", mimeType: "application/pdf", sizeBytes: 100 };
const pdfLinks = [pdf, pdf];

function queueSelect(...results: unknown[][]) {
  for (const rows of results) {
    m.select.mockImplementationOnce(() => {
      const read = Promise.resolve(rows);
      const query = {
        from: () => query, innerJoin: () => query, leftJoin: () => query,
        where: () => query, orderBy: () => query,
        for: () => read, limit: () => read, then: read.then.bind(read),
      };
      return query;
    });
  }
}

let paymentWrites: Array<{ ids: unknown[]; fields: Record<string, unknown> }>;

beforeEach(() => {
  vi.resetAllMocks();
  paymentWrites = [];
  m.role.mockResolvedValue({ user: { id: "manager", name: "Print Manager" } });
  m.update.mockImplementation(() => ({
    set: (fields: Record<string, unknown>) => ({
      where: (condition: SQL) => {
        const ids = new PgDialect().sqlToQuery(condition).params;
        if (ids.includes(deposit.id)) paymentWrites.push({ ids, fields });
        return { returning: async () => schedule };
      },
    }),
  }));
  m.transaction.mockImplementation(callback => callback({ select: m.select, update: m.update }));
  m.send.mockResolvedValue({ threadKey: "sent-thread" });
  m.storage.mockResolvedValue(Buffer.from("%PDF-example"));
});

async function prepareRequest() {
  queueSelect([context], schedule, [quote], pdfLinks);
  const draft = await draftFullWireRequest(deposit.id);
  if ("error" in draft) throw Error(draft.error);
  return { draft, input: { subject: draft.subject, body: draft.body, reviewedFullPaymentKey: draft.reviewKey } };
}

it("sends one reviewed wire with the shared invoice and advances both scheduled payments", async () => {
  const { draft, input } = await prepareRequest();
  expect(draft.amount).toBe("2186.75");
  expect(draft.body).toContain("$1,370.42 deposit and the $816.33 final balance");
  expect(draft.attachments).toHaveLength(1);
  expect(m.send).not.toHaveBeenCalled();

  queueSelect([context], schedule, [quote], pdfLinks, [run], schedule, [quote], pdfLinks, [{ id: "thread" }], [{ slug: "example" }]);
  expect(await sendWireRequest(deposit.id, input)).toEqual({});
  expect(m.send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    to: [context.settings.financialEmail],
    attachments: [{ filename: pdf.originalName, content: Buffer.from("%PDF-example"), contentType: pdf.mimeType }],
  }));
  expect(paymentWrites).toEqual([
    { ids: [deposit.id, final.id], fields: expect.objectContaining({ status: "sending" }) },
    { ids: [deposit.id, final.id], fields: expect.objectContaining({ wireEmailThreadId: "thread", wireRequestedAt: expect.any(Date) }) },
  ]);
  expect(m.syncTask.mock.calls).toEqual([[deposit.id, "requested"], [final.id, "requested"]]);
});

it("refuses to send when one stage is claimed by another request during review", async () => {
  const { input } = await prepareRequest();
  queueSelect([context], schedule, [quote], pdfLinks, [run], [deposit, { ...final, status: "sending" }], [quote], pdfLinks);
  expect(await sendWireRequest(deposit.id, input)).toHaveProperty("error");
  expect(m.send).not.toHaveBeenCalled();
  expect(paymentWrites).toHaveLength(0);
});

it("requires review of a replacement invoice before sending", async () => {
  const { input } = await prepareRequest();
  queueSelect([context], schedule, [quote], pdfLinks, [run], schedule, [quote], [{ ...pdf, id: "replacement" }]);
  expect(await sendWireRequest(deposit.id, input)).toHaveProperty("error");
  expect(m.send).not.toHaveBeenCalled();
  expect(paymentWrites).toHaveLength(0);
});

it("leaves both stages claimed if delivery is uncertain", async () => {
  const { input } = await prepareRequest();
  m.send.mockRejectedValue(new Error("SMTP connection lost"));
  queueSelect([context], schedule, [quote], pdfLinks, [run], schedule, [quote], pdfLinks, [{ slug: "example" }]);
  expect(await sendWireRequest(deposit.id, input)).toHaveProperty("error");
  expect(paymentWrites).toEqual([
    { ids: [deposit.id, final.id], fields: expect.objectContaining({ status: "sending" }) },
  ]);
  expect(m.syncTask).not.toHaveBeenCalled();
});

it("records a wire without marking it paid or closing its task, and supports correction", async () => {
  queueSelect([{ slug: "example" }], [{ slug: "example" }]);
  expect(await markPrintPaymentWireSent(deposit.id)).toEqual({});
  expect(paymentWrites[0].fields).toEqual({
    status: "sent", wireSentAt: expect.any(Date), wireSentBy: "manager", updatedAt: expect.any(Date),
  });
  expect(m.syncTask).toHaveBeenCalledWith(deposit.id, "sent");
  expect(m.send).not.toHaveBeenCalled();
  expect(await undoPrintPaymentWireSent(deposit.id)).toEqual({});
  expect(paymentWrites[1].fields).toMatchObject({ wireSentAt: null, wireSentBy: null });
  expect(m.syncTask).toHaveBeenLastCalledWith(deposit.id, "planned");
});

it("rejects recording a wire when the payment changed instead of advancing its task", async () => {
  m.update.mockReturnValue({ set: () => ({ where: () => ({ returning: async () => [] }) }) });
  expect(await markPrintPaymentWireSent(deposit.id)).toHaveProperty("error");
  expect(m.syncTask).not.toHaveBeenCalled();
});

it("requires a manager before recording or undoing a wire", async () => {
  m.role.mockRejectedValue(new Error("Forbidden"));
  await expect(markPrintPaymentWireSent(deposit.id)).rejects.toThrow("Forbidden");
  await expect(undoPrintPaymentWireSent(deposit.id)).rejects.toThrow("Forbidden");
  expect(m.update).not.toHaveBeenCalled();
});

it("reconciles the saved run stage when printer receipt is confirmed", async () => {
  queueSelect([], [], [{ slug: "example" }]);
  expect(await markPrintPaymentPaid(deposit.id)).toEqual({});
  expect(paymentWrites[0].fields).toMatchObject({ status: "paid", paidAt: expect.any(Date) });
  expect(m.syncTask).toHaveBeenCalledWith(deposit.id, "paid");
  expect(m.advancePaidRun).toHaveBeenCalledExactlyOnceWith(run.id);
});
