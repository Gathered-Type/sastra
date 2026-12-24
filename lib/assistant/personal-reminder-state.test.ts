import { expect, it } from "vitest";
import { nextReminderStatus, parsePersonalReminderTime, personalReminderOutcome } from "./personal-reminder-state";

it("anchors a calendar reminder to the owner's local morning across daylight saving time", () => {
  expect(parsePersonalReminderTime("2027-03-14", "America/Los_Angeles")?.toISOString()).toBe("2027-03-14T16:00:00.000Z");
  expect(parsePersonalReminderTime("2027-03-14T09:00:00+02:00", "America/Los_Angeles")?.toISOString()).toBe("2027-03-14T07:00:00.000Z");
  expect(parsePersonalReminderTime("2027-03-14T09:00:00", "America/Los_Angeles")).toBeNull();
  expect(parsePersonalReminderTime("2011-12-30", "Pacific/Apia")).toBeNull();
});

it("checks for missing evidence only at the date and suppresses alerts when access is unavailable", () => {
  const deadline = new Date("2027-06-06T12:00:00Z");
  expect(personalReminderOutcome("signed_mou", deadline, new Date(deadline.getTime() - 1), false)).toBe("wait");
  expect(personalReminderOutcome("signed_mou", deadline, deadline, true)).toBe("resolved");
  expect(personalReminderOutcome("signed_mou", deadline, deadline, false)).toBe("deliver_missing");
  expect(personalReminderOutcome("signed_mou", deadline, deadline, null)).toBe("unavailable");
});

it("will not rearm a delivered or cancelled reminder", () => {
  expect(nextReminderStatus("paused", "resume")).toBe("active");
  expect(nextReminderStatus("delivered", "resume")).toBeNull();
  expect(nextReminderStatus("cancelled", "resume")).toBeNull();
});
