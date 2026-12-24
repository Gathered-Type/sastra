import "server-only";

import { createHash } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { ToolArgumentError } from "./agent-util";
import { z } from "zod";
import { db } from "@/lib/db";
import { budgetItems, projects } from "@/lib/db/schema";
import { lineAmount } from "@/lib/budget/compute";
import { getMainShippingPrintSource, shippingSpecsFromPrint } from "@/lib/budget/shipping-estimate-queries";
import { shippingRatesFromWorkspace } from "@/lib/budget/shipping-estimate";
import { getBudgetPageBasis } from "@/lib/print/queries";
import { getPrintQuoteTotal } from "@/lib/print/quote-economics";
import { quoteShippingPreview, shippingForQuote } from "@/lib/print/quote-shipping";
import { isBookProjectKind } from "@/lib/projects/print-funding";
import { getWorkspaceSettings } from "@/lib/workspace/queries";

export function reviewFingerprint(data: unknown) {
  return createHash("sha256").update(JSON.stringify(data)).digest("hex");
}

async function mainProject(id: string) {
  const [project] = await db.select({ id: projects.id, title: projects.title, slug: projects.slug,
    status: projects.status, kind: projects.kind }).from(projects).where(eq(projects.id, id)).limit(1);
  if (!project || ["cancelled", "completed"].includes(project.status)) throw new ToolArgumentError("Choose an open project first.");
  return project;
}

export async function prepareRate(projectId: string, lineId: string, price: number) {
  const unitPrice = z.number().finite().nonnegative().max(999999999999).parse(price);
  if (Number(unitPrice.toFixed(4)) !== unitPrice) throw new ToolArgumentError("Use a rate with up to four decimal places.");
  const [project, [line]] = await Promise.all([
    mainProject(projectId),
    db.select().from(budgetItems).where(and(eq(budgetItems.id, lineId),
      eq(budgetItems.projectId, projectId), isNull(budgetItems.printRunId))).limit(1),
  ]);
  if (!line || ["print_ship", "shipping_handling"].includes(line.category)) {
    throw new ToolArgumentError("Choose a main budget cost line. Review printing and shipping through Print.");
  }
  if (Number(line.unitPrice) === unitPrice) throw new ToolArgumentError("That rate is already saved.");
  const amount = lineAmount(line.quantity, unitPrice);
  if (Number(amount) >= 1e12) throw new ToolArgumentError("The total is too large. Check the quantity and unit price.");
  return {
    line, unitPrice, amount, slug: project.slug,
    fingerprint: reviewFingerprint([project, line, unitPrice]),
    preview: [
      `Update the main budget for ${project.title}`,
      `${line.label} · ${line.quantity} ${line.unit}`,
      `Unit price · ${line.currency} ${line.unitPrice} → ${unitPrice}`,
      `Line total · ${line.currency} ${line.amount} → ${amount}`,
      !line.partnerVisible ? "Hidden from partners." : line.partnerUnitPrice == null
        ? "The partner price on this line changes too." : "The separate partner price stays the same.",
      "No payment or invoice will be created.",
    ].join("\n"),
  };
}

export async function mainShippingReview(projectId: string) {
  const project = await mainProject(projectId);
  if (!isBookProjectKind(project.kind)) throw new ToolArgumentError("Shipping estimates are available for books.");
  const [{ quote, run }, lines, basis, workspace] = await Promise.all([
    getMainShippingPrintSource(projectId),
    db.select({ amount: budgetItems.amount, currency: budgetItems.currency }).from(budgetItems).where(and(
      eq(budgetItems.projectId, projectId), eq(budgetItems.category, "shipping_handling"), isNull(budgetItems.printRunId)
    )).limit(1),
    getBudgetPageBasis(projectId), getWorkspaceSettings(),
  ]);
  const url = `/projects/${project.slug}/print#print-budget-estimate`;
  if (!quote || !run || !quote.quantityCps || quote.reviewStatus !== "estimated") {
    return { url, error: quote ? "A reviewed print run sets this budget. Review it in Print." : "Select a printing estimate first." };
  }
  const specs = shippingSpecsFromPrint(run, { ...basis, languageExpansionFactor: run.languageExpansionFactor }, run, quote);
  const saved = shippingForQuote(quote);
  const rates = shippingRatesFromWorkspace(workspace);
  const shipping = saved ?? quoteShippingPreview({ mode: "calculate", handlingCents: null }, specs, quote.currency, rates);
  const printing = getPrintQuoteTotal(quote);
  if (!shipping || !printing) return { url, error: "Review the currency, copies and packed volume in Shipping details." };
  const method = { calculate: "estimated", fixed: "fixed", included: "included in printing", exclude: "excluded" }[shipping.mode];
  const printingCents = Math.round(printing.totalCost * 100);
  const handlingCents = shipping.handlingCents ?? 0;
  const price = (cents: number) => `${quote.currency} ${(cents / 100).toFixed(2)}`;
  return {
    projectId, title: project.title, url, quoteId: quote.id, copies: quote.quantityCps, currency: quote.currency,
    printingCents, shippingCents: shipping.amountCents, handlingCents,
    canApply: !quote.shippingEstimate && lines.length === 0 && shipping.amountCents > 0,
    existingBudgetShipping: lines.at(0) ?? null, savedOnQuote: !!saved,
    summary: [
      `${project.title} · ${quote.quantityCps} copies · main budget`,
      `Printing · ${price(printingCents)}`,
      `Freight (${method}) · ${price(shipping.amountCents - handlingCents)}`,
      `Office handling · ${price(handlingCents)}`,
      `Combined estimate · ${price(printingCents + shipping.amountCents)}`,
    ].join("\n"),
  };
}
