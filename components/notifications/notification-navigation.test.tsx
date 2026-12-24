// @vitest-environment happy-dom

import "@/test/ui-sdk-dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NotificationBell } from "./notification-bell";
import { NotificationsList } from "./notifications-list";

const mocks = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), mark: vi.fn(), error: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push, refresh: mocks.refresh }) }));
vi.mock("sonner", () => ({ toast: { error: mocks.error } }));
vi.mock("@/lib/notifications/actions", () => ({ markNotificationRead: mocks.mark, markAllNotificationsRead: vi.fn() }));
vi.mock("@/lib/push/client", () => ({ setAppBadge: vi.fn() }));
vi.mock("@/hooks/use-user-active", () => ({ useUserActive: () => true }));

const item = { id: "notification", type: "invoice_ready", title: "Review MoU funding", body: null, project: null, link: "/agreements/review/example", readAt: null, createdAt: new Date().toISOString() };
let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", async () => Response.json({ unread: 1, items: [item] }));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

for (const surface of ["bell", "list"]) {
  it(`${surface} navigates before read status settles and retains rollback on failure`, async () => {
    let fail!: (error: Error) => void;
    mocks.mark.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    await act(() => root.render(surface === "bell" ? <NotificationBell /> : <NotificationsList initial={[item]} currentUserId="reader" />));
    const bell = container.querySelector<HTMLButtonElement>('button[aria-label="Notifications"]');
    if (bell) {
      await act(() => bell.click());
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    }
    const open = [...container.querySelectorAll("button")].find(button => button.textContent.includes(item.title))!;
    await act(() => open.click());
    expect(mocks.push).toHaveBeenCalledWith(item.link);
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.mark).toHaveBeenCalledWith(item.id);
    if (bell) expect(bell.getAttribute("aria-expanded")).toBe("false");
    await act(() => fail(new Error("Could not mark the notification as read.")));
    expect(mocks.error).toHaveBeenCalledWith("Could not mark the notification as read.");
    expect(mocks.push).toHaveBeenCalledTimes(1);
    if (!bell) expect(container.querySelector('[aria-label^="Mark as read"]')).toBeTruthy();
  });
}

it("marks one unread item without navigating and restores it in the filter on failure", async () => {
  let fail!: (error: Error) => void;
  mocks.mark.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; })).mockResolvedValueOnce(undefined);
  const recent = { ...item, id: "newer", title: "Already read", readAt: item.createdAt };
  await act(() => root.render(<NotificationsList initial={[recent, item]} currentUserId="reader" limit={1} />));
  expect(container.textContent).not.toContain(item.title);
  const mark = () => container.querySelector<HTMLButtonElement>('[aria-label^="Mark as read"]')!;
  await act(() => [...container.querySelectorAll<HTMLElement>("*")].find(node => node.textContent === "Unread (1)")!.click());
  await act(() => mark().click());
  expect(container.textContent).not.toContain(item.title);
  await act(() => fail(new Error("Offline")));
  expect(container.textContent).toContain(item.title);
  await act(() => mark().click());
  expect(container.textContent).not.toContain(item.title);
  expect(mocks.push).not.toHaveBeenCalled();
});
