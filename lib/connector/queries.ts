import "server-only";

import {
  and,
  asc,
  desc,
  eq,
  exists,
  ilike,
  inArray,
  isNull,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { ConnectorReader } from "./read-db";
import {
  fundingReceipts,
  invoices,
  mouPayments,
  partners,
  phases,
  printRuns,
  projectBudgetSettings,
  projectSnapshots,
  projects,
  rightsHolders,
  rightsItems,
  sharedMouGroups,
  sharedMouMemberships,
  sponsorshipLines,
  sponsorshipReceiptAllocations,
  sponsorshipReceipts,
  sponsorships,
  tasks,
} from "@/lib/db/schema";
import { escapeLikePattern } from "@/lib/tasks/search";

/**
 * Database reads for the assistant connector.
 *
 * This file is the default project and payment lookup boundary. Every query names the columns it
 * returns; none selects a whole row. The donation tables (`donations`,
 * `donation_imports`, `donation_allocations`, `donation_reviews`,
 * `donation_csv_formats`) and the book-series ledgers are never read, and the
 * free-text `source`, `note`, and `notes` columns are never selected: an
 * imported donation copies the donor's name and notes into them.
 *
 * Every function takes the reader from `connectorRead`, which runs inside a
 * read-only database transaction.
 */

const mouHolder = alias(rightsHolders, "connector_mou_holder");
const licenseHolder = alias(rightsHolders, "connector_license_holder");

export type ConnectorProjectStatus =
  | "proposal"
  | "planning"
  | "active"
  | "on_hold"
  | "completed"
  | "cancelled";

/** Projects whose funding or rights side names this partner. */
function partnerCondition(db: ConnectorReader, partner: string): SQL {
  const pattern = `%${escapeLikePattern(partner)}%`;
  return or(
    exists(
      db
        .select({ one: sql`1` })
        .from(projectBudgetSettings)
        .leftJoin(partners, eq(partners.id, projectBudgetSettings.partnerId))
        .where(
          and(
            eq(projectBudgetSettings.projectId, projects.id),
            or(
              ilike(projectBudgetSettings.partnerName, pattern),
              ilike(partners.name, pattern)
            )
          )
        )
    ),
    exists(
      db
        .select({ one: sql`1` })
        .from(mouPayments)
        .where(
          and(
            eq(mouPayments.projectId, projects.id),
            isNull(mouPayments.sharedMouGroupId),
            ilike(mouPayments.partnerName, pattern)
          )
        )
    ),
    exists(
      db
        .select({ one: sql`1` })
        .from(sharedMouMemberships)
        .innerJoin(
          sharedMouGroups,
          eq(sharedMouGroups.id, sharedMouMemberships.groupId)
        )
        .where(
          and(
            eq(sharedMouMemberships.projectId, projects.id),
            eq(sharedMouMemberships.active, true),
            or(
              ilike(sharedMouGroups.counterparty, pattern),
              ilike(sharedMouGroups.name, pattern)
            )
          )
        )
    ),
    exists(
      db
        .select({ one: sql`1` })
        .from(sponsorshipLines)
        .innerJoin(
          sponsorships,
          eq(sponsorships.id, sponsorshipLines.sponsorshipId)
        )
        .leftJoin(partners, eq(partners.id, sponsorships.partnerId))
        .where(
          and(
            eq(sponsorshipLines.projectId, projects.id),
            ne(sponsorships.status, "cancelled"),
            or(
              ilike(sponsorships.recipientName, pattern),
              ilike(partners.name, pattern)
            )
          )
        )
    ),
    exists(
      db
        .select({ one: sql`1` })
        .from(rightsItems)
        .leftJoin(mouHolder, eq(mouHolder.id, rightsItems.mouHolderId))
        .leftJoin(
          licenseHolder,
          eq(licenseHolder.id, rightsItems.licenseHolderId)
        )
        .where(
          and(
            eq(rightsItems.projectId, projects.id),
            or(ilike(mouHolder.name, pattern), ilike(licenseHolder.name, pattern))
          )
        )
    )
  )!;
}

/**
 * A title matches when either side contains the other, so "The Example Book
 * (Jane Author)" from an email still finds "The Example Book".
 */
function titleCondition(title: string): SQL {
  const pattern = `%${escapeLikePattern(title)}%`;
  return or(
    ilike(projects.title, pattern),
    ilike(projects.targetLanguageTitle, pattern),
    sql`position(lower(${projects.title}) in lower(${title})) > 0`,
    sql`(${projects.targetLanguageTitle} is not null and ${projects.targetLanguageTitle} <> '' and position(lower(${projects.targetLanguageTitle}) in lower(${title})) > 0)`
  )!;
}

export type ConnectorProjectRow = {
  id: string;
  slug: string;
  title: string;
  targetLanguageTitle: string | null;
  kind: string | null;
  status: ConnectorProjectStatus;
  sourceLanguage: string | null;
  targetLanguage: string | null;
};

const projectColumns = {
  id: projects.id,
  slug: projects.slug,
  title: projects.title,
  targetLanguageTitle: projects.targetLanguageTitle,
  kind: projects.kind,
  status: projects.status,
  sourceLanguage: projects.sourceLanguage,
  targetLanguage: projects.targetLanguage,
};

export async function findConnectorProjects(db: ConnectorReader, input: {
  titles: string[];
  partner: string | null;
  statuses: ConnectorProjectStatus[];
  limit: number;
}): Promise<{ rows: ConnectorProjectRow[]; truncated: boolean }> {
  const conditions: SQL[] = [];
  if (input.titles.length) {
    conditions.push(or(...input.titles.map(titleCondition))!);
  }
  if (input.partner) conditions.push(partnerCondition(db, input.partner));
  if (input.statuses.length) {
    conditions.push(inArray(projects.status, input.statuses));
  }
  const rows = await db
    .select(projectColumns)
    .from(projects)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(asc(projects.title))
    .limit(input.limit + 1);
  return {
    rows: rows.slice(0, input.limit),
    truncated: rows.length > input.limit,
  };
}

export async function getConnectorProjectsBySlug(
  db: ConnectorReader,
  slugs: string[]
): Promise<ConnectorProjectRow[]> {
  if (!slugs.length) return [];
  return db
    .select(projectColumns)
    .from(projects)
    .where(inArray(projects.slug, slugs))
    .orderBy(asc(projects.title));
}

export type ConnectorPartnerRow = {
  projectId: string;
  name: string;
  relation: "funding_partner" | "shared_mou" | "sponsorship" | "rights_holder";
  /** The partner saved as the project's main funder in its budget settings. */
  primary: boolean;
};

/** Organization names linked to each project. Never a person or a donor. */
export async function listConnectorPartners(
  db: ConnectorReader,
  projectIds: string[]
): Promise<ConnectorPartnerRow[]> {
  if (!projectIds.length) return [];
  const [defaults, promised, shared, sponsored, rights] = await Promise.all([
    db
      .select({
        projectId: projectBudgetSettings.projectId,
        name: sql<
          string | null
        >`coalesce(nullif(${partners.name}, ''), nullif(${projectBudgetSettings.partnerName}, ''))`,
      })
      .from(projectBudgetSettings)
      .leftJoin(partners, eq(partners.id, projectBudgetSettings.partnerId))
      .where(inArray(projectBudgetSettings.projectId, projectIds)),
    db
      .selectDistinct({
        projectId: mouPayments.projectId,
        name: mouPayments.partnerName,
      })
      .from(mouPayments)
      .where(
        and(
          inArray(mouPayments.projectId, projectIds),
          isNull(mouPayments.sharedMouGroupId)
        )
      ),
    db
      .select({
        projectId: sharedMouMemberships.projectId,
        name: sql<
          string | null
        >`coalesce(nullif(${sharedMouGroups.counterparty}, ''), ${sharedMouGroups.name})`,
      })
      .from(sharedMouMemberships)
      .innerJoin(
        sharedMouGroups,
        eq(sharedMouGroups.id, sharedMouMemberships.groupId)
      )
      .where(
        and(
          inArray(sharedMouMemberships.projectId, projectIds),
          eq(sharedMouMemberships.active, true)
        )
      ),
    db
      .selectDistinct({
        projectId: sponsorshipLines.projectId,
        name: sql<
          string | null
        >`coalesce(nullif(${partners.name}, ''), ${sponsorships.recipientName})`,
      })
      .from(sponsorshipLines)
      .innerJoin(
        sponsorships,
        eq(sponsorships.id, sponsorshipLines.sponsorshipId)
      )
      .leftJoin(partners, eq(partners.id, sponsorships.partnerId))
      .where(
        and(
          inArray(sponsorshipLines.projectId, projectIds),
          ne(sponsorships.status, "cancelled")
        )
      ),
    db
      .select({
        projectId: rightsItems.projectId,
        mouHolder: mouHolder.name,
        licenseHolder: licenseHolder.name,
      })
      .from(rightsItems)
      .leftJoin(mouHolder, eq(mouHolder.id, rightsItems.mouHolderId))
      .leftJoin(licenseHolder, eq(licenseHolder.id, rightsItems.licenseHolderId))
      .where(inArray(rightsItems.projectId, projectIds)),
  ]);

  const out: ConnectorPartnerRow[] = [];
  const add = (
    projectId: string,
    name: string | null,
    relation: ConnectorPartnerRow["relation"],
    primary = false
  ) => {
    const clean = name?.trim();
    if (clean) out.push({ projectId, name: clean, relation, primary });
  };
  for (const row of defaults) add(row.projectId, row.name, "funding_partner", true);
  for (const row of promised) add(row.projectId, row.name, "funding_partner");
  for (const row of shared) add(row.projectId, row.name, "shared_mou");
  for (const row of sponsored) add(row.projectId, row.name, "sponsorship");
  for (const row of rights) {
    add(row.projectId, row.mouHolder, "rights_holder");
    add(row.projectId, row.licenseHolder, "rights_holder");
  }
  return out;
}

export type ConnectorScheduleRow = {
  projectId: string;
  startDate: string | null;
  dueDate: string | null;
  proposedCompletionDate: string | null;
  agreementCompleteBy: string | null;
};

export type ConnectorStageRow = {
  projectId: string;
  phaseId: string;
  name: string;
  orderIndex: number;
  dueDate: string | null;
  totalTasks: number;
  doneTasks: number;
};

export type ConnectorTaskCountRow = {
  projectId: string;
  totalTasks: number;
  doneTasks: number;
};

export type ConnectorPrintRunRow = {
  projectId: string;
  title: string;
  kind: string;
  status: string;
  quantityTarget: number | null;
};

export type ConnectorSnapshotRow = {
  projectId: string;
  snapDate: string;
  doneTasks: number;
  totalTasks: number;
};

export async function loadConnectorStatusRows(
  db: ConnectorReader,
  projectIds: string[],
  snapshotsSince: string
): Promise<{
  schedules: ConnectorScheduleRow[];
  stages: ConnectorStageRow[];
  taskCounts: ConnectorTaskCountRow[];
  printRuns: ConnectorPrintRunRow[];
  snapshots: ConnectorSnapshotRow[];
}> {
  if (!projectIds.length) {
    return { schedules: [], stages: [], taskCounts: [], printRuns: [], snapshots: [] };
  }
  const [schedules, stages, taskCounts, runs, snapshots] = await Promise.all([
    db
      .select({
        projectId: projects.id,
        startDate: projects.startDate,
        dueDate: projects.dueDate,
        proposedCompletionDate: projects.proposedCompletionDate,
        agreementCompleteBy: rightsItems.completeByDate,
      })
      .from(projects)
      .leftJoin(rightsItems, eq(rightsItems.projectId, projects.id))
      .where(inArray(projects.id, projectIds)),
    db
      .select({
        projectId: phases.projectId,
        phaseId: phases.id,
        name: phases.name,
        orderIndex: phases.orderIndex,
        dueDate: phases.dueDate,
        totalTasks: sql<number>`count(${tasks.id})::int`,
        doneTasks: sql<number>`count(${tasks.id}) filter (where ${tasks.status} = 'done')::int`,
      })
      .from(phases)
      .leftJoin(tasks, eq(tasks.phaseId, phases.id))
      .where(inArray(phases.projectId, projectIds))
      .groupBy(phases.id)
      .orderBy(asc(phases.projectId), asc(phases.orderIndex)),
    db
      .select({
        projectId: sql<string>`${tasks.projectId}`,
        totalTasks: sql<number>`count(*)::int`,
        doneTasks: sql<number>`count(*) filter (where ${tasks.status} = 'done')::int`,
      })
      .from(tasks)
      .where(inArray(tasks.projectId, projectIds))
      .groupBy(tasks.projectId),
    db
      .select({
        projectId: printRuns.projectId,
        title: printRuns.title,
        kind: printRuns.kind,
        status: printRuns.status,
        quantityTarget: printRuns.quantityTarget,
      })
      .from(printRuns)
      .where(
        and(
          inArray(printRuns.projectId, projectIds),
          ne(printRuns.kind, "budget_estimate"),
          ne(printRuns.status, "cancelled")
        )
      )
      .orderBy(asc(printRuns.projectId), asc(printRuns.createdAt)),
    db
      .select({
        projectId: projectSnapshots.projectId,
        snapDate: projectSnapshots.snapDate,
        doneTasks: projectSnapshots.doneTasks,
        totalTasks: projectSnapshots.totalTasks,
      })
      .from(projectSnapshots)
      .where(
        and(
          inArray(projectSnapshots.projectId, projectIds),
          sql`${projectSnapshots.snapDate} >= ${snapshotsSince}`
        )
      ),
  ]);
  return { schedules, stages, taskCounts, printRuns: runs, snapshots };
}

export type ConnectorExpectedPaymentRow = {
  projectId: string;
  amount: string;
  currency: string;
  partnerName: string | null;
  fundingBasis: string | null;
  dueDate: string | null;
  publicDescription: string | null;
  paidAt: Date | null;
  printRunTitle: string | null;
};

export type ConnectorSharedMouRow = {
  projectId: string;
  groupId: string;
  name: string;
  counterparty: string | null;
  currency: string;
  agreementTotal: string;
  projectAllocation: string;
};

export type ConnectorSharedInstallmentRow = {
  groupId: string;
  amount: string;
  currency: string;
  dueDate: string | null;
  paidAt: Date | null;
};

export type ConnectorFundingReceivedRow = {
  projectId: string;
  amount: string;
  currency: string;
  receivedDate: string | null;
  printRunTitle: string | null;
};

export type ConnectorSponsorshipRow = {
  projectId: string;
  sponsorshipId: string;
  title: string;
  partnerName: string | null;
  currency: string;
  status: string;
  dueDate: string | null;
  lineTotal: string;
};

export type ConnectorSponsorshipReceivedRow = {
  projectId: string;
  sponsorshipId: string;
  received: string;
};

export type ConnectorInvoiceRow = {
  projectId: string;
  sponsorshipId: string | null;
  invoiceNumber: string;
  amount: string;
  currency: string;
  issueDate: string;
  dueDate: string | null;
  status: string;
};

/**
 * Project-linked payment rows. `includeSponsorships` follows the workspace's
 * Sponsorships module so a disabled module stays hidden here too.
 */
export async function loadConnectorPaymentRows(
  db: ConnectorReader,
  projectIds: string[],
  includeSponsorships: boolean
): Promise<{
  expected: ConnectorExpectedPaymentRow[];
  sharedMous: ConnectorSharedMouRow[];
  installments: ConnectorSharedInstallmentRow[];
  received: ConnectorFundingReceivedRow[];
  sponsorshipLines: ConnectorSponsorshipRow[];
  sponsorshipReceived: ConnectorSponsorshipReceivedRow[];
  invoices: ConnectorInvoiceRow[];
}> {
  const empty = {
    expected: [],
    sharedMous: [],
    installments: [],
    received: [],
    sponsorshipLines: [],
    sponsorshipReceived: [],
    invoices: [],
  };
  if (!projectIds.length) return empty;

  const [expected, sharedMous, received, projectInvoices] = await Promise.all([
    db
      .select({
        projectId: mouPayments.projectId,
        amount: mouPayments.amount,
        currency: mouPayments.currency,
        partnerName: mouPayments.partnerName,
        fundingBasis: sql<string | null>`${mouPayments.fundingBasis}`,
        dueDate: mouPayments.dueDate,
        publicDescription: mouPayments.publicDescription,
        paidAt: mouPayments.paidAt,
        printRunTitle: printRuns.title,
      })
      .from(mouPayments)
      .leftJoin(printRuns, eq(printRuns.id, mouPayments.printRunId))
      .where(
        and(
          inArray(mouPayments.projectId, projectIds),
          isNull(mouPayments.sharedMouGroupId)
        )
      )
      .orderBy(asc(mouPayments.dueDate), asc(mouPayments.createdAt)),
    db
      .select({
        projectId: sharedMouMemberships.projectId,
        groupId: sharedMouGroups.id,
        name: sharedMouGroups.name,
        counterparty: sharedMouGroups.counterparty,
        currency: sharedMouGroups.currency,
        agreementTotal: sharedMouGroups.agreementTotal,
        projectAllocation: sharedMouMemberships.allocationAmount,
      })
      .from(sharedMouMemberships)
      .innerJoin(
        sharedMouGroups,
        eq(sharedMouGroups.id, sharedMouMemberships.groupId)
      )
      .where(
        and(
          inArray(sharedMouMemberships.projectId, projectIds),
          eq(sharedMouMemberships.active, true)
        )
      )
      .orderBy(asc(sharedMouGroups.name)),
    db
      .select({
        projectId: fundingReceipts.projectId,
        amount: fundingReceipts.amount,
        currency: fundingReceipts.currency,
        receivedDate: fundingReceipts.receivedDate,
        printRunTitle: printRuns.title,
      })
      .from(fundingReceipts)
      .leftJoin(printRuns, eq(printRuns.id, fundingReceipts.printRunId))
      .where(inArray(fundingReceipts.projectId, projectIds))
      .orderBy(desc(fundingReceipts.receivedDate)),
    db
      .select({
        projectId: invoices.projectId,
        sponsorshipId: invoices.sponsorshipId,
        invoiceNumber: invoices.invoiceNumber,
        amount: invoices.amount,
        currency: invoices.currency,
        issueDate: invoices.issueDate,
        dueDate: invoices.dueDate,
        status: invoices.status,
      })
      .from(invoices)
      .where(
        and(
          inArray(invoices.projectId, projectIds),
          isNull(invoices.sponsorshipId),
          isNull(invoices.sharedMouGroupId),
          ne(invoices.status, "void")
        )
      )
      .orderBy(desc(invoices.issueDate)),
  ]);

  const groupIds = [...new Set(sharedMous.map((row) => row.groupId))];
  const installments = groupIds.length
    ? await db
        .select({
          groupId: sql<string>`${mouPayments.sharedMouGroupId}`,
          amount: mouPayments.amount,
          currency: mouPayments.currency,
          dueDate: mouPayments.dueDate,
          paidAt: mouPayments.paidAt,
        })
        .from(mouPayments)
        .where(inArray(mouPayments.sharedMouGroupId, groupIds))
        .orderBy(asc(mouPayments.dueDate), asc(mouPayments.createdAt))
    : [];

  if (!includeSponsorships) {
    return {
      ...empty,
      expected,
      sharedMous,
      installments,
      received,
      invoices: projectInvoices,
    };
  }

  const [lines, sponsorshipReceived] = await Promise.all([
    db
      .select({
        projectId: sponsorshipLines.projectId,
        sponsorshipId: sponsorships.id,
        title: sponsorships.title,
        partnerName: sql<
          string | null
        >`coalesce(nullif(${partners.name}, ''), ${sponsorships.recipientName})`,
        currency: sponsorships.currency,
        status: sponsorships.status,
        dueDate: sponsorships.dueDate,
        lineTotal: sql<string>`sum(${sponsorshipLines.quantity} * ${sponsorshipLines.unitPrice})::numeric(14,2)::text`,
      })
      .from(sponsorshipLines)
      .innerJoin(
        sponsorships,
        eq(sponsorships.id, sponsorshipLines.sponsorshipId)
      )
      .leftJoin(partners, eq(partners.id, sponsorships.partnerId))
      .where(
        and(
          inArray(sponsorshipLines.projectId, projectIds),
          eq(sponsorships.status, "invoiced")
        )
      )
      .groupBy(sponsorshipLines.projectId, sponsorships.id, partners.name),
    db
      .select({
        projectId: sponsorshipReceiptAllocations.projectId,
        sponsorshipId: sponsorshipReceipts.sponsorshipId,
        received: sql<string>`sum(${sponsorshipReceiptAllocations.amount})::numeric(14,2)::text`,
      })
      .from(sponsorshipReceiptAllocations)
      .innerJoin(
        sponsorshipReceipts,
        eq(sponsorshipReceipts.id, sponsorshipReceiptAllocations.receiptId)
      )
      .where(
        and(
          inArray(sponsorshipReceiptAllocations.projectId, projectIds),
          isNull(sponsorshipReceipts.reversedAt)
        )
      )
      .groupBy(
        sponsorshipReceiptAllocations.projectId,
        sponsorshipReceipts.sponsorshipId
      ),
  ]);

  return {
    expected,
    sharedMous,
    installments,
    received,
    sponsorshipLines: lines,
    sponsorshipReceived,
    invoices: projectInvoices,
  };
}
