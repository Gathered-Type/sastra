import { describe, expect, it } from "vitest";

import { withinQuietHours } from "./push-gate";
import { workToQuietWindow } from "./work-hours";

describe("workToQuietWindow", () => {
  it("turns a work window into its complement quiet window", () => {
    // Example work hours 09:00–17:00 → quiet 17:00–09:00 (overnight).
    expect(workToQuietWindow(540, 1020)).toEqual({
      quietStart: 1020,
      quietEnd: 540,
    });
  });

  it("allows push during work hours and silences outside them", () => {
    const { quietStart, quietEnd } = workToQuietWindow(540, 1020); // 09:00–17:00
    // 10:00 is within work → NOT quiet → deliver.
    expect(withinQuietHours(600, quietStart, quietEnd)).toBe(false);
    // 20:00 is outside work → quiet → suppress.
    expect(withinQuietHours(1200, quietStart, quietEnd)).toBe(true);
    // 07:00, before work starts → quiet → suppress.
    expect(withinQuietHours(420, quietStart, quietEnd)).toBe(true);
    // Exactly 17:00 (work end, exclusive) → quiet.
    expect(withinQuietHours(1020, quietStart, quietEnd)).toBe(true);
    // Exactly 09:00 (work start) → not quiet.
    expect(withinQuietHours(540, quietStart, quietEnd)).toBe(false);
  });
});
