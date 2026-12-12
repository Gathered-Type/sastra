// @vitest-environment happy-dom

import "@/test/ui-sdk-dom";
import { createAgent } from "@ui-sdk/react/agent";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { PartnerQuotePresentation } from "@/lib/budget/presentation-input";

const mocks = vi.hoisted(() => ({ save: vi.fn(), refresh: vi.fn(), error: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("@/lib/budget/actions", () => ({}));
vi.mock("@/lib/budget/partner-rate-actions", () => ({}));
vi.mock("@/lib/budget/partner-quote-save", () => ({ savePartnerQuote: mocks.save }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: mocks.error } }));

import { PartnerQuotePanel } from "./partner-quote-panel";

it("adds the Administration Fee to the itemized quote immediately and hides rate-based coverage", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const agent = createAgent();
  const presentation: PartnerQuotePresentation = {
    mode: "itemized",
    deductionBps: 1250,
    publicDescription: null,
    perCopyQuantity: null,
    perCopyUnitPrice: null,
  };
  const items = [{ id: "production", label: "Production", unit: "flat" as const,
    quantity: "1", unitPrice: "1000", amount: "1000", partnerVisible: true,
    partnerLabel: null, partnerUnitPrice: null }];
  const updateRates = vi.fn();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  try {
    await act(() => root.render(
      <PartnerQuotePanel
        projectId="project" slug="example-book" printRunId={null} currency="USD"
        canEdit presentation={presentation} items={items} linesPending={false}
        onUpdateLine={vi.fn()} onUpdateRates={updateRates} isLinePending={() => false}
      />
    ));
    const download = () => container.querySelector<HTMLAnchorElement>('a[href*="audience=partner"]');
    const checkbox = agent.snapshot().find((entry) => entry.label === "Show Administration Fee");
    expect(checkbox?.actions).toContain("setChecked");
    expect(container.querySelector('[role="checkbox"]')?.getAttribute("aria-checked")).toBe("false");
    expect(download()).not.toBeNull();
    expect(container.textContent).toContain("Apply 12.5% fee coverage");
    expect(container.textContent).toContain("Short by $125.00");

    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
    const result = await agent.act({ steps: [{ ref: checkbox!.ref, action: "setChecked", args: [true] }] });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    expect(result.ok, result.error?.message).toBe(true);
    const feeRow = [...container.querySelectorAll("span")].find(element => element.textContent === "Administration Fee")?.parentElement;
    expect(feeRow?.textContent).toContain("$142.86");
    expect(container.textContent).toContain("$1,142.86");
    expect(container.textContent).toContain("$1,000.00");
    expect(container.textContent).toContain("Covers all project costs.");
    expect(container.textContent).not.toContain("Apply 12.5% fee coverage");
    expect(container.querySelector<HTMLInputElement>('[aria-label="Partner rate for Production"]')?.value).toBe("1000");
    expect(updateRates).not.toHaveBeenCalled();
    expect(download()).toBeNull();

    const save = () => [...container.querySelectorAll("button")].find((button) => button.textContent === "Save partner quote")!;
    mocks.save.mockRejectedValueOnce(new Error("Your edits are still here. Try again."));
    await act(() => save().click());
    expect(mocks.error).toHaveBeenCalledWith("Your edits are still here. Try again.");
    expect(download()).toBeNull();
    expect(container.querySelector('[role="checkbox"]')?.getAttribute("aria-checked")).toBe("true");

    mocks.save.mockResolvedValueOnce({ ...presentation, showAdministrationFee: true });
    await act(() => save().click());
    expect(mocks.save).toHaveBeenLastCalledWith("example-book", expect.objectContaining({ showAdministrationFee: true }));
    expect(download()).not.toBeNull();
  } finally {
    await act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
