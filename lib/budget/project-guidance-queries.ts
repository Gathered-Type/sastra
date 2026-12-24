import "server-only";
import { and, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import { requireRole } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { printRuns, printQuotes, proposalSubmissions } from "@/lib/db/schema";
import type { ProjectFundingOverview } from "@/lib/projects/funding-overview";
import { getBudgetPresentation, getProjectBudget } from "./queries";
import { listPartnerQuotations } from "./partner-quotation-queries";
import { budgetActions, printerAction } from "./project-guidance";

export async function projectBudgetActions(projectId: string, printing: boolean, overview: Promise<ProjectFundingOverview>) {
  await requireRole("manager");
  const [items, presentation, quotes, proposals, runs, funding] = await Promise.all([
    getProjectBudget(projectId),
    getBudgetPresentation(projectId),
    listPartnerQuotations(projectId),
    db.select({ status: proposalSubmissions.status, chosenPrintChoice: proposalSubmissions.chosenPrintChoice,
      partnerQuotationId: proposalSubmissions.partnerQuotationId }).from(proposalSubmissions)
      .where(and(eq(proposalSubmissions.projectId, projectId), isNull(proposalSubmissions.printRunId))),
    printing ? db.select({ id: printRuns.id, kind: printRuns.kind, status: printRuns.status, review: printQuotes.reviewStatus })
      .from(printRuns).leftJoin(printQuotes, eq(printQuotes.runId, printRuns.id))
      .where(and(eq(printRuns.projectId, projectId), inArray(printRuns.kind, ["first_print", "budget_estimate"]), ne(printRuns.status, "cancelled")))
      .orderBy(desc(printRuns.createdAt)) : [],
    overview,
  ]);
  const actions = budgetActions({ items, presentation, quotes, proposals, funding });
  const printer = printing && printerAction(runs, items.some(item => item.category === "print_ship" && Number(item.amount) > 0));
  if (printer) actions.push(printer);
  return actions;
}
