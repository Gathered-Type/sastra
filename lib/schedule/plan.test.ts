import { describe, expect, it } from "vitest";

import {
  autoSchedule,
  monthlyLoad,
  nextSlotCompletion,
  type ScheduleInput,
} from "./plan";
import { type DurationByKind } from "@/lib/planning/capacity";

const durations: DurationByKind = {
  book: 11,
  article: 3,
  podcast: 7,
  video_series: 4,
  other: 9,
};

function projects(count: number, duration: number, deadline: string | null): ScheduleInput[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `work-${index}`,
    deadline,
    kind: "article",
    estimatedDurationMonths: duration,
  }));
}

describe("autoSchedule", () => {
  it("fills free slots before starting a second wave", () => {
    const result = autoSchedule(projects(5, 5, null), 3, "2038-02-17", durations);
    expect(result.map(({ start }) => start)).toEqual([
      "2038-02-17", "2038-02-17", "2038-02-17", "2038-07-17", "2038-07-17",
    ]);
    expect(result.every(({ durationMonths }) => durationMonths === 5)).toBe(true);
  });

  it("flags late work only when there are too few slots", () => {
    const inputs = projects(3, 4, "2031-12-29");
    const today = "2031-05-20";
    expect(autoSchedule(inputs, 1, today, durations).map(({ late }) => late))
      .toEqual([false, true, true]);
    expect(autoSchedule(inputs, 3, today, durations).every(({ late }) => !late)).toBe(true);
  });

  it("sorts by deadline while keeping each project's duration", () => {
    const [first, second] = projects(2, 6, null);
    const result = autoSchedule([
      { ...first, deadline: "2038-11-07" },
      { ...second, deadline: "2037-12-24", estimatedDurationMonths: 3 },
    ], 1, "2037-06-12", durations);
    expect(result.map(({ id, start, end }) => [id, start, end])).toEqual([
      [second.id, "2037-06-12", "2037-09-12"],
      [first.id, "2037-09-12", "2038-03-12"],
    ]);
  });

  it("waits for the first occupied slot to clear", () => {
    const result = autoSchedule(projects(1, 2, null), 2, "2036-10-09", durations, [
      "2037-02-03", "2036-12-29",
    ]);
    expect(result[0].start).toBe("2036-12-29");
  });

  it("uses the chosen kind's duration when there is no override", () => {
    const result = autoSchedule([
      { id: "audio", kind: "podcast", deadline: null, estimatedDurationMonths: null },
    ], 2, "2039-09-16", durations);
    expect(result[0]).toMatchObject({ durationMonths: 7, end: "2040-04-16" });
  });
});

describe("nextSlotCompletion", () => {
  it("starts now when a slot is free", () => {
    const slot = nextSlotCompletion([], 2, 7, "2032-12-07");
    expect(slot).toEqual({
      openNow: true, slotOpen: "2032-12-07", completion: "2033-07-07", runningCount: 0,
    });
  });

  it("takes the first finish across a full unsorted set of slots", () => {
    const slot = nextSlotCompletion(
      ["2035-08-13", "2034-11-22", "2035-01-25", "2035-07-17"], 4, 3, "2034-06-16",
    );
    expect(slot).toEqual({
      openNow: false, slotOpen: "2034-11-22", completion: "2035-02-22", runningCount: 4,
    });
  });

  it("waits for enough finishes when the plan is over capacity", () => {
    const slot = nextSlotCompletion(
      ["2039-11-13", "2038-07-05", "2039-02-16", "2038-08-23"], 3, 9, "2038-04-29",
    );
    expect(slot.slotOpen).toBe("2038-08-23");
    expect(slot.completion).toBe("2039-05-23");
  });

  it("ignores work that has already finished", () => {
    const slot = nextSlotCompletion(["2034-11-05", "2036-03-12"], 1, 4, "2036-05-04");
    expect(slot.runningCount).toBe(0);
    expect(slot.openNow).toBe(true);
  });
});

describe("monthlyLoad", () => {
  it("includes starts and excludes finishes at the month boundary", () => {
    const result = monthlyLoad([
      { start: "2036-01-15", end: "2036-06-01" },
      { start: "2036-03-01", end: "2036-04-14" },
      { start: "2036-05-20", end: "2036-07-02" },
    ], "2036-02-01", "2036-07-01");
    expect(result.map(({ count }) => count)).toEqual([1, 2, 2, 1, 1, 1]);
  });
});
