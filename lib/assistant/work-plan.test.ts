import { expect, it } from "vitest";
import type { MyTaskRow } from "@/lib/tasks/queries";
import { planWork } from "./work-plan";

const today = "2036-10-10";
function row(id: string, fields: Partial<MyTaskRow> = {}) {
  return { id, title: id, status: "todo", estimateHours: "0.25", dueDate: null,
    assignedBy: "other", assignedTo: "me", assignedAt: new Date("2036-09-01"),
    assignmentSource: "direct", ...fields } as MyTaskRow;
}

it("respects manager order and the total time budget without hiding deadline conflicts or reviving deferred work", () => {
  const rows = [
    row("paused", { assignmentDeferredAt: new Date() }),
    row("blocked", { isNextUp: true, blockedByTitle: "Proofs" }),
    row("urgent", { dueDate: today, estimateHours: null }),
    row("second", { isNextUp: true, rank: 2 }),
    row("first", { isNextUp: true, rank: 1, estimateHours: "1" }),
    row("older"),
  ];
  expect(planWork(rows, today, "UTC").suggested.map(t => t.taskId)).toEqual(["first"]);
  const plan = planWork(rows, today, "UTC", { minutes: 30, count: 3 });
  expect(plan.suggested.map(t => t.taskId)).toEqual(["second", "older"]);
  expect(plan.deadlines[0].taskId).toBe("urgent");
  expect(plan.blockedNextUp[0].blockedBy).toBe("Proofs");
  expect(planWork(rows, today, "UTC", { minutes: 5 })).toMatchObject({
    noKnownFit: true, suggested: [], unestimated: [{ taskId: "urgent" }],
  });
});
