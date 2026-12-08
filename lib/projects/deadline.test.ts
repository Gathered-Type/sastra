import { describe, expect, it } from "vitest";

import { portfolioDeadline } from "./deadline";

describe("portfolioDeadline", () => {
  it("uses the rights complete-by date ahead of the project fallback", () => {
    expect(
      portfolioDeadline({
        dueDate: "2038-11-09",
        completeByDate: "2037-03-17",
      })
    ).toBe("2037-03-17");
  });

  it("falls back to the project due date without a rights deadline", () => {
    expect(
      portfolioDeadline({
        dueDate: "2037-10-08",
        completeByDate: null,
      })
    ).toBe("2037-10-08");
  });

  it("uses the active reprint campaign deadline for reprint work", () => {
    expect(
      portfolioDeadline({
        dueDate: "2036-07-24",
        completeByDate: "2036-07-16",
        activeReprintStatus: "quoting",
        activeReprintDueDate: "2039-02-11",
      })
    ).toBe("2039-02-11");
  });

  it("does not show the publication deadline when an active reprint has no date", () => {
    expect(
      portfolioDeadline({
        dueDate: "2036-07-24",
        completeByDate: "2036-07-16",
        activeReprintStatus: "planning",
        activeReprintDueDate: null,
      })
    ).toBeNull();
  });
});
