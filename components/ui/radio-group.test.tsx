// @vitest-environment happy-dom

import "@/test/ui-sdk-dom";
import { createAgent } from "@ui-sdk/react/agent";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { Field, FieldLabel } from "./field";
import { RadioGroup, RadioGroupItem } from "./radio-group";

const agent = createAgent();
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

it("selects a card by its label and submits the controlled choice", async () => {
  const submit = vi.fn((event: React.FormEvent<HTMLFormElement>) => event.preventDefault());
  function Delivery() {
    const [value, setValue] = useState("standard");
    return (
      <form onSubmit={submit}>
        <RadioGroup aria-label="Shipping speed" orientation="horizontal" name="speed" value={value} onValueChange={(next) => next && setValue(next)}>
          <label><RadioGroupItem value="standard" />Standard delivery</label>
          <label>
            <RadioGroupItem value="express" />
            <span>Express delivery</span>
            <span>Arrives tomorrow</span>
          </label>
        </RadioGroup>
        <button type="submit">Save</button>
      </form>
    );
  }

  await act(() => root.render(<Delivery />));
  const form = container.querySelector("form")!;
  const group = container.querySelector('[role="radiogroup"]')!;
  const [standard, express] = group.querySelectorAll('[role="radio"]');

  expect(group.getAttribute("aria-orientation")).toBe("horizontal");
  expect(new FormData(form).getAll("speed")).toEqual(["standard"]);

  await act(() => container.querySelectorAll("label")[1].click());
  await act(() => express.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));

  expect(standard.getAttribute("aria-checked")).toBe("false");
  expect(express.getAttribute("aria-checked")).toBe("true");
  expect(new FormData(form).getAll("speed")).toEqual(["express"]);
  expect(submit).not.toHaveBeenCalled();
});

it("blocks submission without a required choice and restores the default on reset", async () => {
  await act(() => root.render(
    <form>
      <RadioGroup aria-label="Billing period" name="period" required defaultValue={null}>
        <label><RadioGroupItem value="monthly" />Monthly</label>
        <label><RadioGroupItem value="yearly" />Yearly</label>
      </RadioGroup>
    </form>
  ));

  const form = container.querySelector("form")!;
  expect(form.checkValidity()).toBe(false);
  expect(new FormData(form).has("period")).toBe(false);

  await act(() => container.querySelector<HTMLButtonElement>('[role="radio"]')!.click());

  expect(form.checkValidity()).toBe(true);
  expect(new FormData(form).getAll("period")).toEqual(["monthly"]);

  await act(() => form.reset());

  expect(form.checkValidity()).toBe(false);
  expect(new FormData(form).has("period")).toBe(false);
});

it("exposes a field-labelled choice to the agent", async () => {
  await act(() => root.render(
    <Field>
      <FieldLabel>Notification frequency</FieldLabel>
      <RadioGroup defaultValue="instant">
        <label><RadioGroupItem value="instant" />Instantly</label>
        <label><RadioGroupItem value="weekly" />Weekly digest</label>
      </RadioGroup>
    </Field>
  ));

  const group = agent.snapshot().find((entry) => entry.label === "Notification frequency")!;
  expect(group?.label).toBe("Notification frequency");
  const weekly = group.items?.find((item) => item.label === "Weekly digest");
  expect(weekly?.value).toBe("weekly");

  await act(async () => {
    const result = await agent.act({
      steps: [{ ref: group.ref, action: "setValue", args: [weekly?.value] }],
    });
    expect(result.ok).toBe(true);
  });

  expect(container.querySelectorAll('[role="radio"]')[1].getAttribute("aria-checked")).toBe("true");
});
