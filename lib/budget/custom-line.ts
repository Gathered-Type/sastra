import "server-only";

import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { logActivity } from "@/lib/activity/log";
import { db } from "@/lib/db";
import { budgetItems } from "@/lib/db/schema";
import { lineAmount } from "./compute";
import { getOrCreateBudgetSettings } from "./queries";
import { revalidateBudget } from "./revalidate";

export const money = z.coerce.number().min(0).finite();
const customSchema = z.object({
  group: z.enum(["book_publishing", "additional_media"]),
  printRunId: z.string().uuid().nullable().optional(),
  label: z.string().min(1).max(200),
  unit: z.enum(["words", "pages", "cover", "project", "flat"]),
  quantity: money,
  unitPrice: money,
  partnerUnitPrice: money.nullable().optional(),
  partnerLabel: z.string().trim().max(200).nullable().optional(),
});

export type CustomLineInput = z.input<typeof customSchema>;

export async function insertCustomLine(
  actorId: string,
  projectId: string,
  fields: CustomLineInput,
  reviewedCurrency?: string,
) {
  const f = customSchema.parse(fields);
  const settings = await getOrCreateBudgetSettings(projectId);
  if (reviewedCurrency && settings.currency !== reviewedCurrency) throw new Error("Budget currency changed.");
  const [{ maxSort } = { maxSort: 0 }] = await db
    .select({ maxSort: budgetItems.sortOrder })
    .from(budgetItems)
    .where(
      f.printRunId
        ? and(eq(budgetItems.projectId, projectId), eq(budgetItems.printRunId, f.printRunId))
        : eq(budgetItems.projectId, projectId)
    )
    .orderBy(desc(budgetItems.sortOrder))
    .limit(1);
  const quantity = String(f.quantity);
  const unitPrice = String(f.unitPrice);
  const [created] = await db
    .insert(budgetItems)
    .values({
      projectId,
      printRunId: f.printRunId || null,
      group: f.group,
      category: "custom",
      label: f.label,
      sortOrder: (maxSort ?? 0) + 100,
      unit: f.unit,
      quantity,
      unitPrice,
      amount: lineAmount(quantity, unitPrice),
      isAutoQuantity: false,
      currency: settings.currency,
      partnerUnitPrice: f.partnerUnitPrice == null ? null : String(f.partnerUnitPrice),
      partnerLabel: f.partnerLabel || null,
    })
    .returning();
  await logActivity({
    actorId,
    projectId,
    entityType: "budget",
    action: "line",
    summary: `Added budget line "${f.label}"`,
  });
  await revalidateBudget(projectId);
  return created;
}
