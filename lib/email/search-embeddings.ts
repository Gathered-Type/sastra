import "server-only";

import { createHash } from "node:crypto";
import { and, desc, eq, gte, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { resolveOpenRouterApiKey } from "@/lib/ai/keys";
import { aiEmbed, WIKI_EMBEDDING_DIMENSIONS, WIKI_EMBEDDING_MODEL } from "@/lib/ai/openrouter";
import { AiBudgetExceededError, assertWorkspaceAiBudget } from "@/lib/ai/usage";
import { db } from "@/lib/db";
import {
  emailMessages,
  emailSearch,
  emailTaskSuggestions,
  emailThreadProjects,
  emailThreads,
  projects,
  taskEmailSources,
  tasks,
} from "@/lib/db/schema";
import { isCourtesyReply } from "./automatic-review";

// OpenRouter providers vary the casing of the same Qwen identifier.
// Always persist the canonical ID and still reject genuinely different models.
export const EMAIL_EMBEDDING_MODEL = WIKI_EMBEDDING_MODEL.toLowerCase();

const MAX_ATTEMPTS = 3;
const MINUTE_MS = 60_000;
const LEASE_MS = 5 * MINUTE_MS;
const PROJECT_LOOKBACK_MS = 180 * 24 * 60 * MINUTE_MS;

async function embeddingAvailable() {
  if (process.env.EMAIL_SEARCH_EMBEDDINGS_ENABLED === "false") return false;
  try {
    await assertWorkspaceAiBudget();
    return Boolean(await resolveOpenRouterApiKey());
  } catch (error) {
    if (error instanceof AiBudgetExceededError) return false;
    throw error;
  }
}

function messageEmbeddingInput(subject: string, authoredText: string) {
  const text = authoredText.trim();
  const acknowledgment = /^(?:ok(?:ay)?|ack(?:nowledged)?|sounds good)[.!\s]*$/iu;
  if (!/[\p{L}\p{N}]/u.test(text) || isCourtesyReply("Re:", text) || acknowledgment.test(text)) return null;
  const topic = subject.replace(/^(?:\s*(?:re|fw|fwd)\s*:\s*)+/iu, "").trim();
  return topic ? topic + "\n\n" + text : text;
}

async function claimEmails(limit: number, now: Date, leaseUntil: Date) {
  const hasOpenTask = sql<boolean>`(
    exists (
      select 1 from ${taskEmailSources}
      join ${tasks} on ${tasks.id} = ${taskEmailSources.taskId}
      where ${taskEmailSources.messageId} = ${emailSearch.messageId}
        and ${tasks.status} <> 'done'
    ) or exists (
      select 1 from ${emailTaskSuggestions}
      join ${tasks} on ${tasks.id} = ${emailTaskSuggestions.createdTaskId}
      where ${emailTaskSuggestions.messageId} = ${emailSearch.messageId}
        and ${tasks.status} <> 'done'
    )
  )`;
  const hasActiveProject = sql<boolean>`exists (
    select 1 from ${projects}
    where ${projects.status} = 'active' and (
      ${projects.id} = ${emailThreads.projectId} or exists (
        select 1 from ${emailThreadProjects}
        where ${emailThreadProjects.threadId} = ${emailThreads.id}
          and ${emailThreadProjects.projectId} = ${projects.id}
      )
    )
  )`;
  const recentSince = new Date(now.getTime() - PROJECT_LOOKBACK_MS);

  return db.transaction(async (tx) => {
    const rows = await tx
      .select({
        messageId: emailSearch.messageId,
        subject: emailSearch.subject,
        authoredText: emailSearch.authoredText,
        contentHash: emailSearch.contentHash,
        attempts: emailSearch.embeddingAttempts,
      })
      .from(emailSearch)
      .innerJoin(emailMessages, eq(emailMessages.id, emailSearch.messageId))
      .innerJoin(emailThreads, eq(emailThreads.id, emailMessages.threadId))
      .where(and(
        inArray(emailSearch.embeddingStatus, ["pending", "failed"]),
        eq(emailMessages.searchIndexDirty, false),
        lt(emailSearch.embeddingAttempts, MAX_ATTEMPTS),
        or(isNull(emailSearch.nextEmbeddingAttemptAt), lte(emailSearch.nextEmbeddingAttemptAt, now)),
        or(hasOpenTask, and(hasActiveProject, gte(emailMessages.sentAt, recentSince))),
      ))
      .orderBy(desc(hasOpenTask), desc(emailMessages.sentAt), emailSearch.messageId)
      .limit(limit)
      .for("update", { of: emailSearch, skipLocked: true });

    if (rows.length) {
      // The attempt counter and lease identify this claim even if another worker
      // reclaims a timed-out row. Increment before I/O to bound crash retries.
      await tx.update(emailSearch).set({
        embeddingStatus: "failed",
        embeddingAttempts: sql`${emailSearch.embeddingAttempts} + 1`,
        nextEmbeddingAttemptAt: leaseUntil,
      }).where(inArray(emailSearch.messageId, rows.map((row) => row.messageId)));
    }
    return rows;
  });
}

function validVector(vector: number[] | undefined): vector is number[] {
  return vector?.length === WIKI_EMBEDDING_DIMENSIONS &&
    vector.every(Number.isFinite) && vector.some((value) => value !== 0);
}

export async function embedPendingEmails(limit = 32): Promise<number> {
  if (!Number.isFinite(limit) || limit < 1 || !(await embeddingAvailable())) return 0;

  const now = new Date();
  const leaseUntil = new Date(now.getTime() + LEASE_MS);
  const rows = await claimEmails(Math.min(32, Math.floor(limit)), now, leaseUntil);
  if (!rows.length) return 0;

  const inputs = rows.map((row) => messageEmbeddingInput(row.subject, row.authoredText));
  const uniqueInputs = [...new Set(inputs.filter((input) => input !== null))];
  const vectors = new Map<string, number[]>();
  let paused = false;

  if (uniqueInputs.length) {
    try {
      const result = await aiEmbed(uniqueInputs, {
        strictPrivacy: true,
        retries: 0,
        timeoutMs: 25_000,
        metering: {
          scope: "workspace",
          feature: "correspondence",
          taskKey: "email_embedding",
          operation: "embed_search_messages",
        },
      });
      if (result.model.toLowerCase() === EMAIL_EMBEDDING_MODEL) {
        uniqueInputs.forEach((input, index) => {
          const vector = result.embeddings[index];
          if (validVector(vector)) vectors.set(input, vector);
        });
      }
    } catch (error) {
      paused = error instanceof AiBudgetExceededError;
    }
  }

  return db.transaction(async (tx) => {
    let embedded = 0;
    for (const [index, row] of rows.entries()) {
      const input = inputs[index];
      const embedding = input ? vectors.get(input) : undefined;
      const retryAt = paused
        ? new Date(Date.now() + LEASE_MS)
        : row.attempts + 1 < MAX_ATTEMPTS
          ? new Date(Date.now() + 5 * MINUTE_MS * 2 ** row.attempts)
          : null;
      const updated = await tx.update(emailSearch).set({
        embedding: embedding ?? null,
        embeddingModel: embedding ? EMAIL_EMBEDDING_MODEL : null,
        embeddingStatus: embedding ? "ready" : input === null ? "skipped" : paused ? "pending" : "failed",
        embeddingAttempts: input === null || paused ? row.attempts : row.attempts + 1,
        nextEmbeddingAttemptAt: input === null || embedding ? null : retryAt,
      }).where(and(
        eq(emailSearch.messageId, row.messageId),
        eq(emailSearch.contentHash, row.contentHash),
        eq(emailSearch.embeddingStatus, "failed"),
        eq(emailSearch.embeddingAttempts, row.attempts + 1),
        eq(emailSearch.nextEmbeddingAttemptAt, leaseUntil),
        sql`exists (
          select 1 from ${emailMessages}
          where ${emailMessages.id} = ${emailSearch.messageId}
            and not ${emailMessages.searchIndexDirty}
        )`,
      )).returning({ messageId: emailSearch.messageId });
      if (embedding) embedded += updated.length;
    }
    return embedded;
  });
}

// Pagination and tool follow-ups often repeat the same question. Cache only
// the vector, never mail, permissions, search results or the raw query.
const queryVectors = new Map<string, { vector: number[]; expires: number }>();

/** Call only after the correspondence caller has authorized the search. */
export async function embedEmailQuery(query: string, userId: string): Promise<number[] | null> {
  const text = query.trim().slice(0, 2_000);
  if (!text || !userId) return null;
  try {
    if (!(await embeddingAvailable())) return null;
    const key = createHash("sha256").update(JSON.stringify([userId, text])).digest("hex");
    const cached = queryVectors.get(key);
    if (cached && cached.expires > Date.now()) return cached.vector;
    const result = await aiEmbed([
      "Instruct: Given a correspondence search query, retrieve email messages that answer it.\nQuery: " + text,
    ], {
      strictPrivacy: true,
      retries: 0,
      timeoutMs: 4_000,
      metering: {
        scope: "workspace",
        feature: "correspondence",
        taskKey: "email_embedding",
        operation: "embed_search_query",
        actorUserId: userId,
      },
    });
    const vector = result.embeddings[0];
    if (result.model.toLowerCase() !== EMAIL_EMBEDDING_MODEL || !validVector(vector)) return null;
    const oldest = queryVectors.keys().next().value;
    if (queryVectors.size >= 64 && oldest) queryVectors.delete(oldest);
    queryVectors.set(key, { vector, expires: Date.now() + 2 * MINUTE_MS });
    return vector;
  } catch {
    return null;
  }
}
