import { describe, expect, it } from "vitest";

import type { MyWorkTaskRow } from "@/lib/tasks/queries";

import { remainingMorningSummary } from "./morning-summary-compose";
import {
  composeWeeklyReview,
  isWeeklyReviewDay,
  rankTeammateSuggestions,
  refreshTeammateSuggestions,
  weeklyReviewStart,
} from "./morning-summary-review";

const assignedAt = new Date("2036-03-09T15:00:00Z");
const today = "2036-04-07";
const timeZone = "America/Chicago";

function task(id: string, fields: Partial<MyWorkTaskRow> = {}): MyWorkTaskRow {
  return {
    id, title: `Check ${id}`, assignedAt, assignedTo: "reader", assignedBy: "teammate", assignedByName: "Ellis Dale",
    assignmentSource: "direct", assignmentDeferredAt: null, status: "todo", dueDate: null, isNextUp: false,
    blockedByTitle: null, projectTitle: null, projectSlug: null, completedAt: null,
    ...fields,
  } as MyWorkTaskRow;
}

const key = (id: string) => `teammate:${id}:${assignedAt.toISOString()}`;

describe("older teammate requests", () => {
  it("gives an unseen assignment past the first hundred rows a turn before recycling older appearances", () => {
    const shown = Array.from({ length: 125 }, (_, index) => task(`shown-${index}`));
    const history = new Map(shown.map(({ id }) => [key(id), "2035-12-01"]));
    const unseen = task("unseen", { assignedAt: new Date("2036-03-20T10:00:00Z") });
    const first = rankTeammateSuggestions([...shown, unseen], history, today, timeZone, 1);
    expect(first.map(({ taskId }) => taskId)).toEqual([unseen.id]);

    const [recent, oldest] = shown;
    const appearances = new Map([[key(recent.id), "2036-04-01"], [key(oldest.id), "2036-03-31"]]);
    expect(rankTeammateSuggestions([recent, oldest], appearances, today, timeZone, 2).map(({ taskId }) => taskId))
      .toEqual([oldest.id]);
    expect(rankTeammateSuggestions([recent], appearances, today, timeZone, 1)).toEqual([]);
  });

  it("groups eligible requests across projects, gives the other slot a different title, and uses local assignment dates", () => {
    const first = task("a", { title: "Check printing funding", projectTitle: "Moss Garden", projectSlug: "moss-garden" });
    const related = task("b", {
      title: "  CHECK printing\n funding ", projectTitle: "Silver Lake", projectSlug: "silver-lake",
      assignedAt: new Date("2036-04-01T04:30:00Z"), // March 31 in Chicago.
    });
    const eligible = [related, task("c"), first];
    const rows = [...eligible,
      task("later", { title: first.title, assignmentDeferredAt: assignedAt }),
      task("blocked", { title: first.title, blockedByTitle: "Approve the quote" }),
      task("next-up", { title: first.title, isNextUp: true }),
      task("managed", { title: first.title, lectioManaged: true }),
      task("generated", { title: first.title, assignmentSource: "system" }),
      task("unknown", { title: first.title, assignmentSource: "unknown" }),
      task("self-assigned", { title: first.title, assignedBy: "reader" }),
    ];
    const suggestions = rankTeammateSuggestions(rows, new Map(), today, timeZone, 2);
    expect(suggestions.map(({ taskId }) => taskId)).toEqual([first.id, "c"]);
    expect(suggestions[0].related).toEqual([{
      taskId: related.id, href: "/projects/silver-lake/tasks?task=b", project: "Silver Lake",
    }]);
    const tomorrow = rankTeammateSuggestions(rows, new Map([[suggestions[0].key, today], [suggestions[1].key, today]]),
      "2036-04-08", timeZone, 1);
    expect(tomorrow.map(({ taskId }) => taskId)).toEqual([related.id]);
    expect(rankTeammateSuggestions([related], new Map(), today, "UTC", 1)).toEqual([]);
  });

  it("drops changed featured assignments and related links without filling their places", () => {
    const savedTask = task("a");
    const related = task("b", { title: savedTask.title });
    const saved = rankTeammateSuggestions([savedTask, related], new Map(), today, timeZone, 1);
    const newlyRelated = task("c", { title: savedTask.title });
    const updated = refreshTeammateSuggestions([
      savedTask, { ...related, assignmentDeferredAt: assignedAt }, newlyRelated,
    ], saved, today, timeZone);
    const visible = remainingMorningSummary({ items: saved, content: saved[0].detail! }, new Set(updated.keys()), updated);
    expect(visible.items[0].related).toEqual([]);
    expect(visible.content).not.toContain("similar request");
    expect(saved[0].related?.map(({ taskId }) => taskId)).toEqual([related.id]);

    const reassigned = { ...savedTask, assignedAt: new Date("2036-03-26T10:00:00Z") };
    const afterReassignment = refreshTeammateSuggestions([reassigned, related, newlyRelated], saved, today, timeZone);
    expect(afterReassignment.size).toBe(0);
    expect(rankTeammateSuggestions([reassigned], new Map([[saved[0].key, today]]), today, timeZone, 1)[0].key)
      .not.toBe(saved[0].key);
  });
});

describe("weekly review", () => {
  it("uses Friday if it is a workday, or the last workday of the Monday–Sunday week", () => {
    expect(isWeeklyReviewDay("2036-04-11", [1, 3, 5, 6])).toBe(true);
    expect(isWeeklyReviewDay("2036-04-12", [1, 3, 5, 6])).toBe(false);
    expect(isWeeklyReviewDay("2036-04-09", [1, 3])).toBe(true);
    expect(isWeeklyReviewDay("2036-04-13", [0, 1, 3])).toBe(true);
  });

  it("counts progress and current waiting and Later separately, with a local cutoff that keeps Friday's later work for next week", () => {
    const localDate = "2036-04-11";
    const from = weeklyReviewStart(localDate, { timeZone, startMinutes: 480, workDays: [1, 2, 3, 4, 5], windowMinutes: 480 });
    const until = new Date("2036-04-11T13:00:00Z");
    expect(from.toISOString()).toBe("2036-04-04T13:00:00.000Z");
    const rows = [
      task("cleared", { status: "done", completedAt: from }),
      task("ordinary", { status: "done", assignmentSource: "unknown", completedAt: from }),
      task("previous-week", { status: "done", completedAt: new Date(from.getTime() - 1) }),
      task("next-week", { status: "done", completedAt: until }),
      task("blocked", { blockedByTitle: "Confirm specifications" }),
      task("later", { assignmentDeferredAt: assignedAt, blockedByTitle: "Get a sample" }),
      task("confirmation", { printPaymentStatus: "requested", printWireRequestedAt: new Date("2036-04-10T14:00:00Z") }),
    ];
    const [review] = composeWeeklyReview(rows, localDate, timeZone, from, until);
    expect(review).toMatchObject({
      kind: "weekly", title: "2 completed · 2 waiting · 1 in Later", detail: "1 older teammate request cleared",
    });
    expect(composeWeeklyReview([task("open")], localDate, timeZone, from, until)).toEqual([]);
  });
});
