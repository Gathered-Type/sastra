import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { projects, user } from "@/lib/db/schema";
import { RequestError } from "./operations";

export type Review = {
  show: (label: string, value: string) => void;
  track: (state: unknown) => void;
};
export type Approved = (requestId: string) => Promise<unknown>;

export function requireRow<T>(row: T | undefined | null): T {
  if (!row) throw new RequestError("Check the current record and choose an ID belonging to this project or conversation.");
  return row;
}
export async function resolveProject(slug: string, review?: Review) {
  const [row] = await db.select({ id: projects.id, title: projects.title, slug: projects.slug,
    kind: projects.kind, status: projects.status, priority: projects.priority, dueDate: projects.dueDate,
    printFunding: projects.printFundingStatus, updatedAt: projects.updatedAt })
    .from(projects).where(eq(projects.slug, slug));
  if (!row) throw new RequestError("Choose a project from find_projects.");
  review?.show("Project", row.title + " (" + slug + ")");
  review?.track(row);
  return row;
}

export async function showPerson(id: string, review: Review) {
  const [person] = await db.select({ id: user.id, name: user.name, email: user.email }).from(user)
    .where(and(eq(user.id, id), eq(user.isActive, true), eq(user.isBot, false)));
  if (!person) throw new RequestError("Choose an active person from find_teammates.");
  review.show("Teammate", person.name + " (" + person.email + ")");
  review.track(person);
}

export function describe(change: Record<string, unknown>, review: Review) {
  for (const [key, value] of Object.entries(change)) {
    const label = key === "type" ? "Action" : key.replace(/[A-Z]/g, m => " " + m.toLowerCase()).replace(/^./, c => c.toUpperCase());
    review.show(label, typeof value === "string" ? key === "type" ? value.replaceAll("_", " ") : value :
      typeof value === "boolean" ? value ? "Yes" : "No" : JSON.stringify(value, null, 2));
  }
}

// Sastra actions return different receipt shapes. A domain error must never
// produce an applied receipt, even if an action handled the error itself.
export async function executeChange(run: Approved, id: string) {
  const result = await run(id);
  if (typeof result === "string") return result;
  if (result && typeof result === "object") {
    if (("error" in result && result.error) || ("ok" in result && !result.ok)) throw new Error("Change refused");
    if ("data" in result && result.data && typeof result.data === "object" &&
      "id" in result.data && typeof result.data.id === "string") return result.data.id;
    for (const key of ["invoiceId", "id", "paymentId", "quoteId", "seriesId", "bookId"]) {
      const value = (result as Record<string, unknown>)[key];
      if (typeof value === "string") return value;
    }
  }
  return null;
}
