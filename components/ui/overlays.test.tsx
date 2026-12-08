// @vitest-environment happy-dom

import "@/test/ui-sdk-dom";

import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { Dialog, DialogContent, DialogTitle } from "./dialog";
import { HelpTip } from "./help-tip";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "./sheet";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("keeps a help popup outside its field label even inside a dialog", async () => {
  await act(() => root.render(
    <Dialog defaultOpen>
      <DialogContent>
        <DialogTitle>Preferences</DialogTitle>
        <label>
          <input type="checkbox" />
          Send reminders
          <HelpTip label="About reminders">Reminders arrive weekly.</HelpTip>
        </label>
      </DialogContent>
    </Dialog>
  ));
  const label = container.querySelector("label")!;
  await act(() => label.querySelector("button")!.click());

  const popup = document.querySelector<HTMLElement>('[data-slot="popover-content"]')!;
  const checkbox = label.querySelector("input")!;
  const checked = checkbox.checked;
  expect(popup.textContent).toContain("Reminders arrive weekly.");
  expect(label.contains(popup)).toBe(false);
  await act(() => popup.click());
  expect(checkbox.checked).toBe(checked);
});

it("opens a sheet on its requested edge and hands focus to the supplied refs", async () => {
  function ReactionPicker() {
    const first = useRef<HTMLButtonElement>(null);
    const returnTo = useRef<HTMLButtonElement>(null);
    return <>
      <Sheet>
        <SheetTrigger>Choose an emoji</SheetTrigger>
        <SheetContent side="bottom" initialFocus={first} finalFocus={returnTo}>
          <SheetTitle>Emoji picker</SheetTitle>
          <button type="button" ref={first}>Recent emoji</button>
        </SheetContent>
      </Sheet>
      <button type="button" ref={returnTo}>Reply to message</button>
    </>;
  }

  await act(() => root.render(<ReactionPicker />));
  const trigger = container.querySelector("button")!;
  await act(() => trigger.click());

  const sheet = container.querySelector<HTMLElement>('[data-slot="sheet-content"]')!;
  expect(sheet.dataset.side).toBe("bottom");
  expect(document.activeElement?.textContent).toBe("Recent emoji");
  await act(() => sheet.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click());
  expect(document.activeElement?.textContent).toBe("Reply to message");
});
