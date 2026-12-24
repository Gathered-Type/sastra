import "server-only";
import { and, count, eq, isNull, ne, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { budgetItems, projects, projectMembers, rightsItems, tasks } from "@/lib/db/schema";
import { can } from "@/lib/auth/policy";
import { hasProjectCapability } from "@/lib/auth/project-access";
import { hasOwnCosts } from "@/lib/budget/project-guidance";
import { getMainShippingPrintSource } from "@/lib/budget/shipping-estimate-queries";
import { getActiveReprintRun } from "@/lib/print/queries";
import { shippingForQuote } from "@/lib/print/quote-shipping";
import { projectPaths } from "./project-guide";

async function managementFacts(projectId: string) {
  const [lines, [rights], source, reprint] = await Promise.all([
    db.select({ category: budgetItems.category, amount: budgetItems.amount, shippingQuoteId: budgetItems.shippingQuoteId })
      .from(budgetItems).where(and(eq(budgetItems.projectId, projectId), isNull(budgetItems.printRunId))),
    db.select({ agreements: rightsItems.agreementType, mou: rightsItems.mouStatus, license: rightsItems.licenseStatus,
      copyright: sql<boolean>`nullif(trim(${rightsItems.copyrightNotice}), '') is not null` })
      .from(rightsItems).where(eq(rightsItems.projectId, projectId)).limit(1),
    getMainShippingPrintSource(projectId),
    getActiveReprintRun(projectId),
  ]);
  const selected = source.quote?.reviewStatus === "estimated" ? source.quote : null;
  const saved = selected && shippingForQuote(selected);
  const shipping = lines.find(line => line.category === "shipping_handling");
  return {
    hasBudget: hasOwnCosts(lines),
    costs: lines.filter(line => !["print_ship", "shipping_handling"].includes(line.category) && Number(line.amount) > 0).length,
    agreements: rights?.agreements ?? null, mou: rights?.mou ?? null, license: rights?.license ?? null,
    copyright: !!rights?.copyright, quotes: source.hasPlanningQuotes,
    selectedCopies: selected?.quantityCps ?? null,
    shipping: !!saved && (shipping ? shipping.shippingQuoteId === selected?.id && Math.round(Number(shipping.amount) * 100) === saved.amountCents : saved.amountCents === 0),
    reviewedPrice: !!source.quote && !selected, reprint: !!reprint,
  };
}

/** One read-only view for the interactive guide and the assistant. No setup records are created. */
export async function readProjectGuide(projectId: string, user: { id: string; role?: string | null }) {
  const open = ne(tasks.status, "done");
  const [[project], [work], [team], canPlan, management] = await Promise.all([
    db.select({ id: projects.id, title: projects.title, slug: projects.slug, kind: projects.kind, status: projects.status, printFundingStatus: projects.printFundingStatus })
      .from(projects).where(eq(projects.id, projectId)).limit(1),
    db.select({
      taskCount: count(),
      open: sql<number>`count(*) filter (where ${open})`.mapWith(Number),
      mine: sql<number>`count(*) filter (where ${open} and ${tasks.assignedTo} = ${user.id})`.mapWith(Number),
      unassigned: sql<number>`count(*) filter (where ${open} and ${tasks.assignedTo} is null)`.mapWith(Number),
      undated: sql<number>`count(*) filter (where ${open} and ${tasks.dueDate} is null)`.mapWith(Number),
    }).from(tasks).where(eq(tasks.projectId, projectId)),
    db.select({ people: count() }).from(projectMembers).where(eq(projectMembers.projectId, projectId)),
    hasProjectCapability(user, projectId, "project.edit"),
    can(user, "workspace.manage") ? managementFacts(projectId) : undefined,
  ]);
  return project ? { project, paths: projectPaths({ ...project, ...work, ...team, canPlan, management }) } : null;
}
