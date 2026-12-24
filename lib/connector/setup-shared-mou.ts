import "server-only";

import { and, eq, inArray, sql } from "drizzle-orm";
import { fundingTotalsReconcile } from "@/lib/agreements/funding-review";
import { db } from "@/lib/db";
import {
  fileAttachments, projects, sharedMouGroups, sharedMouMembershipAudits, sharedMouMemberships, user,
} from "@/lib/db/schema";
import { type ProjectSetup, RequestError } from "./operations";
import type { AddField, SetupTransaction } from "./setup-state";

export async function planSharedMou(input: ProjectSetup, reader: Pick<typeof db, "select">, actorId: string, add: AddField) {
  const { sharedMou: group, budget, agreement } = input;
  if (!group) return;
  const partner = budget?.partner;
  const installments = budget?.expectedPayments;
  if (agreement?.slot !== "mou" || agreement.status !== "signed" || !agreement.signedDate ||
    !partner?.contact?.email || !installments || installments.some(p =>
      p.fundingBasis !== "mou" || p.partnerName && p.partnerName !== partner.name || p.trigger === "on_52_episodes")) {
    throw new RequestError("Include a signed MoU, funding partner and contact email. List each installment once under budget.expectedPayments.");
  }
  const slugs = group.allocations.map(row => row.project);
  if (!slugs.includes(input.project) || new Set(slugs).size !== slugs.length ||
    !fundingTotalsReconcile(group.total, group.allocations.map(a => a.amount), installments.map(p => p.amount))) {
    throw new RequestError("Include the current project and each other title once. Allocations and installments must each match the MoU total.");
  }
  const members = await reader.select({ id: projects.id, project: projects.slug, title: projects.title })
    .from(projects).where(inArray(projects.slug, slugs)).orderBy(projects.id);
  if (members.length !== slugs.length) throw new RequestError("Choose existing projects from find_projects for all allocations.");
  const owners = new Set(installments.map(p => p.invoiceAssigneeId ?? actorId));
  const eligible = await reader.select({ id: user.id }).from(user).where(and(inArray(user.id, [...owners]),
    eq(user.isActive, true), eq(user.isBot, false), inArray(user.role, ["manager", "admin", "super_admin"])));
  if (eligible.length !== owners.size) throw new RequestError("Choose an active manager or administrator for each invoice.");
  const [existing] = await reader.select({ id: sharedMouGroups.id }).from(sharedMouGroups)
    .innerJoin(sharedMouMemberships, eq(sharedMouMemberships.groupId, sharedMouGroups.id))
    .where(and(inArray(sharedMouMemberships.projectId, members.map(m => m.id)),
      sql`lower(trim(${sharedMouGroups.name})) = lower(${group.name})`)).limit(1);
  if (existing) throw new RequestError("This shared MoU is already linked. Check the existing agreement.");
  add("Shared MoU", group.name + "\n" + budget.currency + " " + group.total.toFixed(2) +
    " total. One installment schedule for all titles. Invoice reminders default to you.");
  add("Coverage", "Create shared funding links for all listed projects. Project-specific terms and edits apply only to " +
    input.project + ". Any uploaded MoU also becomes the shared agreement source.");
  const allocations = group.allocations.map((row, i) => {
    const project = members.find(m => m.project === row.project)!;
    add("Allocation " + (i + 1), project.title + " (" + project.project + ") · " + budget.currency + " " + row.amount.toFixed(2));
    return { projectId: project.id, allocationAmount: row.amount.toFixed(2) };
  });
  return { allocations, values: { name: group.name, counterparty: partner.name, signedDate: agreement.signedDate,
    contactName: partner.contact.name, contactEmail: partner.contact.email, contactPhone: partner.contact.phone,
    currency: budget.currency, agreementTotal: group.total.toFixed(2), createdBy: actorId,
    administrativeProjectId: members.find(m => m.project === input.project)!.id } };
}

export async function saveSharedMou(tx: SetupTransaction, plan: NonNullable<Awaited<ReturnType<typeof planSharedMou>>>,
  sourceFileId?: string) {
  const [group] = await tx.insert(sharedMouGroups).values(plan.values).returning({ id: sharedMouGroups.id });
  const reason = "Approved project setup from the assistant connector.";
  const rows = await tx.insert(sharedMouMemberships).values(plan.allocations.map(row => ({
    ...row, groupId: group.id, addedBy: plan.values.createdBy, addedReason: reason,
  }))).returning();
  await tx.insert(sharedMouMembershipAudits).values(rows.map(row => ({
    groupId: group.id, membershipId: row.id, projectId: row.projectId, nextAllocation: row.allocationAmount,
    action: "added", reason, managerId: plan.values.createdBy,
  })));
  if (sourceFileId) await tx.insert(fileAttachments).values({ fileId: sourceFileId,
    targetType: "agreement_group", targetId: group.id, label: "source_agreement" });
  return group.id;
}
