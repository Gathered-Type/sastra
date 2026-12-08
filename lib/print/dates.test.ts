import { describe, expect, it } from "vitest";

import { parseFlexibleDate } from "./dates";

describe("parseFlexibleDate", () => {
  it("parses ISO dates unambiguously", () => {
    expect(parseFlexibleDate("2034-02-22")).toEqual({
      iso: "2034-02-22",
      ambiguous: false,
    });
    expect(parseFlexibleDate("Issued in: 2034/10/4")).toEqual({
      iso: "2034-10-04",
      ambiguous: false,
    });
  });

  it("parses textual day-month-year", () => {
    expect(parseFlexibleDate("22 Feb 2034").iso).toBe("2034-02-22");
    expect(parseFlexibleDate("9 Nov 2034").iso).toBe("2034-11-09");
    expect(parseFlexibleDate("22 Feb, 2034").iso).toBe("2034-02-22");
  });

  it("parses textual month-day-year", () => {
    expect(parseFlexibleDate("February 22, 2034").iso).toBe("2034-02-22");
    expect(parseFlexibleDate("June 7 2037").iso).toBe("2037-06-07");
  });

  it("disambiguates numeric dates when one part exceeds 12", () => {
    // 22 can only be a day → day-first, unambiguous
    expect(parseFlexibleDate("22/02/2034")).toEqual({
      iso: "2034-02-22",
      ambiguous: false,
    });
    // 19 in the second slot can only be a day → month-first, unambiguous
    expect(parseFlexibleDate("08/19/2037")).toEqual({
      iso: "2037-08-19",
      ambiguous: false,
    });
  });

  it("prefers day-first and flags genuinely ambiguous numeric dates", () => {
    // 04/10/2034: both ≤ 12 → prefer day-first (4 October), flagged
    expect(parseFlexibleDate("04/10/2034")).toEqual({
      iso: "2034-10-04",
      ambiguous: true,
    });
  });

  it("expands two-digit years", () => {
    expect(parseFlexibleDate("22/02/34").iso).toBe("2034-02-22");
  });

  it("returns null for unparseable input", () => {
    expect(parseFlexibleDate("not a date")).toEqual({ iso: null, ambiguous: false });
    expect(parseFlexibleDate("")).toEqual({ iso: null, ambiguous: false });
    expect(parseFlexibleDate(null)).toEqual({ iso: null, ambiguous: false });
  });

  it("rejects impossible month/day values", () => {
    expect(parseFlexibleDate("2026-13-40").iso).toBe(null);
  });
});
