"use server";

import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { logActivity } from "@/lib/activity/log";
import { requireRole } from "@/lib/auth/guards";
import { decideRequest } from "./decision";
import { db } from "@/lib/db";
import { connectorActions as actions, connectorGrants as grants, oauthConsent } from "@/lib/db/schema";
import { permissionKeys, reviewPath } from "./permissions";
import { getConnectorSettings } from "./settings";

const changes = z.strictObject({
  consentId: z.string().min(1).max(256), revision: z.uuid().nullable(),
  permissions: z.array(z.enum(permissionKeys)).max(permissionKeys.length),
});
const changed = { error: "Access or the request changed. Refresh the page and check again." };

export async function submitConnectorPermissions(input: z.infer<typeof changes>) {
  const { user } = await requireRole("manager");
  const parsed = changes.safeParse(input);
  if (!parsed.success || !(await getConnectorSettings()).enabled) return changed;
  const { consentId, revision, permissions } = parsed.data;
  if (permissions.includes("inlineChat") && !permissions.includes("chat")) return changed;
  if (permissions.includes("inlineUploads") && !permissions.includes("uploads")) return changed;
  if (permissions.includes("inlineDirect") && !permissions.includes("direct")) return changed;
  const saved = await db.transaction(async tx => {
    const [consent] = await tx.select({ id: oauthConsent.id }).from(oauthConsent)
      .where(and(eq(oauthConsent.id, consentId), eq(oauthConsent.userId, user.id))).for("update");
    if (!consent) return false;
    const [grant] = await tx.select().from(grants).where(eq(grants.consentId, consentId)).for("update");
    if ((grant?.revision ?? null) !== revision) return false;
    const values = { consentId, permissions, revision: randomUUID(), updatedAt: new Date() };
    await tx.insert(grants).values(values).onConflictDoUpdate({ target: grants.consentId, set: values });
    // Rotate the revision even for review location changes to retire open cards.
    if (grant && permissionKeys.every(key => key === "inlineChat" || key === "inlineUploads" || key === "inlineDirect" ||
      (key === "direct" && permissions.includes("direct")) ||
      (key === "uploads" && permissions.includes("uploads")) ||
      permissions.includes(key) === grant.permissions.includes(key))) {
      await tx.update(actions).set({ revision: values.revision })
        .where(and(eq(actions.consentId, consentId), inArray(actions.status, ["pending", "uploading"]), eq(actions.revision, grant.revision)));
      return true;
    }
    await tx.update(actions).set({ status: "cancelled", decidedAt: new Date() })
      .where(and(eq(actions.consentId, consentId), inArray(actions.status, ["pending", "uploading"])));
    return true;
  });
  if (!saved) return changed;
  await logActivity({ actorId: user.id, entityType: "connector_grant", entityId: consentId, action: "update",
    summary: "Changed AI assistant permissions", data: { permissions } });
  revalidatePath(reviewPath);
  return { error: null };
}

export async function submitConnectorDecision(id: string, decision: "approve" | "decline") {
  const { user } = await requireRole("manager");
  return decideRequest(id, decision, { source: "sastra", userId: user.id });
}
