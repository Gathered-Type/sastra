// @vitest-environment happy-dom
import "@/test/ui-sdk-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import { setMorningSummaryPreferences } from "@/lib/assistant/actions";
import { MorningSummarySettings } from "./morning-summary-settings";

vi.mock("@/lib/assistant/actions", () => ({ setMorningSummaryPreferences: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

it("saves a weekly review change without persisting a failed teammate pace change", async () => {
  const firstSave = Promise.withResolvers<void>();
  const save = vi.mocked(setMorningSummaryPreferences)
    .mockReturnValueOnce(firstSave.promise)
    .mockResolvedValueOnce(undefined);
  const initial = { enabled: true, timeZone: "workspace" as const, time: null, teammatePace: 0, weeklyReview: false };
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

  try {
    await act(() => root.render(
      <MorningSummarySettings
        initial={initial}
        workspace={{ timezone: "UTC", workDays: [1, 2, 3, 4, 5], workHoursStart: 540, workHoursEnd: 1020 }}
        profileTimeZone="UTC"
      />
    ));
    const [, onePerDay] = container.querySelectorAll<HTMLElement>('[role="radio"]');
    const weekly = container.querySelectorAll<HTMLElement>('[role="switch"]')[1];
    await act(() => onePerDay.click());
    await act(() => weekly.click());
    expect(onePerDay.getAttribute("aria-checked")).toBe("true");
    expect(weekly.getAttribute("aria-checked")).toBe("true");
    expect(save).toHaveBeenCalledExactlyOnceWith({ ...initial, teammatePace: 1 });

    await act(() => firstSave.reject(new Error("Couldn't save the pace")));
    expect(save).toHaveBeenLastCalledWith({ ...initial, weeklyReview: true });
    expect(onePerDay.getAttribute("aria-checked")).toBe("false");
    expect(weekly.getAttribute("aria-checked")).toBe("true");
  } finally {
    await act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
