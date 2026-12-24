// @vitest-environment happy-dom
import "@/test/ui-sdk-dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { AssistantMorningSummaryItem } from "@/lib/assistant/types";
import { AssistantMorningSummaryContent } from "./assistant-morning-summary";

const mocks = vi.hoisted(() => ({
  defer: vi.fn(),
  latest: vi.fn(),
  refresh: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("sonner", () => ({ toast: { error: mocks.error, success: mocks.success } }));
vi.mock("@/hooks/use-user-active", () => ({ useUserActive: () => false }));
vi.mock("@/lib/assistant/actions", () => ({ getLatestMorningSummary: mocks.latest }));
vi.mock("@/lib/chat/follow-through-actions", () => ({ addTaskFromChat: vi.fn(), markChatItemDone: vi.fn() }));
vi.mock("@/lib/tasks/actions", () => ({ setTaskAssignmentDeferred: mocks.defer }));

const messageId = "morning-summary";
const content = "Good morning. Here is what needs you today.";
const featured: AssistantMorningSummaryItem = {
  key: "featured-assignment",
  kind: "teammate",
  title: "Check printing funding",
  project: "The Orchard",
  taskId: "orchard-task",
  assignedAt: "2038-03-18T09:00:00.000Z",
  href: "/projects/orchard/tasks?task=orchard-task",
  detail: "Mira assigned this 21 days ago",
  isNew: false,
  related: [
    { taskId: "river-task", project: "The River", href: "/projects/river/tasks?task=river-task" },
    { taskId: "hill-task", project: "The Hill", href: "/projects/hill/tasks?task=hill-task" },
  ],
};
const earlier: AssistantMorningSummaryItem = {
  key: "task:due-task",
  kind: "task",
  title: "Check due proofs",
  detail: null,
  href: "/tasks?task=due-task",
  isNew: false,
  earlier: true,
};
const weekly: AssistantMorningSummaryItem = {
  key: "weekly:today",
  kind: "weekly",
  title: "1 completed · 0 waiting · 2 in Later",
  detail: "1 older teammate request cleared",
  href: "/tasks",
  isNew: false,
};

let root: Root;
let container: HTMLDivElement;
const button = (label: string) =>
  [...container.querySelectorAll("button")].find((node) => node.textContent?.trim() === label)!;

beforeEach(() => {
  vi.resetAllMocks();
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

it("rolls back a failed Later save and keeps a successful retry out of today's summary", async () => {
  const action = Promise.withResolvers<void>();
  mocks.defer.mockReturnValueOnce(action.promise).mockResolvedValueOnce(undefined);
  mocks.latest.mockResolvedValue({ messageId, content, items: [earlier, weekly] });
  await act(() => root.render(<AssistantMorningSummaryContent
    messageId={messageId} content={content} summary={{ items: [earlier, featured, weekly], live: true }}
  />));
  const move = button("Move to Later");
  await act(() => { move.click(); move.click(); });
  expect(mocks.defer).toHaveBeenCalledExactlyOnceWith(featured.taskId, true, featured.assignedAt);
  expect(container.querySelector(`a[href="${featured.href}"]`)).toBeNull();
  expect(container.querySelector('section[aria-label="Weekly review"]')?.textContent).toContain(weekly.title);

  await act(() => action.reject(new Error("This task changed. Try again.")));
  expect(mocks.error).toHaveBeenCalledWith("This task changed. Try again.");
  expect(container.querySelector(`a[href="${featured.href}"]`)).not.toBeNull();
  await act(() => button("Move to Later").click());
  expect(container.querySelector(`a[href="${featured.href}"]`)).toBeNull();
  expect(mocks.refresh).toHaveBeenCalledOnce();
});

it("checks live related links before revealing them and uses the verified project names in a prompt", async () => {
  const action = Promise.withResolvers<{ messageId: string; content: string; items: AssistantMorningSummaryItem[] }>();
  mocks.latest.mockReturnValue(action.promise);
  const onPrompt = vi.fn();
  await act(() => root.render(<AssistantMorningSummaryContent
    messageId={messageId} content={content} summary={{ items: [earlier, featured, weekly], live: true }} onPrompt={onPrompt}
  />));
  expect(onPrompt).not.toHaveBeenCalled();
  await act(() => button("Related tasks (2)").click());
  expect(container.querySelector('a[href*="river-task"]')).toBeNull();
  await act(() => action.resolve({ messageId, content, items: [{ ...featured, related: featured.related?.slice(0, 1) }] }));
  expect(container.querySelector('a[href*="river-task"]')?.textContent).toBe("The River");
  expect(container.querySelector('a[href*="hill-task"]')).toBeNull();

  await act(() => button("Review funding").click());
  const [prompt] = onPrompt.mock.lastCall!;
  expect(prompt).toContain("Check printing funding");
  expect(prompt).toContain("The Orchard");
  expect(prompt).toContain("The River");
  expect(prompt).not.toMatch(/The Hill|orchard-task|river-task/);
  expect(mocks.defer).not.toHaveBeenCalled();
});

it("keeps historical review links accessible without exposing mutation controls", async () => {
  await act(() => root.render(<AssistantMorningSummaryContent
    messageId={messageId} content={content} summary={{ items: [earlier, featured, weekly], live: false }}
  />));
  expect(container.textContent?.indexOf("Still open")).toBeLessThan(container.textContent!.indexOf("From teammates"));
  expect(container.querySelector('section[aria-label="Weekly review"] a')?.getAttribute("href")).toBe("/tasks");
  await act(() => button("Related tasks (2)").click());
  expect(container.querySelector('a[href*="river-task"]')?.textContent).toBe("The River");
  expect(button("Move to Later")).toBeUndefined();
  expect(mocks.latest).not.toHaveBeenCalled();
});
