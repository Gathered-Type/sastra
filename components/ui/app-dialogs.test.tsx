// @vitest-environment happy-dom

import "@/test/ui-sdk-dom";

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { AppDialogs } from "./app-dialogs";
import { confirmDialog, promptDialog } from "@/lib/dialog-requests";

vi.mock("next/navigation", () => ({ usePathname: () => "/projects" }));

let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(() => root.render(<AppDialogs />));
});

afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("keeps queued requests distinct as a prompt is submitted and the next request is cancelled", async () => {
  let prompt!: ReturnType<typeof promptDialog>;
  let confirmation!: ReturnType<typeof confirmDialog>;
  await act(() => {
    prompt = promptDialog("What changed?", { defaultValue: "Updated the schedule" });
    confirmation = confirmDialog("Delete the draft?");
  });

  const dialog = container.querySelector<HTMLElement>('[role="dialog"]')!;
  const input = dialog.querySelector("input")!;
  expect(document.activeElement).toBe(input);
  expect(dialog.querySelector("h2")?.textContent).toBe("Enter details");

  await act(() => dialog.querySelector("form")!.requestSubmit());
  await expect(prompt).resolves.toBe("Updated the schedule");

  const next = container.querySelector<HTMLElement>('[role="dialog"]')!;
  expect(next.querySelector("h2")?.textContent).toBe("Delete?");
  expect(document.activeElement?.textContent).toBe("Cancel");
  await act(() => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", {
    key: "Escape",
    bubbles: true,
  })));
  await expect(confirmation).resolves.toBe(false);
  expect(container.querySelector('[role="dialog"]')).toBeNull();
});
