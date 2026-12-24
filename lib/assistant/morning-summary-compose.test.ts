import { describe, expect, it } from "vitest";

import {
  composeMorningSummary,
  morningSummaryScheduleFor,
  morningSummaryWindow,
  nextMorningSummaryStart,
  remainingMorningSummary,
  type MorningSummarySource,
  type PastMorningSummary,
} from "./morning-summary-compose";
import type { AssistantMorningSummaryItem } from "./types";

const source: MorningSummarySource = {
  userName: "Jonah Reyes",
  todayIso: "2036-04-08",
  localHour: 8,
  workDays: [1, 2, 3, 4, 5],
  replies: [
    {
      id: "r1",
      threadId: "t1",
      counterparty: "Mara Quill",
      summary: "Tell Mara how to mark her gift",
      askedAt: new Date("2036-03-13T10:00:00Z"),
      snoozedUntil: null,
      handedOffByName: "Ines Park",
    },
  ],
  followUps: [],
  chat: [],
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

/** Run the summary every morning from `from`, as the daily job does. */
function mornings(
  from: string,
  days: number,
  sourceFor: (todayIso: string) => Partial<MorningSummarySource>,
  reviewFor: (todayIso: string) => AssistantMorningSummaryItem[] = () => [],
) {
  const past: PastMorningSummary[] = [];
  const posted: { date: string; notification: string | null; full: string[]; folded: string[] }[] = [];
  for (let day = 0; day < days; day += 1) {
    const date = new Date(Date.parse(`${from}T01:00:00Z`) + day * 86_400_000);
    if (!source.workDays.includes(date.getUTCDay())) continue;
    const todayIso = date.toISOString().slice(0, 10);
    const composed = composeMorningSummary(
      { ...source, replies: [], followUps: [], chat: [], tasks: [], ...sourceFor(todayIso), todayIso },
      past,
      reviewFor(todayIso),
    );
    if (!composed) continue;
    past.unshift({ localDate: todayIso, postedAt: date, items: composed.items });
    posted.push({
      date: todayIso,
      notification: composed.notification,
      full: composed.items.filter((item) => !item.earlier).map((item) => item.key),
      folded: composed.items.filter((item) => item.earlier).map((item) => item.key),
    });
  }
  return posted;
}

describe("morning summary", () => {
  it("lists each item once with a link and marks what is new since last time", () => {
    const composed = composeMorningSummary(source, [
      { localDate: "2036-04-07", postedAt: new Date("2036-04-07T01:00:00Z"), items: [{ key: "task:k1", isNew: true }] },
    ]);
    expect(composed?.items.map((item) => [item.key, item.href, item.isNew])).toEqual([
      ["reply:r1", "/correspondence/t1", true],
      ["task:k1", "/projects/lantern-psalms/tasks?task=k1", false],
    ]);
    expect(composed?.items[0].detail).toBe("Asked 26 days ago · Ines left this for you");
    expect(composed?.items[1].detail).toBe("Overdue since Apr 6, 2036 · Lantern Psalms");
    // The model reads the same lines, so a reply like "draft the reply to Mara" resolves.
    expect(composed?.text).toContain("Mara Quill: Tell Mara how to mark her gift");
  });

  it("keeps the list and reply suggestions in sync without changing the posted summary", () => {
    const posted = composeMorningSummary({
      ...source,
      followUps: [{ id: "f1", threadId: "t2", counterparty: "Iris", summary: "Check the proofs", dueAt: new Date("2036-04-07T10:00:00Z") }],
    }, [])!;
    const original = { content: posted.text, items: posted.items };
    const partial = remainingMorningSummary(original, new Set(["task:k1", "follow_up:f1", "task:other"]));
    expect(partial.items.map(item => item.key)).toEqual(["follow_up:f1", "task:k1"]);
    expect(partial.content).toContain("2 of 3 left");
    expect(partial.content).not.toContain("Mara");
    expect(partial.content).toContain("Follow up with Iris");

    const cleared = remainingMorningSummary(original, new Set());
    expect(cleared.items).toEqual([]);
    expect(cleared.content).not.toMatch(/Mara|Iris|Proofread|snooze/);
    const reopened = remainingMorningSummary(original, new Set(posted.keys));
    expect(reopened.items).toHaveLength(3);
    expect(reopened.content).toContain("draft the reply to Mara");
  });

  it("lists chat, and offers a task only for work, not for a question to answer", () => {
    const said = { channelId: "c1", conversation: "Direct message", saidAt: new Date("2036-04-07T10:00:00Z") };
    const composed = composeMorningSummary({
      ...source,
      replies: [],
      tasks: [],
      chat: [
        { ...said, id: "m1", kind: "todo", title: "Send the cover files", dueDate: "2036-04-10", from: "Ines Park" },
        { ...said, id: "m2", kind: "reply", title: "Tell Ines which paper to use", dueDate: null, from: "Ines Park" },
        { ...said, id: "m3", kind: "todo", title: "Ask about the ribbon", dueDate: null, from: null },
      ],
    }, [])!;
    expect(composed.items.map((item) => [item.key, item.detail, item.canAddTask])).toEqual([
      ["chat:m1", "Ines asked · Direct message · yesterday · Due Apr 10, 2036", true],
      ["chat:m2", "Ines is waiting for an answer · Direct message · yesterday", false],
      ["chat:m3", "You said you would · Direct message · yesterday", true],
    ]);
    expect(composed.items[0].href).toBe("/chat/c1");
    expect(composed.text).toContain("From chat");
    expect(composed.notification).toBe("3 things from chat");
  });

  it("says nothing when nothing needs the person", () => {
    expect(composeMorningSummary({ ...source, replies: [], tasks: [] }, [])).toBeNull();
  });

  it("goes quiet on a list nobody acts on, and waits longer each time", () => {
    // Live, one person got the same single overdue task five times in ten days.
    const work = () => ({ tasks: [{ ...source.tasks[0], dueDate: "2036-03-31" }] });
    const posted = mornings("2036-03-31", 60, work);
    expect(posted.map(({ date }) => date)).toEqual([
      "2036-03-31", // Monday
      "2036-04-03", // 3 work days later
      "2036-04-10", // a week
      "2036-04-24", // then every two weeks
      "2036-05-08",
      "2036-05-22",
    ]);
    expect(posted[0].notification).toBe("1 task due");
    expect(posted[1].notification).toBe("Still open: 1 task due");

    const withReview = mornings("2036-03-31", 60, work, (todayIso) => [{
      key: `weekly:${todayIso}`, kind: "weekly", title: "2 completed", detail: null, href: "/tasks", isNew: false,
    }]);
    expect(withReview.length).toBeGreaterThan(posted.length);
    expect(withReview.filter(({ notification }) => notification).map(({ date, notification }) => [date, notification]))
      .toEqual(posted.map(({ date, notification }) => [date, notification]));
  });

  it("keeps all five deadline slots and leaves optional reviews out of the alert", () => {
    const tasks = Array.from({ length: 5 }, (_, index) => ({ ...source.tasks[0], id: `due-${index}` }));
    const review: AssistantMorningSummaryItem = {
      key: "teammate:review:2036-03-10T10:00:00.000Z", kind: "teammate",
      title: "Check the paper order", detail: "Assigned 29 days ago", href: "/tasks?task=review", isNew: false,
    };
    const composed = composeMorningSummary({ ...source, replies: [], tasks }, [], [review]);
    expect(composed?.keys).toEqual([...tasks.map(({ id }) => `task:${id}`), review.key]);
    expect(composed?.notification).toBe("5 tasks due");
    expect(composed?.text.indexOf(review.title)).toBeGreaterThan(composed!.text.indexOf(tasks[0].title));
  });

  it("folds what was already told when something new arrives, and unfolds it weekly", () => {
    const old = { ...source.tasks[0], id: "old", dueDate: "2036-03-31" };
    const posted = mornings("2036-03-31", 9, (todayIso) => ({
      tasks: [old, { ...old, id: todayIso, dueDate: todayIso }].filter((task) => task.id === "old" || task.id === todayIso),
    }));
    expect(posted).toHaveLength(7); // Something new every work day.
    expect(posted[1]).toMatchObject({
      full: ["task:2036-04-01"], folded: ["task:old"], notification: "1 task due · 1 still open",
    });
    expect(posted.filter(({ full }) => full.includes("task:old")).map(({ date }) => date)).toEqual(["2036-03-31", "2036-04-07"]);
  });

  it("treats a snooze that ended, a repeated ask, and a due date that arrived as new", () => {
    const reply = source.replies[0];
    const snoozed = mornings("2036-03-31", 5, (todayIso) => ({
      replies: todayIso === "2036-04-01" ? [] : [{ ...reply, snoozedUntil: todayIso > "2036-04-01" ? new Date("2036-04-01T12:00:00Z") : null }],
    }));
    expect(snoozed.map(({ date }) => date)).toEqual(["2036-03-31", "2036-04-02"]);

    const askedAgain = mornings("2036-03-31", 5, (todayIso) => ({
      replies: [{ ...reply, askedAt: todayIso < "2036-04-02" ? reply.askedAt : new Date("2036-04-01T09:00:00Z") }],
    }));
    expect(askedAgain.map(({ date }) => date)).toEqual(["2036-03-31", "2036-04-02"]);

    const due = mornings("2036-03-31", 5, () => ({
      chat: [{ id: "m1", channelId: "c1", kind: "todo", title: "Send the cover files", dueDate: "2036-04-02", conversation: "Direct message", from: "Ines Park", saidAt: new Date("2036-03-30T10:00:00Z") }],
    }));
    expect(due.map(({ date }) => date)).toEqual(["2036-03-31", "2036-04-02"]);
  });

  it("lists more new items than fit over several mornings, without losing any", () => {
    const replies = Array.from({ length: 7 }, (_, index) => ({ ...source.replies[0], id: `r${index}` }));
    const posted = mornings("2036-03-31", 4, () => ({ replies }));
    expect(posted.map(({ full }) => full.length)).toEqual([5, 2]);
    expect(posted[0].notification).toBe("7 replies owed");
    expect(posted[1]).toMatchObject({ full: ["reply:r5", "reply:r6"], notification: "2 replies owed · 5 still open" });
  });

  it("never posts twice on one day", () => {
    expect(
      composeMorningSummary(source, [{ localDate: source.todayIso, postedAt: new Date("2036-04-08T01:00:00Z"), items: [] }])
    ).toBeNull();
  });
});

describe("morning summary timing", () => {
  const workspace = { timezone: "Asia/Bangkok", workDays: [1, 2, 3, 4, 5], workHoursStart: 8 * 60, workHoursEnd: 17 * 60 };

  it("follows a remote teammate's own clock when they choose it", () => {
    // Tuesday 08:30 in Chicago is Tuesday 20:30 in Bangkok, after the workspace day.
    const now = new Date("2036-04-08T13:30:00Z");
    const remote = morningSummaryScheduleFor({ preference: "profile", profileTimeZone: "America/Chicago", time: null, workspace });
    const office = morningSummaryScheduleFor({ preference: "workspace", profileTimeZone: "America/Chicago", time: null, workspace });
    expect(morningSummaryWindow(now, remote)).toEqual({ open: true, opensAt: new Date("2036-04-08T13:00:00Z"), localDate: "2036-04-08", localHour: 8 });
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
