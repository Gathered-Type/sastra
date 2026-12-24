// @vitest-environment happy-dom
import "@/test/ui-sdk-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { BudgetUpdateGuide } from "./budget-update-guide";
import type { BudgetLineDTO } from "./budget-manager";

const save = vi.hoisted(() => vi.fn());
vi.mock("@/lib/budget/actions", () => ({ updateBudgetLine: save }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

it("keeps an unsuccessful rate change and blocks a second save after a teammate edits the same cost", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const cost: BudgetLineDTO = {
    id: "cost", category: "translation", label: "Translation", group: "book_publishing",
    unit: "words", isAutoQuantity: true, quantity: "1000", unitPrice: "0.05", amount: "50",
    amountSecured: "10", amountSpent: "0", partnerLabel: null, partnerUnitPrice: null,
    partnerVisible: true, updatedAt: new Date(1000),
  };
  const render = (item: BudgetLineDTO) => act(() => root.render(
    <BudgetUpdateGuide items={[item]} currency="USD" projectId="book" />
  ));
  const button = (name: string) => [...document.querySelectorAll("button")].find(b => b.textContent?.includes(name))!;
  const click = (name: string) => act(() => button(name).click());
  try {
    await render(cost);
    await click("Update budget");
    await click("Translation");
    await click("Continue");
    const price = () => document.querySelector<HTMLInputElement>("#guide-rate")!;
    await act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(price(), "0.06");
      price().dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click("Continue");
    expect(save).not.toHaveBeenCalled();
    save.mockRejectedValueOnce(new Error("Unable to save. Try again."));
    await click("Save change");
    expect(save).toHaveBeenCalledWith("cost", { unitPrice: 0.06 }, { projectId: "book", updatedAt: cost.updatedAt });
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("Unable to save");
    await click("Back");
    expect(price().value).toBe("0.06");
    await click("Continue");
    await render({ ...cost, amount: "70", unitPrice: "0.07", updatedAt: new Date(2000) });
    expect(button("Save change").disabled).toBe(true);
    expect(document.body.textContent).toContain("This cost changed");
    expect(save).toHaveBeenCalledTimes(1);
  } finally {
    await act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
