// @vitest-environment happy-dom

import "@/test/ui-sdk-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { TeamNumberInput } from "./team-number-input";

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

it("keeps weekly hours when blank, rolls back a failed edit, and allows an explicit zero", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  let fail!: (value: unknown) => void;
  const save = vi.fn().mockReturnValueOnce(new Promise(resolve => { fail = resolve; })).mockResolvedValueOnce(undefined);
  try {
    await act(() => root.render(<TeamNumberInput label="Weekly hours" value={32} max={168} onSave={save} />));
    const input = container.querySelector("input")!;
    async function edit(value: string) {
      await act(() => {
        input.focus();
        input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(() => input.blur());
    }
    await edit("");
    expect(save).not.toHaveBeenCalled();
    expect(input.value).toBe("32");
    await edit("20");
    expect(input.disabled).toBe(true);
    expect(input.value).toBe("20");
    await act(() => fail({ ok: false, error: { message: "Offline" } }));
    expect(input.value).toBe("32");
    await edit("0");
    expect(save).toHaveBeenLastCalledWith(0);
    expect(input.value).toBe("0");
    await act(() => root.render(
      <TeamNumberInput key="duration" nullable label="Duration" value={7} max={3650} onSave={save} />
    ));
    const duration = container.querySelector("input")!;
    await act(() => {
      duration.focus();
      duration.value = "";
      duration.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(() => duration.blur());
    expect(save).toHaveBeenLastCalledWith(null);
    expect(duration.value).toBe("");
    expect(container.textContent).toContain("Saved Duration");
  } finally {
    await act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
