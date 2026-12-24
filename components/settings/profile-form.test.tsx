// @vitest-environment happy-dom

import "@/test/ui-sdk-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { updateProfile } from "@/lib/team/actions";
import { ProfileForm } from "./profile-form";

vi.mock("@/lib/team/actions", () => ({ updateProfile: vi.fn() }));
const save = vi.mocked(updateProfile);
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  save.mockReset().mockResolvedValue({ ok: true });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(() => root.render(<ProfileForm defaultName="Sam" defaultTimezone="UTC" />));
});

afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function edit(id: string, value: string) {
  const input = container.querySelector<HTMLInputElement>("#" + id)!;
  await act(() => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return input;
}
const status = () => container.querySelector('[role="status"]')?.textContent;

it("coalesces typing and queues the latest draft while the earlier write finishes", async () => {
  const first = Promise.withResolvers<{ ok: true }>();
  const last = Promise.withResolvers<{ ok: true }>();
  save.mockReturnValueOnce(first.promise).mockReturnValueOnce(last.promise);
  await edit("name", "Samm");
  await edit("name", "Sammy");
  expect(save).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(save).toHaveBeenCalledTimes(1);
  const zone = await edit("timezone", "Europe/Paris");
  await act(() => zone.blur());
  expect(save).toHaveBeenCalledTimes(1);
  await act(() => first.resolve({ ok: true }));
  expect(status()).toBe("Saving…");
  expect(Object.fromEntries(save.mock.calls[1][1])).toEqual({ name: "Sammy", timezone: "Europe/Paris" });
  await act(() => last.resolve({ ok: true }));
  expect(status()).toBe("Saved");
});

it("blocks incomplete edits and lets the user retry a failed write without retyping", async () => {
  const name = await edit("name", " ");
  await act(() => name.blur());
  expect(save).not.toHaveBeenCalled();
  expect(status()).toContain("Enter your name");
  save.mockRejectedValueOnce(new Error("Offline"));
  await edit("name", "Samantha");
  await act(() => name.blur());
  expect(status()).toContain("weren’t saved");
  expect(name.value).toBe("Samantha");
  await act(() => container.querySelector("button")!.click());
  expect(save).toHaveBeenCalledTimes(2);
  expect(status()).toBe("Saved");
});
