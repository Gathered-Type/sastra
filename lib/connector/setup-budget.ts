import "server-only";

import { and, eq, isNull } from "drizzle-orm";
import { groupForCategory, lineAmount, lineQuantity, STANDARD_LINES } from "@/lib/budget/compute";
import { budgetItems, mouPayments, projectBudgetSettings } from "@/lib/db/schema";
import { findOrCreatePartnerContact } from "@/lib/partners/find-or-create";
import { type ProjectSetup, RequestError } from "./operations";
import type { AddField, SetupState, SetupTransaction } from "./setup-state";

type Line = typeof budgetItems.$inferSelect;
type Settings = typeof projectBudgetSettings.$inferInsert;
const normalized = (s: string) => s.trim().toLowerCase();
const display = (line: Pick<Line, "label" | "quantity" | "unit" | "unitPrice" | "amount" | "partnerUnitPrice" | "partnerVisible" | "currency">) => {
  const price = line.partnerUnitPrice ?? line.unitPrice;
  return [line.label, line.quantity + " " + line.unit + " × " + line.unitPrice + " = " + line.currency + " " + line.amount + " internal",
    line.partnerVisible ? price + " per unit = " + line.currency + " " + lineAmount(line.quantity, price) + " for partner" : "Hidden from partner · partner rate " + price].join("\n");
};

export function planBudget(input: ProjectSetup, state: SetupState, add: AddField, actorId: string) {
  const { budget: b, royalties: r } = input;
  if (!b && !r) return;
  const current = state.budget;
  if (!current) throw new RequestError("Open Budget in Sastra to initialize this project's settings.");
  const projectId = state.project.id;
  const settings: Settings = { projectId };
  if (b) {
    if (b.currency !== current.currency) throw new RequestError("Check the budget currency. Sastra will not convert or relabel existing costs.");
    if (Object.keys(b).length === 1) throw new RequestError("Include at least one budget change.");
    if (b.partner) {
      const { name, contact } = b.partner;
      const same = current.partnerName && normalized(current.partnerName) === normalized(name);
      if (!same && current.partnerName && state.expectedPayments.length) {
        throw new RequestError("This project already has funding. Check the partner in Sastra before changing it.");
      }
      settings.partnerName = name;
      if (!same || contact) {
        const [first, ...last] = contact?.name.split(/\s+/) ?? [];
        settings.partnerContactFirstName = first ?? null;
        settings.partnerContactLastName = last.join(" ") || null;
        settings.partnerContactEmail = contact?.email ?? null;
        if (!same) settings.partnerContact = null;
      }
      add("Funding partner", [current.partnerName, current.partnerContactEmail].filter(Boolean).join(" · ") +
        " → " + [name, contact?.name, contact?.email, contact?.phone].filter(Boolean).join(" · "));
    }
    for (const k of ["wordCount", "wordsPerPage", "sourcePageCount", "workDescription"] as const) {
      if (b[k] === undefined) continue;
      Object.assign(settings, { [k]: b[k] });
      add(({ wordCount: "Word count", wordsPerPage: "Words per page", sourcePageCount: "Source pages",
        workDescription: "Work description" })[k], (current[k] ?? "Unset") + " → " + b[k]);
    }
  }
  if (r) {
    if (!Object.keys(r).length || !!r.dueMonth !== !!r.dueDay || !!r.amount !== !!r.currency ||
      (r.amount && (!r.dueMonth || !r.dueDay))) throw new RequestError("Check the royalty amount, currency and recurring due date.");
    if (r.frequency && r.frequency !== "annual" && !r.amount && !current.royaltyAmount) {
      throw new RequestError("Use a recurring reporting obligation for monthly or quarterly reports without a fixed payment.");
    }
    if (r.amount && (state.royalties.length || current.royaltyAmount)) throw new RequestError("Check existing royalty payments in Sastra first.");
    if (r.dueMonth && r.dueDay && r.dueDay > new Date(Date.UTC(2024, r.dueMonth, 0)).getUTCDate()) throw new RequestError("Check the royalty due date.");
    Object.assign(settings, {
      royaltyAmount: r.amount?.toFixed(2), royaltyCurrency: r.currency, royaltyFrequency: r.frequency,
      royaltyRecipientEmail: r.recipientEmail, royaltyDueMonth: r.dueMonth, royaltyDueDay: r.dueDay,
      royaltyTaskAssigneeId: r.assigneeId ?? current.royaltyTaskAssigneeId ?? actorId,
    });
    add("Royalties", "Enable royalty tracking. " + (r.amount || current.royaltyAmount
      ? "Schedule a " + (r.frequency ?? current.royaltyFrequency) + " payable and reminder. No money will be sent."
      : (r.dueMonth || current.royaltyDueMonth ? "Schedule an annual reporting reminder." : "No payment will be recorded as made.")));
  }

  const lines: { id?: string; values: typeof budgetItems.$inferInsert }[] = [];
  const changes = b?.lines ?? [];
  const names = new Set(state.lines.map(line => normalized(line.label)));
  const basis = { wordCount: b?.wordCount ?? current.wordCount, wordsPerPage: b?.wordsPerPage ?? current.wordsPerPage,
    sourcePageCount: b?.sourcePageCount ?? current.sourcePageCount, languageExpansionFactor: state.languageExpansionFactor };
  let sort = Math.max(0, ...state.lines.map(l => l.sortOrder));
  function changeLine(old: Line | undefined, change: typeof changes[number]) {
    if (old && lines.some(line => line.id === old.id)) throw new RequestError("Include each budget line once.");
    if (old && (old.currency !== current!.currency || old.shippingQuoteId || old.category === "print_ship")) {
      throw new RequestError("Check the currency or edit the linked printer quote in Sastra.");
    }
    const category = change.category ?? old?.category ?? "custom";
    const standard = STANDARD_LINES.find(s => s.category === category);
    const label = change.label ?? old?.label ?? standard?.label;
    const unit = change.unit ?? old?.unit ?? standard?.unit;
    if (!label || !unit || (!old && (change.unitPrice === undefined || change.partnerUnitPrice === undefined)) ||
      (old && (change.group && change.group !== old.group || category !== old.category || unit !== old.unit || Object.keys(change).length === 1))) {
      throw new RequestError("Check the line details. Include a label, unit and both rates for new costs. Keep existing categories and units.");
    }
    if (!old && (names.has(normalized(label)) || (standard && (state.lines.some(l => l.category === category) ||
      lines.some(l => l.values.category === category))))) throw new RequestError("A matching cost exists. Use its lineId from get_project_setup.");
    names.add(normalized(label));
    const auto = old?.isAutoQuantity ?? (standard !== undefined && change.quantity === undefined);
    const quantity = auto ? lineQuantity(unit, basis) : change.quantity ?? Number(old?.quantity);
    if (!Number.isFinite(quantity) || (auto && change.quantity !== undefined && change.quantity !== quantity)) {
      throw new RequestError("Specify the quantity, or adjust word count or page count for automatic lines.");
    }
    const unitPrice = String(change.unitPrice ?? old?.unitPrice);
    const amount = lineAmount(quantity, unitPrice);
    const partnerUnitPrice = change.partnerUnitPrice === undefined ? old?.partnerUnitPrice ?? null : String(change.partnerUnitPrice);
    if (Number(amount) >= 1e12 || Number(lineAmount(quantity, partnerUnitPrice ?? unitPrice)) >= 1e12) throw new RequestError("Check the amount and quantity.");
    const values = { projectId, label, unit, category, group: old?.group ?? change.group ?? groupForCategory(category),
      quantity: String(quantity), unitPrice, amount, partnerUnitPrice, partnerVisible: change.partnerVisible ?? old?.partnerVisible ?? true,
      partnerLabel: change.partnerLabel ?? old?.partnerLabel, currency: current!.currency, isAutoQuantity: auto,
      sortOrder: old?.sortOrder ?? (sort += 100), notes: change.notes ?? old?.notes };
    lines.push({ id: old?.id, values });
    add((old ? "Edit cost " : "New cost ") + lines.length, [old && "Before\n" + display(old), display(values),
      values.group.replaceAll("_", " ") + " · " + category.replaceAll("_", " "), change.partnerLabel && "Partner label · " + change.partnerLabel,
      change.notes].filter(Boolean).join("\n"));
  }
  for (const change of changes) {
    const old = state.lines.find(l => l.id === change.lineId);
    if (change.lineId && !old) throw new RequestError("Choose a line from this project's main budget.");
    changeLine(old, change);
  }
  if (b?.wordCount || b?.sourcePageCount || b?.wordsPerPage) {
    for (const old of state.lines) {
      if (!old.isAutoQuantity || lines.some(l => l.id === old.id) || Number(old.quantity) === lineQuantity(old.unit, basis)) continue;
      changeLine(old, { lineId: old.id, unitPrice: Number(old.unitPrice) });
    }
  }
  const schedule = (b?.expectedPayments ?? []).map(payment =>
    input.sharedMou && payment.trigger === "on_signing" && !payment.dueDate
      ? { ...payment, dueDate: input.agreement?.signedDate } : payment);
  const payments = schedule.map((payment, index) => {
    if (payment.paymentDueDate && payment.dueDate && payment.paymentDueDate < payment.dueDate) {
      throw new RequestError("Check the payment deadline and scheduled date.");
    }
    const partnerName = payment.partnerName ?? b?.partner?.name ?? current.partnerName;
    if (!partnerName) throw new RequestError("Name the partner who promised the payment.");
    const dupe = [...state.expectedPayments, ...schedule.slice(0, index)].some(p =>
      p.trigger === payment.trigger && Number(p.amount) === payment.amount && (p.dueDate ?? null) === (payment.dueDate ?? null) &&
      normalized(p.partnerName ?? current.partnerName ?? partnerName) === normalized(partnerName));
    if (dupe) throw new RequestError("This expected payment already appears in the schedule. Check get_project_setup.");
    add("Expected payment " + (index + 1), [partnerName, current.currency + " " + payment.amount.toFixed(2),
      payment.fundingBasis.replaceAll("_", " "), payment.trigger.replaceAll("_", " "), payment.dueDate && "Scheduled · " + payment.dueDate,
      payment.paymentDueDate && "Payment due · " + payment.paymentDueDate, payment.notes,
      payment.publicDescription && "Invoice wording · " + payment.publicDescription, ...payment.deliveryRequirements ?? []].filter(Boolean).join("\n"));
    return { ...payment, invoiceAssigneeId: payment.invoiceAssigneeId ?? (input.sharedMou ? actorId : undefined), projectId, amount: payment.amount.toFixed(2), currency: current.currency, partnerName, createdBy: actorId };
  });
  return { settings, lines, payments, partner: b?.partner };
}

export async function saveBudget(tx: SetupTransaction, plan: NonNullable<ReturnType<typeof planBudget>>, actorId: string, sharedMouGroupId?: string) {
  const { settings, partner } = plan;
  if (partner) {
    const link = await findOrCreatePartnerContact(tx, { org: partner.name, contactName: partner.contact?.name,
      email: partner.contact?.email, phone: partner.contact?.phone, createdBy: actorId });
    settings.partnerId = link.partnerId;
    if (partner.contact || settings.partnerContactFirstName !== undefined) settings.partnerContactId = link.partnerContactId;
  }
  await tx.update(projectBudgetSettings).set({ ...settings, updatedAt: new Date() })
    .where(eq(projectBudgetSettings.projectId, settings.projectId));
  for (const { id, values } of plan.lines) {
    if (id) await tx.update(budgetItems).set({ ...values, updatedAt: new Date() })
      .where(and(eq(budgetItems.id, id), eq(budgetItems.projectId, settings.projectId), isNull(budgetItems.printRunId)));
    else await tx.insert(budgetItems).values(values);
  }
  if (plan.payments.length) await tx.insert(mouPayments).values(plan.payments.map(p => ({ ...p, sharedMouGroupId })));
}
