import "server-only";

import { and, cosineDistance, desc, eq, gte, ilike, inArray, isNotNull, isNull, lt, notLike, or, sql, type SQLWrapper } from "drizzle-orm";
import type { z } from "zod";
import { channelAccessCondition } from "@/lib/chat/access-sql";
import { pinMessage, unpinMessage } from "@/lib/chat/pin-actions";
import { db } from "@/lib/db";
import { chatChannels, chatMessages, emailMessages, emailSearch, emailThreadProjects, emailThreads, files, fileAttachments, projects, user } from "@/lib/db/schema";
import { assignThread, linkThreadProject, setThreadStatus, unlinkThreadProject } from "@/lib/email/actions";
import { segmentEmailBody } from "@/lib/email/body-segments";
import { EMAIL_MESSAGE_PREVIEW_LIMIT } from "@/lib/email/message-preview";
import { embedEmailQuery, EMAIL_EMBEDDING_MODEL } from "@/lib/email/search-embeddings";
import { messageHref } from "@/lib/email/task-source";
import { escapeLikePattern } from "@/lib/tasks/search";
import type { communicationChange } from "./change-input";
import { describe, requireRow, resolveProject, showPerson, type Approved, type Review } from "./change-review";
import { connectorResourceUrl } from "./config";
import { RequestError } from "./operations";

const threadFields = { id: emailThreads.id, subject: emailThreads.subject, status: emailThreads.status,
  assignedTo: emailThreads.assigneeId, latest: emailThreads.lastMessageAt, updated: emailThreads.updatedAt };
type CorrespondenceInput = {
  project?: string;
  query?: string;
  from?: string;
  to?: string;
  cc?: string;
  recipient?: string;
  mailbox?: string;
  involvement?: "direct" | "copy" | "sent";
  threadId?: string;
  messageId?: string;
  sentFrom?: string;
  sentThrough?: string;
  offset?: number;
};

const bodyLimit = 12000;
const recipientLimit = 8;
const projectLimit = 10;
const threadOrder = [sql`${emailThreads.lastMessageAt} desc nulls last`, emailThreads.id] as const;
const messageOrder = [sql`${emailMessages.sentAt} desc nulls last`, emailMessages.id] as const;

const messageFields = {
  id: emailMessages.id,
  from: emailMessages.fromAddr,
  to: sql<string[] | null>`(${emailMessages.toAddrs})[1:${recipientLimit}]`.as("to_preview"),
  cc: sql<string[] | null>`(${emailMessages.ccAddrs})[1:${recipientLimit}]`.as("cc_preview"),
  toCount: sql<number>`coalesce(cardinality(${emailMessages.toAddrs}), 0)`.as("to_count"),
  ccCount: sql<number>`coalesce(cardinality(${emailMessages.ccAddrs}), 0)`.as("cc_count"),
  subject: emailMessages.subject,
  sent: emailMessages.sentAt,
  direction: emailMessages.direction,
  text: sql<string | null>`left(${emailMessages.bodyText}, ${bodyLimit})`.as("text_preview"),
  html: sql<string | null>`left(${emailMessages.bodyHtml}, ${bodyLimit})`.as("html_preview"),
  truncated: sql<boolean | null>`length(${emailMessages.bodyText}) > ${bodyLimit}`.as("text_truncated"),
};

function withoutBccHeaders(text: string) {
  return text.replace(/^[ \t]*(?:>[ \t]*)*bcc:[^\r\n]*(?:\r?\n(?:>[ \t]*)*[ \t]+[^\r\n]*)*/gim, "");
}

function bodySegments({ subject, text, html }: { subject: string | null; text: string | null; html: string | null }) {
  const plain = segmentEmailBody({ subject, text });
  const safeHtml = html?.replace(/<!--[\s\S]*?(?:-->|$)|<[^<>]*$/g, "")
    .replace(/<(head|style|script)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, "");
  const rich = safeHtml && !plain.historyKind ? segmentEmailBody({ subject, html: safeHtml }) : null;
  return rich && (!plain.visibleText || rich.historyKind) ? rich : plain;
}

function passage(text: string, query?: string) {
  const clean = withoutBccHeaders(text).replace(/\s+/g, " ").trim();
  const lower = clean.toLowerCase();
  const phrase = query?.toLowerCase().replace(/\s+/g, " ");
  let hit = phrase ? lower.indexOf(phrase) : -1;
  if (hit < 0 && phrase) {
    const terms = phrase.match(/[\p{L}\p{M}\p{N}]{3,}/gu) ?? [];
    hit = Math.min(...terms.map(term => lower.indexOf(term)).filter(index => index >= 0));
  }
  const start = Number.isFinite(hit) ? Math.max(0, hit - 60) : 0;
  const excerpt = clean.slice(start, start + EMAIL_MESSAGE_PREVIEW_LIMIT - 2);
  return excerpt ? `${start ? "…" : ""}${excerpt}${start + excerpt.length < clean.length ? "…" : ""}` : null;
}

function shouldTrySemantic(query: string) {
  // Reference numbers, addresses and quoted literals are lexical lookups.
  if (/[@0-9"]/.test(query)) return false;
  return /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(query) ||
    (query.match(/[\p{L}\p{M}]+/gu)?.length ?? 0) >= 4;
}

function matchingEvidence(message: Parameters<typeof messageEvidence>[0] & {
  authored: string | null; history: string | null; historyKind: "quoted" | "forwarded" | null;
}, rank: number | null, query?: string) {
  if (!query) return { evidenceType: "participant" as const };
  if (rank === 0 || rank === 3) return { evidenceType: "metadata" as const };
  const segments = bodySegments(message);
  const authored = message.authored ?? segments.visibleText;
  const history = message.history ?? segments.historyText;
  const kind = message.historyKind ?? segments.historyKind;
  const historical = rank === 6 || (rank === 4 && history &&
    !authored.toLowerCase().includes(query.toLowerCase()));
  if (historical) return { evidenceType: kind ?? "quoted", snippet: passage(history ?? "", query) };
  return {
    evidenceType: rank === 5 ? "semantic" as const : "authored" as const,
    snippet: passage(authored, query) ?? passage(message.subject ?? "", query),
  };
}

function messageEvidence(message: {
  id: string;
  from: string | null;
  to: string[] | null;
  cc: string[] | null;
  toCount: number;
  ccCount: number;
  subject: string | null;
  sent: Date | null;
  text: string | null;
  html: string | null;
}, threadId: string, href: string) {
  const { id, from, to, cc, toCount, ccCount, subject, sent } = message;
  return { id, threadId, href, from: from?.slice(0, 320) ?? null,
    to: to?.flatMap(address => address ? [address.slice(0, 320)] : []) ?? [],
    cc: cc?.flatMap(address => address ? [address.slice(0, 320)] : []) ?? [],
    toCount, ccCount, subject: subject?.slice(0, 500) ?? null, sent, snippet: passage(bodySegments(message).visibleText) };
}

function normalized(column: SQLWrapper) {
  return sql<string>`lower(btrim(${column}))`;
}

function hasRecipient(column: typeof emailMessages.toAddrs | typeof emailMessages.ccAddrs, address: string) {
  return sql<boolean>`exists (select 1 from unnest(${column}) as recipient(address)
    where lower(btrim(recipient.address)) = ${address})`;
}

function exactAddress(address?: string) {
  return address?.trim().toLowerCase();
}

async function involvementCondition(involvement: CorrespondenceInput["involvement"], userId: string) {
  if (!involvement) return undefined;
  const [actor] = await db.select({ email: user.email, verified: user.emailVerified }).from(user)
    .where(and(eq(user.id, userId), eq(user.isActive, true), eq(user.isBot, false))).limit(1);
  if (!actor) return () => sql`false`;
  const email = actor.verified ? exactAddress(actor.email) : undefined;
  if (involvement !== "sent" && !email) {
    throw new RequestError("Verify your Sastra account email to search for messages addressed to you.");
  }
  return (mailbox: SQLWrapper) => {
    const individualAddress = email ? sql`${normalized(mailbox)} <> ${email}` : undefined;
    if (involvement === "direct" || involvement === "copy") {
      return email ? and(individualAddress, hasRecipient(involvement === "direct" ? emailMessages.toAddrs : emailMessages.ccAddrs, email)) : sql`false`;
    }
    // recordOutbound stores an authenticated actor with the capture address in
    // From. Manual logs have no RFC message ID, and captured forwards can
    // carry attribution to an original sender who did not send this message.
    const appSend = and(eq(emailMessages.attributedUserId, userId), eq(emailMessages.direction, "outbound"),
      eq(normalized(emailMessages.fromAddr), normalized(mailbox)),
      isNotNull(emailMessages.messageIdHeader), isNull(emailMessages.rawObjectKey),
      isNull(emailMessages.providerThreadId), isNull(emailMessages.forwardedByUserId), isNull(emailMessages.forwarderNote));
    return or(email ? and(individualAddress, eq(normalized(emailMessages.fromAddr), email),
      notLike(emailMessages.gmailMessageId, "manual:%")) : undefined, appSend);
  };
}

// Both registered tool surfaces authorize manager access before passing the actor.
export async function correspondence(input: CorrespondenceInput, userId: string, compact = false) {
  const [project, involvement] = await Promise.all([
    input.project ? resolveProject(input.project) : undefined,
    involvementCondition(input.involvement, userId),
  ]);
  const from = exactAddress(input.from);
  const to = exactAddress(input.to);
  const cc = exactAddress(input.cc);
  const recipient = exactAddress(input.recipient);
  const mailbox = exactAddress(input.mailbox);
  const participantMatch = (threadMailbox: SQLWrapper) => and(
    from ? eq(normalized(emailMessages.fromAddr), from) : undefined,
    to ? hasRecipient(emailMessages.toAddrs, to) : undefined,
    cc ? hasRecipient(emailMessages.ccAddrs, cc) : undefined,
    recipient ? or(hasRecipient(emailMessages.toAddrs, recipient), hasRecipient(emailMessages.ccAddrs, recipient)) : undefined,
    involvement?.(threadMailbox),
    input.messageId ? eq(emailMessages.id, input.messageId) : undefined,
  );
  const query = input.query?.trim() || undefined;
  const pattern = query ? "%" + escapeLikePattern(query) + "%" : undefined;
  const dateMatch = and(
    input.sentFrom ? gte(emailMessages.sentAt, sql`${input.sentFrom}::date`) : undefined,
    input.sentThrough ? lt(emailMessages.sentAt, sql`${input.sentThrough}::date + interval '1 day'`) : undefined,
  );
  const participants = participantMatch(emailThreads.mailbox);
  const messageFilters = and(participants, dateMatch);
  const threadSubjectMatch = pattern && !messageFilters ? ilike(emailThreads.subject, pattern) : undefined;
  const detail = Boolean(input.threadId || input.messageId);
  const pageSize = compact ? 5 : detail ? 10 : 25;
  const threadFilters = and(
    input.threadId ? eq(emailThreads.id, input.threadId) : undefined,
    mailbox ? eq(normalized(emailThreads.mailbox), mailbox) : undefined,
    project ? or(eq(emailThreads.projectId, project.id), inArray(emailThreads.id,
      db.select({ id: emailThreadProjects.threadId }).from(emailThreadProjects).where(eq(emailThreadProjects.projectId, project.id)))) : undefined,
  );
  const authoredVector = sql`to_tsvector('simple', ${emailSearch.subject} || ' ' || ${emailSearch.authoredText})`;
  const tsQuery = sql`plainto_tsquery('simple', ${query ?? ""})`;
  // Keep the full-text predicate in a standalone subquery so its GIN index
  // remains usable alongside literal, legacy and historical matches.
  const fullText = inArray(emailSearch.messageId, db.select({ id: emailSearch.messageId }).from(emailSearch)
    .where(sql`${authoredVector} @@ ${tsQuery}`));
  const exactReference = query ? or(eq(normalized(emailMessages.messageIdHeader), query.toLowerCase()),
    eq(normalized(emailMessages.gmailMessageId), query.toLowerCase())) : undefined;
  const metadata = pattern ? or(ilike(emailMessages.subject, pattern), ilike(emailMessages.fromAddr, pattern)) : undefined;
  const authoredLiteral = pattern ? ilike(emailSearch.authoredText, pattern) : undefined;
  // Retain literal lookup during indexing and beyond the bounded search copy.
  const legacy = pattern ? and(or(isNull(emailSearch.messageId),
    sql`length(${emailSearch.authoredText}) >= 11999 or length(${emailSearch.historyText}) >= 11999`),
    ilike(emailMessages.bodyText, pattern)) : undefined;
  const fresh = and(eq(emailSearch.messageId, emailMessages.id), eq(emailMessages.searchIndexDirty, false));
  const history = pattern ? ilike(emailSearch.historyText, pattern) : undefined;

  function threadPage(offset: number, embedding?: number[]) {
    const distance = embedding ? cosineDistance(emailSearch.embedding, embedding) : sql<number>`null::double precision`;
    // Qwen cosine distances on English and Khmer questions can exceed 0.5
    // even for the correct source. Treat these results only as leads.
    const semantic = embedding ? and(eq(emailSearch.embeddingStatus, "ready"), eq(emailSearch.embeddingModel, EMAIL_EMBEDDING_MODEL),
      lt(distance, 0.60)) : undefined;
    const rank = pattern ? sql<number>`case
      when ${exactReference} then 0
      when ${authoredLiteral} then 1
      when ${fullText} and not (to_tsvector('simple', ${emailSearch.subject}) @@ ${tsQuery}) then 2
      when ${metadata} or ${fullText} then 3
      when ${legacy} then 4
      when ${semantic ?? sql`false`} then 5
      when ${history} then 6
      end` : sql<number>`0`;
    const candidate = db.select({ id: sql<string>`${emailMessages.id}`.as("match_id"), rank: rank.as("match_rank"),
      distance: sql<number>`case when ${rank} = 5 then ${distance} end`.as("match_distance") })
      .from(emailMessages);
    const source = pattern ? candidate.leftJoin(emailSearch, fresh) : candidate;
    const matched = source.where(and(
      eq(emailMessages.threadId, emailThreads.id), messageFilters,
      pattern ? or(exactReference, authoredLiteral, metadata, fullText, legacy, semantic, history) : messageFilters ? undefined : sql`false`,
    )).orderBy(sql`match_rank`, sql`match_distance nulls last`, ...messageOrder).limit(1).as("matched_message");
    const pageRank = sql<number>`coalesce(${matched.rank}, ${threadSubjectMatch ? sql`case when ${threadSubjectMatch} then 3 else 7 end` : 7})`.as("page_rank");
    return db.select({ ...threadFields, mailbox: emailThreads.mailbox, projectId: emailThreads.projectId,
      matchedId: matched.id, rank: pageRank, matchDistance: matched.distance })
      .from(emailThreads).leftJoinLateral(matched, sql`true`).where(and(
        threadFilters,
        pattern || messageFilters ? or(threadSubjectMatch, isNotNull(matched.id)) : undefined,
      )).orderBy(sql`page_rank`, sql`match_distance nulls last`, ...threadOrder).limit(detail ? 1 : pageSize).offset(offset);
  }

  const pageOffset = detail ? 0 : input.offset ?? 0;
  async function loadPage(vector?: number[]) {
    const page = threadPage(pageOffset, vector).as("thread_page");
    const latest = db.select({ id: emailMessages.id }).from(emailMessages)
      .where(eq(emailMessages.threadId, page.id)).orderBy(...messageOrder).limit(1).as("latest_message");

    const linked = db.select({
      id: projects.id, slug: projects.slug, title: projects.title,
      primary: sql<boolean>`(${projects.id} = ${page.projectId})`.as("is_primary"),
      requested: sql<boolean>`${project ? eq(projects.id, project.id) : sql`false`}`.as("is_requested"),
    }).from(projects)
      .where(or(eq(projects.id, page.projectId), inArray(projects.id,
        db.select({ id: emailThreadProjects.projectId }).from(emailThreadProjects).where(eq(emailThreadProjects.threadId, page.id)))))
      .orderBy(sql`is_primary desc nulls last`, sql`is_requested desc`, projects.slug).limit(projectLimit).as("linked_projects");
    const projectLinks = db.select({
      links: sql<Array<{ id: string; slug: string; title: string }>>
        `coalesce(jsonb_agg(jsonb_build_object('id', ${linked.id}, 'slug', ${linked.slug}, 'title', left(${linked.title}, 300))
          order by ${linked.primary} desc nulls last, ${linked.requested} desc, ${linked.slug}), '[]'::jsonb)`.as("links"),
    }).from(linked).as("project_links");

    return db.select({
      thread: { id: page.id, subject: page.subject, status: page.status, assignedTo: page.assignedTo,
        latest: page.latest, updated: page.updated, mailbox: page.mailbox },
      latestId: latest.id, matchedId: page.matchedId, matchRank: page.rank, projectLinks: projectLinks.links,
    }).from(page).leftJoinLateral(latest, sql`true`).crossJoinLateral(projectLinks)
      .orderBy(page.rank, sql`${page.matchDistance} nulls last`, sql`${page.latest} desc nulls last`, page.id);
  }
  let rows = await loadPage();
  if (query && !detail && shouldTrySemantic(query)) {
    const firstRank = pageOffset ? (await threadPage(0))[0]?.rank : rows[0]?.matchRank;
    if (firstRank === undefined || firstRank > 3) {
      // An empty or disabled index should never cost a query embedding.
      const [available] = await db.select({ id: emailMessages.id }).from(emailMessages)
        .innerJoin(emailThreads, eq(emailThreads.id, emailMessages.threadId))
        .innerJoin(emailSearch, fresh)
        .where(and(threadFilters, messageFilters, eq(emailSearch.embeddingStatus, "ready"),
          eq(emailSearch.embeddingModel, EMAIL_EMBEDDING_MODEL))).limit(1);
      if (available) {
        const vector = await embedEmailQuery(query, userId).catch(() => null);
        if (vector) rows = await loadPage(vector).catch(() => rows);
      }
    }
  }
  const evidenceIds = [...new Set(rows.flatMap(row => [row.latestId, row.matchedId]).filter(id => id !== null))];
  const evidenceRows = evidenceIds.length ? await db.select({
    ...messageFields,
    threadId: emailMessages.threadId,
    authored: emailSearch.authoredText, history: emailSearch.historyText, historyKind: emailSearch.historyKind,
    recipientInTo: recipient ? hasRecipient(emailMessages.toAddrs, recipient) : sql<boolean>`false`,
    recipientInCc: recipient ? hasRecipient(emailMessages.ccAddrs, recipient) : sql<boolean>`false`,
  }).from(emailMessages).leftJoin(emailSearch, fresh).where(inArray(emailMessages.id, evidenceIds)) : [];
  const evidenceById = new Map(evidenceRows.map(message => [message.id, message]));
  const origin = connectorResourceUrl();
  const link = (path: string) => origin ? new URL(path, origin).href : path;
  const threads = rows.map(({ thread, latestId, matchedId, matchRank, projectLinks }) => {
    const href = link(`/correspondence/${thread.id}`);
    const latest = latestId ? evidenceById.get(latestId) : undefined;
    const matched = matchedId ? evidenceById.get(matchedId) : undefined;
    return {
      ...thread,
      href,
      projects: projectLinks.map(project => ({ ...project, href: link(`/projects/${encodeURIComponent(project.slug)}`) })),
      latestMessage: latest?.threadId === thread.id ? messageEvidence(latest, thread.id, link(messageHref(thread.id, latest.id))) : null,
      matchedMessage: matched?.threadId === thread.id ? {
        ...messageEvidence(matched, thread.id, link(messageHref(thread.id, matched.id))),
        ...matchingEvidence(matched, matchRank, query),
        ...(recipient ? { recipientIn: [matched.recipientInTo ? "to" : null, matched.recipientInCc ? "cc" : null].filter(Boolean) } : {}),
      } : null,
    };
  });

  const paging = (count: number) => compact
    ? { nextOffset: count === pageSize ? (input.offset ?? 0) + count : null } : {};
  if (!detail || !threads.length) return { threads, ...paging(threads.length) };
  const [thread] = threads;
  const messages = await db.select({ ...messageFields, fullTo: emailMessages.toAddrs }).from(emailMessages).where(and(
    eq(emailMessages.threadId, thread.id), dateMatch, input.messageId ? eq(emailMessages.id, input.messageId) : undefined,
  )).orderBy(...messageOrder).limit(pageSize).offset(input.messageId ? 0 : input.offset ?? 0);
  const attachments = await db.select({ fileId: files.id, messageId: fileAttachments.targetId, name: files.originalName, size: files.sizeBytes })
    .from(fileAttachments).innerJoin(files, eq(files.id, fileAttachments.fileId))
    .where(and(eq(fileAttachments.targetType, "email_message"), inArray(fileAttachments.targetId, messages.map(m => m.id)),
      eq(files.status, "ready"), eq(files.purpose, "workspace_attachment")));
  return { threads, ...paging(messages.length), messages: messages.map(message => ({
    ...messageEvidence(message, thread.id, link(messageHref(thread.id, message.id))),
    from: message.from, subject: message.subject, to: message.fullTo,
    direction: message.direction,
    // Use snippets for a list. Full stored text is available by exact ID.
    ...(compact && !input.messageId ? { previewOnly: true } : {
      text: message.text === null ? null : withoutBccHeaders(message.text),
      truncated: message.truncated,
    }),
  })), attachments };
}

// Apply channel membership in the query that returns the content, including
// when a caller supplies a message ID directly. Never return deleted posts.
export function messagesFor(userId: string, input: { channelId?: string; messageId?: string; query?: string; offset?: number }) {
  return db.select({ id: chatMessages.id, channel: chatChannels.name, author: user.name, body: chatMessages.content,
    posted: chatMessages.createdAt, updated: chatMessages.updatedAt, pinned: chatMessages.pinnedAt })
    .from(chatMessages).innerJoin(chatChannels, eq(chatMessages.channelId, chatChannels.id))
    .leftJoin(user, eq(user.id, chatMessages.userId)).where(and(channelAccessCondition(userId),
      inArray(chatChannels.kind, ["general", "custom", "project"]), isNull(chatMessages.deletedAt),
      input.channelId ? eq(chatMessages.channelId, input.channelId) : undefined,
      input.messageId ? eq(chatMessages.id, input.messageId) : undefined,
      input.query ? ilike(chatMessages.content, "%" + escapeLikePattern(input.query) + "%") : undefined))
    .orderBy(desc(chatMessages.createdAt), chatMessages.id).limit(30).offset(input.offset ?? 0);
}

export async function prepareCommunication(input: z.infer<typeof communicationChange>, userId: string, review: Review): Promise<Approved> {
  const c = input.change;
  describe(c, review);
  if (c.type === "pin_message") {
    const [message] = await messagesFor(userId, c);
    review.track(requireRow(message));
    review.show("Channel post", [message.channel, message.author, message.body].join("\n"));
    return () => c.pinned ? pinMessage(c.messageId) : unpinMessage(c.messageId);
  }
  const [thread] = await db.select(threadFields).from(emailThreads).where(eq(emailThreads.id, c.threadId));
  if (!thread) throw new RequestError("Select a thread from search_correspondence.");
  review.track(thread);
  review.show("Conversation", [thread.subject ?? "No subject", thread.status, thread.latest?.toISOString()].join(" · "));
  if (c.type === "thread_status") return () => setThreadStatus(c.threadId, c.status);
  if (c.type === "assign_thread") {
    if (c.assigneeId) await showPerson(c.assigneeId, review);
    return () => assignThread(c.threadId, c.assigneeId);
  }
  const project = await resolveProject(c.project, review);
  return () => c.linked ? linkThreadProject(c.threadId, project.id) : unlinkThreadProject(c.threadId, project.id);
}
