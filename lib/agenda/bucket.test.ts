import { describe, expect, it } from "vitest";

import { bucketAgenda, type AgendaItem } from "./bucket";

function item(overrides: Partial<AgendaItem> & { id: string; date: string }): AgendaItem {
  return {
    kind: "task",
    title: "Item",
    projectId: null,
    projectSlug: null,
    projectTitle: null,
    amount: null,
    currency: null,
    assigneeName: null,
    href: "#",
    ...overrides,
  };
}

describe("bucketAgenda", () => {
  const today = "2038-05-13";

  it("splits items into overdue / this week / next 2 weeks / later", () => {
    const items = [
      item({ id: "a", date: "2038-05-02" }), // overdue
      item({ id: "b", date: "2038-05-13" }), // today → this week
      item({ id: "c", date: "2038-05-20" }), // +7 → this week
      item({ id: "d", date: "2038-05-23" }), // +10 → next 2 weeks
      item({ id: "e", date: "2038-08-02" }), // far → later
    ];
    const b = bucketAgenda(items, today);
    expect(b.overdue.map((i) => i.id)).toEqual(["a"]);
    expect(b.thisWeek.map((i) => i.id)).toEqual(["b", "c"]);
    expect(b.next2Weeks.map((i) => i.id)).toEqual(["d"]);
    expect(b.later.map((i) => i.id)).toEqual(["e"]);
  });

  it("sorts by date, then money/milestones ahead of tasks on the same day", () => {
    const items = [
      item({ id: "task", date: "2038-05-19", kind: "task", title: "Z task" }),
      item({ id: "pay", date: "2038-05-19", kind: "mou_payment", title: "Payment" }),
      item({ id: "early", date: "2038-05-17", kind: "task", title: "Earlier" }),
    ];
    const b = bucketAgenda(items, today);
    expect(b.thisWeek.map((i) => i.id)).toEqual(["early", "pay", "task"]);
  });
});
