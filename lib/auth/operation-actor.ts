import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { user } from "@/lib/db/schema";
import * as browser from "./guards";
import { ROLE_RANK, type TeamRole } from "./policy";

// Only domain actions that explicitly import these guards accept a reviewed
// operation. No session, cookie, elevated role or client-supplied user ID.
// Credentials, admin settings and grant management keep browser-only guards.
type Owner = Pick<typeof user.$inferSelect, "id" | "name" | "email" | "image" | "isActive"> & { role: "manager" };
const owners = new AsyncLocalStorage<{ user: Owner; active: boolean }>();

export async function withOperationOwner<T>(id: string, work: () => Promise<T>): Promise<T> {
  const [row] = await db.select({ id: user.id, name: user.name, email: user.email, image: user.image,
    isActive: user.isActive }).from(user).where(and(eq(user.id, id), eq(user.isActive, true),
      eq(user.isBot, false), inArray(user.role, ["manager", "admin", "super_admin"])));
  if (!row) throw new Error("Operation owner unavailable.");
  const context = { user: { ...row, role: "manager" as const }, active: true };
  try { return await owners.run(context, work); }
  finally { context.active = false; }
}

export function operationOwner() {
  const ctx = owners.getStore();
  if (ctx && !ctx.active) throw new Error("Operation ended.");
  return ctx?.user;
}

export async function requireUser() {
  const user = operationOwner();
  return user ? { user } : browser.requireUser();
}

export async function requireRole(min: TeamRole) {
  const user = operationOwner();
  if (!user) return browser.requireRole(min);
  if (ROLE_RANK[min] > ROLE_RANK[user.role]) throw new Error("A browser session is required.");
  return { user };
}
