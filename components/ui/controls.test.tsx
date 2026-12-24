// @vitest-environment happy-dom

import "@/test/ui-sdk-dom";
import { createAgent } from "@ui-sdk/react/agent";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@ui-sdk/react/dialog";
import { act, createRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { Button } from "./button";
import { Checkbox } from "./checkbox";
import { Field, FieldDescription, FieldError, FieldLabel } from "./field";
import { Input } from "./input";
import { Label } from "./label";
import { SearchInput } from "./search-input";
import { Switch } from "./switch";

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

it("forwards the trigger's behavior and ref to the styled button", async () => {
  const ref = createRef<HTMLButtonElement>();
  await act(() => root.render(
    <Dialog>
      <DialogTrigger render={<Button ref={ref} variant="outline" />}>Edit project</DialogTrigger>
      <DialogContent>
        <DialogTitle>Edit project</DialogTitle>
      </DialogContent>
    </Dialog>
  ));

  const button = container.querySelector("button")!;
  expect(ref.current).toBe(button);
  expect(button.type).toBe("button");
  expect(button.getAttribute("data-slot")).toBe("dialog-trigger");
  expect(button.getAttribute("aria-haspopup")).toBe("dialog");
  expect(button.hasAttribute("data-open")).toBe(false);

  await act(() => button.click());

  expect(button.hasAttribute("data-open")).toBe(true);
  expect(container.querySelector('[role="dialog"]')?.textContent).toBe("Edit project");
});

it("renders a legacy link button with native link semantics", async () => {
  await act(() => root.render(
    <Button nativeButton={false} render={<a href="#project" />}>Open project</Button>
  ));

  const link = container.querySelector("a")!;
  expect(link.getAttribute("href")).toBe("#project");
  expect(link.getAttribute("role")).toBeNull();
  expect(link.getAttribute("type")).toBeNull();
  expect(link.hasAttribute("nativebutton")).toBe(false);
});

it("keeps the wiki attachment label available to the keyboard", async () => {
  const selectFile = vi.fn();
  await act(() => root.render(
    <>
      <Button nativeButton={false} render={<label htmlFor="captions" />}>Add VTT</Button>
      <Input id="captions" type="file" accept=".vtt" onClick={selectFile} />
    </>
  ));

  const label = container.querySelector("label")!;
  expect(label.htmlFor).toBe("captions");
  expect(label.tabIndex).toBe(0);
  expect(label.getAttribute("role")).toBe("button");

  await act(() => label.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  expect(selectFile).toHaveBeenCalledTimes(1);
});

it("reports a boolean when the partially selected donations checkbox is pressed", async () => {
  const update = vi.fn();
  function BulkSelection() {
    const [checked, setChecked] = useState(false);
    return (
      <Checkbox
        aria-label="Select all donations"
        checked={checked}
        indeterminate={!checked}
        onCheckedChange={(next) => {
          update(next);
          setChecked(next);
        }}
      />
    );
  }

  await act(() => root.render(<BulkSelection />));
  const checkbox = container.querySelector('[role="checkbox"]') as HTMLElement;
  expect(checkbox.getAttribute("aria-checked")).toBe("mixed");

  await act(() => checkbox.click());

  expect(update).toHaveBeenCalledExactlyOnceWith(true);
  expect(checkbox.getAttribute("aria-checked")).toBe("true");
});

it("keeps repeated checkbox fields, the default submitted value, and native Enter behavior", async () => {
  const submit = vi.fn((event: React.FormEvent<HTMLFormElement>) => event.preventDefault());
  await act(() => root.render(
    <form onSubmit={submit}>
      <label><Checkbox name="days" value="1" defaultChecked submitOnEnter={false} />Monday</label>
      <label><Checkbox name="days" value="2" submitOnEnter={false} />Tuesday</label>
      <label><Checkbox name="isActive" defaultChecked submitOnEnter={false} />Active</label>
      <button type="submit">Save</button>
    </form>
  ));

  const form = container.querySelector("form")!;
  const [monday, tuesday, active] = container.querySelectorAll<HTMLButtonElement>('[role="checkbox"]');
  expect(new FormData(form).getAll("days")).toEqual(["1"]);
  expect(new FormData(form).get("isActive")).toBe("on");

  await act(() => {
    monday.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    container.querySelectorAll("label")[1].click();
    active.click();
  });

  expect(submit).not.toHaveBeenCalled();
  expect(tuesday.getAttribute("aria-checked")).toBe("true");
  expect(new FormData(form).getAll("days")).toEqual(["1", "2"]);
  expect(new FormData(form).has("isActive")).toBe(false);

  await act(() => form.reset());

  expect(new FormData(form).getAll("days")).toEqual(["1"]);
  expect(new FormData(form).get("isActive")).toBe("on");
});

it("preserves native numeric input values, refs, and React change events", async () => {
  const ref = createRef<HTMLInputElement>();
  const changes = vi.fn();
  function Amount() {
    const [amount, setAmount] = useState(20.5);
    return (
      <Input
        aria-label="Amount"
        type="number"
        step="0.01"
        ref={ref}
        value={amount}
        onChange={(event) => {
          changes(event.currentTarget.value);
          setAmount(Number(event.currentTarget.value));
        }}
      />
    );
  }

  await act(() => root.render(<Amount />));
  const input = container.querySelector("input")!;
  expect(ref.current).toBe(input);
  expect(input.valueAsNumber).toBe(20.5);

  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "21.75");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

  expect(changes).toHaveBeenCalledExactlyOnceWith("21.75");
  expect(input.valueAsNumber).toBe(21.75);
});

it("keeps external labels operable for switches", async () => {
  const update = vi.fn();
  await act(() => root.render(
    <>
      <Label htmlFor="alerts">Alerts</Label>
      <Switch id="alerts" onCheckedChange={update} />
    </>
  ));

  const label = container.querySelector("label")!;
  const control = container.querySelector('[role="switch"]')!;
  expect(label.htmlFor).toBe(control.id);
  await act(() => label.click());

  expect(update).toHaveBeenCalledTimes(1);
  expect(update.mock.calls[0][0]).toBe(true);
});

it("connects a field's label, description and visible error to its input", async () => {
  await act(() => root.render(
    <Field name="project" invalid>
      <FieldLabel>Project</FieldLabel>
      <Input />
      <FieldDescription>Use the public title.</FieldDescription>
      <FieldError>A project already has that title.</FieldError>
    </Field>
  ));

  const input = container.querySelector("input")!;
  const label = container.querySelector("label")!;
  const description = container.querySelector('[data-slot="field-description"]')!;
  const error = container.querySelector('[data-slot="field-error"]')!;
  expect(input.name).toBe("project");
  expect(label.htmlFor).toBe(input.id);
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(input.getAttribute("aria-describedby")?.split(" ")).toEqual([description.id, error.id]);
});

it("clears a controlled search and keeps focus ready for the next query", async () => {
  const agent = createAgent();
  function Search() {
    const [query, setQuery] = useState("");
    return <SearchInput aria-label="Search projects" value={query} onValueChange={setQuery} />;
  }
  await act(() => root.render(<Search />));
  const input = container.querySelector("input")!;
  expect(agent.snapshot().some(entry => entry.label === "Search projects")).toBe(true);
  let change!: ReturnType<typeof agent.act>;
  await act(() => {
    change = agent.act({
      steps: [{ ref: "Search projects", action: "setValue", args: ["Atlas"] }],
    });
  });
  const result = await change;
  expect(result.ok, result.error?.message).toBe(true);
  expect(input.value).toBe("Atlas");
  const clear = container.querySelector<HTMLButtonElement>('[aria-label="Clear search"]')!;
  await act(() => clear.click());
  expect(input.value).toBe("");
  expect(document.activeElement).toBe(input);
});
