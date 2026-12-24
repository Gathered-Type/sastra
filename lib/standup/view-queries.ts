import "server-only";

import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { formatInTimeZone } from "date-fns-tz";

import { db } from "@/lib/db";
import {
  standupReports,
  standupRuns,
  standups,
  user,
} from "@/lib/db/schema";

export type ReportPerson = {
  userName: string;
  status: string;
  stuckRisk: string;
  impediments: string[];
  reasoning: string;
};

export type StandupViewItem = {
  id: string;
  name: string;
  timezone: string;
  localDate: string;
  runs: { userName: string; status: string }[];
  report: { runDate: string; people: ReportPerson[] } | null;
};

export async function getMyOpenStandup(userId: string) {
  const [run] = await db
    .select({
      channelId: standupRuns.channelId,
      name: standups.name,
    })
    .from(standupRuns)
    .innerJoin(standups, eq(standups.id, standupRuns.standupId))
    .where(
      and(eq(standupRuns.userId, userId), eq(standupRuns.status, "in_progress"))
    )
    .orderBy(desc(standupRuns.runDate))
    .limit(1);
  return run ?? null;
}

export async function getStandupView(now = new Date()): Promise<StandupViewItem[]> {
  const latestReport = db
    .select({ runDate: standupReports.runDate, summary: standupReports.summary })
    .from(standupReports)
    .where(eq(standupReports.standupId, standups.id))
    .orderBy(desc(standupReports.runDate))
    .limit(1)
    .as("latest_report");
  const all = await db
    .select({ id: standups.id, name: standups.name, timezone: standups.timezone,
      runDate: latestReport.runDate, summary: latestReport.summary })
    .from(standups)
    .leftJoinLateral(latestReport, sql`true`)
    .orderBy(standups.name);
  if (!all.length) return [];

  // A single instant can be a different workday for each team.
  const days = new Map<string, string>();
  const views = all.map(({ id, name, timezone, runDate, summary }): StandupViewItem => {
    const localDate = days.get(timezone) ?? formatInTimeZone(now, timezone, "yyyy-MM-dd");
    days.set(timezone, localDate);
    return {
      id, name, timezone, localDate, runs: [],
      report: runDate ? { runDate, people: (summary as { people?: ReportPerson[] })?.people ?? [] } : null,
    };
  });
  const byDate = Map.groupBy(views, view => view.localDate);
  const runs = await db
    .select({ standupId: standupRuns.standupId, userName: user.name, status: standupRuns.status })
    .from(standupRuns)
    .innerJoin(user, eq(user.id, standupRuns.userId))
    .where(or(...Array.from(byDate, ([date, group]) =>
      and(eq(standupRuns.runDate, date), inArray(standupRuns.standupId, group.map(view => view.id)))
    )));
  const byId = new Map(views.map(view => [view.id, view]));
  for (const { standupId, userName, status } of runs) {
    byId.get(standupId)!.runs.push({ userName, status });
  }
  return views;
}
