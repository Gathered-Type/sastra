// @vitest-environment happy-dom

import "@/test/ui-sdk-dom";
import { createAgent } from "@ui-sdk/react/agent";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { confirmLectioPerson, listLectioPeople, removeLectioPerson } from "@/lib/lectio/actions";
import { PeopleSettings } from "./people-settings";

vi.mock("@/lib/lectio/actions", () => ({
  listLectioPeople: vi.fn(),
  confirmLectioPerson: vi.fn(),
  removeLectioPerson: vi.fn(),
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function openList(people: Awaited<ReturnType<typeof listLectioPeople>>) {
  vi.mocked(listLectioPeople).mockResolvedValue(people);
  await act(() => root.render(<PeopleSettings connectionId="team" />));
  await act(() => container.querySelector("button")!.click());
  return [...container.querySelectorAll("li")];
}

function button(row: Element, name: string) {
  const control = [...row.querySelectorAll("button")].find(item => item.textContent === name);
  if (!control) throw new Error(`Missing ${name} in ${row.textContent}`);
  return control;
}

it("only suggests unique, available email pairs and waits for confirmation before granting a match", async () => {
  const agent = createAgent();
  const [suggested, duplicate, other, taken, ambiguous] = await openList({
    remote: [
      { id: "one", name: "Robin", email: "Robin@example.org" },
      { id: "two", name: "Jo", email: "jo@example.org" },
      { id: "three", name: "Jo", email: "JO@example.org" },
      { id: "four", name: "Lee", email: "lee@example.org" },
      { id: "five", name: "Sam", email: "sam@example.org" },
    ],
    local: [
      { id: "a", name: "Robin Lane", email: " robin@example.org " },
      { id: "b", name: "Jo", email: "jo@example.org" },
      { id: "c", name: "Lee", email: "lee@example.org" },
      { id: "d", name: "Sam", email: "sam@example.org" },
      { id: "e", name: "Sam", email: "Sam@example.org" },
    ],
    linked: [{ remoteId: "absent", localId: "c", confirmed: true }],
  });
  for (const row of [duplicate, other, taken, ambiguous]) {
    expect(row.querySelector('[role="combobox"]')?.textContent).toBe("Choose teammate");
  }
  expect(suggested.textContent).toContain("Robin Lane");
  expect(agent.snapshot().some(entry => entry.label === "Confirm match for Robin@example.org")).toBe(true);
  expect(confirmLectioPerson).not.toHaveBeenCalled();

  let fail!: (result: { error: string }) => void;
  vi.mocked(confirmLectioPerson).mockReturnValueOnce(new Promise(resolve => { fail = resolve; }))
    .mockResolvedValueOnce({ saved: true });
  await act(() => button(suggested, "Confirm match").click());
  expect(button(suggested, "Saving…").disabled).toBe(true);
  expect(confirmLectioPerson).toHaveBeenCalledExactlyOnceWith("team", "one", "a");
  await act(() => fail({ error: "Connection unavailable" }));
  expect(suggested.querySelector('[role="alert"]')?.textContent).toBe("Connection unavailable");
  expect(suggested.textContent).toContain("Robin Lane");
  await act(() => button(suggested, "Confirm match").click());
  expect(suggested.textContent).toContain("Matched");
  expect(suggested.querySelector('[role="alert"]')).toBeNull();
});

it("shows the email for namesakes and confirms only the selected account", async () => {
  const [row] = await openList({
    remote: [{ id: "remote", name: "Kit", email: "kit@example.org" }],
    local: [
      { id: "one", name: "Kit", email: "first@example.org" },
      { id: "two", name: "Kit", email: "second@example.org" },
    ],
    linked: [],
  });
  const trigger = row.querySelector<HTMLButtonElement>('[role="combobox"]')!;
  await act(() => trigger.click());
  const option = [...row.querySelectorAll<HTMLElement>('[role="option"]')]
    .find(item => item.textContent.includes("second@example.org"));
  expect(option).toBeDefined();
  await act(() => option!.click());
  expect(trigger.textContent).toContain("second@example.org");
  expect(confirmLectioPerson).not.toHaveBeenCalled();
  vi.mocked(confirmLectioPerson).mockResolvedValueOnce({ saved: true });
  await act(() => button(row, "Confirm match").click());
  expect(confirmLectioPerson).toHaveBeenCalledExactlyOnceWith("team", "remote", "two");
});

it("keeps removal in its own row and restores the saved pair on failure", async () => {
  const [matched, next] = await openList({
    remote: [
      { id: "first", name: "Jo", email: "jo@example.org" },
      { id: "second", name: "Jo", email: "other@example.org" },
    ],
    local: [{ id: "local", name: "Jordan", email: "other@example.org" }],
    linked: [{ remoteId: "first", localId: "local", confirmed: true }],
  });
  let fail!: (result: { error: string }) => void;
  vi.mocked(removeLectioPerson).mockReturnValueOnce(new Promise(resolve => { fail = resolve; }))
    .mockResolvedValueOnce({ saved: true });
  await act(() => button(matched, "Remove match").click());
  expect(removeLectioPerson).not.toHaveBeenCalled();
  await act(() => button(matched, "Confirm removal").click());
  expect(removeLectioPerson).toHaveBeenCalledExactlyOnceWith("team", "first", "local");
  expect(matched.textContent).not.toContain("Jordan");
  expect(next.textContent).toContain("No available teammates");
  await act(() => fail({ error: "Match changed" }));
  expect(matched.textContent).toContain("Jordan");
  expect(matched.querySelector('[role="alert"]')?.textContent).toBe("Match changed");
  await act(() => button(matched, "Remove match").click());
  await act(() => button(matched, "Confirm removal").click());
  expect(matched.textContent).toContain("Choose teammate");
  expect(next.textContent).toContain("Choose teammate");
});
