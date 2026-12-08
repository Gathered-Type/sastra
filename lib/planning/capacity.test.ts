import { describe, expect, it } from "vitest";

import {
  addMonths,
  deriveExpectedFinish,
  durationForKind,
  plannedEnd,
  type DurationByKind,
} from "./capacity";

const DURATIONS: DurationByKind = {
  book: 18,
  article: 8,
  podcast: 10,
  video_series: 10,
  other: 12,
};
const TODAY = "2037-08-24";

describe("addMonths", () => {
  it("preserves the day from a 30-day month end and rolls over the year", () => {
    expect(addMonths("2036-06-30", 18)).toBe("2037-12-30");
    expect(addMonths("2037-08-24", 6)).toBe("2038-02-24");
  });
});

describe("durationForKind", () => {
  it("returns the per-kind duration, treating untyped/unknown as a book", () => {
    expect(durationForKind(DURATIONS, "book")).toBe(18);
    expect(durationForKind(DURATIONS, "podcast")).toBe(10);
    // Untyped projects are treated as books (the primary kind).
    expect(durationForKind(DURATIONS, null)).toBe(18);
    expect(durationForKind(DURATIONS, "unknown")).toBe(18);
  });
});

describe("plannedEnd", () => {
  it("is start + kind default when no override", () => {
    expect(
      plannedEnd({ startDate: "2036-07-09", estimatedDurationMonths: null, kind: "book" }, DURATIONS)
    ).toBe("2038-01-09");
  });
  it("honors an explicit duration override", () => {
    expect(
      plannedEnd({ startDate: "2036-07-09", estimatedDurationMonths: 24, kind: "book" }, DURATIONS)
    ).toBe("2038-07-09");
  });
  it("is null when the project has no start", () => {
    expect(
      plannedEnd({ startDate: null, estimatedDurationMonths: 12, kind: "book" }, DURATIONS)
    ).toBeNull();
  });
});

describe("deriveExpectedFinish", () => {
  const scheduled = {
    startDate: "2036-07-09",
    dueDate: null,
    completeByDate: null,
    kind: "book",
    estimatedDurationMonths: null,
  };

  it("uses the planned window (start + duration) even when a deadline exists", () => {
    expect(
      deriveExpectedFinish(
        { ...scheduled, dueDate: "2039-04-15", completeByDate: "2039-04-15" },
        DURATIONS,
        TODAY
      )
    ).toBe("2038-01-09"); // start 2036-07 + 18mo — NOT the piled placeholder deadline
  });

  it("honors an explicit estimated-duration override", () => {
    expect(
      deriveExpectedFinish({ ...scheduled, estimatedDurationMonths: 24 }, DURATIONS, TODAY)
    ).toBe("2038-07-09");
  });

  it("falls back to the deadline only when the project isn't scheduled", () => {
    const unscheduled = { startDate: null, kind: "book", estimatedDurationMonths: null };
    expect(
      deriveExpectedFinish(
        { ...unscheduled, dueDate: "2038-02-19", completeByDate: "2038-07-27" },
        DURATIONS,
        TODAY
      )
    ).toBe("2038-07-27"); // completeByDate wins over dueDate
    expect(
      deriveExpectedFinish({ ...unscheduled, dueDate: "2038-02-19", completeByDate: null }, DURATIONS, TODAY)
    ).toBe("2038-02-19");
  });

  it("falls back to today + kind duration when nothing is scheduled or dated", () => {
    expect(
      deriveExpectedFinish(
        { startDate: null, dueDate: null, completeByDate: null, kind: "article", estimatedDurationMonths: null },
        DURATIONS,
        TODAY
      )
    ).toBe("2038-04-24"); // today + 8mo
  });
});
