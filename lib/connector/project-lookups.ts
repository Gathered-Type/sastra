import "server-only";
import { z } from "zod";
import {
  findConnectorProjects,
  getConnectorProjectsBySlug,
  listConnectorPartners,
  loadConnectorPaymentRows,
  loadConnectorStatusRows,
} from "./queries";
import { connectorRead } from "./read-db";
import {
  CONNECTOR_MAX_PROJECTS,
  buildFindProjectsResult,
  buildProjectPaymentsResult,
  buildProjectStatusResult,
  findProjectsOutput,
  projectPaymentsOutput,
  projectStatusOutput,
} from "./results";

const projectIdentifiers = z
  .array(z.string().trim().min(1).max(200))
  .min(1)
  .max(CONNECTOR_MAX_PROJECTS)
  .describe("Project identifiers returned by find_projects.");

function todayIn(timezone: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date());
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

/** Forecasts read the same history window the project pages use. */
function snapshotsSince(today: string): string {
  return new Date(Date.parse(`${today}T00:00:00Z`) - 35 * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

function uniqueSlugs(input: string[]): string[] {
  return [...new Set(input.map((slug) => slug.trim().toLowerCase()).filter(Boolean))];
}

type Context = { timezone: string; sponsorshipsEnabled: boolean };

function lookup<T extends z.ZodObject, U extends z.ZodObject>(
  config: { title: string; description: string; inputSchema: T; outputSchema: U },
  run: (args: z.infer<T>, context: Context) => Promise<{ count: number; data: z.infer<U> }>,
) {
  return { ...config, run: (args: unknown, context: Context) => run(config.inputSchema.parse(args), context) };
}

export const projectLookups = {
  find_projects: lookup(
    {
      title: "Find projects",
      description:
        "Find publishing projects by book title, by partner name, or both. Returns each project's identifier, title, status, and linked partner organizations. Use this first.",
      inputSchema: z.object({
        titles: z
          .array(z.string().trim().min(2).max(300))
          .max(20)
          .optional()
          .describe(
            "Book or project titles, as written in the email. An author in brackets is fine."
          ),
        partner: z
          .string()
          .trim()
          .min(2)
          .max(200)
          .optional()
          .describe("Partner, publisher, or rights holder name, to list their projects."),
        statuses: z
          .array(
            z.enum(["proposal", "planning", "active", "on_hold", "completed", "cancelled"])
          )
          .max(6)
          .optional(),
        limit: z.number().int().min(1).max(25).optional(),
      }),
      outputSchema: findProjectsOutput,
    },
    async (args, context) => {
      const titles = args.titles ?? [];
      const { rows, truncated, partners } = await connectorRead(async (db) => {
        const found = await findConnectorProjects(db, {
          titles,
          partner: args.partner ?? null,
          statuses: args.statuses ?? [],
          limit: args.limit ?? 15,
        });
        return {
          ...found,
          partners: await listConnectorPartners(db, found.rows.map((row) => row.id)),
        };
      });
      const count = rows.length;
      return { count, data: buildFindProjectsResult({
        asOf: todayIn(context.timezone), titles, rows, truncated, partners,
      }) };
    }
  ),
  get_project_status: lookup(
    {
      title: "Get project status",
      description:
        "Progress for up to 10 projects: status, current workflow stage, stage-by-stage task counts, planned and agreed completion dates, a forecast, and print runs. It has no release date or reader feedback.",
      inputSchema: z.object({ projects: projectIdentifiers }),
      outputSchema: projectStatusOutput,
    },
    async (args, context) => {
      const requested = uniqueSlugs(args.projects);
      const asOf = todayIn(context.timezone);
      const { rows, detail } = await connectorRead(async (db) => {
        const found = await getConnectorProjectsBySlug(db, requested);
        return {
          rows: found,
          detail: await loadConnectorStatusRows(
            db,
            found.map((row) => row.id),
            snapshotsSince(asOf)
          ),
        };
      });
      const count = rows.length;
      return { count, data: buildProjectStatusResult({ asOf, requested, rows, ...detail }) };
    }
  ),
  get_project_payments: lookup(
    {
      title: "Get project payments",
      description:
        "Payments linked to up to 10 projects: what partners promised (expected payments), what is still outstanding, funding received, shared MoU installments, sponsorships, and invoices, with amounts. It does not include donor records.",
      inputSchema: z.object({ projects: projectIdentifiers }),
      outputSchema: projectPaymentsOutput,
    },
    async (args, context) => {
      const requested = uniqueSlugs(args.projects);
      const { rows, partners, payments } = await connectorRead(async (db) => {
        const found = await getConnectorProjectsBySlug(db, requested);
        const ids = found.map((row) => row.id);
        return {
          rows: found,
          partners: await listConnectorPartners(db, ids),
          payments: await loadConnectorPaymentRows(db, ids, context.sponsorshipsEnabled),
        };
      });
      const count = rows.length;
      return { count, data: buildProjectPaymentsResult({
        asOf: todayIn(context.timezone), requested, rows, partners, ...payments,
      }) };
    }
  ),
} as const;
