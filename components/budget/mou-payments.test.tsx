// @vitest-environment happy-dom
import "@/test/ui-sdk-dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ update: vi.fn(), generate: vi.fn(), refresh: vi.fn(), confirm: vi.fn(), voidInvoice: vi.fn(), matchFunding: vi.fn(), markPaid: vi.fn() }));
vi.mock("@/lib/dialog-requests", () => ({ confirmDialog: mocks.confirm }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("@/lib/budget/actions", () => ({
  addPayment: vi.fn(), deletePayment: vi.fn(), generateMouInvoice: mocks.generate,
  updatePayment: mocks.update, markPaymentPaid: mocks.markPaid, markPaymentUnpaid: vi.fn(),
  requestMouInvoice: vi.fn(), splitFundingIntoTwoPayments: vi.fn(), sendInvoiceEmail: vi.fn(), voidMouInvoice: mocks.voidInvoice,
}));
vi.mock("@/lib/donations/actions", () => ({ confirmDonationMouPaymentMatch: mocks.matchFunding }));
vi.mock("./invoice-import-button", () => ({ InvoiceImportButton: () => null }));
vi.mock("@/lib/email/draft-actions", () => ({ discardEmailDraft: vi.fn(), saveEmailDraft: vi.fn() }));
import { MouPayments, type Payment } from "./mou-payments";

const payment: Payment = {
  id: "final", printRunId: null, amount: "0.00", currency: "USD", trigger: "custom",
  dueDate: "2029-05-14", notes: "On delivery, pay 50% of the total funding",
  publicDescription: "Example final installment", invoiceAssigneeId: null, invoiceTaskId: null,
  invoiceRequestedAt: null, paidAt: null, invoice: null, invoiceHistory: [],
};
const props = {
  projectId: "project", projectTitle: "Test book", emailIdentity: { senderName: "Manager", organizationName: "Workspace" },
  currency: "USD", canEdit: true, payments: [payment], assignees: [], projectStatus: "active",
  fundingTarget: 18450.82, defaultCcEmails: [], initialEmailDrafts: [], unlinkedReceivedAmount: 9225.41,
};
let root: Root;
let container: HTMLDivElement;
function button(text: string) {
  const result = [...container.querySelectorAll("button")].find((node) => node.textContent?.trim() === text);
  if (!result) throw new Error(`Button not found: ${text}`);
  return result;
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div"); document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => { await act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

const postedFunding = {
  receiptId: "receipt", allocationId: "allocation", amount: "3275.00", currency: "USD",
  source: "Funding partner", receivedDate: "2035-03-12", availableAmount: "2012.65",
  paymentIds: ["signing", "completion"],
};
const matchingPayments = [
  { ...payment, id: "signing", amount: "3275.00", trigger: "on_signing", notes: "First installment" },
  { ...payment, id: "completion", amount: "3275.00", trigger: "on_completion", notes: "Final installment" },
];

it("requires a choice when several recorded donations match the expected amount", async () => {
  await act(() => root.render(<MouPayments {...props} payments={[matchingPayments[0]]} receivedFunding={[
    postedFunding, { ...postedFunding, receiptId: "other-receipt", allocationId: "other-allocation", source: "Another partner" },
  ]} />));
  await act(() => button("Link received funding").click());
  const choices = [...container.querySelectorAll('[role="radio"]')];
  expect(choices.map(choice => choice.getAttribute("aria-checked"))).toEqual(["false", "false"]);
  expect(button("Link and mark received").disabled).toBe(true);
  expect(mocks.matchFunding).not.toHaveBeenCalled();
  await act(() => button("Record a separate payment").click());
  expect(container.querySelector('input[type="date"]')).not.toBeNull();
  expect(mocks.markPaid).not.toHaveBeenCalled();
});

// Prevent double-counting an imported donation when two equal installments are open.
it("links existing funding to the chosen installment, waits for confirmation, and removes the funding from other matches", async () => {
  let finish!: (result: object) => void;
  mocks.matchFunding.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  await act(() => root.render(<MouPayments {...props} payments={matchingPayments} receivedFunding={[postedFunding]} />));
  expect(mocks.matchFunding).not.toHaveBeenCalled();
  const finalRow = container.querySelector('#mou-payment-completion')!;
  await act(() => [...finalRow.querySelectorAll('button')].find(node => node.textContent?.trim() === 'Mark received')!.click());
  expect(container.textContent).toContain("other expected payments too");
  expect(container.textContent).toContain("2,012.65");
  expect(container.querySelector('input[type="date"]')).toBeNull();
  await act(() => { button("Link and mark received").click(); button("Link and mark received").click(); });
  expect(mocks.matchFunding).toHaveBeenCalledOnce();
  expect(mocks.matchFunding).toHaveBeenCalledWith(expect.objectContaining({
    allocationId: "allocation", paymentId: "completion", expectedPaymentAmount: 3275, expectedReceiptAmount: 3275,
  }));
  expect(button("Linking funding…").disabled).toBe(true);
  expect(container.querySelector('#mou-payment-completion')?.textContent).not.toContain("Linked from Donations");
  expect(mocks.markPaid).not.toHaveBeenCalled();
  expect(mocks.generate).not.toHaveBeenCalled();
  await act(() => finish({}));
  expect(container.querySelector('#mou-payment-completion')?.textContent).toContain("Linked from Donations");
  expect(container.querySelector('#mou-payment-signing')?.textContent).not.toContain("Linked from Donations");
  expect(container.textContent).not.toContain("Link received funding");
  expect(mocks.refresh).toHaveBeenCalled();
});

// A failed link must leave the installment unpaid and preserve a reviewed discrepancy for retry.
it("requires a difference reason and preserves the reviewed link after failure", async () => {
  mocks.matchFunding.mockResolvedValue({ error: "Could not save. Try again." });
  await act(() => root.render(<MouPayments {...props} payments={[matchingPayments[0]]}
    receivedFunding={[{ ...postedFunding, amount: "2964.00", paymentIds: ["signing"] }]} />));
  await act(() => button("Link received funding").click());
  expect(button("Link and mark received").disabled).toBe(true);
  await act(() => container.querySelector<HTMLButtonElement>('[role="radio"]')!.click());
  expect(button("Link and mark received").disabled).toBe(true);
  const reason = container.querySelector('textarea')!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(reason, "Example reason for recording the lower amount.");
    reason.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => button("Link and mark received").click());
  expect(mocks.matchFunding).toHaveBeenCalledWith(expect.objectContaining({ differenceReason: reason.value }));
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Could not save");
  expect(container.querySelector('textarea')?.value).toBe("Example reason for recording the lower amount.");
  expect(button("Link and mark received").disabled).toBe(false);
  expect(container.textContent).not.toContain("Linked from Donations");
  expect(mocks.markPaid).not.toHaveBeenCalled();
});

it("prefills the percentage, saves the reviewed amount before generation, and prevents duplicate submissions", async () => {
  let save!: (value: object) => void;
  let generate!: (value: object) => void;
  mocks.update.mockReturnValue(new Promise((resolve) => { save = resolve; }));
  mocks.generate.mockReturnValue(new Promise((resolve) => { generate = resolve; }));
  await act(() => root.render(<MouPayments {...props} />));
  expect(container.textContent).toContain("9,225.41");
  await act(() => button("Review & invoice").click());
  expect(container.textContent).toContain("already recorded outside this payment schedule");
  expect(container.querySelector<HTMLInputElement>('input[id$="-amount"]')?.value).toBe("9225.41");
  expect(container.querySelector<HTMLInputElement>('input[id$="-percentage"]')?.value).toBe("50");
  const percentage = container.querySelector<HTMLInputElement>('input[id$="-percentage"]')!;
  const changePercentage = (value: string) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(percentage, value);
    percentage.dispatchEvent(new Event("input", { bubbles: true }));
  };
  await act(() => changePercentage("25"));
  expect(container.querySelector<HTMLInputElement>('input[id$="-amount"]')?.value).toBe("4612.71");
  await act(() => changePercentage("101"));
  expect(button("Save & generate invoice").disabled).toBe(true);
  await act(() => changePercentage("50"));
  await act(() => { button("Save & generate invoice").click(); button("Save & generate invoice").click(); });
  expect(mocks.update).toHaveBeenCalledOnce();
  expect(mocks.update.mock.calls[0]).toMatchObject(["final", { amount: 9225.41, publicDescription: "Example final installment" }]);
  expect(mocks.generate).not.toHaveBeenCalled();
  expect(button("Preparing invoice…").disabled).toBe(true);
  await act(() => save({}));
  expect(mocks.generate).toHaveBeenCalledWith("final");
  expect(button("Preparing invoice…").disabled).toBe(true);
  await act(() => generate({ invoiceId: "invoice", invoiceNumber: "001" }));
  expect(container.querySelector('input[id$="-amount"]')).toBeNull();
  expect(mocks.refresh).toHaveBeenCalled();
});

it.each(["save", "invoice"])("keeps the entered amount available after %s failure", async (stage) => {
  mocks.update.mockResolvedValue(stage === "save" ? { error: "Could not save. Try again." } : {});
  mocks.generate.mockResolvedValue({ error: "Storage unavailable. Try again." });
  await act(() => root.render(<MouPayments {...props} />));
  await act(() => button("Review & invoice").click());
  await act(() => button("Save & generate invoice").click());
  expect(container.querySelector<HTMLInputElement>('input[id$="-amount"]')?.value).toBe("9225.41");
  expect(button("Save & generate invoice").disabled).toBe(false);
  expect(container.querySelector('[role="alert"]')?.textContent).toContain(stage === "save" ? "Could not save" : "Payment saved. Invoice could not be generated.");
  if (stage === "save") expect(mocks.generate).not.toHaveBeenCalled();
  else expect(mocks.generate).toHaveBeenCalledOnce();
});

it("routes a fee payable to the licensor to review instead of creating an incoming invoice", async () => {
  await act(() => root.render(<MouPayments {...props} rightsHref="/projects/test-book/rights" payments={[
    { ...payment, amount: "425.00", notes: "Administration Fee to the Licensor" },
  ]} />));
  await act(() => button("Review fee").click());
  expect([...container.querySelectorAll("button")].some(node => node.textContent === "Save & generate invoice")).toBe(false);
  expect(container.querySelector('a[href="/projects/test-book/rights"]')).not.toBeNull();
  expect(mocks.generate).not.toHaveBeenCalled();
});

it("keeps the full unpaid payment editor available and saves its dates and invoice together with failure recovery", async () => {
  const invoiceId = "00000000-0000-4000-8000-000000000001";
  const fileId = "00000000-0000-4000-8000-000000000002";
  const invoicePayment: Payment = { ...payment, amount: "100.00", invoice: { id: invoiceId, invoiceNumber: "71009", recipientName: "Partner", recipientEmail: "partner@example.org",
    description: "Original description\nCovered work", issueDate: "2029-05-14", dueDate: "2029-05-30", status: "issued", generated: true,
    file: { id: fileId, originalName: "invoice-71009.pdf", mimeType: "application/pdf", sizeBytes: 100 } } };
  let resolve!: (value: object) => void;
  mocks.update.mockImplementation(() => new Promise((yes) => { resolve = yes; }));
  await act(() => root.render(<MouPayments {...props} payments={[invoicePayment]} />));
  await act(() => button("Review & send").click());
  const reviewed = container.querySelector<HTMLButtonElement>('[role="checkbox"]')!;
  await act(() => reviewed.click());
  expect(reviewed.getAttribute("aria-checked")).toBe("true");
  await act(() => button("Edit payment").click());
  const input = container.querySelector<HTMLTextAreaElement>('textarea[id$="-description"]')!;
  expect(input.value).toBe("Original description\nCovered work");
  expect(container.querySelector('input[id$="-amount"]')).not.toBeNull();
  expect(container.querySelector<HTMLInputElement>('input[id$="-date"]')?.value).toBe("2029-05-14");
  expect(container.querySelector<HTMLInputElement>('input[id$="-invoice-date"]')?.value).toBe("2029-05-14");
  expect(container.querySelector<HTMLInputElement>('input[id$="-invoice-due"]')?.value).toBe("2029-05-30");
  await act(() => {
    const due = container.querySelector<HTMLInputElement>('input[id$="-invoice-due"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(due, "2029-06-15");
    due.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "Map translation and recording");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => { button("Save payment & refresh invoice").click(); button("Save payment & refresh invoice").click(); });
  expect(mocks.generate).not.toHaveBeenCalled();
  expect(mocks.update).toHaveBeenCalledOnce();
  expect(mocks.update).toHaveBeenCalledWith("final", expect.objectContaining({ publicDescription: "Map translation and recording", invoiceVersion: { invoiceId, fileId }, invoiceDueDate: "2029-06-15", invoiceIssueDate: "2029-05-14" }));
  expect(button("Updating payment & invoice…").disabled).toBe(true);
  await act(() => resolve({ error: "Storage unavailable" }));
  expect(input.value).toBe("Map translation and recording");
  expect(container.querySelector('[role="alert"]')?.textContent).toBe("Storage unavailable");
  await act(() => button("Save payment & refresh invoice").click());
  await act(() => resolve({ invoice: { invoiceId, invoiceNumber: "71009", description: "Map translation and recording",
    file: { id: "new-file", originalName: "invoice-71009.pdf", mimeType: "application/pdf", sizeBytes: 150 } } }));
  expect(container.querySelector('textarea[id$="-description"]')).toBeNull();
  expect(container.querySelector('[role="checkbox"]')?.getAttribute("aria-checked")).toBe("false");
  expect(mocks.refresh).toHaveBeenCalled();
});

it("keeps sent invoice PDFs out of the description editor", async () => {
  await act(() => root.render(<MouPayments {...props} payments={[{ ...payment, amount: "100.00", invoice: {
    id: "invoice", invoiceNumber: "71009", recipientEmail: "partner@example.org", description: "Sent wording", status: "sent", generated: true,
    file: { id: "file", originalName: "invoice.pdf", mimeType: "application/pdf", sizeBytes: 100 },
  } }]} />));
  expect(container.querySelector('[aria-label="Edit invoice description"]')).toBeNull();
  expect([...container.querySelectorAll('button')].some((node) => node.textContent?.includes("Edit invoice description"))).toBe(false);
});

it("keeps voiding in More and requires confirmation before changing the invoice", async () => {
  mocks.confirm.mockResolvedValue(false);
  await act(() => root.render(<MouPayments {...props} fundingPartner={{ name: "Partner", email: "partner@example.org" }} payments={[{ ...payment, amount: "100.00", invoice: {
    id: "invoice", invoiceNumber: "71009", recipientEmail: "partner@example.org", status: "issued", generated: true,
    file: { id: "file", originalName: "invoice.pdf", mimeType: "application/pdf", sizeBytes: 100 },
  } }]} />));
  expect([...container.querySelectorAll('button')].some((node) => node.textContent === "Void invoice")).toBe(false);
  const more = container.querySelector<HTMLButtonElement>('[aria-label="More actions for invoice 71009"]')!;
  await act(() => more.click());
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((node) => node.textContent?.includes("Void invoice"))!;
  expect(item).toBeDefined();
  await act(() => item.click());
  expect(mocks.confirm).toHaveBeenCalledWith(expect.stringContaining("71009"));
  expect(mocks.voidInvoice).not.toHaveBeenCalled();
});
