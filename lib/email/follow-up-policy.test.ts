import { describe, expect, it } from "vitest";

import { addBusinessDaysInTimeZone, externalRecipient, latestReplyText } from "./follow-up-policy";

describe("external email follow-up policy", () => {
  it("keeps only the newest reply above quoted history", () => {
    expect(
      latestReplyText(
        "Please check the sample fold marks.\n\nOn Wed, Apr 8, 2037 at 9:25 AM Example Editor wrote:\n> Older request"
      )
    ).toBe("Please check the sample fold marks.");
  });

  it("selects the first external recipient", () => {
    expect(
      externalRecipient(
        ["projects@example.org", "jules@quarrylark.example.org"],
        ["example.org"]
      )
    ).toBe("jules@quarrylark.example.org");
  });

  it("advances over workspace weekends in local time", () => {
    const result = addBusinessDaysInTimeZone({
      from: new Date("2026-07-17T22:00:00.000Z"), // Friday 15:00 in Los Angeles
      businessDays: 3,
      workDays: [1, 2, 3, 4, 5],
      timeZone: "America/Los_Angeles",
    });
    expect(result.toISOString()).toBe("2026-07-22T22:00:00.000Z");
  });
});
