import { describe, expect, it } from "vitest";

import { previewAttentionTasks, printPaymentFollowUp, selectPersonalWork, splitTasksByAttention } from "./attention";

type Task = { id: string; dueDate: string | null; status: string };

const task = (id: string, dueDate: string | null, status = "todo"): Task => ({
  id,
  dueDate,
  status,
});

it("keeps new direct assignments visible beyond the preview without reordering the queue", () => {
  const tasks = [
    ...Array.from({ length: 6 }, (_, index) => ({ id: `queued-${index}`, assignmentSource: "unknown" })),
    { id: "new-task", assignmentSource: "direct", assignedAt: "2039-02-09T02:38:00Z" },
    { id: "yesterday", assignmentSource: "direct", assignedAt: "2039-02-07T19:17:00Z" },
    { id: "generated", assignmentSource: "system", assignedAt: "2039-02-09T02:38:00Z" },
  ];
  expect(previewAttentionTasks(tasks, "2039-02-08", "America/Vancouver").map(task => task.id))
    .toEqual(["queued-0", "queued-1", "queued-2", "queued-3", "queued-4", "new-task"]);
});

describe("splitTasksByAttention", () => {
  it("keeps undated, overdue, and next-30-day tasks in the attention queue", () => {
    const result = splitTasksByAttention(
      [
        task("undated", null),
        task("overdue", "2037-04-28"),
        task("boundary", "2037-06-11"),
        task("future", "2037-06-12"),
      ],
      "2037-05-12"
    );

    expect(result.attention.map((item) => item.id)).toEqual([
      "undated",
      "overdue",
      "boundary",
    ]);
    expect(result.later.map((item) => item.id)).toEqual(["future"]);
  });

  it("keeps started and review work visible even with a far-future due date", () => {
    const result = splitTasksByAttention(
      [
        task("started", "2038-03-21", "in_progress"),
        task("review", "2038-03-21", "review"),
        task("todo", "2038-03-21"),
      ],
      "2037-05-12"
    );

    expect(result.attention.map((item) => item.id)).toEqual(["started", "review"]);
    expect(result.later.map((item) => item.id)).toEqual(["todo"]);
  });
});

it("uses the same started-first queue without disturbing manual order", () => {
  const rows = [task("manual-first", null), task("working", "2038-02-11", "in_progress"), task("overdue", "2036-11-14"), task("later", "2038-02-11"), task("review", null, "review"), task("done", null, "done")];
  const selected = selectPersonalWork(rows, "2037-05-12");
  expect(selected.ordered.map(t => t.id)).toEqual(["working", "review", "manual-first", "overdue"]);
  expect(selected.later.map(t => t.id)).toEqual(["later"]);
});

it("keeps every task due today ahead of a large overdue and started backlog", () => {
  const rows = [
    ...Array.from({ length: 12 }, (_, index) => task(`overdue-${index}`, "2037-04-28")),
    task("other-started", null, "in_progress"),
    task("today-review", "2037-05-12", "review"),
    task("today-todo", "2037-05-12"),
    task("today-started", "2037-05-12", "in_progress"),
    ...Array.from({ length: 5 }, (_, index) => task(`today-${index}`, "2037-05-12")),
    task("today-done", "2037-05-12", "done"),
  ];
  const selected = selectPersonalWork(rows, "2037-05-12");
  const todayIds = ["today-review", "today-todo", "today-started", ...Array.from({ length: 5 }, (_, index) => `today-${index}`)];
  expect(selected.dueToday.map(t => t.id)).toEqual(todayIds);
  expect(selected.ordered.slice(0, todayIds.length).map(t => t.id)).toEqual(todayIds);
  expect(selected.working.map(t => t.id)).toEqual(["other-started"]);
  expect(selected.attention.map(t => t.id)).toEqual(rows.slice(0, 12).map(t => t.id));
  expect(new Set(selected.ordered).size).toBe(selected.ordered.length);
});

it("regroups completion and due-date edits and restores the original groups on rollback", () => {
  const rows = [task("old", "2037-04-28"), task("today", "2037-05-12")];
  expect(selectPersonalWork(rows, "2037-05-12").dueToday.map(t => t.id)).toEqual(["today"]);
  const completed = rows.map(t => t.id === "today" ? { ...t, status: "done" } : t);
  expect(selectPersonalWork(completed, "2037-05-12").dueToday).toEqual([]);
  const rescheduled = rows.map(t => t.id === "old" ? { ...t, dueDate: "2037-05-12" } : t);
  expect(selectPersonalWork(rescheduled, "2037-05-12").dueToday.map(t => t.id)).toEqual(["old", "today"]);
  expect(selectPersonalWork(rescheduled, "2037-05-12").attention).toEqual([]);
  expect(selectPersonalWork(rows, "2037-05-12").attention.map(t => t.id)).toEqual(["old"]);
});

it("groups payment follow-ups by their effective date in the workspace timezone", () => {
  const payment = { ...task("payment", "2037-04-19", "review"), printPaymentStatus: "requested", printWireRequestedAt: "2037-04-10T04:15:00Z" };
  // The request was Thursday in Vancouver but Friday in UTC.
  expect(selectPersonalWork([payment], "2037-04-14", "America/Vancouver").dueToday).toEqual([payment]);
  expect(selectPersonalWork([payment], "2037-04-14", "UTC").waiting).toEqual([payment]);
  const todayDeadline = { ...payment, dueDate: "2037-04-14" };
  expect(selectPersonalWork([todayDeadline], "2037-04-14", "UTC").dueToday).toEqual([todayDeadline]);
  expect(selectPersonalWork([payment], "2037-04-15", "America/Vancouver").attention).toEqual([payment]);
});

it("orders payment reminders by effective deadline and keeps the queue order for ties", () => {
  const payment = { ...task("wire", null, "review"), printPaymentStatus: "sent", printWireRequestedAt: "2038-03-26T18:42:00Z" };
  const earlier = { ...payment, id: "earlier", printPaymentDueDate: "2038-03-29" };
  const rows = [payment, earlier, { ...payment, id: "same-day" }];
  const order = ["earlier", "wire", "same-day"];
  expect(selectPersonalWork(rows, "2038-03-28").waiting.map(t => t.id)).toEqual(order);
  expect(selectPersonalWork(rows, "2038-04-01").followUpDue.map(t => t.id)).toEqual(order);
});

it("waits three business days across a weekend and returns the payment to attention at month end", () => {
  const payment = { ...task("payment", null, "review"), printPaymentStatus: "requested", printWireRequestedAt: new Date("2038-03-26T18:42:00Z") };
  expect(printPaymentFollowUp(payment, "2038-03-30", "America/Vancouver")).toEqual({ state: "waiting", date: "2038-03-31" });
  expect(selectPersonalWork([payment], "2038-03-30", "America/Vancouver").waiting.map(t => t.id)).toEqual(["payment"]);
  expect(selectPersonalWork([payment], "2038-03-31", "America/Vancouver").ordered.map(t => t.id)).toEqual(["payment"]);
  const sent = { ...payment, printPaymentStatus: "sent" };
  expect(selectPersonalWork([sent], "2038-03-30", "America/Vancouver").waiting).toEqual([sent]);
  expect(selectPersonalWork([sent], "2038-03-31", "America/Vancouver").ordered).toEqual([sent]);
});

it("uses an earlier payment due date and treats an unknown send time as due", () => {
  const payment = { ...task("payment", null, "review"), printPaymentStatus: "requested", printWireRequestedAt: new Date("2037-07-10T17:10:00Z"), printPaymentDueDate: "2037-07-12" };
  expect(printPaymentFollowUp(payment, "2037-07-11", "America/Vancouver")).toEqual({ state: "waiting", date: "2037-07-12" });
  expect(printPaymentFollowUp({ ...payment, printWireRequestedAt: null }, "2037-07-11")).toEqual({ state: "due", date: "2037-07-11" });
});

describe("requests from teammates", () => {
  const request = (id: string, fields = {}) => ({
    ...task(id, null), assignedTo: "me", assignedBy: "teammate",
    assignmentSource: "direct", assignedAt: "2037-05-12T12:20:00Z",
    assignmentDeferredAt: null as Date | null, priority: "medium", ...fields,
  });

  it("reserves intentional teammate requests outside a long backlog, including older and assistant-approved requests", () => {
    const result = selectPersonalWork([
      ...Array.from({ length: 25 }, (_, index) => task(`overdue-${index}`, "2037-04-28")),
      request("old-request", { assignedAt: "2036-11-14T00:00:00Z" }),
      request("approved-assistant-request"),
      request("urgent", { priority: "urgent" }),
      request("own-assistant-request", { assignedBy: "me" }),
      request("automatic", { assignmentSource: "system" }),
      request("unknown-history", { assignmentSource: "unknown" }),
      request("payment", { printPaymentId: "payment" }),
      request("managed", { lectioManaged: true }),
    ], "2037-05-12");
    expect(result.fromTeammates.map(row => row.id)).toEqual(["urgent", "approved-assistant-request", "old-request"]);
    expect(result.attention).toHaveLength(30);
    expect(result.ordered.slice(0, 3)).toEqual(result.fromTeammates);
    expect(new Set(result.ordered.map(row => row.id)).size).toBe(result.ordered.length);
  });

  it("keeps shared order and lifecycle changes authoritative and restores a failed Later choice", () => {
    const original = request("request");
    const selected = selectPersonalWork([request("selected", { isNextUp: true }), original], "2037-05-12");
    expect(selected.nextUp.map(row => row.id)).toEqual(["selected"]);
    expect(selected.fromTeammates).toEqual([original]);
    const deferred = selectPersonalWork([{ ...original, assignmentDeferredAt: new Date() }], "2037-05-12");
    expect(deferred.fromTeammates).toEqual([]);
    expect(deferred.later.map(row => row.id)).toEqual(["request"]);
    expect(selectPersonalWork([original], "2037-05-12").fromTeammates).toEqual([original]);
    const changed = selectPersonalWork([
      request("started", { status: "in_progress" }),
      request("dated", { dueDate: "2037-05-12" }),
      request("done", { status: "done" }),
      request("manager-selected", { isNextUp: true, assignmentDeferredAt: new Date() }),
    ], "2037-05-12");
    expect(changed.fromTeammates).toEqual([]);
    expect(changed.working.map(row => row.id)).toEqual(["started"]);
    expect(changed.dueToday.map(row => row.id)).toEqual(["dated"]);
    expect(changed.nextUp.map(row => row.id)).toEqual(["manager-selected"]);
    expect(changed.later).toEqual([]);
  });
});

describe("Shared Next up", () => {
  it("keeps manager order ahead of dated and started work, including far-future selections", () => {
    const first = { ...task("undated", null), isNextUp: true, rank: 1 };
    const second = { ...task("future", "2038-02-11"), isNextUp: true, rank: 2 };
    const result = selectPersonalWork([
      task("today", "2037-05-12"), second, task("started", null, "in_progress"), first,
      ...Array.from({ length: 15 }, (_, index) => task(`dated-${index}`, "2037-04-28")),
    ], "2037-05-12");
    expect(result.nextUp.map(row => row.id)).toEqual(["undated", "future"]);
    expect(result.ordered.slice(0, 3).map(row => row.id)).toEqual(["undated", "future", "today"]);
    expect(result.later).toEqual([]);
    expect(new Set(result.ordered.map(row => row.id)).size).toBe(result.ordered.length);
  });
  it("keeps all today's deadlines represented once when one is selected", () => {
    const selected = { ...task("next-today", "2037-05-12"), isNextUp: true };
    const result = selectPersonalWork([selected, task("today", "2037-05-12")], "2037-05-12");
    expect(result.dueToday.map(row => row.id)).toEqual(["next-today", "today"]);
    expect(result.remainingDueToday.map(row => row.id)).toEqual(["today"]);
    expect(result.ordered.map(row => row.id)).toEqual(["next-today", "today"]);
  });
  it("skips a blocked first choice and retains payment confirmation timing", () => {
    const blocked = { ...task("blocked", null), isNextUp: true, blockedByTitle: "Predecessor" };
    const waiting = { ...task("waiting", null, "review"), isNextUp: true, printPaymentStatus: "requested", printWireRequestedAt: "2037-05-12T12:00:00Z" };
    const ready = { ...task("ready", null), isNextUp: true };
    const result = selectPersonalWork([blocked, waiting, ready], "2037-05-12");
    expect(result.nextUp).toEqual([ready]);
    expect(result.blockedNextUp).toEqual([blocked]);
    expect(result.waiting).toEqual([waiting]);
    expect(result.attention).toEqual([]);
  });
  it("caps only the preview and restores the exact selection after a failed completion", () => {
    const rows = Array.from({ length: 5 }, (_, index) => ({ ...task(`next-${index}`, null), isNextUp: true, rank: index }));
    expect(selectPersonalWork(rows, "2037-05-12", "UTC", 3).nextUp.map(row => row.id)).toEqual(["next-0", "next-1", "next-2"]);
    expect(selectPersonalWork(rows, "2037-05-12", "UTC", 3).nextUpCount).toBe(5);
    const completed = rows.map(row => row.id === "next-0" ? { ...row, status: "done", isNextUp: false } : row);
    expect(selectPersonalWork(completed, "2037-05-12", "UTC", 3).nextUp[0].id).toBe("next-1");
    expect(selectPersonalWork(rows, "2037-05-12", "UTC", 3).nextUp[0].id).toBe("next-0");
  });
});
