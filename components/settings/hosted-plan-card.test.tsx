// @vitest-environment happy-dom

import "@/test/ui-sdk-dom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import { HostedPlanCard } from "./hosted-plan-card";

it("exposes a named meter and the absolute usage for a capped resource only", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const gb = 1024 ** 3;

  try {
    await act(() => root.render(
      <HostedPlanCard people={5} peopleLimit={null} usedBytes={16 * gb} limitBytes={20 * gb} accountUrl={null} />
    ));

    const meters = container.querySelectorAll('[role="meter"]');
    expect(meters).toHaveLength(1);
    const [storage] = meters;
    expect(document.getElementById(storage.getAttribute("aria-labelledby")!)?.textContent).toBe("File space");
    expect(storage.getAttribute("aria-valuenow")).toBe("80");
    expect(storage.getAttribute("aria-valuetext")).toBe("16 GB of 20 GB (80%)");
    expect(storage.textContent).toContain("16 GB of 20 GB");
    expect(container.textContent).toContain("5 (no limit)");
  } finally {
    await act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
