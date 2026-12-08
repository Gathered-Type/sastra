import { describe, expect, it } from "vitest";

import {
  dueDateChangeBody,
  overdueTaskBody,
} from "./due-date-copy";

describe("task due-date notification copy", () => {
  it("puts the replacement date in a reschedule notification", () => {
    expect(dueDateChangeBody("Edit the sample chapter", "2037-08-12")).toBe(
      "Now due Aug 12, 2037"
    );
  });

  it("states when a due date was removed", () => {
    expect(dueDateChangeBody("Edit the sample chapter", null)).toBe(
      "No due date"
    );
  });

  it("includes the actual missed date in overdue reminders", () => {
    expect(overdueTaskBody("Edit the sample chapter", "2037-07-20")).toBe(
      "Was due Jul 20, 2037"
    );
  });
});
