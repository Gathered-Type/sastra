import "server-only";
import { and, eq } from "drizzle-orm";
import { lectioUserLinks, user } from "@/lib/db/schema";
import type { IntegrationTransaction } from "./endpoint";

/** The caller holds the connection lock. Shared sign-in has no role in project access. */
export function confirmedMatches(connectionId: string) {
  return and(eq(lectioUserLinks.connectionId, connectionId), eq(lectioUserLinks.adminConfirmed, true));
}

export async function matchedLectioActor(tx: IntegrationTransaction, connectionId: string, actorId: string) {
  const [person] = await tx.select({ id: user.id, role: user.role, active: user.isActive, bot: user.isBot }).from(lectioUserLinks)
    .innerJoin(user, eq(user.id, lectioUserLinks.userId))
    .where(and(confirmedMatches(connectionId), eq(lectioUserLinks.remoteUserId, actorId))).for("share", { of: user });
  return person?.active && !person.bot ? person : null;
}
