// @vitest-environment happy-dom
import "@/test/ui-sdk-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { BudgetSection, BudgetTabs } from "./budget-section";

const budgetEditors = (
  <BudgetTabs sections={[{ id: "planning", label: "Quotation" }, { id: "operations-notes", label: "Notes" }]}>
    <BudgetSection id="planning" title="Quotation" description="Costs">
      <input name="quantity" defaultValue="1200" />
    </BudgetSection>
    <BudgetSection id="operations-notes" title="Notes" description="Discussion">
      <textarea name="draft" defaultValue="Keep this budget draft" />
      <input name="requiredSource" required />
    </BudgetSection>
  </BudgetTabs>
);

describe("budget tab editor retention", () => {
  it("renders inactive editors mounted and hidden, with their draft values intact", () => {
    const html = renderToStaticMarkup(budgetEditors);
    const panels = html.match(/<div[^>]*role="tabpanel"[^>]*>/g) ?? [];
    expect(panels).toHaveLength(2);
    const hiddenPanels = panels.filter(panel => panel.includes(' hidden=""'));
    expect(hiddenPanels).toHaveLength(1);
    expect(hiddenPanels[0]).toContain(' inert=""');
    expect(html).toContain('name="quantity" value="1200"');
    expect(html).toContain('name="draft">Keep this budget draft</textarea>');
    expect(html).toContain('id="operations-notes"');
    expect(html).not.toContain("<details");
  });

  it("reveals an inactive editor on validation without losing its unsaved draft", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(() => root.render(budgetEditors));
      const draft = container.querySelector<HTMLTextAreaElement>('textarea[name="draft"]')!;
      const requiredSource = container.querySelector<HTMLInputElement>('input[name="requiredSource"]')!;
      const notes = draft.closest<HTMLElement>('[role="tabpanel"]')!;
      const reselect = (tab: string) =>
        [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
          .find((button) => button.textContent === tab)!.click();

      expect(notes.hidden).toBe(true);
      await act(() => reselect("Notes"));
      draft.value = "Draft edited in the notes tab";
      await act(() => reselect("Quotation"));
      expect(notes.hidden).toBe(true);
      expect(notes.inert).toBe(true);

      await act(() => { expect(requiredSource.checkValidity()).toBe(false); });
      expect(notes.hidden).toBe(false);
      expect(notes.inert).toBe(false);
      expect(draft.value).toBe("Draft edited in the notes tab");
    } finally {
      await act(() => root.unmount());
      container.remove();
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
      vi.unstubAllGlobals();
    }
  });
});
