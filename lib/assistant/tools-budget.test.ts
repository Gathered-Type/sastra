import { expect, it, vi } from "vitest";
import { parseToolArgs } from "./agent-util";

const mocks = vi.hoisted(() => ({ preview: vi.fn(), create: vi.fn() }));
vi.mock("@/lib/budget/line-invoice-actions", () => ({ previewBudgetLineInvoice: mocks.preview, createBudgetLineInvoice: mocks.create }));
import { getTool, type ToolContext } from "./tools";

const ctx: ToolContext = {
  userId: "manager", role: "manager", timezone: "UTC",
  currentProjectId: "00000000-0000-4000-8000-000000000001",
  actionIdempotencyKey: "00000000-0000-4000-8000-000000000003",
};

it("carries the reviewed live price through persisted argument validation and approval execution", async () => {
  const tool = getTool("create_budget_invoice")!;
  const args = { budgetItemIds: ["00000000-0000-4000-8000-000000000002"] };
  mocks.preview.mockResolvedValue({ plan: {
    fingerprint: "a".repeat(64), description: "Example book\n- Audiobook Production",
    currency: "USD", amount: "480.00", recipientName: "Partner", recipientEmail: "partner@example.org", recipientAddress: "Address", dueDate: null,
  } });
  mocks.create.mockResolvedValue({ invoiceId: "invoice", paymentId: ctx.actionIdempotencyKey, invoiceNumber: "001" });
  expect(await tool.preview!(ctx, args)).toContain("USD 480.00");
  const persisted = parseToolArgs(JSON.stringify(args), tool.parameters);
  const result = JSON.parse(await tool.run(ctx, persisted));
  expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({
    projectId: ctx.currentProjectId, requestId: ctx.actionIdempotencyKey,
    reviewedFingerprint: "a".repeat(64), budgetItemIds: args.budgetItemIds,
  }));
  expect(result).toMatchObject({ invoiceId: "invoice", url: "/api/invoices/invoice", sent: false });
});

it("cannot execute after a failed preview, even with a model-supplied review token", async () => {
  mocks.create.mockClear();
  mocks.preview.mockResolvedValue({ error: "The cost is hidden." });
  const tool = getTool("create_budget_invoice")!;
  const args = { budgetItemIds: ["00000000-0000-4000-8000-000000000002"], reviewedFingerprint: "a".repeat(64) };
  await expect(tool.preview!(ctx, args)).rejects.toThrow("hidden");
  expect(JSON.parse(await tool.run(ctx, args)).error).toContain("review");
  expect(mocks.create).not.toHaveBeenCalled();
});

it("pins reviewed shipping to its book and refuses changed shipping or a reused approval", async () => {
  const review = await import("./project-review");
  const actions = await import("@/lib/print/estimate-review-actions");
  const quote = { projectId: ctx.currentProjectId!, title: "Sample", quoteId: "tier", copies: 800,
    canApply: true, printingCents: 10000, shippingCents: 2000, handlingCents: 500,
    existingBudgetShipping: null, savedOnQuote: false, currency: "USD", summary: "USD 120.00", url: "/projects/sample/print" };
  const read = vi.spyOn(review, "mainShippingReview").mockResolvedValue(quote);
  const save = vi.spyOn(actions, "savePrintEstimateShipping").mockResolvedValue({});
  try {
    const tool = getTool("apply_missing_shipping")!;
    const args = {};
    expect(await tool.preview!(ctx, args)).toContain("USD 120.00");
    const approved = parseToolArgs(JSON.stringify(args), tool.parameters);
    read.mockResolvedValueOnce({ ...quote, shippingCents: 3000 });
    await expect(tool.run(ctx, approved)).rejects.toThrow("changed");
    expect(save).not.toHaveBeenCalled();
    await tool.run({ ...ctx, currentProjectId: "another" }, approved);
    expect(save).toHaveBeenCalledWith("tier", expect.objectContaining({
      shipping: expect.objectContaining({ expectedCents: 2000 }),
    }), expect.objectContaining({ projectId: ctx.currentProjectId }));
    read.mockResolvedValueOnce({ ...quote, canApply: false, savedOnQuote: true });
    await expect(tool.run(ctx, approved)).rejects.toThrow();
    expect(save).toHaveBeenCalledTimes(1);
  } finally {
    vi.restoreAllMocks();
  }
});

it("prevents approving a rate against changed costs or the wrong role", async () => {
  const { isToolAllowed, riskLevelFor } = await import("./tools");
  for (const name of ["apply_missing_shipping", "update_budget_rate"]) {
    expect(isToolAllowed("member", name)).toBe(false);
    expect(riskLevelFor(name)).toBe("high");
  }
  const review = await import("./project-review");
  const actions = await import("@/lib/budget/actions");
  const read = vi.spyOn(review, "prepareRate");
  const save = vi.spyOn(actions, "updateBudgetLine").mockResolvedValue(undefined);
  try {
    const plan = { fingerprint: "before", preview: "New total", line: { id: "line" } } as Awaited<ReturnType<typeof review.prepareRate>>;
    read.mockResolvedValueOnce(plan).mockResolvedValueOnce({ ...plan, fingerprint: "after" });
    const tool = getTool("update_budget_rate")!;
    const args = { lineId: "line", unitPrice: 7 };
    await tool.preview!(ctx, args);
    await expect(tool.run(ctx, parseToolArgs(JSON.stringify(args), tool.parameters))).rejects.toThrow("changed");
    expect(save).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
  }
});
