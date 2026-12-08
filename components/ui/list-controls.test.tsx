// @vitest-environment happy-dom

import "@/test/ui-sdk-dom";
import { act, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { Button } from "./button";
import { Dialog, DialogContent, DialogTitle } from "./dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./dropdown-menu";
import { Field, FieldLabel } from "./field";
import { SearchablePicker } from "./searchable-picker";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select";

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

it("resolves a select's initial label, typeahead and named form value before opening", async () => {
  await act(() => root.render(
    <form>
      <Field name="status">
        <FieldLabel>Status</FieldLabel>
        <Select defaultValue="in_progress">
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="in_progress">In progress</SelectItem>
            <SelectItem value="done">Done</SelectItem>
          </SelectContent>
        </Select>
      </Field>
    </form>
  ));
  const trigger = container.querySelector<HTMLButtonElement>('[role="combobox"]')!;
  const label = container.querySelector("label")!;
  expect(label.htmlFor).toBe(trigger.id);
  expect(trigger.textContent).toBe("In progress");
  expect(new FormData(container.querySelector("form")!).get("status")).toBe("in_progress");

  await act(() => trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "d", bubbles: true })));

  expect(trigger.textContent).toBe("Done");
  expect(new FormData(container.querySelector("form")!).get("status")).toBe("done");
});

it("keeps a picker selection by ID and reports the full enabled option after filtering", async () => {
  const options = [
    { id: "project-1", label: "Atlas", detail: "Print", budgetId: 12 },
    { id: "project-2", label: "Borealis", detail: "Translation", budgetId: 34 },
    { id: "project-3", label: "Bolero", disabled: true, budgetId: 56 },
  ];
  const change = vi.fn();
  function Picker() {
    const [value, setValue] = useState<(typeof options)[number] | null>({ ...options[0] });
    return (
      <>
        <p id="picker-hint">Pick an existing project.</p>
        <SearchablePicker options={options} value={value} label="Project" describedBy="picker-hint" placeholder="Find a project"
          empty="No projects" onChange={option => { change(option); setValue(option); }} />
      </>
    );
  }

  await act(() => root.render(<Picker />));
  const input = container.querySelector("input")!;
  expect(input.value).toBe("Atlas");
  expect(input.getAttribute("aria-describedby")).toBe("picker-hint");

  await act(() => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Bo");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

  const visible = Array.from(container.querySelectorAll<HTMLElement>('[role="option"]'));
  expect(visible.map(item => item.textContent)).toEqual(["BorealisTranslation", "Bolero"]);
  expect(visible[1].getAttribute("aria-disabled")).toBe("true");
  await act(() => visible[1].click());
  expect(change).not.toHaveBeenCalled();

  await act(() => visible[0].click());
  expect(change).toHaveBeenCalledExactlyOnceWith(options[1]);
  expect(input.value).toBe("Borealis");

  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

  expect(change).toHaveBeenLastCalledWith(null);
});

it("activates legacy menu callbacks by keyboard and keeps popup clicks out of the card", async () => {
  const clickCard = vi.fn();
  const chooseFile = vi.fn();
  const followLink = vi.fn();
  function Card() {
    const [dialogOpen, setDialogOpen] = useState(false);
    const menuTrigger = useRef<HTMLButtonElement>(null);
    return (
      <div onClick={clickCard}>
        <DropdownMenu>
          <DropdownMenuTrigger aria-label="Task actions" render={<Button ref={menuTrigger} variant="ghost" />}>Actions</DropdownMenuTrigger>
          <DropdownMenuContent finalFocus={dialogOpen ? "none" : "trigger"}>
            <DropdownMenuItem closeOnClick={false} onClick={chooseFile}>Upload invoice</DropdownMenuItem>
            <DropdownMenuItem render={<a href="#details" onClick={followLink} />}>View details</DropdownMenuItem>
            <DropdownMenuItem onClick={() => setDialogOpen(true)}>Delete</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogContent finalFocus={menuTrigger} showCloseButton={false}>
            <DialogTitle>Delete task?</DialogTitle>
            <button type="button" onClick={() => setDialogOpen(false)}>Keep task</button>
          </DialogContent>
        </Dialog>
      </div>
    );
  }

  await act(() => root.render(<Card />));
  const trigger = container.querySelector("button")!;
  await act(() => trigger.click());
  clickCard.mockClear();

  const [upload, link] = container.querySelectorAll<HTMLElement>('[role="menuitem"]');
  await act(() => upload.click());
  expect(chooseFile).toHaveBeenCalledOnce();
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  expect(clickCard).not.toHaveBeenCalled();

  await act(() => {
    link.focus();
    link.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  expect(followLink).toHaveBeenCalledOnce();
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(clickCard).not.toHaveBeenCalled();

  await act(() => trigger.click());
  clickCard.mockClear();
  const remove = container.querySelectorAll<HTMLElement>('[role="menuitem"]')[2];
  await act(() => {
    remove.focus();
    remove.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });

  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  const dialog = container.querySelector<HTMLElement>('[role="dialog"]')!;
  expect(dialog.textContent).toContain("Delete task?");
  expect(dialog.contains(document.activeElement)).toBe(true);
  expect(clickCard).not.toHaveBeenCalled();

  await act(() => dialog.querySelector("button")!.click());
  expect(document.activeElement).toBe(trigger);
});
