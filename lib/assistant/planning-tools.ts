import "server-only";
import { z } from "zod";
import { agendaToday } from "@/lib/agenda/queries";
import { setTaskAssignmentDeferred } from "@/lib/tasks/actions";
import { isUndatedTeammateRequest } from "@/lib/tasks/assignment";
import { getMyTasks } from "@/lib/tasks/queries";
import { getWorkspaceSettings } from "@/lib/workspace/queries";
import { ToolArgumentError } from "./agent-util";
import { getTeammateSuggestions, morningSummaryPreferencesFor } from "./morning-summary";
import { morningSummaryScheduleFor } from "./morning-summary-compose";
import type { ToolContext, ToolDef } from "./tools";
import { planWork, workItem } from "./work-plan";

export async function personalDay(ctx: ToolContext) {
  const [workspace, preferences] = await Promise.all([
    getWorkspaceSettings(), morningSummaryPreferencesFor(ctx.userId),
  ]);
  const { timeZone } = morningSummaryScheduleFor({
    preference: preferences.timeZone, profileTimeZone: ctx.timezone, time: preferences.time, workspace,
  });
  return { timeZone, today: agendaToday(new Date(), timeZone) };
}

async function verifyAssignment(ctx: ToolContext, args: Record<string, unknown>) {
  const task = (await getMyTasks(ctx.userId)).find(row => row.id === args.taskId);
  if (!task || task.isNextUp || !isUndatedTeammateRequest(task) ||
      !task.assignedAt || task.assignedAt.toISOString() !== args.assignedAt) {
    throw new ToolArgumentError("This assignment has changed. Check My Work again.");
  }
  return task;
}

export const planningTools: ToolDef[] = [
  {
    name: "plan_my_work",
    description: "Recommend actionable work in My Work order with deadline conflicts, or request another older teammate suggestion or personal Later list. Supply available minutes only when given. Pass previously suggested task IDs in skip for another choice.",
    kind: "read", minRole: "member",
    parameters: {
      type: "object",
      properties: {
        view: { type: "string", enum: ["next", "older", "later"] },
        minutes: { type: "integer", minimum: 1 },
        count: { type: "integer", minimum: 1, maximum: 10 },
        skip: { type: "array", items: { type: "string" } },
      },
      required: ["view"],
    },
    run: async (ctx, args) => {
      const { timeZone, today } = await personalDay(ctx);
      const skip: string[] = (args.skip ?? []).slice(0, 30);
      if (args.view === "older") {
        const count = args.count ?? 1;
        const rows = await getTeammateSuggestions(ctx.userId, today, timeZone, count + skip.length);
        return JSON.stringify(rows.filter(item => !skip.includes(item.taskId!)).slice(0, count));
      }
      const tasks = await getMyTasks(ctx.userId);
      if (args.view === "later") {
        const rows = tasks.filter(t => t.assignmentDeferredAt && !t.isNextUp && isUndatedTeammateRequest(t));
        return JSON.stringify({ total: rows.length, deferred: rows.filter(t => !skip.includes(t.id)).slice(0, args.count ?? 10).map(workItem) });
      }
      return JSON.stringify(planWork(tasks, today, timeZone, { count: args.count, minutes: args.minutes, skip }));
    },
  },
  {
    name: "set_request_later",
    description: "Move an undated teammate assignment to personal Later or bring it back. Use taskId and exact ISO assignedAt from a live read. Leaves deadlines and shared order untouched.",
    kind: "write", minRole: "member",
    parameters: {
      type: "object",
      properties: { taskId: { type: "string" }, assignedAt: { type: "string" }, later: { type: "boolean" } },
      required: ["taskId", "assignedAt", "later"],
    },
    preview: async (ctx, args) => {
      const task = await verifyAssignment(ctx, args);
      return [args.later ? "Move to Later" : "Bring back from Later", task.title, task.projectTitle].filter(Boolean).join(" · ");
    },
    run: async (ctx, args) => {
      const task = await verifyAssignment(ctx, args);
      const updated = await setTaskAssignmentDeferred(task.id, z.boolean().parse(args.later), args.assignedAt);
      return JSON.stringify({ taskId: task.id, later: !!updated.assignmentDeferredAt });
    },
  },
];
