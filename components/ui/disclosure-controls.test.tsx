// @vitest-environment happy-dom

import "@/test/ui-sdk-dom";
import { createAgent } from "@ui-sdk/react/agent";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { Button } from "./button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "./collapsible";
import { SegmentedControl, SegmentedControlItem } from "./segmented-control";
import { Toggle } from "./toggle";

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

it("reports the requested pressed state while keeping the click out of the parent", async () => {
  const onParentClick = vi.fn();
  const change = vi.fn();
  function Pin() {
    const [pressed, setPressed] = useState(false);
    return (
      <div onClick={onParentClick}>
        <Toggle
          aria-label="Pin project"
          pressed={pressed}
          onClick={(event) => event.stopPropagation()}
          onPressedChange={(next, details) => {
            details.event?.preventDefault();
            change(next);
            setPressed(next);
          }}
        />
      </div>
    );
  }

  await act(() => root.render(<Pin />));
  const toggle = container.querySelector("button")!;
  const click = new MouseEvent("click", { bubbles: true, cancelable: true });

  await act(() => { toggle.dispatchEvent(click); });

  expect(click.defaultPrevented).toBe(true);
  expect(onParentClick).not.toHaveBeenCalled();
  expect(change).toHaveBeenCalledExactlyOnceWith(true);
  expect(toggle.getAttribute("aria-pressed")).toBe("true");
});

it("exposes mutually exclusive choices to the agent by name", async () => {
  function ScopeFilter() {
    const [scope, setScope] = useState<"mine" | "all">("mine");
    return (
      <SegmentedControl aria-label="Tasks to show" value={scope} onValueChange={(next) => {
        if (next !== null) setScope(next);
      }}>
        <SegmentedControlItem value="mine">My tasks</SegmentedControlItem>
        <SegmentedControlItem value="all">All tasks</SegmentedControlItem>
      </SegmentedControl>
    );
  }

  await act(() => root.render(<ScopeFilter />));
  const group = agent.snapshot().find((entry) => entry.label === "Tasks to show");
  expect(group?.items?.find((item) => item.label === "All tasks")?.value).toBe("all");

  // The agent fails a step whose value didn't take, so React has to render
  // while the step runs, as in a browser. Inside act() it waits until the end.
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
  const result = await agent.act({
    steps: [{ ref: group!.ref, action: "setValue", args: ["all"] }],
  });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  expect(result.ok, result.error?.message).toBe(true);

  const items = [...container.querySelectorAll('[role="radio"]')];
  expect(items.map((item) => item.getAttribute("aria-checked"))).toEqual(["false", "true"]);
});

it("keeps a hidden draft mounted when the styled disclosure closes", async () => {
  await act(() => root.render(
    <Collapsible>
      <CollapsibleTrigger render={<Button variant="outline" />}>Edit details</CollapsibleTrigger>
      <CollapsiblePanel keepMounted id="draft">
        <input aria-label="Draft" defaultValue="Notes" />
      </CollapsiblePanel>
    </Collapsible>
  ));
  const trigger = container.querySelector("button")!;
  const panel = container.querySelector<HTMLElement>("#draft")!;
  const input = panel.querySelector("input")!;
  expect(panel.hidden).toBe(true);
  expect(trigger.getAttribute("aria-controls")).toBe(panel.id);

  await act(() => trigger.click());
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  expect(panel.hidden).toBe(false);
  input.value = "Edited notes";

  await act(() => trigger.click());
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  await vi.waitFor(() => expect(panel.hidden).toBe(true));
  expect(panel.querySelector("input")).toBe(input);
  expect(input.value).toBe("Edited notes");
});
