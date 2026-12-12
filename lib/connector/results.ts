/**
 * Pure builders for the connector's tool results, plus their output schemas.
 *
 * Every result object is assembled field by field from the narrow rows in
 * `queries.ts` — never by spreading a row — and each schema is strict, so a
 * field that is not listed here cannot reach an assistant even if a query is
 * widened later. Free text is limited to short labels the team writes for
 * partners: titles, stage names, organization names, and the partner-safe
 * payment description.
 */

import { z } from "zod";

import { forecastCompletion, type ForecastSnapshot } from "@/lib/forecast/velocity";
import type {
  ConnectorExpectedPaymentRow,
  ConnectorFundingReceivedRow,
  ConnectorInvoiceRow,
  ConnectorPartnerRow,
  ConnectorPrintRunRow,
  ConnectorProjectRow,
  ConnectorScheduleRow,
  ConnectorSharedInstallmentRow,
  ConnectorSharedMouRow,
  ConnectorSnapshotRow,
  ConnectorSponsorshipReceivedRow,
  ConnectorSponsorshipRow,
  ConnectorStageRow,
  ConnectorTaskCountRow,
} from "./queries";

export const CONNECTOR_MAX_PROJECTS = 10;
const MAX_LIST = 40;
const MAX_LABEL = 160;
const MAX_DESCRIPTION = 300;

const PROJECT_STATUSES = [
  "proposal",
  "planning",
  "active",
  "on_hold",
  "completed",
  "cancelled",
] as const;

function label(value: string | null | undefined, max = MAX_LABEL): string | null {
  const clean = value?.replace(/\s+/g, " ").trim();
  if (!clean) return null;
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function isoDate(value: Date | null | undefined): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

/** Decimal strings to integer cents, so sums never drift. */
function toCents(amount: string | null | undefined): bigint {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?/.exec((amount ?? "0").trim());
  if (!match) return BigInt(0);
  const cents =
    BigInt(match[2]) * BigInt(100) + BigInt((match[3] ?? "").padEnd(2, "0") || "0");
  return match[1] ? -cents : cents;
}

function fromCents(cents: bigint): string {
  const negative = cents < BigInt(0);
  const abs = negative ? -cents : cents;
  const whole = abs / BigInt(100);
  const fraction = (abs % BigInt(100)).toString().padStart(2, "0");
  return `${negative ? "-" : ""}${whole}.${fraction}`;
}

function money(amount: string | null | undefined): string {
  return fromCents(toCents(amount));
}

function totalsByCurrency(
  rows: Array<{ amount: string; currency: string }>
): Array<{ currency: string; amount: string }> {
  const totals = new Map<string, bigint>();
  for (const row of rows) {
    totals.set(row.currency, (totals.get(row.currency) ?? BigInt(0)) + toCents(row.amount));
  }
  return [...totals].map(([currency, cents]) => ({ currency, amount: fromCents(cents) }));
}

function byProject<T extends { projectId: string }>(rows: T[]): Map<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const row of rows) {
    const list = grouped.get(row.projectId) ?? [];
    list.push(row);
    grouped.set(row.projectId, list);
  }
  return grouped;
}

// ── find_projects ───────────────────────────────────────────────────────────

const partnerSchema = z.strictObject({
  name: z.string(),
  relation: z.enum(["funding_partner", "shared_mou", "sponsorship", "rights_holder"]),
});

const projectSummarySchema = z.strictObject({
  project: z.string().describe("Project identifier. Pass it to the other tools."),
  title: z.string(),
  translatedTitle: z.string().nullable(),
  kind: z.string().nullable(),
  status: z.enum(PROJECT_STATUSES),
  sourceLanguage: z.string().nullable(),
  targetLanguage: z.string().nullable(),
  partners: z.array(partnerSchema),
});

export const findProjectsOutput = z.strictObject({
  asOf: z.string().describe("Workspace date of this answer (YYYY-MM-DD)."),
  count: z.number().int(),
  truncated: z.boolean().describe("True when more projects matched than were returned."),
  titlesWithoutMatch: z
    .array(z.string())
    .describe("Requested titles that matched no project. Do not guess a status for these."),
  projects: z.array(projectSummarySchema),
});

export type FindProjectsResult = z.infer<typeof findProjectsOutput>;

function partnersFor(rows: ConnectorPartnerRow[]) {
  const seen = new Set<string>();
  const out: Array<z.infer<typeof partnerSchema>> = [];
  for (const row of rows) {
    const name = label(row.name);
    if (!name) continue;
    const key = `${row.relation}:${name.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name, relation: row.relation });
  }
  return out.slice(0, 12);
}

function titleMatches(requested: string, row: ConnectorProjectRow): boolean {
  const wanted = requested.trim().toLowerCase();
  if (!wanted) return false;
  return [row.title, row.targetLanguageTitle].some((candidate) => {
    const have = candidate?.trim().toLowerCase();
    return !!have && (have.includes(wanted) || wanted.includes(have));
  });
}

function summarize(row: ConnectorProjectRow, partners: ConnectorPartnerRow[]) {
  return {
    project: row.slug,
    title: label(row.title) ?? row.slug,
    translatedTitle: label(row.targetLanguageTitle),
    kind: row.kind,
    status: row.status,
    sourceLanguage: label(row.sourceLanguage, 60),
    targetLanguage: label(row.targetLanguage, 60),
    partners: partnersFor(partners),
  };
}

export function buildFindProjectsResult(input: {
  asOf: string;
  titles: string[];
  rows: ConnectorProjectRow[];
  truncated: boolean;
  partners: ConnectorPartnerRow[];
}): FindProjectsResult {
  const partners = byProject(input.partners);
  return {
    asOf: input.asOf,
    count: input.rows.length,
    truncated: input.truncated,
    titlesWithoutMatch: input.titles.filter(
      (title) => !input.rows.some((row) => titleMatches(title, row))
    ),
    projects: input.rows.map((row) => summarize(row, partners.get(row.id) ?? [])),
  };
}

// ── get_project_status ──────────────────────────────────────────────────────

const stageSchema = z.strictObject({
  name: z.string(),
  state: z.enum(["done", "in_progress", "not_started", "no_tasks"]),
  tasksDone: z.number().int(),
  tasksTotal: z.number().int(),
  dueDate: z.string().nullable(),
});

const projectStatusSchema = z.strictObject({
  project: z.string(),
  title: z.string(),
  translatedTitle: z.string().nullable(),
  kind: z.string().nullable(),
  status: z.enum(PROJECT_STATUSES),
  progress: z.strictObject({
    tasksDone: z.number().int(),
    tasksTotal: z.number().int(),
    percentDone: z.number().int().nullable(),
  }),
  currentStage: z
    .string()
    .nullable()
    .describe("First workflow stage with unfinished work, or null."),
  stages: z.array(stageSchema),
  dates: z.strictObject({
    plannedStart: z.string().nullable(),
    plannedCompletion: z.string().nullable().describe("The team's planned finish date."),
    agreementCompleteBy: z
      .string()
      .nullable()
      .describe("Completion deadline from the signed agreement, if any."),
    proposedCompletion: z
      .string()
      .nullable()
      .describe("Date proposed to a partner before an agreement was signed."),
    forecastCompletion: z
      .string()
      .nullable()
      .describe("Estimate from recent task progress. Not a commitment."),
    forecastRisk: z.enum(["on_track", "at_risk", "likely_late", "unknown"]),
  }),
  printRuns: z.array(
    z.strictObject({
      title: z.string(),
      kind: z.string(),
      status: z.string(),
      quantity: z.number().int().nullable(),
    })
  ),
  release: z.strictObject({
    recorded: z.literal(false),
    note: z.string(),
  }),
});

export const projectStatusOutput = z.strictObject({
  asOf: z.string(),
  projects: z.array(projectStatusSchema),
  notFound: z.array(z.string()).describe("Identifiers that matched no project."),
});

export type ProjectStatusResult = z.infer<typeof projectStatusOutput>;

const RELEASE_NOTE =
  "Sastra does not record a public release date or reader feedback. A completed project or print run does not prove the book was released. Ask the user for these details.";

export function buildProjectStatusResult(input: {
  asOf: string;
  requested: string[];
  rows: ConnectorProjectRow[];
  schedules: ConnectorScheduleRow[];
  stages: ConnectorStageRow[];
  taskCounts: ConnectorTaskCountRow[];
  printRuns: ConnectorPrintRunRow[];
  snapshots: ConnectorSnapshotRow[];
}): ProjectStatusResult {
  const schedules = new Map(input.schedules.map((row) => [row.projectId, row]));
  const counts = new Map(input.taskCounts.map((row) => [row.projectId, row]));
  const stages = byProject(input.stages);
  const runs = byProject(input.printRuns);
  const snapshots = byProject(input.snapshots);

  const projects = input.rows.map((row) => {
    const schedule = schedules.get(row.id);
    const count = counts.get(row.id) ?? { totalTasks: 0, doneTasks: 0 };
    const finished = row.status === "completed" || row.status === "cancelled";
    const ordered = [...(stages.get(row.id) ?? [])].sort(
      (a, b) => a.orderIndex - b.orderIndex
    );
    const current = finished
      ? undefined
      : ordered.find((stage) => stage.totalTasks > 0 && stage.doneTasks < stage.totalTasks);
    const deadline = schedule?.agreementCompleteBy ?? schedule?.dueDate ?? null;
    const history: ForecastSnapshot[] = (snapshots.get(row.id) ?? []).map((snap) => ({
      snapDate: snap.snapDate,
      doneTasks: snap.doneTasks,
      totalTasks: snap.totalTasks,
    }));
    const forecast = finished
      ? { projectedDate: null, risk: "unknown" as const }
      : forecastCompletion({
          snapshots: history,
          openTaskCount: Math.max(0, count.totalTasks - count.doneTasks),
          dueDate: deadline,
          today: input.asOf,
        });

    return {
      project: row.slug,
      title: label(row.title) ?? row.slug,
      translatedTitle: label(row.targetLanguageTitle),
      kind: row.kind,
      status: row.status,
      progress: {
        tasksDone: count.doneTasks,
        tasksTotal: count.totalTasks,
        percentDone: count.totalTasks
          ? Math.round((count.doneTasks / count.totalTasks) * 100)
          : null,
      },
      currentStage: label(current?.name),
      stages: ordered.slice(0, MAX_LIST).map((stage) => ({
        name: label(stage.name) ?? "Stage",
        state:
          stage.totalTasks === 0
            ? ("no_tasks" as const)
            : stage.doneTasks >= stage.totalTasks
              ? ("done" as const)
              : stage.doneTasks > 0 || stage.phaseId === current?.phaseId
                ? ("in_progress" as const)
                : ("not_started" as const),
        tasksDone: stage.doneTasks,
        tasksTotal: stage.totalTasks,
        dueDate: stage.dueDate,
      })),
      dates: {
        plannedStart: schedule?.startDate ?? null,
        plannedCompletion: schedule?.dueDate ?? null,
        agreementCompleteBy: schedule?.agreementCompleteBy ?? null,
        proposedCompletion: schedule?.proposedCompletionDate ?? null,
        // No tasks means there is nothing to project from.
        forecastCompletion: count.totalTasks ? forecast.projectedDate : null,
        forecastRisk: count.totalTasks ? forecast.risk : ("unknown" as const),
      },
      printRuns: (runs.get(row.id) ?? []).slice(0, MAX_LIST).map((run) => ({
        title: label(run.title) ?? "Print run",
        kind: run.kind,
        status: run.status,
        quantity: run.quantityTarget,
      })),
      release: { recorded: false as const, note: RELEASE_NOTE },
    };
  });

  const found = new Set(input.rows.map((row) => row.slug));
  return {
    asOf: input.asOf,
    projects,
    notFound: input.requested.filter((slug) => !found.has(slug)),
  };
}

// ── get_project_payments ────────────────────────────────────────────────────

const paymentStatus = z.enum(["received", "outstanding"]);
const totalSchema = z.strictObject({ currency: z.string(), amount: z.string() });

const expectedPaymentSchema = z.strictObject({
  amount: z.string(),
  currency: z.string(),
  partner: z.string().nullable(),
  basis: z.enum(["mou", "no_mou", "invoice_only"]).nullable().describe("How the partner agreed to fund this payment."),
  dueDate: z.string().nullable(),
  description: z.string().nullable(),
  status: paymentStatus,
  receivedDate: z.string().nullable(),
  forPrintRun: z.string().nullable(),
});

const sharedMouSchema = z.strictObject({
  name: z.string(),
  partner: z.string().nullable(),
  currency: z.string(),
  agreementTotal: z.string(),
  projectShare: z.string().describe("This project's share of the agreement total."),
  installments: z.array(
    z.strictObject({
      amount: z.string(),
      currency: z.string(),
      dueDate: z.string().nullable(),
      status: paymentStatus,
      receivedDate: z.string().nullable(),
    })
  ),
  note: z.string(),
});

const projectPaymentsSchema = z.strictObject({
  project: z.string(),
  title: z.string(),
  partner: z.string().nullable().describe("The project's main funding partner."),
  expectedPayments: z
    .array(expectedPaymentSchema)
    .describe("Payments a partner promised for this project."),
  outstandingExpected: z
    .array(totalSchema)
    .describe("Sum of expected payments not yet received, per currency."),
  sharedMous: z
    .array(sharedMouSchema)
    .describe("Agreements that fund several projects together."),
  fundingReceived: z.array(
    z.strictObject({
      amount: z.string(),
      currency: z.string(),
      receivedDate: z.string().nullable(),
      forPrintRun: z.string().nullable(),
    })
  ),
  fundingReceivedTotal: z.array(totalSchema),
  sponsorships: z.array(
    z.strictObject({
      title: z.string(),
      partner: z.string().nullable(),
      currency: z.string(),
      dueDate: z.string().nullable(),
      invoicedForProject: z.string(),
      receivedForProject: z.string(),
      outstandingForProject: z.string(),
    })
  ),
  invoices: z.array(
    z.strictObject({
      invoiceNumber: z.string(),
      amount: z.string(),
      currency: z.string(),
      issueDate: z.string(),
      dueDate: z.string().nullable(),
      status: z.string(),
    })
  ),
});

export const projectPaymentsOutput = z.strictObject({
  asOf: z.string(),
  projects: z.array(projectPaymentsSchema),
  notFound: z.array(z.string()),
  notes: z.array(z.string()),
});

export type ProjectPaymentsResult = z.infer<typeof projectPaymentsOutput>;

const SHARED_MOU_NOTE =
  "Installments belong to the whole agreement, which covers several projects. They are not amounts for this project alone.";

const PAYMENT_NOTES = [
  "Amounts are the workspace's own records. Confirm them before sending a reply to a partner.",
  "Funding received lists amounts and dates only. It does not say who paid.",
];

function basis(value: string | null): "mou" | "no_mou" | "invoice_only" | null {
  return value === "mou" || value === "no_mou" || value === "invoice_only" ? value : null;
}

export function buildProjectPaymentsResult(input: {
  asOf: string;
  requested: string[];
  rows: ConnectorProjectRow[];
  partners: ConnectorPartnerRow[];
  expected: ConnectorExpectedPaymentRow[];
  sharedMous: ConnectorSharedMouRow[];
  installments: ConnectorSharedInstallmentRow[];
  received: ConnectorFundingReceivedRow[];
  sponsorshipLines: ConnectorSponsorshipRow[];
  sponsorshipReceived: ConnectorSponsorshipReceivedRow[];
  invoices: ConnectorInvoiceRow[];
}): ProjectPaymentsResult {
  const partners = byProject(input.partners);
  const expected = byProject(input.expected);
  const sharedMous = byProject(input.sharedMous);
  const received = byProject(input.received);
  const sponsorshipLines = byProject(input.sponsorshipLines);
  const invoices = byProject(input.invoices);

  const projects = input.rows.map((row) => {
    const mainPartner =
      label(
        (partners.get(row.id) ?? []).find(
          (partner) => partner.relation === "funding_partner" && partner.primary
        )?.name
      ) ?? null;
    const promised = (expected.get(row.id) ?? []).slice(0, MAX_LIST);
    const funding = (received.get(row.id) ?? []).slice(0, MAX_LIST);

    return {
      project: row.slug,
      title: label(row.title) ?? row.slug,
      partner: mainPartner,
      expectedPayments: promised.map((payment) => ({
        amount: money(payment.amount),
        currency: payment.currency,
        partner: label(payment.partnerName) ?? mainPartner,
        basis: basis(payment.fundingBasis),
        dueDate: payment.dueDate,
        description: label(payment.publicDescription, MAX_DESCRIPTION),
        status: payment.paidAt ? ("received" as const) : ("outstanding" as const),
        receivedDate: isoDate(payment.paidAt),
        forPrintRun: label(payment.printRunTitle),
      })),
      outstandingExpected: totalsByCurrency(
        promised.filter((payment) => !payment.paidAt)
      ),
      sharedMous: (sharedMous.get(row.id) ?? []).slice(0, MAX_LIST).map((group) => ({
        name: label(group.name) ?? "Shared MoU",
        partner: label(group.counterparty),
        currency: group.currency,
        agreementTotal: money(group.agreementTotal),
        projectShare: money(group.projectAllocation),
        installments: input.installments
          .filter((installment) => installment.groupId === group.groupId)
          .slice(0, MAX_LIST)
          .map((installment) => ({
            amount: money(installment.amount),
            currency: installment.currency,
            dueDate: installment.dueDate,
            status: installment.paidAt ? ("received" as const) : ("outstanding" as const),
            receivedDate: isoDate(installment.paidAt),
          })),
        note: SHARED_MOU_NOTE,
      })),
      fundingReceived: funding.map((receipt) => ({
        amount: money(receipt.amount),
        currency: receipt.currency,
        receivedDate: receipt.receivedDate,
        forPrintRun: label(receipt.printRunTitle),
      })),
      fundingReceivedTotal: totalsByCurrency(received.get(row.id) ?? []),
      sponsorships: (sponsorshipLines.get(row.id) ?? []).slice(0, MAX_LIST).map((line) => {
        const paid =
          input.sponsorshipReceived.find(
            (entry) =>
              entry.projectId === row.id && entry.sponsorshipId === line.sponsorshipId
          )?.received ?? "0";
        const outstanding = toCents(line.lineTotal) - toCents(paid);
        return {
          title: label(line.title) ?? "Sponsorship",
          partner: label(line.partnerName),
          currency: line.currency,
          dueDate: line.dueDate,
          invoicedForProject: money(line.lineTotal),
          receivedForProject: money(paid),
          outstandingForProject: fromCents(
            outstanding > BigInt(0) ? outstanding : BigInt(0)
          ),
        };
      }),
      invoices: (invoices.get(row.id) ?? []).slice(0, MAX_LIST).map((invoice) => ({
        invoiceNumber: invoice.invoiceNumber,
        amount: money(invoice.amount),
        currency: invoice.currency,
        issueDate: invoice.issueDate,
        dueDate: invoice.dueDate,
        status: invoice.status,
      })),
    };
  });

  const found = new Set(input.rows.map((row) => row.slug));
  return {
    asOf: input.asOf,
    projects,
    notFound: input.requested.filter((slug) => !found.has(slug)),
    notes: PAYMENT_NOTES,
  };
}
