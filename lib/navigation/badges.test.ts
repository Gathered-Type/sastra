import { describe, expect, it } from "vitest";
import { countDueWorkTasks, navigationBadgeFor } from "./badges";

const task = { status: "todo", assignedTo: "me", dueDate: null };

describe("menu badge meaning", () => {
  it("counts only unfinished work due now for the current person", () => {
    const today = "2032-09-14";
    expect(countDueWorkTasks([
      { ...task, dueDate: "2032-08-23", status: "blocked" },
      { ...task, dueDate: today },
      { ...task, dueDate: "2032-09-28" },
      task,
      { ...task, dueDate: today, status: "done" },
      { ...task, dueDate: "2032-07-02", assignedTo: "someone-else" },
    ], "me", today, "Europe/Dublin")).toBe(2);
  });

  it("respects printer-payment waiting periods and follow-up dates", () => {
    const zone = "Pacific/Auckland";
    const waiting = {
      ...task,
      printPaymentStatus: "requested",
      printWireRequestedAt: "2037-03-06T04:43:00Z",
    };
    const beforeDue = "2037-03-10";
    expect(countDueWorkTasks([waiting], "me", beforeDue, zone)).toBe(0);
    expect(countDueWorkTasks([waiting], "me", "2037-03-13", zone)).toBe(1);
    expect(countDueWorkTasks([
      { ...waiting, printPaymentNeededByDate: "2037-03-09" },
    ], "me", beforeDue, zone)).toBe(1);
  });

  it("explains the work breakdown without duplicating chat, standup or assistant counts", () => {
    const counts = { dueTasks: 2, taskSuggestions: 1, followUps: 3, chat: 7, standups: 1, correspondence: 4, assistant: 2 };
    expect(navigationBadgeFor("/tasks", counts)).toEqual({ count: 6, description: "2 tasks due or overdue, 1 task suggestion to review, 3 email replies and follow-ups" });
    expect(navigationBadgeFor("/chat", counts)).toEqual({ count: 7, description: "7 unread messages" });
    expect(navigationBadgeFor("/standups", counts)).toEqual({ count: 1, description: "1 check-in waiting for you" });
    expect(navigationBadgeFor("/assistant", counts)).toEqual({ count: 2, description: "2 unread messages" });
    expect(navigationBadgeFor("/correspondence", counts)).toEqual({ count: 4, description: "4 email threads with shared reviews or unassigned follow-ups", href: "/correspondence?bucket=review" });
    for (const href of ["/dashboard", "/projects", "/settings"]) {
      expect(navigationBadgeFor(href, counts)).toBeNull();
    }
  });
});
