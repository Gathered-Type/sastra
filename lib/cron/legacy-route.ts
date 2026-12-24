import "server-only";

import { NextResponse } from "next/server";

import { isCronRequestAuthorized } from "./auth";
import type { CronJobName } from "./jobs";
import { runScheduledTick } from "./scheduled";

/**
 * The per-job cron routes predate `/api/cron/tick`. They stay as aliases so
 * existing Coolify scheduled tasks keep working: each forces its one job and
 * returns that job's counters, as before.
 */
export function legacyCronRoute(name: CronJobName) {
  return async function handle(request: Request) {
    if (!isCronRequestAuthorized(request)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    // Per-job installations already call notification-emails every minute.
    // Give newer jobs without legacy endpoints a clock too, while respecting
    // their due times and the leases shared with /api/cron/tick.
    const only: CronJobName[] = [name];
    if (name === "notification-emails") only.push("personal-reminders", "email-search-index");
    const report = await runScheduledTick({ only, force: name });
    const ran = report.ran.find((r) => r.name === name);
    if (!ran) {
      // A slow run overlapping the next schedule is normal: the earlier run is
      // still doing this work, so the scheduler should not report a failure.
      return NextResponse.json({ ok: true, skipped: "already-running", nextDueAt: report.nextDueAt });
    }
    return NextResponse.json(
      { ok: ran.ok, ...ran.result, note: ran.note, nextDueAt: report.nextDueAt },
      { status: ran.ok ? 200 : 500 }
    );
  };
}
