// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ create: vi.fn(), addContact: vi.fn(), makePrimary: vi.fn(), refresh: vi.fn(), error: vi.fn(), update: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: mocks.error } }));
vi.mock("@/lib/partners/actions", () => ({ createPartner: mocks.create, addPartnerContact: mocks.addContact, deletePartner: vi.fn(),
  deletePartnerContact: vi.fn(), setPrimaryPartnerContact: mocks.makePrimary, updatePartner: mocks.update, updatePartnerContact: vi.fn() }));
import { PartnersManager } from "./partners-manager";

it("keeps a saved address visible and reports when its invoice refresh needs retry", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div"); document.body.append(container);
  const root = createRoot(container);
  let finish!: (result: object) => void;
  mocks.update.mockReturnValue(new Promise(resolve => { finish = resolve; }));
  try {
    await act(() => root.render(<PartnersManager partners={[{
      id: "partner", name: "Example Foundation", billingAddress: "Old address", website: null, notes: null,
    }]} contacts={[]} />));
    await act(() => container.querySelector<HTMLButtonElement>('[aria-label="Edit partner"]')!.click());
    const input = [...container.querySelectorAll('textarea')].find(node => node.value === "Old address")!;
    await act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "New address");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(() => [...container.querySelectorAll('button')].find(node => node.textContent?.trim() === "Save partner")!.click());
    expect(container.textContent).toContain("New address");
    expect(container.querySelector('[role="status"]')?.textContent).toContain("refreshing invoices");
    expect(container.querySelector<HTMLButtonElement>('[aria-label="Edit partner"]')!.disabled).toBe(true);
    await act(() => finish({ invoiceRefreshError: "Partner saved. Refresh the invoice before sending." }));
    expect(container.textContent).toContain("New address");
    expect(mocks.error).toHaveBeenCalledWith("Partner saved. Refresh the invoice before sending.");
    expect(container.querySelector('[role="status"]')).toBeNull();
    expect(container.querySelector<HTMLButtonElement>('[aria-label="Edit partner"]')!.disabled).toBe(false);
  } finally { await act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.clearAllMocks(); }
});

// A failed save must remove the optimistic card without losing the contact draft.
it("shows the pending partner immediately, restores the draft on failure, and reconciles a successful retry", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  let reject: (error: Error) => void = () => {};
  let resolve: (value: { id: string; contactId: string }) => void = () => {};
  mocks.create.mockImplementation(() => new Promise((yes, no) => { resolve = yes; reject = no; }));
  try {
    await act(() => root.render(<PartnersManager partners={[]} contacts={[]} />));
    const labels = [...container.querySelectorAll("label")];
    const field = (label: string) => container.querySelector<HTMLInputElement>(`[id="${labels.find((row) => row.textContent === label)!.htmlFor}"]`)!;
    const fill = async (label: string, value: string) => act(() => {
      const input = field(label);
      const prototype = input.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await fill("Partner name", "Example Foundation");
    await fill("Billing address (optional)", "8 Example Way");
    await fill("First name", "Sample");
    await fill("Email", "alex@example.org");
    const submit = async () => act(() => container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    await submit();
    expect(container.querySelectorAll('[aria-label="Edit partner"]')).toHaveLength(1);
    expect(field("Partner name").disabled || field("Partner name").closest("fieldset")!.disabled).toBe(true);
    await act(() => reject(new Error("Save failed")));
    expect(container.querySelectorAll('[aria-label="Edit partner"]')).toHaveLength(0);
    expect(field("Partner name").value).toBe("Example Foundation");
    expect(field("Email").value).toBe("alex@example.org");
    expect(mocks.error).toHaveBeenCalledWith("Save failed");
    await submit();
    await act(() => resolve({ id: "saved-partner", contactId: "saved-contact" }));
    expect(container.querySelectorAll('[aria-label="Edit partner"]')).toHaveLength(1);
    expect(container.textContent).toContain("8 Example Way");
    expect(field("Partner name").value).toBe("");
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ name: "Example Foundation", billingAddress: "8 Example Way",
      contact: expect.objectContaining({ firstName: "Sample", email: "alex@example.org" }) }));
  } finally {
    await act(() => root.unmount()); container.remove(); vi.unstubAllGlobals();
  }
});

// Failed contact saves must preserve typed details and the previous primary.
// A successful retry must leave a usable contact with the saved ID.
it("adds a contact and changes the primary immediately, preserving both on failed saves", async () => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  let finishAdd!: (result: { id: string }) => void;
  let failAdd!: (error: Error) => void;
  let finishPrimary!: (result: object) => void;
  let failPrimary!: (error: Error) => void;
  mocks.addContact.mockImplementation(() => new Promise((resolve, reject) => {
    finishAdd = resolve;
    failAdd = reject;
  }));
  mocks.makePrimary.mockImplementation(() => new Promise((resolve, reject) => {
    finishPrimary = resolve;
    failPrimary = reject;
  }));
  try {
    const partners = ["Example Foundation", "Another Partner"].map((name, index) => ({
      id: String(index), name, billingAddress: null, website: null, notes: null,
    }));
    await act(() => root.render(<PartnersManager partners={partners} contacts={[{
      id: "existing-contact", partnerId: "0", firstName: "Sam", lastName: null,
      email: null, phone: null, role: null, isPrimary: true,
    }]} />));

    const [card, otherCard] = [...container.querySelectorAll('[data-slot="card"]')].slice(1);
    const button = (name: string, scope = card) => [...scope.querySelectorAll("button")]
      .find((node) => (node.getAttribute("aria-label") ?? node.textContent?.trim()) === name)!;
    const field = (name: string) => card.querySelector<HTMLInputElement>(`input[placeholder="${name}"]`)!;
    const primaryName = () => card.querySelector('[data-slot="badge"]')?.previousElementSibling?.textContent;
    await act(() => button("Add contact").click());
    await act(() => {
      for (const [name, value] of [["First name", "Sample"], ["Email", "alex@example.org"]]) {
        const input = field(name);
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
    await act(() => button("Add").click());
    expect(card.textContent).toContain("Sample");
    expect(field("First name")).toBeNull();
    expect(button("Make primary contact").disabled).toBe(true);
    expect(button("Add contact", otherCard).disabled).toBe(false);

    await act(() => failAdd(new Error("Could not add contact")));
    expect(card.textContent).not.toContain("Sample");
    expect(field("First name").value).toBe("Sample");
    expect(field("Email").value).toBe("alex@example.org");
    expect(mocks.error).toHaveBeenCalledWith("Could not add contact");
    await act(() => button("Add").click());
    await act(() => finishAdd({ id: "saved-contact" }));
    expect(card.textContent?.match(/Sample/g)).toHaveLength(1);

    await act(() => button("Make primary contact").click());
    expect(mocks.makePrimary).toHaveBeenCalledWith("saved-contact");
    expect(primaryName()).toBe("Sample");
    await act(() => failPrimary(new Error("Could not change primary")));
    expect(primaryName()).toBe("Sam");
    expect(mocks.error).toHaveBeenCalledWith("Could not change primary");
    await act(() => button("Make primary contact").click());
    await act(() => finishPrimary({}));
    expect(primaryName()).toBe("Sample");
    expect(mocks.refresh).toHaveBeenCalledTimes(2);
  } finally {
    await act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  }
});
