import "server-only";

import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { formatInTimeZone } from "date-fns-tz";
import { revalidatePath } from "next/cache";

import { runAfterResponse } from "@/lib/after-response";
import { resolveOpenRouterApiKey } from "@/lib/ai/keys";
import { aiStructuredUsage } from "@/lib/ai/openrouter";
import { assertWorkspaceAiBudget, recordAiUsage } from "@/lib/ai/usage";
import { db } from "@/lib/db";
import {
  blockers,
  budgetItems,
  donationAllocations,
  fundingReceipts,
  mouPayments,
  projectUpdates,
  projects,
  proposalSubmissions,
  rightsItems,
  tasks,
  user,
} from "@/lib/db/schema";
import { getWorkspaceAiContext, getWorkspaceSettings } from "@/lib/workspace/queries";
import {
  normalizeProjectUpdateReviews,
  PROJECT_UPDATE_REVIEW_PROMPT_VERSION,
  PROJECT_UPDATE_REVIEW_RECEIPTS_VERSION,
  PROJECT_UPDATE_REVIEW_SCHEMA,
  projectUpdateReviewSystemPrompt,
  projectUpdateReviewUserContent,
} from "./update-review-schema";

const MAX_UPDATES_PER_RUN = 30;
const REVIEW_CONCURRENCY = 5;
const MAX_CONTEXT_TASKS = 8;
const MAX_CONTEXT_BLOCKERS = 6;
const MAX_CONTEXT_REPLIES = 5;
const latestUpdate = sql`not exists (
  select 1 from project_updates newer
  where newer.project_id = ${projectUpdates.projectId}
    and newer.parent_id is null
    and newer.created_at > ${projectUpdates.createdAt}
)`;
// Compare the row read before the model call with the row being written. The
// same guard covers status edits, funding changes, and another review finishing.
const rowVersion = sql<string>`${projectUpdates}.xmin::text`;

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Invalidate the summary in the same transaction as its funding change. */
export async function invalidateProjectUpdateReviews(tx: Transaction, projectIds: string[]) {
  if (!projectIds.length) return [];
  const rows = await tx
    .update(projectUpdates)
    .set({ aiAnalysis: null, aiAnalyzedAt: null, aiReviewedAt: null })
    .where(and(inArray(projectUpdates.projectId, projectIds), isNull(projectUpdates.parentId), latestUpdate))
    .returning({ projectId: projectUpdates.projectId });
  return [...new Set(rows.map(row => row.projectId))];
}

export function scheduleProjectUpdateReview(projectIds: string[]) {
  if (!projectIds.length) return;
  runAfterResponse("Project update review after funding change", async () => {
    if (await resolveOpenRouterApiKey()) await reviewNewProjectUpdates(projectIds);
  });
}

export type ProjectUpdateReviewRun = {
  found: number;
  analyzed: number;
  needingAttention: number;
};

const reviewedBefore = (version: number) =>
  sql`coalesce((${projectUpdates.aiAnalysis} ->> 'promptVersion')::int, 0) < ${version}`;

async function reviewUpdate(
  evidence: { updateId: string; project: { id: string } },
  workspace: unknown,
  today: string,
  operation: "funding_refresh" | "daily_review"
) {
  const result = await aiStructuredUsage(
    "project_update_review",
    [
      { role: "system", content: projectUpdateReviewSystemPrompt(workspace) },
      { role: "user", content: projectUpdateReviewUserContent([evidence], today) },
    ],
    PROJECT_UPDATE_REVIEW_SCHEMA,
    { timeoutMs: 90_000 }
  );
  await recordAiUsage({
    provider: "openrouter",
    scope: "workspace",
    taskKey: "project_update_review",
    feature: "project_updates",
    operation,
    model: result.model,
    promptTokens: result.usage.promptTokens,
    completionTokens: result.usage.completionTokens,
    costUsd: result.usage.costUsd,
    estimated: result.usage.estimated,
    projectId: evidence.project.id,
    entityType: "project_update",
    entityId: evidence.updateId,
    metadata: { cachedTokens: result.usage.cachedTokens },
  });
  return normalizeProjectUpdateReviews(result.data, new Set([evidence.updateId]));
}

/**
 * Review the latest status update after a change to its text or funding.
 * Pending reviews also run in the daily sweep if the background attempt fails.
 */
export async function reviewNewProjectUpdates(projectFilter?: string[]): Promise<ProjectUpdateReviewRun> {
  const pending = await db
    .select({
      id: projectUpdates.id,
      rowVersion,
      body: projectUpdates.body,
      createdAt: projectUpdates.createdAt,
      updatedAt: projectUpdates.updatedAt,
      authorName: user.name,
      projectId: projects.id,
      projectSlug: projects.slug,
      projectTitle: projects.title,
      projectStatus: projects.status,
      projectPriority: projects.priority,
      projectDueDate: projects.dueDate,
      projectHealth: projects.healthStatus,
    })
    .from(projectUpdates)
    .innerJoin(projects, eq(projects.id, projectUpdates.projectId))
    .leftJoin(user, eq(user.id, projectUpdates.userId))
    .where(
      and(
        isNull(projectUpdates.parentId),
        projectFilter ? inArray(projects.id, projectFilter) : undefined,
        ne(projects.status, "cancelled"),
        latestUpdate,
        or(
          isNull(projectUpdates.aiAnalyzedAt),
          lt(projectUpdates.aiAnalyzedAt, projectUpdates.updatedAt),
          and(isNull(projectUpdates.aiReviewedAt), reviewedBefore(PROJECT_UPDATE_REVIEW_PROMPT_VERSION)),
          and(
            sql`exists (
              select 1 from ${donationAllocations}
              where ${donationAllocations.projectId} = ${projectUpdates.projectId}
                and ${isNotNull(donationAllocations.fundingReceiptId)}
            )`,
            reviewedBefore(PROJECT_UPDATE_REVIEW_RECEIPTS_VERSION)
          )
        )
      )
    )
    .orderBy(asc(projectUpdates.createdAt))
    .limit(MAX_UPDATES_PER_RUN);

  if (pending.length === 0) {
    return { found: 0, analyzed: 0, needingAttention: 0 };
  }

  const projectIds = [...new Set(pending.map((row) => row.projectId))];
  const [openTasks, openBlockers, budgets, rights, proposals, payments, receipts, replies, workspace] = await Promise.all([
    db
      .select({
        projectId: tasks.projectId,
        title: tasks.title,
        status: tasks.status,
        priority: tasks.priority,
        dueDate: tasks.dueDate,
        assigneeName: user.name,
      })
      .from(tasks)
      .leftJoin(user, eq(user.id, tasks.assignedTo))
      .where(and(inArray(tasks.projectId, projectIds), ne(tasks.status, "done")))
      .orderBy(asc(tasks.dueDate)),
    db
      .select({
        projectId: blockers.projectId,
        title: blockers.title,
        severity: blockers.severity,
      })
      .from(blockers)
      .where(
        and(inArray(blockers.projectId, projectIds), eq(blockers.isResolved, false))
      ),
    db
      .select({
        projectId: budgetItems.projectId,
        printRunId: budgetItems.printRunId,
        currency: budgetItems.currency,
        needed: sql<number>`coalesce(sum(${budgetItems.amount}), 0)::float8`,
        secured: sql<number>`coalesce(sum(${budgetItems.amountSecured}), 0)::float8`,
      })
      .from(budgetItems)
      .where(inArray(budgetItems.projectId, projectIds))
      .groupBy(budgetItems.projectId, budgetItems.printRunId, budgetItems.currency),
    db
      .select({
        projectId: rightsItems.projectId,
        overallStatus: rightsItems.overallStatus,
        completeByDate: rightsItems.completeByDate,
      })
      .from(rightsItems)
      .where(inArray(rightsItems.projectId, projectIds)),
    db
      .select({
        projectId: proposalSubmissions.projectId,
        printRunId: proposalSubmissions.printRunId,
        id: proposalSubmissions.id,
        partnerName: proposalSubmissions.partnerName,
        status: proposalSubmissions.status,
        fundingPath: proposalSubmissions.fundingPath,
        agreedAmount: proposalSubmissions.agreedAmount,
        currency: proposalSubmissions.currency,
      })
      .from(proposalSubmissions)
      .where(inArray(proposalSubmissions.projectId, projectIds)),
    db
      .select({
        projectId: mouPayments.projectId,
        id: mouPayments.id,
        printRunId: mouPayments.printRunId,
        proposalId: mouPayments.proposalId,
        fundingBasis: mouPayments.fundingBasis,
        amount: mouPayments.amount,
        currency: mouPayments.currency,
        dueDate: mouPayments.dueDate,
        paidAt: mouPayments.paidAt,
        receiptId: mouPayments.receiptId,
      })
      .from(mouPayments)
      .where(inArray(mouPayments.projectId, projectIds)),
    db
      .select({
        projectId: fundingReceipts.projectId,
        printRunId: fundingReceipts.printRunId,
        id: fundingReceipts.id,
        amount: fundingReceipts.amount,
        currency: fundingReceipts.currency,
        proposalId: fundingReceipts.proposalId,
        donation: isNotNull(donationAllocations.id),
        expectedPaymentId: donationAllocations.mouPaymentId,
        invoiceLinked: isNotNull(donationAllocations.invoiceId),
        sharedAgreementLinked: isNotNull(donationAllocations.sharedMouGroupId),
      })
      .from(fundingReceipts)
      .leftJoin(donationAllocations, eq(donationAllocations.fundingReceiptId, fundingReceipts.id))
      .where(inArray(fundingReceipts.projectId, projectIds)),
    db
      .select({
        parentId: projectUpdates.parentId,
        body: projectUpdates.body,
        postedAt: projectUpdates.createdAt,
      })
      .from(projectUpdates)
      .where(inArray(projectUpdates.parentId, pending.map(row => row.id)))
      .orderBy(desc(projectUpdates.createdAt)),
    getWorkspaceAiContext(),
  ]);

  const tasksByProject = new Map<string, typeof openTasks>();
  for (const task of openTasks) {
    if (!task.projectId) continue;
    const rows = tasksByProject.get(task.projectId) ?? [];
    if (rows.length < MAX_CONTEXT_TASKS) rows.push(task);
    tasksByProject.set(task.projectId, rows);
  }
  const blockersByProject = new Map<string, typeof openBlockers>();
  for (const blocker of openBlockers) {
    const rows = blockersByProject.get(blocker.projectId) ?? [];
    if (rows.length < MAX_CONTEXT_BLOCKERS) rows.push(blocker);
    blockersByProject.set(blocker.projectId, rows);
  }
  const rightsByProject = new Map(rights.map((row) => [row.projectId, row]));
  const repliesByUpdate = Map.groupBy(replies, row => row.parentId);

  const evidence = pending.map((update) => ({
    updateId: update.id,
    update: {
      body: update.body,
      author: update.authorName ?? "Unknown teammate",
      postedAt: update.createdAt.toISOString(),
      editedAt: update.updatedAt.toISOString(),
      recentReplies: (repliesByUpdate.get(update.id) ?? []).slice(0, MAX_CONTEXT_REPLIES).reverse()
        .map(reply => ({ body: reply.body, postedAt: reply.postedAt })),
    },
    project: {
      id: update.projectId,
      title: update.projectTitle,
      status: update.projectStatus,
      priority: update.projectPriority,
      dueDate: update.projectDueDate,
      health: update.projectHealth,
      openTasks: tasksByProject.get(update.projectId) ?? [],
      openBlockers: blockersByProject.get(update.projectId) ?? [],
      budget: budgets.filter((row) => row.projectId === update.projectId),
      rights: rightsByProject.get(update.projectId) ?? null,
      fundingProposals: proposals.filter((row) => row.projectId === update.projectId),
      expectedPayments: payments.filter((row) => row.projectId === update.projectId),
      fundingReceipts: receipts.filter((row) => row.projectId === update.projectId),
    },
  }));

  await assertWorkspaceAiBudget();
  const operation = projectFilter ? "funding_refresh" : "daily_review";
  // One project per request, so facts cannot drift from one book to another.
  // A failed review stays pending and is tried again in the next sweep.
  const today = formatInTimeZone(new Date(), (await getWorkspaceSettings()).timezone, "yyyy-MM-dd");
  const queue = [...evidence];
  const normalized: ReturnType<typeof normalizeProjectUpdateReviews> = [];
  const failures: unknown[] = [];
  await Promise.all(
    Array.from({ length: REVIEW_CONCURRENCY }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        try {
          normalized.push(...(await reviewUpdate(next, workspace, today, operation)));
        } catch (error) {
          failures.push(error);
        }
      }
    })
  );
  if (failures.length === evidence.length) throw failures[0];
  if (failures.length) {
    console.error(`${failures.length} of ${evidence.length} project update reviews failed:`, failures[0]);
  }
  const analyzedAt = new Date();
  const pendingById = new Map(pending.map(row => [row.id, row]));
  const saved = await db.transaction(async (tx) => {
    const savedReviews = [];
    for (const review of normalized) {
      const update = pendingById.get(review.updateId);
      if (!update) continue;
      const [row] = await tx
        .update(projectUpdates)
        .set({
          aiAnalysis: review.analysis,
          aiAnalyzedAt: analyzedAt,
          aiReviewedAt: null,
        })
        .where(and(eq(projectUpdates.id, review.updateId), eq(rowVersion, update.rowVersion), latestUpdate))
        .returning({ id: projectUpdates.id });
      if (row) savedReviews.push({ projectSlug: update.projectSlug, analysis: review.analysis });
    }
    return savedReviews;
  });

  for (const { projectSlug } of saved) revalidatePath(`/projects/${projectSlug}`);
  if (saved.length) {
    revalidatePath("/dashboard");
    revalidatePath("/overview");
  }
  return {
    found: pending.length,
    analyzed: saved.length,
    needingAttention: saved.filter(
      (review) => review.analysis.needsManagerAttention
    ).length,
  };
}
