import "server-only";

import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { fromZonedTime } from "date-fns-tz";

import { isCourtesyReply } from "./automatic-review";
import { AiBudgetExceededError } from "@/lib/ai/usage";
import { aiStructured } from "@/lib/ai/openrouter";
import { jevJudge } from "@/lib/ai/typesafe";
import { db } from "@/lib/db";
import {
  emailFollowUps,
  emailMessages,
  emailProjectUpdateSuggestions,
  emailReplyItems,
  emailThreadProjects,
  emailThreads,
  notifications,
  partnerContacts,
  printContacts,
  projects,
  proposalSubmissions,
  rightsContacts,
  user,
} from "@/lib/db/schema";
import { notify } from "@/lib/notifications";
import { logger } from "@/lib/logger";
import { getWorkspaceSettings } from "@/lib/workspace/queries";
import { segmentEmailBody } from "./body-segments";
import { copiesLabel } from "@/lib/proposals/print-choice";
import { loadProposalPrintChoices } from "@/lib/proposals/print-choice-source";
import { addBusinessDaysInTimeZone } from "./follow-up-policy";
import { resolveFollowUpForThread } from "./follow-ups";
import {
  addressedOutsideTeam,
  analyzeAddressees,
  askCheckQuestions,
  askIsForTeam,
  buildAskCheckState,
  buildInboundAskState,
  buildInboundUserContent,
  buildOutboundCommitmentState,
  buildOutboundUserContent,
  canOwnReplyItems,
  firstName,
  inboundAskQuestions,
  nameFromAddress,
  inboundQualifiesForReplyTracking,
  INBOUND_SCHEMA,
  INBOUND_SYSTEM_PROMPT,
  isInternalAddress,
  looksAutomatedSender,
  buildProposalChoiceContent,
  PROPOSAL_CHOICE_SCHEMA,
  PROPOSAL_CHOICE_SYSTEM_PROMPT,
  qualifyProposalChoice,
  outboundCommitmentQuestions,
  OUTBOUND_SCHEMA,
  OUTBOUND_SYSTEM_PROMPT,
  ownerPerspectiveSummary,
  qualifyInboundResult,
  qualifyOutboundResult,
  REPLY_REVIEW_MAX_ATTEMPTS,
  REPLY_TRACKING_LOOKBACK_DAYS,
  resolveInboundOwner,
  shouldSkipInboundExtraction,
  shouldSkipOutboundReview,
  isPrinterAddress,
  type AddresseeView,
  type PrinterContactRef,
  type ContextMessage,
  type ReplyItemKind,
  type ReplyOwnerReason,
  type ReplyTeammate,
} from "./reply-tracking-policy";

const TASK_KEY = "email_reply_tracking";
const DUE_TYPE = "email_reply_due";
const HANDOFF_TYPE = "email_reply_handoff";
const PROPOSAL_UPDATE_TYPE = "possible_project_update";

/**
 * A message read long after it arrived (the first run after this feature
 * ships, or after an outage) still creates items, but does not interrupt
 * anyone. The morning check-in and My Work show them instead.
 */
const QUIET_AFTER_MS = 36 * 60 * 60 * 1000;

// ── serialization ────────────────────────────────────────────────────────────

let queueTail: Promise<unknown> = Promise.resolve();

/**
 * Messages are read one at a time, oldest first, so a teammate's reply is
 * never reconciled before the question it answers has been recorded. One
 * server process runs the mailbox sync and the scheduler, so an in-process
 * queue is enough; the per-message claim still protects against a second
 * process.
 */
function serialized<T>(work: () => Promise<T>): Promise<T> {
  const run = queueTail.then(work, work);
  queueTail = run.catch(() => undefined);
  return run;
}

// ── loading ──────────────────────────────────────────────────────────────────

type ClaimedMessage = {
  id: string;
  threadId: string;
  direction: "inbound" | "outbound";
  fromAddr: string | null;
  toAddrs: string[] | null;
  ccAddrs: string[] | null;
  subject: string | null;
  bodyText: string | null;
  bodyHtml: string | null;
  attributedUserId: string | null;
  forwardedByUserId: string | null;
  sentAt: Date | null;
  createdAt: Date;
};

async function claimMessage(messageId: string): Promise<ClaimedMessage | null> {
  const [row] = await db
    .update(emailMessages)
    .set({
      replyReviewedAt: new Date(),
      replyReviewAttempts: sql`${emailMessages.replyReviewAttempts} + 1`,
    })
    .where(
      and(
        eq(emailMessages.id, messageId),
        isNull(emailMessages.replyReviewedAt),
        lt(emailMessages.replyReviewAttempts, REPLY_REVIEW_MAX_ATTEMPTS)
      )
    )
    .returning({
      id: emailMessages.id,
      threadId: emailMessages.threadId,
      direction: emailMessages.direction,
      fromAddr: emailMessages.fromAddr,
      toAddrs: emailMessages.toAddrs,
      ccAddrs: emailMessages.ccAddrs,
      subject: emailMessages.subject,
      bodyText: emailMessages.bodyText,
      bodyHtml: emailMessages.bodyHtml,
      attributedUserId: emailMessages.attributedUserId,
      forwardedByUserId: emailMessages.forwardedByUserId,
      sentAt: emailMessages.sentAt,
      createdAt: emailMessages.createdAt,
    });
  return row ?? null;
}

async function releaseClaim(messageId: string, paused: boolean) {
  await db
    .update(emailMessages)
    .set({
      replyReviewedAt: null,
      // A paused workspace should still be able to catch up after a top-up.
      ...(paused ? { replyReviewAttempts: sql`greatest(0, ${emailMessages.replyReviewAttempts} - 1)` } : {}),
    })
    .where(eq(emailMessages.id, messageId));
}

function newestText(message: Pick<ClaimedMessage, "subject" | "bodyText" | "bodyHtml">) {
  return segmentEmailBody({
    subject: message.subject,
    text: message.bodyText,
    html: message.bodyHtml,
  }).visibleText.slice(0, 4_000);
}

async function loadTeammates(): Promise<ReplyTeammate[]> {
  return db
    .select({ id: user.id, name: user.name, email: user.email, role: user.role })
    .from(user)
    .where(and(eq(user.isActive, true), eq(user.isBot, false)))
    .then((rows) => rows.map((row) => ({ ...row, role: String(row.role) })));
}

async function loadPrinterContacts(): Promise<PrinterContactRef[]> {
  return db
    .select({ email: printContacts.email, domain: printContacts.domain })
    .from(printContacts)
    .where(eq(printContacts.isActive, true));
}

function lower(address: string | null | undefined) {
  return (address ?? "").trim().toLocaleLowerCase();
}

function organizationNames(settings: Awaited<ReturnType<typeof getWorkspaceSettings>>) {
  return [settings.orgName, ...settings.orgAliases]
    .filter((value): value is string => !!value?.trim())
    .map((value) => value.trim());
}

async function earlierThreadMessages(message: ClaimedMessage, limit = 3) {
  const sentAt = message.sentAt ?? message.createdAt;
  const rows = await db
    .select({
      id: emailMessages.id,
      direction: emailMessages.direction,
      fromAddr: emailMessages.fromAddr,
      subject: emailMessages.subject,
      bodyText: emailMessages.bodyText,
      bodyHtml: emailMessages.bodyHtml,
      attributedUserId: emailMessages.attributedUserId,
      sentAt: emailMessages.sentAt,
    })
    .from(emailMessages)
    .where(
      and(
        eq(emailMessages.threadId, message.threadId),
        ne(emailMessages.id, message.id),
        lte(emailMessages.sentAt, sentAt)
      )
    )
    .orderBy(desc(emailMessages.sentAt))
    .limit(20);
  const context: ContextMessage[] = rows
    .slice(0, limit)
    .reverse()
    .map((row) => ({
      direction: row.direction,
      from: row.fromAddr,
      sentAt: row.sentAt?.toISOString() ?? null,
      newestText: newestText(row),
    }));
  const previousSenderId =
    rows.find((row) => row.direction === "outbound" && row.attributedUserId)
      ?.attributedUserId ?? null;
  return { context, previousSenderId, hasTeammateMessage: !!previousSenderId };
}

function dueAfter(
  from: Date,
  settings: Awaited<ReturnType<typeof getWorkspaceSettings>>
) {
  return addBusinessDaysInTimeZone({
    from,
    businessDays: settings.replyReminderBusinessDays,
    workDays: settings.workDays,
    timeZone: settings.timezone,
  });
}

/** A stated calendar date becomes a reminder at the start of that work day. */
function dueOnDate(
  date: string,
  settings: Awaited<ReturnType<typeof getWorkspaceSettings>>
) {
  const minutes = settings.workHoursStart;
  const time = `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}:00`;
  return fromZonedTime(`${date}T${time}`, settings.timezone || "UTC");
}

async function clearItemNotifications(itemIds: string[]) {
  if (!itemIds.length) return;
  await db
    .update(notifications)
    .set({ readAt: new Date() })
    .where(
      and(
        inArray(notifications.type, [DUE_TYPE, HANDOFF_TYPE]),
        isNull(notifications.readAt),
        inArray(sql<string>`${notifications.data} ->> 'replyItemId'`, itemIds)
      )
    );
}

// ── inbound: what did the outside person ask? ────────────────────────────────

async function reviewInbound(message: ClaimedMessage, now: Date) {
  const text = newestText(message);
  if (!text.trim() || message.forwardedByUserId || isCourtesyReply(message.subject, text)) return;
  const [settings, teammates, links, [thread]] = await Promise.all([
    getWorkspaceSettings(),
    loadTeammates(),
    db
      .select({ projectId: projects.id, title: projects.title })
      .from(emailThreadProjects)
      .innerJoin(projects, eq(projects.id, emailThreadProjects.projectId))
      .where(eq(emailThreadProjects.threadId, message.threadId)),
    db
      .select({
        ownerUserId: emailThreads.ownerUserId,
        assigneeId: emailThreads.assigneeId,
      })
      .from(emailThreads)
      .where(eq(emailThreads.id, message.threadId))
      .limit(1),
  ]);
  if (!thread) return;
  if (looksAutomatedSender(message.fromAddr)) return;
  if (isInternalAddress(message.fromAddr, settings.internalEmailDomains)) return;
  if (teammates.some((member) => lower(member.email) === lower(message.fromAddr))) return;
  // Printer email is tracked on the Print page: quotes, payments, proofs.
  if (isPrinterAddress(message.fromAddr, await loadPrinterContacts())) return;

  const earlier = await earlierThreadMessages(message);
  const recipients = [...(message.toAddrs ?? []), ...(message.ccAddrs ?? [])];
  if (
    !inboundQualifiesForReplyTracking({
      projectLinked: links.length > 0,
      recipients,
      teammates,
      threadHasTeammateMessage: earlier.hasTeammateMessage,
    })
  ) {
    return;
  }

  const orgNames = organizationNames(settings);
  const view = analyzeAddressees({
    to: message.toAddrs ?? [],
    cc: message.ccAddrs ?? [],
    newestText: text,
    teammates,
    internalDomains: settings.internalEmailDomains,
    organizationNames: orgNames,
  });
  if (addressedOutsideTeam(view)) return;
  const prescreen = await jevJudge({
    state: buildInboundAskState({
      organizationNames: orgNames,
      from: message.fromAddr,
      subject: message.subject,
      newestText: text,
    }),
    questions: inboundAskQuestions(),
    metering: {
      scope: "workspace",
      feature: "correspondence",
      operation: "prescreen_reply_items",
      taskKey: TASK_KEY,
      entityType: "email_message",
      entityId: message.id,
    },
    decide: (result) =>
      shouldSkipInboundExtraction(result.answers) ? "skip" : "escalate",
  });
  if (shouldSkipInboundExtraction(prescreen?.answers)) return;

  const [openItems, [proposal]] = await Promise.all([
    db
      .select({
        id: emailReplyItems.id,
        kind: emailReplyItems.kind,
        summary: emailReplyItems.summary,
        evidence: emailReplyItems.evidence,
        canWait: emailReplyItems.canWait,
        dueAt: emailReplyItems.dueAt,
      })
      .from(emailReplyItems)
      .where(
        and(
          eq(emailReplyItems.threadId, message.threadId),
          eq(emailReplyItems.status, "open")
        )
      ),
    db
      .select({
        id: proposalSubmissions.id,
        projectId: proposalSubmissions.projectId,
        partnerName: proposalSubmissions.partnerName,
        recipientName: proposalSubmissions.recipientName,
        sentByUserId: proposalSubmissions.sentByUserId,
        sentAt: proposalSubmissions.sentAt,
      })
      .from(proposalSubmissions)
      .where(
        and(
          eq(proposalSubmissions.emailThreadId, message.threadId),
          eq(proposalSubmissions.status, "sent")
        )
      )
      .orderBy(desc(proposalSubmissions.sentAt))
      .limit(1),
  ]);

  const raw = await aiStructured(
    TASK_KEY,
    [
      { role: "system", content: INBOUND_SYSTEM_PROMPT },
      {
        role: "user",
        content: buildInboundUserContent({
          organizationNames: orgNames,
          teammates,
          subject: message.subject,
          projectTitles: links.map((link) => link.title),
          openProposal: proposal
            ? {
                partner: proposal.partnerName ?? proposal.recipientName,
                sentAt: proposal.sentAt.toISOString().slice(0, 10),
              }
            : null,
          earlierMessages: earlier.context,
          openItems: openItems.map((item) => ({ ...item, ownerName: null })),
          message: {
            from: message.fromAddr,
            recipients: view.recipients,
            greeting: {
              teammates: view.greetedTeammates.map((member) => member.name),
              others: view.greetedOthers,
            },
            sentAt: message.sentAt?.toISOString() ?? null,
            newestText: text,
          },
        }),
      },
    ],
    { name: "email_reply_items", schema: INBOUND_SCHEMA },
    {
      metering: {
        scope: "workspace",
        feature: "correspondence",
        operation: "find_reply_items",
        taskKey: TASK_KEY,
        projectId: links[0]?.projectId ?? null,
        entityType: "email_message",
        entityId: message.id,
      },
      timeoutMs: 45_000,
    }
  );
  const qualified = qualifyInboundResult(raw, {
    newestText: text,
    teammates,
    openItemIds: openItems.map((item) => item.id),
  });
  const checks = await Promise.all(
    qualified.items.map((candidate) =>
      checkAskIsForTeam({
        messageId: message.id,
        organizationNames: orgNames,
        teammates,
        from: message.fromAddr,
        recipients: view.recipients,
        newestText: text,
        summary: candidate.summary,
        evidence: candidate.evidence,
      })
    )
  );
  const result = { ...qualified, items: qualified.items.filter((_, index) => checks[index]) };

  const askedAt = message.sentAt ?? message.createdAt;
  const quiet = now.getTime() - askedAt.getTime() > QUIET_AFTER_MS;
  const nameById = new Map(teammates.map((member) => [member.id, member.name]));

  for (const candidate of result.items) {
    if (candidate.duplicateOfOpenItemId) {
      // Asking again makes it due now and earns one more reminder.
      const existing = openItems.find((item) => item.id === candidate.duplicateOfOpenItemId);
      await db
        .update(emailReplyItems)
        .set({
          lastAskedAt: askedAt,
          dueAt: existing?.canWait ? existing.dueAt : askedAt,
          snoozedUntil: null,
          notifiedAt: quiet ? now : null,
          updatedAt: now,
        })
        .where(
          and(
            eq(emailReplyItems.id, candidate.duplicateOfOpenItemId),
            eq(emailReplyItems.status, "open")
          )
        );
      continue;
    }
    const owner = resolveInboundOwner({
      addressedTo: candidate.addressedTo,
      teammates,
      assigneeId: thread.assigneeId,
      previousSenderId: earlier.previousSenderId,
      threadOwnerId: thread.ownerUserId,
    });
    const dueAt = candidate.canWait ? null : dueAfter(askedAt, settings);
    await db
      .insert(emailReplyItems)
      .values({
        threadId: message.threadId,
        sourceMessageId: message.id,
        kind: candidate.kind,
        summary: ownerPerspectiveSummary(
          candidate.summary,
          owner ? nameById.get(owner.userId) : null
        ),
        evidence: candidate.evidence,
        counterpartyEmail: lower(message.fromAddr) || null,
        ownerUserId: owner?.userId ?? null,
        ownerReason: owner?.reason ?? null,
        canWait: candidate.canWait,
        confidence: candidate.confidence,
        candidateKey: candidate.candidateKey,
        lastAskedAt: askedAt,
        dueAt,
        notifiedAt: quiet && dueAt && dueAt <= now ? now : null,
        addresseeCheckedAt: now,
      })
      .onConflictDoNothing({
        target: [emailReplyItems.sourceMessageId, emailReplyItems.candidateKey],
      });
  }

  if (proposal && result.proposalResponse) {
    await suggestProposalReplyUpdate({
      threadId: message.threadId,
      messageId: message.id,
      projectId: proposal.projectId,
      body: result.proposalResponse,
      notifyUserId: quiet ? null : proposal.sentByUserId,
      teammates,
    });
  }
}

/**
 * A partner's answer to a funding proposal belongs in the project's status
 * feed, but only after a manager reads it: the suggestion is review-first,
 * like other email-based project updates.
 */
async function suggestProposalReplyUpdate(input: {
  threadId: string;
  messageId: string;
  projectId: string;
  body: string;
  notifyUserId: string | null;
  teammates: ReplyTeammate[];
}) {
  const [created] = await db
    .insert(emailProjectUpdateSuggestions)
    .values({
      threadId: input.threadId,
      messageId: input.messageId,
      projectId: input.projectId,
      suggestedBody: input.body,
      reason: "The partner replied to the funding proposal.",
    })
    .onConflictDoNothing()
    .returning({ id: emailProjectUpdateSuggestions.id });
  if (!created || !input.notifyUserId) return;
  const recipient = input.teammates.find(
    (member) => member.id === input.notifyUserId && canOwnReplyItems(member.role)
  );
  if (!recipient) return;
  const [project] = await db
    .select({ title: projects.title })
    .from(projects)
    .where(eq(projects.id, input.projectId))
    .limit(1);
  await notify({
    userId: recipient.id,
    type: PROPOSAL_UPDATE_TYPE,
    title: "Partner replied to your proposal",
    body: input.body,
    project: project?.title,
    link: `/correspondence/${input.threadId}`,
    data: { threadId: input.threadId, suggestionId: created.id },
    email: false,
  });
}

// ── outbound: what did a teammate's reply settle? ────────────────────────────

async function reviewOutbound(message: ClaimedMessage, now: Date) {
  const text = newestText(message);
  if (!text.trim() || message.forwardedByUserId) return;
  const [settings, teammates] = await Promise.all([getWorkspaceSettings(), loadTeammates()]);
  const sender = teammates.find((member) => member.id === message.attributedUserId) ?? null;
  const teamEmails = new Set(teammates.map((member) => lower(member.email)));
  const externalRecipients = [...(message.toAddrs ?? []), ...(message.ccAddrs ?? [])]
    .map(lower)
    .filter(
      (address) =>
        address &&
        !teamEmails.has(address) &&
        !isInternalAddress(address, settings.internalEmailDomains)
    );
  const sentAt = message.sentAt ?? message.createdAt;

  // Asks on this thread, plus asks from the same outside people on other
  // threads: an answer often goes out as a fresh email.
  const openItems = await db
    .select({
      id: emailReplyItems.id,
      threadId: emailReplyItems.threadId,
      kind: emailReplyItems.kind,
      summary: emailReplyItems.summary,
      evidence: emailReplyItems.evidence,
      ownerUserId: emailReplyItems.ownerUserId,
      canWait: emailReplyItems.canWait,
      ownerName: user.name,
    })
    .from(emailReplyItems)
    .leftJoin(user, eq(user.id, emailReplyItems.ownerUserId))
    .where(
      and(
        eq(emailReplyItems.status, "open"),
        lte(emailReplyItems.lastAskedAt, sentAt),
        externalRecipients.length
          ? or(
              eq(emailReplyItems.threadId, message.threadId),
              inArray(emailReplyItems.counterpartyEmail, externalRecipients)
            )
          : eq(emailReplyItems.threadId, message.threadId)
      )
    )
    .orderBy(asc(emailReplyItems.lastAskedAt))
    .limit(20);

  if (!openItems.length) {
    const prescreen = await jevJudge({
      state: buildOutboundCommitmentState({
        senderName: sender?.name ?? "a teammate",
        teammateNames: teammates.map((member) => member.name),
        subject: message.subject,
        newestText: text,
      }),
      questions: outboundCommitmentQuestions(),
      metering: {
        scope: "workspace",
        feature: "correspondence",
        operation: "prescreen_reply_handoff",
        taskKey: TASK_KEY,
        entityType: "email_message",
        entityId: message.id,
      },
      decide: (result) =>
        shouldSkipOutboundReview(result.answers) ? "skip" : "escalate",
    });
    // A missing judgment (no Jev key, or Jev failed) runs the model as usual.
    if (shouldSkipOutboundReview(prescreen?.answers)) return;
  }

  const raw = await aiStructured(
    TASK_KEY,
    [
      { role: "system", content: OUTBOUND_SYSTEM_PROMPT },
      {
        role: "user",
        content: buildOutboundUserContent({
          teammates,
          sender: {
            name: sender?.name ?? "a teammate",
            email: sender?.email ?? message.fromAddr ?? "",
          },
          subject: message.subject,
          openItems: openItems.map((item) => ({
            id: item.id,
            kind: item.kind,
            summary: item.summary,
            evidence: item.evidence,
            ownerName: item.ownerName,
          })),
          message: {
            to: message.toAddrs ?? [],
            cc: message.ccAddrs ?? [],
            sentAt: sentAt.toISOString(),
            newestText: text,
          },
        }),
      },
    ],
    { name: "email_reply_reconcile", schema: OUTBOUND_SCHEMA },
    {
      metering: {
        scope: "workspace",
        feature: "correspondence",
        operation: "settle_reply_items",
        taskKey: TASK_KEY,
        entityType: "email_message",
        entityId: message.id,
      },
      timeoutMs: 45_000,
    }
  );
  const result = qualifyOutboundResult(raw, {
    newestText: text,
    teammates,
    openItemIds: openItems.map((item) => item.id),
    sender,
  });
  const quiet = now.getTime() - sentAt.getTime() > QUIET_AFTER_MS;

  const answered = result.resolutions.filter((item) => item.outcome === "answered");
  if (answered.length) {
    for (const resolution of answered) {
      await db
        .update(emailReplyItems)
        .set({
          status: "done",
          resolution: "answered",
          resolvedByMessageId: message.id,
          resolvedByUserId: sender?.id ?? null,
          resolutionNote: resolution.note || null,
          resolvedAt: sentAt,
          updatedAt: now,
        })
        .where(and(eq(emailReplyItems.id, resolution.id), eq(emailReplyItems.status, "open")));
    }
    await clearItemNotifications(answered.map((item) => item.id));
  }

  for (const resolution of result.resolutions) {
    if (resolution.outcome !== "handed_off" || !resolution.handoffTo) continue;
    const item = openItems.find((candidate) => candidate.id === resolution.id);
    if (!item) continue;
    const owner = resolution.handoffTo;
    await db
      .update(emailReplyItems)
      .set({
        ownerUserId: owner.id,
        ownerReason: "handoff",
        handedOffByUserId: sender?.id ?? null,
        handedOffAt: sentAt,
        handoffNote: resolution.note || null,
        dueAt: item.canWait ? null : dueAfter(sentAt, settings),
        snoozedUntil: null,
        notifiedAt: quiet ? now : null,
        updatedAt: now,
      })
      .where(and(eq(emailReplyItems.id, item.id), eq(emailReplyItems.status, "open")));
    if (!quiet && owner.id !== sender?.id) {
      await notifyHandoff({
        itemId: item.id,
        threadId: item.threadId,
        ownerId: owner.id,
        senderName: sender?.name ?? null,
        summary: ownerPerspectiveSummary(item.summary, owner.name),
      });
    }
  }

  // A hand-off in a reply to a printer is print work, tracked on the Print page.
  const printers = result.newItems.length ? await loadPrinterContacts() : [];
  const toPrinter = externalRecipients.some((address) => isPrinterAddress(address, printers));
  for (const created of toPrinter ? [] : result.newItems) {
    const dueAt = created.dueDate
      ? dueOnDate(created.dueDate, settings)
      : dueAfter(sentAt, settings);
    const [row] = await db
      .insert(emailReplyItems)
      .values({
        threadId: message.threadId,
        sourceMessageId: message.id,
        kind: "handoff" satisfies ReplyItemKind,
        summary: ownerPerspectiveSummary(created.summary, created.owner.name),
        evidence: created.evidence,
        counterpartyEmail: externalRecipients[0] ?? null,
        ownerUserId: created.owner.id,
        ownerReason: "handoff" satisfies ReplyOwnerReason,
        handedOffByUserId: sender?.id ?? null,
        handedOffAt: sentAt,
        confidence: created.confidence,
        candidateKey: created.candidateKey,
        lastAskedAt: sentAt,
        dueAt,
        notifiedAt: quiet && dueAt <= now ? now : null,
      })
      .onConflictDoNothing({
        target: [emailReplyItems.sourceMessageId, emailReplyItems.candidateKey],
      })
      .returning({ id: emailReplyItems.id, summary: emailReplyItems.summary });
    if (row && !quiet) {
      await notifyHandoff({
        itemId: row.id,
        threadId: message.threadId,
        ownerId: created.owner.id,
        senderName: sender?.name ?? null,
        summary: row.summary,
      });
    }
  }

  await settleThreadWaitingState(message, result.asksRecipient, now);
}

async function notifyHandoff(input: {
  itemId: string;
  threadId: string;
  ownerId: string;
  senderName: string | null;
  summary: string;
}) {
  const sender = firstName(input.senderName);
  await notify({
    userId: input.ownerId,
    type: HANDOFF_TYPE,
    title: sender ? `${sender} left a reply for you` : "A reply was left for you",
    body: input.summary,
    link: `/correspondence/${input.threadId}`,
    data: { replyItemId: input.itemId, threadId: input.threadId },
    eventKey: `${HANDOFF_TYPE}:${input.itemId}:${input.ownerId}`,
    email: false,
  });
}

/**
 * While the team still owes a reply on a thread, it is not "waiting" on the
 * outside person. When everything is answered and nothing was asked of them,
 * there is nothing to wait for either. Only the newest message on a thread
 * decides this, so replaying older mail never overrides the present state.
 */
async function settleThreadWaitingState(
  message: ClaimedMessage,
  asksRecipient: boolean | null,
  now: Date
) {
  const [[latest], [open]] = await Promise.all([
    db
      .select({ id: emailMessages.id })
      .from(emailMessages)
      .where(eq(emailMessages.threadId, message.threadId))
      .orderBy(desc(emailMessages.sentAt), desc(emailMessages.createdAt))
      .limit(1),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(emailReplyItems)
      .where(
        and(
          eq(emailReplyItems.threadId, message.threadId),
          eq(emailReplyItems.status, "open")
        )
      ),
  ]);
  if (latest?.id !== message.id) return;
  if ((open?.count ?? 0) > 0) {
    await resolveFollowUpForThread(message.threadId);
    await db
      .update(emailThreads)
      .set({ status: "open", updatedAt: now })
      .where(eq(emailThreads.id, message.threadId));
    return;
  }
  if (asksRecipient !== false) return;
  const [followUp] = await db
    .select({ sourceMessageId: emailFollowUps.sourceMessageId })
    .from(emailFollowUps)
    .where(
      and(eq(emailFollowUps.threadId, message.threadId), isNull(emailFollowUps.resolvedAt))
    )
    .limit(1);
  if (followUp?.sourceMessageId !== message.id) return;
  await resolveFollowUpForThread(message.threadId);
  await db
    .update(emailThreads)
    .set({ status: "done", updatedAt: now })
    .where(eq(emailThreads.id, message.threadId));
}

// ── is the ask really for the team? ──────────────────────────────────────────

async function checkAskIsForTeam(input: {
  messageId: string;
  organizationNames: string[];
  teammates: ReplyTeammate[];
  from: string | null;
  recipients: AddresseeView["recipients"];
  newestText: string;
  summary: string;
  evidence: string;
}) {
  const judgment = await jevJudge({
    state: buildAskCheckState({
      organizationNames: input.organizationNames,
      teammateNames: input.teammates.map((member) => member.name),
      from: input.from,
      recipients: input.recipients,
      newestText: input.newestText,
      summary: input.summary,
      evidence: input.evidence,
    }),
    questions: askCheckQuestions(),
    metering: {
      scope: "workspace",
      feature: "correspondence",
      operation: "check_reply_item_addressee",
      taskKey: TASK_KEY,
      entityType: "email_message",
      entityId: input.messageId,
    },
    decide: (result) => (askIsForTeam(result.answers) ? "keep" : "drop"),
  });
  return askIsForTeam(judgment?.answers);
}

/**
 * Asks found before addressees were checked may belong to someone else on the
 * email. Each open ask from an outside sender is checked once, with the same
 * rules as new mail; one meant for another person is closed with a note.
 */
export async function recheckOpenReplyAddressees(limit = 25, now = new Date()) {
  const rows = await db
    .select({
      id: emailReplyItems.id,
      summary: emailReplyItems.summary,
      evidence: emailReplyItems.evidence,
      messageId: emailMessages.id,
      fromAddr: emailMessages.fromAddr,
      toAddrs: emailMessages.toAddrs,
      ccAddrs: emailMessages.ccAddrs,
      subject: emailMessages.subject,
      bodyText: emailMessages.bodyText,
      bodyHtml: emailMessages.bodyHtml,
    })
    .from(emailReplyItems)
    .innerJoin(emailMessages, eq(emailMessages.id, emailReplyItems.sourceMessageId))
    .where(
      and(
        eq(emailReplyItems.status, "open"),
        isNull(emailReplyItems.addresseeCheckedAt),
        inArray(emailReplyItems.kind, ["question", "request"])
      )
    )
    .orderBy(asc(emailReplyItems.createdAt))
    .limit(Math.max(1, Math.min(100, limit)));
  if (!rows.length) return { checked: 0, closed: 0 };
  const [settings, teammates] = await Promise.all([getWorkspaceSettings(), loadTeammates()]);
  const orgNames = organizationNames(settings);
  let closed = 0;
  for (const row of rows) {
    const text = newestText(row);
    const view = analyzeAddressees({
      to: row.toAddrs ?? [],
      cc: row.ccAddrs ?? [],
      newestText: text,
      teammates,
      internalDomains: settings.internalEmailDomains,
      organizationNames: orgNames,
    });
    const forTeam =
      !addressedOutsideTeam(view) &&
      (await checkAskIsForTeam({
        messageId: row.messageId,
        organizationNames: orgNames,
        teammates,
        from: row.fromAddr,
        recipients: view.recipients,
        newestText: text,
        summary: row.summary,
        evidence: row.evidence,
      }));
    if (forTeam) {
      await db
        .update(emailReplyItems)
        .set({ addresseeCheckedAt: now })
        .where(eq(emailReplyItems.id, row.id));
      continue;
    }
    const [done] = await db
      .update(emailReplyItems)
      .set({
        status: "dismissed",
        resolution: "dismissed",
        resolutionNote: "Asked of someone outside the team",
        resolvedAt: now,
        addresseeCheckedAt: now,
        updatedAt: now,
      })
      .where(and(eq(emailReplyItems.id, row.id), eq(emailReplyItems.status, "open")))
      .returning({ id: emailReplyItems.id });
    if (done) {
      closed += 1;
      await clearItemNotifications([done.id]);
    }
  }
  return { checked: rows.length, closed };
}

/**
 * Replies owed to a printer belong on the Print page. This closes any that
 * are still open, including asks found before the sender was saved as a
 * printer contact. It runs every time and costs one query when none match.
 */
export async function closePrinterReplyItems(now = new Date()) {
  const printers = await loadPrinterContacts();
  if (!printers.length) return 0;
  const open = await db
    .select({ id: emailReplyItems.id, counterpartyEmail: emailReplyItems.counterpartyEmail })
    .from(emailReplyItems)
    .where(eq(emailReplyItems.status, "open"));
  const ids = open
    .filter((item) => isPrinterAddress(item.counterpartyEmail, printers))
    .map((item) => item.id);
  if (!ids.length) return 0;
  const closed = await db
    .update(emailReplyItems)
    .set({
      status: "dismissed",
      resolution: "dismissed",
      resolutionNote: "Printer email, tracked in Print",
      resolvedAt: now,
      updatedAt: now,
    })
    .where(and(inArray(emailReplyItems.id, ids), eq(emailReplyItems.status, "open")))
    .returning({ id: emailReplyItems.id });
  await clearItemNotifications(closed.map((item) => item.id));
  return closed.length;
}

// ── which printing option did the partner choose? ────────────────────────────

/**
 * Read partners' replies to proposals that offered several print quantities
 * and note the option they chose, with the words that show it. This only
 * fills in the answer form: a manager still records the answer, so nothing
 * here creates payments or invoices. Each reply is read once.
 */
export async function readProposalChoices(limit = 10, now = new Date()) {
  const waiting = await db
    .select({
      id: proposalSubmissions.id,
      projectId: proposalSubmissions.projectId,
      printRunId: proposalSubmissions.printRunId,
      partnerQuotationId: proposalSubmissions.partnerQuotationId,
      printChoices: proposalSubmissions.printChoices,
      totalAmount: proposalSubmissions.totalAmount,
      currency: proposalSubmissions.currency,
      threadId: proposalSubmissions.emailThreadId,
      sentAt: proposalSubmissions.sentAt,
      partnerName: proposalSubmissions.partnerName,
      recipientName: proposalSubmissions.recipientName,
      checkedAt: proposalSubmissions.choiceCheckedAt,
    })
    .from(proposalSubmissions)
    .where(
      and(
        eq(proposalSubmissions.status, "sent"),
        isNotNull(proposalSubmissions.emailThreadId),
        isNull(proposalSubmissions.chosenPrintChoice),
        isNull(proposalSubmissions.suggestedPrintChoice)
      )
    )
    .orderBy(asc(proposalSubmissions.sentAt))
    .limit(50);
  if (!waiting.length) return 0;
  const [settings, teammates] = await Promise.all([getWorkspaceSettings(), loadTeammates()]);
  const teamEmails = new Set(teammates.map((member) => lower(member.email)));
  let read = 0;
  for (const proposal of waiting) {
    if (read >= limit) break;
    // First pass: every reply since the proposal went out. Later passes:
    // only mail captured since the last read.
    const since = proposal.checkedAt
      ? sql`${emailMessages.createdAt} > (${proposal.checkedAt.toISOString()}::timestamptz at time zone 'UTC')`
      : sql`coalesce(${emailMessages.sentAt}, ${emailMessages.createdAt}) > (${proposal.sentAt.toISOString()}::timestamptz at time zone 'UTC')`;
    const replies = (
      await db
        .select({
          id: emailMessages.id,
          fromAddr: emailMessages.fromAddr,
          subject: emailMessages.subject,
          bodyText: emailMessages.bodyText,
          bodyHtml: emailMessages.bodyHtml,
          sentAt: emailMessages.sentAt,
        })
        .from(emailMessages)
        .where(
          and(
            eq(emailMessages.threadId, proposal.threadId!),
            eq(emailMessages.direction, "inbound"),
            since
          )
        )
        .orderBy(asc(sql`coalesce(${emailMessages.sentAt}, ${emailMessages.createdAt})`))
    ).filter(
      (message) =>
        !looksAutomatedSender(message.fromAddr) &&
        !isInternalAddress(message.fromAddr, settings.internalEmailDomains) &&
        !teamEmails.has(lower(message.fromAddr))
    );
    const markChecked = (extra: Partial<typeof proposalSubmissions.$inferInsert> = {}) =>
      db
        .update(proposalSubmissions)
        .set({ choiceCheckedAt: now, ...extra })
        .where(and(eq(proposalSubmissions.id, proposal.id), eq(proposalSubmissions.status, "sent")));
    if (!replies.length) continue;
    const relevant = replies.filter(message => {
      const text = newestText(message);
      return text.trim() && !isCourtesyReply(message.subject, text);
    });
    if (!relevant.length) {
      await markChecked();
      continue;
    }
    const choices = await loadProposalPrintChoices(proposal);
    if (choices.length < 2) {
      await markChecked();
      continue;
    }
    read += 1;
    const recent = relevant.slice(-5);
    const texts = recent.map((message) => newestText(message));
    try {
      const raw = await aiStructured(
        TASK_KEY,
        [
          { role: "system", content: PROPOSAL_CHOICE_SYSTEM_PROMPT },
          {
            role: "user",
            content: buildProposalChoiceContent({
              partner: proposal.partnerName ?? proposal.recipientName,
              options: choices.map((choice) => ({
                quantity: choice.quantity,
                label: choice.label,
                price: `${proposal.currency} ${(choice.totalCents / 100).toFixed(2)}`,
              })),
              messages: recent.map((message, index) => ({
                from: message.fromAddr,
                sentAt: message.sentAt?.toISOString() ?? null,
                newestText: texts[index],
              })),
            }),
          },
        ],
        { name: "proposal_print_choice", schema: PROPOSAL_CHOICE_SCHEMA },
        {
          metering: {
            scope: "workspace",
            feature: "correspondence",
            operation: "read_proposal_choice",
            taskKey: TASK_KEY,
            projectId: proposal.projectId,
            entityType: "proposal",
            entityId: proposal.id,
          },
          timeoutMs: 30_000,
        }
      );
      const found = qualifyProposalChoice(raw, {
        quantities: choices.map((choice) => choice.quantity),
        texts,
      });
      const choice = found ? choices.find((item) => item.quantity === found.quantity) ?? null : null;
      await markChecked(
        choice && found
          ? {
              suggestedPrintChoice: choice,
              suggestedChoiceEvidence: found.evidence,
              suggestedChoiceMessageId: recent[found.messageIndex].id,
            }
          : {}
      );
      if (choice) {
        logger.info("proposal choice read from email", {
          proposalId: proposal.id,
          choice: copiesLabel(choice.quantity),
        });
      }
    } catch (error) {
      // Leave it unread so the next run tries again.
      logger.warn("could not read a proposal choice", {
        proposalId: proposal.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return read;
}

// ── entry points ─────────────────────────────────────────────────────────────

async function reviewMessage(messageId: string, now = new Date()) {
  const message = await claimMessage(messageId);
  if (!message) return false;
  try {
    if (message.direction === "inbound") await reviewInbound(message, now);
    else await reviewOutbound(message, now);
    return true;
  } catch (error) {
    // Leave the message for a later pass; the attempt counter stops retries.
    const paused = error instanceof AiBudgetExceededError;
    await releaseClaim(message.id, paused).catch(() => undefined);
    if (paused) return "paused";
    logger.error("reply tracking failed", error);
    return false;
  }
}

/**
 * Read every captured message that has not been read yet, oldest first, up to
 * `limit`. New mail and the first run after deploy use the same queue, so the
 * order of questions and answers is always preserved.
 */
export function runReplyTrackingQueue(limit = 20, now = new Date()) {
  return serialized(async () => {
    const cutoff = new Date(now.getTime() - REPLY_TRACKING_LOOKBACK_DAYS * 86_400_000);
    const rows = await db
      .select({ id: emailMessages.id })
      .from(emailMessages)
      .where(
        and(
          isNull(emailMessages.replyReviewedAt),
          lt(emailMessages.replyReviewAttempts, REPLY_REVIEW_MAX_ATTEMPTS),
          gte(emailMessages.sentAt, cutoff)
        )
      )
      .orderBy(asc(emailMessages.sentAt), asc(emailMessages.createdAt))
      .limit(Math.max(1, Math.min(100, limit)));
    let reviewed = 0;
    for (const row of rows) {
      const result = await reviewMessage(row.id, now);
      if (result === "paused") return { reviewed, more: true };
      if (result) reviewed += 1;
    }
    return { reviewed, more: rows.length === limit };
  });
}

/** One reminder per item when it becomes due, to its owner only. */
export async function notifyDueReplyItems(now = new Date()) {
  const rows = await db
    .select({
      id: emailReplyItems.id,
      threadId: emailReplyItems.threadId,
      ownerUserId: emailReplyItems.ownerUserId,
      summary: emailReplyItems.summary,
      counterpartyEmail: emailReplyItems.counterpartyEmail,
    })
    .from(emailReplyItems)
    .innerJoin(user, eq(user.id, emailReplyItems.ownerUserId))
    .where(
      and(
        eq(emailReplyItems.status, "open"),
        isNull(emailReplyItems.notifiedAt),
        eq(user.isActive, true),
        or(
          and(isNull(emailReplyItems.snoozedUntil), lte(emailReplyItems.dueAt, now)),
          lte(emailReplyItems.snoozedUntil, now)
        )
      )
    )
    .orderBy(asc(emailReplyItems.dueAt))
    .limit(50);
  const names = await counterpartyNames(rows.map((row) => row.counterpartyEmail));
  let notified = 0;
  for (const row of rows) {
    if (!row.ownerUserId) continue;
    const [claimed] = await db
      .update(emailReplyItems)
      .set({ notifiedAt: now, updatedAt: now })
      .where(and(eq(emailReplyItems.id, row.id), isNull(emailReplyItems.notifiedAt)))
      .returning({ id: emailReplyItems.id });
    if (!claimed) continue;
    const who = row.counterpartyEmail
      ? (names.get(row.counterpartyEmail) ?? row.counterpartyEmail)
      : null;
    await notify({
      userId: row.ownerUserId,
      type: DUE_TYPE,
      title: who ? `Reply owed to ${who}` : "Reply owed",
      body: row.summary,
      link: `/correspondence/${row.threadId}`,
      data: { replyItemId: row.id, threadId: row.threadId },
      email: false,
    });
    notified += 1;
  }
  return notified;
}

/** Display names for outside people, from the contact directories. */
export async function counterpartyNames(
  emails: Array<string | null | undefined>
): Promise<Map<string, string>> {
  const wanted = [...new Set(emails.map(lower).filter(Boolean))];
  const names = new Map<string, string>();
  if (!wanted.length) return names;
  const [partners, rights, printers, proposals] = await Promise.all([
    db
      .select({
        email: partnerContacts.email,
        firstName: partnerContacts.firstName,
        lastName: partnerContacts.lastName,
      })
      .from(partnerContacts)
      .where(inArray(sql<string>`lower(${partnerContacts.email})`, wanted)),
    db
      .select({ email: rightsContacts.email, name: rightsContacts.name })
      .from(rightsContacts)
      .where(inArray(sql<string>`lower(${rightsContacts.email})`, wanted)),
    db
      .select({ email: printContacts.email, name: printContacts.name })
      .from(printContacts)
      .where(inArray(sql<string>`lower(${printContacts.email})`, wanted)),
    db
      .select({ email: proposalSubmissions.recipientEmail, name: proposalSubmissions.recipientName })
      .from(proposalSubmissions)
      .where(inArray(sql<string>`lower(${proposalSubmissions.recipientEmail})`, wanted)),
  ]);
  for (const row of partners) {
    const name = [row.firstName, row.lastName].filter(Boolean).join(" ").trim();
    if (row.email && name) names.set(lower(row.email), name);
  }
  for (const row of [...rights, ...printers, ...proposals]) {
    if (row.email && row.name?.trim() && !names.has(lower(row.email))) {
      names.set(lower(row.email), row.name.trim());
    }
  }
  for (const email of wanted) {
    if (!names.has(email)) {
      const guess = nameFromAddress(email);
      if (guess && guess !== email) names.set(email, guess);
    }
  }
  return names;
}

export { clearItemNotifications as clearReplyItemNotifications };
