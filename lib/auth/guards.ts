import "server-only";

import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { projectManagers, projectMembers } from "@/lib/db/schema";
import { auth } from "./auth";
// Role ranking + capability policy live in lib/auth/policy.ts (pure, testable);
// these guards are the server-side enforcement wrapped around that table.
import {
  can,
  canManage,
  asTeamRole,
  ROLE_RANK,
  type Capability,
  type TeamRole,
} from "./policy";
import { isAdminAssured } from "./assurance";

export type { TeamRole };

/** One active-session lookup per server render; API/action requests still read fresh. */
export const getSession = cache(async () => {
  const session = await auth.api.getSession({ headers: await headers() });
  return session?.user.isActive ? session : null;
});

/** Require a logged-in, active user; redirect to /login otherwise. */
export async function requireUser() {
  const session = await getSession();
  if (!session || !session.user.isActive) {
    redirect("/login");
  }
  return session;
}

/** Require at least the given team role; redirect to dashboard otherwise. */
export async function requireRole(min: TeamRole) {
  const session = await requireUser();
  const role = asTeamRole(session.user.role);
  if (!role || ROLE_RANK[role] < ROLE_RANK[min]) {
    redirect("/dashboard");
  }
  return session;
}

/** Require a named capability so sensitive boundaries stay centralized. */
export async function requireCapability(capability: Capability) {
  const session = await requireUser();
  if (!can(session.user, capability)) redirect("/dashboard");
  return session;
}

/**
 * Require the admin finance capability and a browser renewed by email code or
 * passkey within the last 60 days.
 */
export async function requireDonationAdmin(returnTo?: string) {
  const session = await requireCapability("donations.manage");
  if (!(await isAdminAssured(session.user.id))) {
    // Return to the protected Budget or book series review after verification.
    // Reject external URLs, escaped separators, and arbitrary query parameters.
    const next = returnTo && /^(?:\/projects\/[a-z0-9][a-z0-9-]*\/budget(?:\?run=(?:main|[a-f0-9-]+))?(?:#[a-z0-9-]+)?|\/book-series\/[a-f0-9-]{36}|\/donations\?series=[a-f0-9-]{36}(?:&assignment=[a-f0-9-]{36})?)$/.test(returnTo)
      ? returnTo : "/donations";
    redirect(`/security-check?next=${encodeURIComponent(next)}`);
  }
  return session;
}

/**
 * Authorization model (deliberate, single trusting team):
 * Every authenticated teammate may view projects. Project mutations use
 * project-access.ts; workspace and finance mutations keep their global guards. This helper is the seam for
 * tightening view access later: pass `{ membersOnly: true }` to restrict a page
 * to the project's members (admins/managers always allowed). No caller uses
 * `membersOnly` today, so current behavior is unchanged.
 */
export async function assertProjectAccess(
  projectId: string,
  opts?: { membersOnly?: boolean }
) {
  const session = await requireUser();
  if (!opts?.membersOnly) return session;

  if (canManage(session.user)) return session;

  const [member] = await db
    .select({ id: projectMembers.id })
    .from(projectMembers)
    .where(
      and(
        eq(projectMembers.projectId, projectId),
        eq(projectMembers.userId, session.user.id)
      )
    )
    .limit(1);
  if (!member) {
    const [manager] = await db.select({ id: projectManagers.id }).from(projectManagers)
      .where(and(eq(projectManagers.projectId, projectId), eq(projectManagers.userId, session.user.id))).limit(1);
    if (!manager) redirect("/dashboard");
  }
  return session;
}
