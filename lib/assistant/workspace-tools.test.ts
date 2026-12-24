import { expect, it, vi } from "vitest";
import { operations } from "@/lib/connector/operations";
import { parseToolArgs } from "./agent-util";
import { availableTools, getTool, isToolAllowed, riskLevelFor, type ToolContext } from "./tools";
import { workspaceForms, workspaceTools } from "./workspace-tools";

const mocks = vi.hoisted(() => ({ execute: vi.fn(), prepare: vi.fn() }));
vi.mock("@/lib/connector/targets", async importOriginal => ({
  ...await importOriginal(), prepareAction: mocks.prepare,
}));
vi.mock("@/lib/connector/decision", () => ({ executePrepared: mocks.execute }));
vi.mock("@/lib/auth/operation-actor", async importOriginal => ({
  ...await importOriginal(),
  withOperationOwner: (_id: string, run: () => unknown) => run(),
  operationOwner: () => ({ id: "manager", name: "Sam", role: "manager" }),
}));

const ctx: ToolContext = { role: "manager", userId: "manager", timezone: "UTC" };
const request = "00000000-0000-4000-8000-000000000001";

it("offers every connector change through a manager-only, individually reviewed form", () => {
  const names = new Set(workspaceTools.map(tool => tool.name));
  expect(names.size).toBe(workspaceTools.length);
  for (const tool of workspaceTools) {
    expect(isToolAllowed("member", tool.name)).toBe(false);
    expect(getTool(tool.name)).toBe(tool);
    if (tool.kind === "write") expect(riskLevelFor(tool.name)).toBe("high");
  }
  for (const operation of ["work_change", "finance_change", "communication_change", "wiki_change"] as const) {
    for (const variant of operations[operation].schema.shape.change.options) {
      expect(workspaceForms.has("prepare_" + variant.shape.type.value)).toBe(true);
    }
  }
  const offered = (forms?: Set<string>) => availableTools("manager", "yes", forms)
    .map(t => t.type === "function" ? t.function.name : "");
  expect(offered()).toEqual(expect.arrayContaining(["load_workspace_action", "direct_message", "read_document", "get_project_setup"]));
  expect(offered()).not.toContain("prepare_mark_paid");
  expect(offered(new Set(["prepare_mark_paid"]))).toContain("prepare_mark_paid");
  expect(getTool("submit_chat_decision")).toBeUndefined();
});

it("rejects invented review fields, missing approval and a receipt that changed before approval", async () => {
  const tool = getTool("prepare_receive_installment")!;
  const fields = { project: "sample", paymentId: request, receivedDate: "2026-10-10", evidence: "Bank receipt 3" };
  expect(() => parseToolArgs(JSON.stringify({ ...fields, __fingerprint: "fake" }), tool.parameters)).toThrow();
  const stored = parseToolArgs(JSON.stringify({ ...fields, actualNetAmount: null }), tool.parameters);
  const review = { preview: [{ label: "Payment", value: "First installment" }], fingerprint: "original" };
  mocks.prepare.mockResolvedValue(review);
  expect(await tool.preview!(ctx, stored)).toContain("First installment");
  expect(mocks.prepare).toHaveBeenCalledWith("finance_change", {
    project: "sample", change: { type: "receive_installment", paymentId: request, receivedDate: fields.receivedDate, evidence: fields.evidence },
  }, ctx.userId);
  const { __fingerprint, ...rest } = stored;
  const args = parseToolArgs(JSON.stringify(rest), tool.parameters);
  const approved = { ...ctx, actionIdempotencyKey: request, reviewedFingerprint: String(__fingerprint) };
  await expect(tool.run(ctx, args)).rejects.toThrow("Review");
  mocks.prepare.mockResolvedValueOnce({ ...review, fingerprint: "paid" });
  await expect(tool.run(approved, args)).rejects.toThrow("changed");
  expect(mocks.execute).not.toHaveBeenCalled();
  mocks.execute.mockResolvedValueOnce("receipt-id");
  expect(JSON.parse(await tool.run(approved, args))).toMatchObject({ requestId: request, status: "executed", resultId: "receipt-id" });
  expect(mocks.execute).toHaveBeenCalledWith("finance_change", review, expect.objectContaining({ id: ctx.userId }), request);
});

it("requires one real file source and an agreement slot when filing terms", async () => {
  const file = getTool("project_file")!;
  await expect(file.preview!(ctx, { project: "sample" })).rejects.toThrow("Choose one file");
  await expect(getTool("direct_message")!.preview!(ctx, { recipientId: "other", inputId: request,
    projectFileId: request })).rejects.toThrow("Choose one file");
  await expect(getTool("project_setup")!.preview!(ctx, { project: "sample", inputId: request })).rejects.toThrow("slot");
  await expect(file.preview!(ctx, { project: "sample", attachment: { name: "pretend.pdf" } })).rejects.toThrow();
});
