import { describe, expect, it } from "vitest";

import {
  composeMorningSummary,
  morningSummaryNotificationBody,
  morningSummaryScheduleFor,
  morningSummaryWindow,
  nextMorningSummaryStart,
  shouldPostMorningSummary,
  type MorningSummarySource,
} from "./morning-summary-compose";

const source: MorningSummarySource = {
  userName: "Jonah Reyes",
  todayIso: "2036-04-08",
  localHour: 8,
  replies: [
    {
      id: "r1",
      threadId: "t1",
      counterparty: "Mara Quill",
      summary: "Tell Mara how to mark her gift",
      askedAt: new Date("2036-03-13T10:00:00Z"),
      handedOffByName: "Ines Park",
    },
  ],
  followUps: [],
  tasks: [
    {
      id: "k1",
      title: "Proofread chapter 3",
      dueDate: "2036-04-06",
      projectTitle: "Lantern Psalms",
      href: "/projects/lantern-psalms/tasks?task=k1",
    },
  ],
};

describe("morning summary", () => {
  it("lists each item once with a link and marks what is new since last time", () => {
    const composed = composeMorningSummary(source, new Set(["task:k1"]));
    expect(composed?.items.map((item) => [item.key, item.href, item.isNew])).toEqual([
      ["reply:r1", "/correspondence/t1", true],
      ["task:k1", "/projects/lantern-psalms/tasks?task=k1", false],
    ]);
    expect(composed?.items[0].detail).toBe("Asked 26 days ago · Ines left this for you");
    expect(composed?.items[1].detail).toBe("Overdue since 2036-04-06 · Lantern Psalms");
    // The model reads the same lines, so a reply like "draft the reply to Mara" resolves.
    expect(composed?.text).toContain("Mara Quill: Tell Mara how to mark her gift");
  });

  it("says nothing when nothing needs the person", () => {
    expect(composeMorningSummary({ ...source, replies: [], tasks: [] }, new Set())).toBeNull();
  });

  it("posts for new work, repeats an unchanged list every other day, and never twice a day", () => {
    const keys = ["reply:r1", "task:k1"];
    expect(shouldPostMorningSummary({ keys, previous: null, todayIso: "2036-04-08" })).toBe(true);
    expect(shouldPostMorningSummary({ keys, previous: { keys, localDate: "2036-04-07" }, todayIso: "2036-04-08" })).toBe(false);
    expect(shouldPostMorningSummary({ keys, previous: { keys, localDate: "2036-04-06" }, todayIso: "2036-04-08" })).toBe(true);
    expect(shouldPostMorningSummary({ keys: [...keys, "reply:r2"], previous: { keys, localDate: "2036-04-07" }, todayIso: "2036-04-08" })).toBe(true);
    expect(shouldPostMorningSummary({ keys: [...keys, "reply:r2"], previous: { keys, localDate: "2036-04-08" }, todayIso: "2036-04-08" })).toBe(false);
    expect(shouldPostMorningSummary({ keys: [], previous: null, todayIso: "2036-04-08" })).toBe(false);
  });

  it("counts everything in the notification, not only the lines shown", () => {
    const many = { ...source, replies: Array.from({ length: 7 }, (_, index) => ({ ...source.replies[0], id: `r${index}` })) };
    const composed = composeMorningSummary(many, new Set());
    expect(composed?.items.filter((item) => item.kind === "reply")).toHaveLength(5);
    expect(morningSummaryNotificationBody(composed!.counts)).toBe("7 replies owed · 1 task due");
  });
});

describe("morning summary timing", () => {
  const workspace = { timezone: "Asia/Bangkok", workDays: [1, 2, 3, 4, 5], workHoursStart: 8 * 60, workHoursEnd: 17 * 60 };

  it("follows a remote teammate's own clock when they choose it", () => {
    // Tuesday 08:30 in Chicago is Tuesday 20:30 in Bangkok, after the workspace day.
    const now = new Date("2036-04-08T13:30:00Z");
    const remote = morningSummaryScheduleFor({ preference: "profile", profileTimeZone: "America/Chicago", time: null, workspace });
    const office = morningSummaryScheduleFor({ preference: "workspace", profileTimeZone: "America/Chicago", time: null, workspace });
    expect(morningSummaryWindow(now, remote)).toEqual({ open: true, localDate: "2036-04-08", localHour: 8 });
    expect(morningSummaryWindow(now, office).open).toBe(false);
  });

  it("uses the chosen time, skips days off, and falls back to the workspace clock for a bad time zone", () => {
    const early = morningSummaryScheduleFor({ preference: "profile", profileTimeZone: "America/Chicago", time: "06:45", workspace });
    expect(morningSummaryWindow(new Date("2036-04-08T11:50:00Z"), early).open).toBe(true); // 06:50 Chicago
    expect(morningSummaryWindow(new Date("2036-04-12T13:30:00Z"), early).open).toBe(false); // Saturday
    const broken = morningSummaryScheduleFor({ preference: "profile", profileTimeZone: "Not/AZone", time: "25:00", workspace });
    expect(broken).toMatchObject({ timeZone: "Asia/Bangkok", startMinutes: 8 * 60 });
  });

  it("schedules the next window from Friday evening to Monday morning", () => {
    const remote = morningSummaryScheduleFor({ preference: "profile", profileTimeZone: "America/Chicago", time: "08:00", workspace });
    const next = nextMorningSummaryStart(new Date("2036-04-11T23:00:00Z"), remote); // Friday 18:00 Chicago
    expect(next.getTime()).toBeGreaterThanOrEqual(Date.parse("2036-04-14T13:00:00Z")); // Monday 08:00 CDT
    expect(next.getTime()).toBeLessThan(Date.parse("2036-04-14T13:15:00Z"));
  });
});
