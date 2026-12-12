// @vitest-environment happy-dom
import "@/test/ui-sdk-dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ save: vi.fn(), refresh: vi.fn(), error: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("sonner", () => ({ toast: { error: mocks.error, warning: vi.fn() } }));
vi.mock("@/lib/proposals/answer-actions", () => ({ setProposalAnswer: mocks.save }));
vi.mock("@/lib/budget/actions", () => ({ generateMouInvoice: vi.fn() }));
vi.mock("@/hooks/use-settle", () => ({ useSettle: () => ({ flash: vi.fn() }) }));

import { FundingPathPanel, type FundingPathProposalDTO } from "./funding-path-panel";

const proposal: FundingPathProposalDTO = {
  id: "6ca4f320-01e7-4db0-8d90-09421b352cea", partnerLabel: "Maple Foundation",
  recipientEmail: "funding@maple.example", scopeLabel: null, currency: "USD",
  totalAmount: "1675.43", status: "sent", fundingPath: null, agreedAmount: null,
  answeredOn: null, answerNote: null, sentAt: "2036-10-01", choices: [],
  choicesAsSent: true, chosen: null, suggested: null, suggestedEvidence: null,
};
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function recordInvoiceOnly() {
  await act(() => root.render(<FundingPathPanel projectSlug="field-guide" todayIso="2036-10-24" canEdit proposals={[proposal]} payments={[]} receipts={[]} />));
  const record = [...container.querySelectorAll("button")].find((button) => button.textContent === "Record answer")!;
  await act(() => record.click());
  const choice = [...container.querySelectorAll("label")].find((label) => label.textContent?.startsWith("Invoice only"))!;
  await act(() => choice.querySelector<HTMLElement>('[role="radio"]')!.click());
  expect(container.textContent).toContain("Two payments: half on invoice, half on completion");
  const form = container.querySelector("form")!;
  await act(() => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
}

it("saves invoice-only funding optimistically with two payments and refreshes after success", async () => {
  let finish!: (value: object) => void;
  mocks.save.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  await recordInvoiceOnly();
  expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({
    proposalId: proposal.id, answer: "invoice_only", agreedAmount: 1675.43, schedule: "two",
  }));
  const row = container.querySelector(`[data-funding-proposal="${proposal.id}"]`)!;
  expect(row.textContent).toContain("Invoice only");
  expect(row.textContent).toContain("Saving…");
  expect(row.textContent).not.toContain("Track MoU signing");
  await act(() => finish({ paymentIds: ["first", "final"] }));
  expect(row.textContent).not.toContain("Saving…");
  expect(mocks.refresh).toHaveBeenCalledOnce();
});

it("rolls back a failed funding answer and retains the invoice-only draft for retry", async () => {
  let finish!: (value: object) => void;
  mocks.save.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  await recordInvoiceOnly();
  await act(() => finish({ error: "Could not save. Try again." }));
  expect(container.querySelector(`[data-funding-proposal="${proposal.id}"]`)?.textContent).toContain("Waiting for answer");
  expect(container.querySelector('[role="dialog"]')).not.toBeNull();
  const choice = [...container.querySelectorAll("label")].find((label) => label.textContent?.startsWith("Invoice only"))!;
  expect(choice.querySelector('[role="radio"]')?.getAttribute("aria-checked")).toBe("true");
  expect(mocks.error).toHaveBeenCalledWith("Could not save. Try again.");
  expect(mocks.refresh).not.toHaveBeenCalled();
});
