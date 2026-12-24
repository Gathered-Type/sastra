import { describe, expect, it } from "vitest";

import {
  nextDueDate,
  occurrenceDate,
  periodKey,
  reportReminderAnchor,
} from "./schedule";

describe("reportReminderAnchor", () => {
  it("advances the signed date by one reporting period", () => {
    expect(
      reportReminderAnchor("quarterly", { signedDate: "2036-11-29", today: "2037-01-05" })
    ).toBe("2037-02-28");
    expect(
      reportReminderAnchor("monthly", { signedDate: "2034-01-31", today: "2034-02-14" })
    ).toBe("2034-02-28");
  });

  it("anchors annual reports to January 31 of the following year", () => {
    expect(
      reportReminderAnchor("annual", { signedDate: "2033-12-26", today: "2034-03-18" })
    ).toBe("2034-01-31");
    expect(reportReminderAnchor("annual", { signedDate: null, today: "2035-08-13" }))
      .toBe("2036-01-31");
  });

  it("uses today when no signing date is available", () => {
    expect(reportReminderAnchor("quarterly", { signedDate: null, today: "2038-07-22" }))
      .toBe("2038-10-22");
  });

  it("honors explicit first-due dates for both kinds of report", () => {
    expect(
      reportReminderAnchor("quarterly", {
        explicit: "2039-11-23",
        signedDate: "2039-03-04",
        today: "2039-04-17",
      })
    ).toBe("2039-11-23");
    expect(
      reportReminderAnchor("annual", {
        explicit: "2036-06-19",
        signedDate: "2035-11-12",
        today: "2036-01-14",
      })
    ).toBe("2036-06-19");
  });
});

describe("occurrenceDate", () => {
  it("steps weekly by 7 days", () => {
    expect(occurrenceDate("2026-06-29", "weekly", 0)).toBe("2026-06-29");
    expect(occurrenceDate("2026-06-29", "weekly", 1)).toBe("2026-07-06");
    expect(occurrenceDate("2026-06-29", "weekly", 5)).toBe("2026-08-03");
  });

  it("steps monthly/quarterly/annual from the anchor without drift", () => {
    // Jan-31 monthly: Feb clamps to 28, but March returns to 31 (computed from anchor).
    expect(occurrenceDate("2026-01-31", "monthly", 1)).toBe("2026-02-28");
    expect(occurrenceDate("2026-01-31", "monthly", 2)).toBe("2026-03-31");
    expect(occurrenceDate("2026-01-15", "quarterly", 1)).toBe("2026-04-15");
    expect(occurrenceDate("2026-07-01", "quarterly", 2)).toBe("2027-01-01");
    expect(occurrenceDate("2026-03-10", "annual", 2)).toBe("2028-03-10");
  });

  it("clamps Feb 29 anchors on non-leap years", () => {
    expect(occurrenceDate("2024-02-29", "annual", 1)).toBe("2025-02-28");
    expect(occurrenceDate("2024-02-29", "annual", 4)).toBe("2028-02-29");
  });
});

describe("nextDueDate", () => {
  it("returns the first occurrence on/after today", () => {
    expect(nextDueDate("2026-01-15", "monthly", "2026-06-29")).toBe("2026-07-15");
    expect(nextDueDate("2026-08-01", "monthly", "2026-06-29")).toBe("2026-08-01"); // future anchor
    expect(nextDueDate("2026-06-29", "weekly", "2026-06-29")).toBe("2026-06-29"); // today itself
  });

  it("keeps clamped deadlines and skips only periods that have passed", () => {
    expect(nextDueDate("2024-02-29", "annual", "2031-02-28")).toBe("2031-02-28");
    expect(nextDueDate("2024-02-29", "annual", "2031-03-01")).toBe("2032-02-29");
    expect(nextDueDate("2024-01-31", "quarterly", "2030-05-01")).toBe("2030-07-31");
    expect(nextDueDate("2024-01-01", "weekly", "2029-01-02", "2029-01-07")).toBeNull();
  });

  it("respects an end date", () => {
    expect(nextDueDate("2026-01-15", "monthly", "2026-06-29", "2026-12-31")).toBe(
      "2026-07-15"
    );
    expect(nextDueDate("2026-01-15", "monthly", "2027-01-29", "2026-12-31")).toBe(
      null
    );
  });
});

describe("periodKey", () => {
  it("formats the period per cadence", () => {
    expect(periodKey("2026-07-15", "annual")).toBe("2026");
    expect(periodKey("2026-07-15", "quarterly")).toBe("2026-Q3");
    expect(periodKey("2026-01-15", "quarterly")).toBe("2026-Q1");
    expect(periodKey("2026-07-15", "monthly")).toBe("2026-07");
  });
});
