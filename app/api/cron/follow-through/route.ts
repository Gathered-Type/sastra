import { legacyCronRoute } from "@/lib/cron/legacy-route";

// Alias for `POST /api/cron/tick`, for installations that schedule one task
// per job: replies owed, reply reminders, and the assistant's morning summary.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handle = legacyCronRoute("follow-through");

export const POST = handle;
export const GET = handle;
