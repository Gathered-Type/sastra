import "server-only";

import { and, asc, desc, eq, exists, isNull, notExists, notInArray, or, sql, type SQL, type SQLWrapper } from "drizzle-orm";

import { can, canManage } from "@/lib/auth/policy";
import { channelAccessCondition } from "@/lib/chat/access-sql";
import { db } from "@/lib/db";
import {
  agreementDocumentChunks,
  agreementDocuments,
  budgetItems,
  chatChannels,
  chatMessages,
  emailMessages,
  emailSearch,
  emailThreadProjects,
  emailThreads,
  fileAttachments,
  files,
  invoices,
  licenseFeePayments,
  phases,
  printPayments,
  printQuotes,
  printRuns,
  projectSurfaceNotes,
  projectUpdates,
  rightsItems,
  sharedMouMemberships,
  taskComments,
  taskDriveFiles,
  tasks,
  units,
  user,
} from "@/lib/db/schema";
import { formatBytes } from "@/lib/format";
import { escapeLikePattern } from "@/lib/tasks/search";
import {
  INVISIBLE_CHARACTERS,
  matchesAllTerms,
  opensInBrowser,
  projectSearchTerms,
  searchSnippet,
  type ProjectSearchGroup,
  type ProjectSearchHit,
  type ProjectSearchView,
} from "./search";

const PREVIEW_LIMIT = 5;
const VIEW_LIMIT = 50;

type Viewer = { id: string; role?: string | null };
type Scope = {
  project: { id: string; slug: string };
  viewer: Viewer;
  terms: string[];
  limit: number;
};

/** Join text columns and compare them the way `normalizeSearchText` does. */
function searchable(...columns: SQLWrapper[]) {
  return sql`translate(normalize(concat_ws(' ', ${sql.join(columns, sql`, `)}), NFC), ${INVISIBLE_CHARACTERS}::text, '')`;
}

/** Every word must appear somewhere in the text. No words means no filter. */
function hasEveryTerm(terms: string[], ...columns: SQLWrapper[]): SQL | undefined {
  if (terms.length === 0) return undefined;
  const patterns = terms.map((term) => sql`${`%${escapeLikePattern(term)}%`}`);
  return sql`${searchable(...columns)} ilike all (array[${sql.join(patterns, sql`, `)}]::text[])`;
}

function hasSomeTerm(terms: string[], ...columns: SQLWrapper[]) {
  const patterns = terms.map((term) => sql`${`%${escapeLikePattern(term)}%`}`);
  return sql`${searchable(...columns)} ilike any (array[${sql.join(patterns, sql`, `)}]::text[])`;
}

/** Best matches first: every word in the title, then the rest. */
function titleFirst(terms: string[], ...columns: SQLWrapper[]) {
  const match = hasEveryTerm(terms, ...columns);
  // A bare constant would be read as a column position in ORDER BY.
  return match ? sql`case when ${match} then 0 else 1 end` : sql`(select 0)`;
}

function page<T>(rows: T[], limit: number) {
  return { rows: rows.slice(0, limit), hasMore: rows.length > limit };
}

function money(amount: string | null, currency: string) {
  if (amount === null) return null;
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(Number(amount));
  } catch {
    return `${currency} ${amount}`;
  }
}

const compact = (values: (string | null | undefined | false)[]) =>
  values.filter((value): value is string => Boolean(value));

async function searchTasks({ project, viewer, terms, limit }: Scope): Promise<ProjectSearchGroup> {
  const attachedNames = sql<string | null>`(
    select string_agg(names.name, ' · ') from (
      select ${files.originalName} as name from ${fileAttachments}
        inner join ${files} on ${files.id} = ${fileAttachments.fileId}
        where ${fileAttachments.targetType} = 'task' and ${fileAttachments.targetId} = ${tasks.id} and ${files.status} = 'ready'
      union all
      select ${taskDriveFiles.name} from ${taskDriveFiles} where ${taskDriveFiles.taskId} = ${tasks.id}
    ) names)`;
  const comments = sql<string | null>`(
    select string_agg(${taskComments.content}, ' ') from ${taskComments} where ${taskComments.taskId} = ${tasks.id})`;
  const matchingComment = terms.length === 0 ? sql<string | null>`null` : sql<string | null>`(
    select ${taskComments.content} from ${taskComments}
    where ${taskComments.taskId} = ${tasks.id} and ${hasSomeTerm(terms, taskComments.content)}
    order by ${taskComments.createdAt} desc limit 1)`;

  const found = page(await db
    .select({
      id: tasks.id,
      title: tasks.title,
      description: tasks.description,
      status: tasks.status,
      dueDate: tasks.dueDate,
      assignedTo: tasks.assignedTo,
      assigneeName: user.name,
      unitName: units.name,
      phaseName: phases.name,
      comment: matchingComment,
      attachedNames,
    })
    .from(tasks)
    .leftJoin(user, eq(user.id, tasks.assignedTo))
    .leftJoin(units, eq(units.id, tasks.unitId))
    .leftJoin(phases, eq(phases.id, tasks.phaseId))
    .where(and(
      eq(tasks.projectId, project.id),
      // Without a search, list what is left to do.
      terms.length === 0 ? sql`${tasks.status} <> 'done'` : undefined,
      hasEveryTerm(terms, tasks.title, tasks.description, user.name, units.name, phases.name, comments, attachedNames),
    ))
    .orderBy(
      titleFirst(terms, tasks.title),
      sql`case when ${tasks.status} = 'done' then 1 else 0 end`,
      sql`case when ${tasks.assignedTo} = ${viewer.id} then 0 else 1 end`,
      sql`${tasks.dueDate} asc nulls last`,
      desc(tasks.updatedAt),
      asc(tasks.id),
    )
    .limit(limit + 1), limit);

  return {
    key: "tasks",
    label: terms.length === 0 ? "To do in this project" : "Tasks",
    hasMore: found.hasMore,
    hits: found.rows.map((task) => {
      const done = task.status === "done";
      const status = { todo: null, in_progress: "In progress", review: "Review", done: "Done" }[task.status];
      const explained = matchesAllTerms(
        compact([task.title, task.assigneeName, task.unitName, task.phaseName]).join(" "), terms);
      const comment = searchSnippet(task.comment, terms);
      const attached = searchSnippet(task.attachedNames, terms);
      return {
        id: `task:${task.id}`,
        kind: done ? "task_done" as const : "task" as const,
        title: task.title,
        detail: compact([
          status,
          !task.assignedTo ? "Not assigned" : task.assignedTo === viewer.id ? "Assigned to you" : task.assigneeName,
          task.unitName,
          task.phaseName,
        ]),
        snippet: explained ? null
          : searchSnippet(task.description, terms)
            ?? (comment ? `Comment: ${comment}` : attached ? `Attached: ${attached}` : null),
        dueDate: done ? null : task.dueDate,
        // `run=all` keeps tasks from every print run on the board.
        href: `/projects/${project.slug}/tasks?run=all&task=${task.id}`,
        opens: "page" as const,
      };
    }),
  };
}

/**
 * The part of `canAccessFile` that applies whatever else a file is attached to:
 * a file shared in a private conversation stays inside that conversation.
 */
function insidePrivateChatBoundary(viewerId: string) {
  const shares = (condition: SQL | undefined) => db
    .select({ one: sql`1` })
    .from(sql`${fileAttachments} as chat_share`)
    .innerJoin(chatMessages, sql`${chatMessages.id} = chat_share.target_id`)
    .innerJoin(chatChannels, eq(chatChannels.id, chatMessages.channelId))
    .where(and(
      sql`chat_share.target_type = 'message' and chat_share.file_id = ${files.id}`,
      sql`${chatChannels.kind} <> 'general'`,
      condition,
    ));
  return or(notExists(shares(undefined)), exists(shares(channelAccessCondition(viewerId))));
}

const FILE_PLACES = {
  project: "Project resources",
  rights_item: "Rights & MOUs",
  budget_item: "Budget",
  license_fee_payment: "License fee",
  print_quote: "Printer quote",
  print_payment: "Printer payment",
  agreement_group: "Shared MoU",
} as const;

async function searchFiles({ project, viewer, terms, limit }: Scope): Promise<ProjectSearchGroup> {
  const manager = canManage(viewer.role);
  const inProject = (type: typeof fileAttachments.$inferSelect["targetType"], ids: SQLWrapper) =>
    and(eq(fileAttachments.targetType, type), sql`${fileAttachments.targetId} in ${ids}`);
  const uploaded = db
    .select({
      fileId: files.id,
      name: files.originalName,
      mimeType: files.mimeType,
      sizeBytes: files.sizeBytes,
      notes: fileAttachments.notes,
      label: fileAttachments.label,
      targetType: fileAttachments.targetType,
      createdAt: fileAttachments.createdAt,
      taskTitle: tasks.title,
      channelName: chatChannels.name,
      emailSubject: emailMessages.subject,
    })
    .from(fileAttachments)
    .innerJoin(files, eq(files.id, fileAttachments.fileId))
    .leftJoin(tasks, and(eq(fileAttachments.targetType, "task"), eq(tasks.id, fileAttachments.targetId)))
    .leftJoin(chatMessages, and(
      eq(fileAttachments.targetType, "message"),
      eq(chatMessages.id, fileAttachments.targetId),
      isNull(chatMessages.deletedAt),
    ))
    .leftJoin(chatChannels, eq(chatChannels.id, chatMessages.channelId))
    .leftJoin(emailMessages, and(
      eq(fileAttachments.targetType, "email_message"),
      eq(emailMessages.id, fileAttachments.targetId),
    ))
    .where(and(
      eq(files.status, "ready"),
      notInArray(files.purpose, ["donation_import", "sponsorship_invoice"]),
      // Voice messages have generated names, so they only add noise here.
      sql`${fileAttachments.label} is distinct from 'voice'`,
      or(
        and(eq(fileAttachments.targetType, "project"), eq(fileAttachments.targetId, project.id)),
        eq(tasks.projectId, project.id),
        inProject("rights_item", sql`(select ${rightsItems.id} from ${rightsItems} where ${rightsItems.projectId} = ${project.id})`),
        inProject("budget_item", sql`(select ${budgetItems.id} from ${budgetItems} where ${budgetItems.projectId} = ${project.id})`),
        inProject("license_fee_payment", sql`(select ${licenseFeePayments.id} from ${licenseFeePayments} where ${licenseFeePayments.projectId} = ${project.id})`),
        inProject("print_quote", sql`(select ${printQuotes.id} from ${printQuotes} where ${printQuotes.projectId} = ${project.id})`),
        inProject("print_payment", sql`(select ${printPayments.id} from ${printPayments} where ${printPayments.projectId} = ${project.id})`),
        and(eq(chatChannels.projectId, project.id), channelAccessCondition(viewer.id)),
        manager ? inProject("agreement_group", sql`(select ${sharedMouMemberships.groupId} from ${sharedMouMemberships}
          where ${sharedMouMemberships.projectId} = ${project.id} and ${sharedMouMemberships.active})`) : undefined,
        // Email attachments include logos and signatures, so list them only when searched for.
        manager && can(viewer, "correspondence.view") && terms.length > 0
          ? sql`${emailMessages.threadId} in (select ${emailThreadProjects.threadId} from ${emailThreadProjects} where ${emailThreadProjects.projectId} = ${project.id})`
          : undefined,
      ),
      insidePrivateChatBoundary(viewer.id),
      hasEveryTerm(terms, files.originalName, fileAttachments.notes, fileAttachments.label, tasks.title),
    ))
    .orderBy(titleFirst(terms, files.originalName), desc(fileAttachments.createdAt), asc(fileAttachments.id))
    // One file can be attached in several places; it is listed once below.
    .limit(limit * 3 + 1);
  const linked = db
    .select({
      id: taskDriveFiles.id,
      name: taskDriveFiles.name,
      url: taskDriveFiles.url,
      createdAt: taskDriveFiles.createdAt,
      taskTitle: tasks.title,
    })
    .from(taskDriveFiles)
    .innerJoin(tasks, eq(tasks.id, taskDriveFiles.taskId))
    .where(and(eq(tasks.projectId, project.id), hasEveryTerm(terms, taskDriveFiles.name, tasks.title)))
    .orderBy(titleFirst(terms, taskDriveFiles.name), desc(taskDriveFiles.createdAt), asc(taskDriveFiles.id))
    .limit(limit + 1);
  const [uploadedRows, linkedRows] = await Promise.all([uploaded, linked]);

  const hits = new Map<string, ProjectSearchHit>();
  for (const file of uploadedRows) {
    const id = `file:${file.fileId}`;
    if (hits.has(id)) continue;
    const place = file.targetType === "task" ? `Task: ${file.taskTitle}`
      : file.targetType === "message" ? `Chat: #${file.channelName}`
        : file.targetType === "email_message" ? `Email: ${file.emailSubject ?? "No subject"}`
          : FILE_PLACES[file.targetType];
    const inline = opensInBrowser(file.mimeType);
    hits.set(id, {
      id,
      kind: "file",
      title: file.name,
      detail: [place, formatBytes(file.sizeBytes)],
      snippet: file.notes ? `Note: ${searchSnippet(file.notes, terms) ?? file.notes.slice(0, 140)}` : null,
      date: file.createdAt.toISOString(),
      href: `/api/files/${file.fileId}/download${inline ? "?inline=1" : ""}`,
      opens: inline ? "new_tab" : "download",
    });
  }
  for (const file of linkedRows) {
    if (!/^https:\/\//i.test(file.url)) continue;
    hits.set(`drive:${file.id}`, {
      id: `drive:${file.id}`,
      kind: "drive",
      title: file.name,
      detail: [`Task: ${file.taskTitle}`, "Google Drive"],
      snippet: null,
      date: file.createdAt.toISOString(),
      href: file.url,
      opens: "new_tab",
    });
  }
  const rank = (hit: ProjectSearchHit) => Number(!matchesAllTerms(hit.title, terms));
  const sorted = [...hits.values()].sort((a, b) => rank(a) - rank(b) || (b.date ?? "").localeCompare(a.date ?? ""));
  return {
    key: "files",
    label: terms.length === 0 ? "Newest files" : "Files",
    hits: sorted.slice(0, limit),
    hasMore: sorted.length > limit || uploadedRows.length > limit * 3,
  };
}

/** Passages inside the project's MoU and license documents. */
async function searchAgreementText({ project, viewer, terms, limit }: Scope): Promise<ProjectSearchGroup> {
  const found = page(await db
    .select({
      id: agreementDocumentChunks.id,
      content: agreementDocumentChunks.content,
      section: agreementDocumentChunks.section,
      pageStart: agreementDocumentChunks.pageStart,
      fileId: files.id,
      name: files.originalName,
      mimeType: files.mimeType,
      label: agreementDocuments.label,
    })
    .from(agreementDocumentChunks)
    .innerJoin(agreementDocuments, eq(agreementDocuments.id, agreementDocumentChunks.documentId))
    .innerJoin(files, eq(files.id, agreementDocuments.fileId))
    .where(and(
      eq(agreementDocumentChunks.projectId, project.id),
      eq(files.status, "ready"),
      insidePrivateChatBoundary(viewer.id),
      hasEveryTerm(terms, agreementDocumentChunks.content),
    ))
    .orderBy(asc(agreementDocumentChunks.sourceOrder), asc(agreementDocumentChunks.chunkIndex))
    .limit(limit + 1), limit);
  return {
    key: "agreements",
    label: "Inside agreements",
    hasMore: found.hasMore,
    hits: found.rows.map((chunk) => {
      const pdf = chunk.mimeType === "application/pdf";
      return {
        id: `agreement:${chunk.id}`,
        kind: "agreement" as const,
        title: chunk.name,
        detail: compact([
          chunk.label === "mou" ? "MoU" : "License",
          chunk.pageStart !== null && `Page ${chunk.pageStart}`,
          chunk.section,
        ]),
        snippet: searchSnippet(chunk.content, terms),
        href: pdf
          ? `/api/files/${chunk.fileId}/download?inline=1${chunk.pageStart !== null ? `#page=${chunk.pageStart}` : ""}`
          : `/projects/${project.slug}/rights`,
        opens: pdf ? "new_tab" as const : "page" as const,
      };
    }),
  };
}

async function searchBudgetAndPrint({ project, viewer, terms, limit }: Scope): Promise<ProjectSearchGroup> {
  const base = `/projects/${project.slug}`;
  const editsBudget = can(viewer, "budget.edit");
  const [lines, bills, quotes] = await Promise.all([
    db.select({
      id: budgetItems.id, label: budgetItems.label, notes: budgetItems.notes,
      amount: budgetItems.amount, currency: budgetItems.currency, runId: budgetItems.printRunId,
    }).from(budgetItems)
      .where(and(eq(budgetItems.projectId, project.id), hasEveryTerm(terms, budgetItems.label, budgetItems.notes)))
      .orderBy(titleFirst(terms, budgetItems.label), asc(budgetItems.sortOrder), asc(budgetItems.id)).limit(limit + 1),
    editsBudget ? db.select({
      id: invoices.id, number: invoices.invoiceNumber, recipient: invoices.recipientName,
      description: invoices.description, amount: invoices.amount, currency: invoices.currency,
      status: invoices.status, issueDate: invoices.issueDate,
    }).from(invoices)
      // Shared MoU and sponsorship invoices belong to several books and have their own pages.
      .where(and(eq(invoices.projectId, project.id), isNull(invoices.sharedMouGroupId), isNull(invoices.sponsorshipId),
        hasEveryTerm(terms, invoices.invoiceNumber, invoices.recipientName, invoices.description, invoices.notes)))
      .orderBy(titleFirst(terms, invoices.invoiceNumber), desc(invoices.issueDate), asc(invoices.id)).limit(limit + 1) : [],
    db.select({
      id: printQuotes.id, title: printQuotes.title, invoiceNumber: printQuotes.invoiceNumber, quantity: printQuotes.quantityCps,
      amount: printQuotes.totalAmount, currency: printQuotes.currency, binding: printQuotes.binding,
      textSpec: printQuotes.textSpec, coverSpec: printQuotes.coverSpec, runId: printRuns.id, runTitle: printRuns.title,
    }).from(printQuotes).innerJoin(printRuns, eq(printRuns.id, printQuotes.runId))
      .where(and(eq(printQuotes.projectId, project.id), hasEveryTerm(terms, printQuotes.title, printQuotes.invoiceNumber,
        printRuns.title, printQuotes.binding, printQuotes.textSpec, printQuotes.coverSpec, printQuotes.deliveryLocation)))
      .orderBy(titleFirst(terms, printQuotes.title), desc(printQuotes.createdAt), asc(printQuotes.id)).limit(limit + 1),
  ]);
  const budgetHref = (runId: string | null, anchor: string) => `${base}/budget?run=${runId ?? "main"}#${anchor}`;
  const hits: ProjectSearchHit[] = [
    ...bills.map((bill) => ({
      id: `invoice:${bill.id}`, kind: "invoice" as const,
      title: `Invoice ${bill.number}`,
      detail: compact([money(bill.amount, bill.currency), bill.recipient, bill.status === "void" && "Void"]),
      snippet: searchSnippet(bill.description, terms), date: `${bill.issueDate}T12:00:00`,
      href: `/api/invoices/${bill.id}?inline=1`, opens: "new_tab" as const,
    })),
    ...lines.map((line) => ({
      id: `budget:${line.id}`, kind: "budget" as const, title: line.label,
      detail: compact(["Budget", money(line.amount, line.currency)]),
      snippet: matchesAllTerms(line.label, terms) ? null : searchSnippet(line.notes, terms),
      href: budgetHref(line.runId, "planning"), opens: "page" as const,
    })),
    ...quotes.map((quote) => ({
      id: `quote:${quote.id}`, kind: "quote" as const,
      title: quote.title ?? `Printer quote for ${quote.runTitle}`,
      detail: compact([
        quote.title ? quote.runTitle : null,
        quote.quantity !== null && `${quote.quantity.toLocaleString("en-US")} copies`,
        money(quote.amount, quote.currency),
      ]),
      snippet: searchSnippet(compact([quote.binding, quote.textSpec, quote.coverSpec]).join(", "), terms),
      href: `${base}/print?run=${quote.runId}#print-quote-${quote.id}`, opens: "page" as const,
    })),
  ];
  const rank = (hit: ProjectSearchHit) => Number(!matchesAllTerms(hit.title, terms));
  hits.sort((a, b) => rank(a) - rank(b));
  return { key: "budget", label: "Budget and print", hits: hits.slice(0, limit), hasMore: hits.length > limit };
}

async function searchMessages({ project, viewer, terms, limit }: Scope): Promise<ProjectSearchGroup> {
  const base = `/projects/${project.slug}`;
  const attachedNames = sql<string | null>`(
    select string_agg(${files.originalName}, ' · ') from ${fileAttachments}
      inner join ${files} on ${files.id} = ${fileAttachments.fileId}
      where ${fileAttachments.targetType} = 'message' and ${fileAttachments.targetId} = ${chatMessages.id}
        and ${files.status} = 'ready' and ${fileAttachments.label} is distinct from 'voice')`;
  const [chat, notes, updates] = await Promise.all([
    db.select({
      id: chatMessages.id, content: chatMessages.content, attachedNames, createdAt: chatMessages.createdAt,
      author: user.name, channelId: chatChannels.id, channelName: chatChannels.name,
    }).from(chatMessages)
      .innerJoin(chatChannels, eq(chatChannels.id, chatMessages.channelId))
      .leftJoin(user, eq(user.id, chatMessages.userId))
      .where(and(eq(chatChannels.projectId, project.id), channelAccessCondition(viewer.id), isNull(chatMessages.deletedAt),
        hasEveryTerm(terms, chatMessages.content, user.name, attachedNames)))
      .orderBy(titleFirst(terms, chatMessages.content), desc(chatMessages.id)).limit(limit + 1),
    db.select({
      id: projectSurfaceNotes.id, body: projectSurfaceNotes.body, surface: projectSurfaceNotes.surface,
      createdAt: projectSurfaceNotes.createdAt, author: user.name,
    }).from(projectSurfaceNotes).leftJoin(user, eq(user.id, projectSurfaceNotes.userId))
      .where(and(eq(projectSurfaceNotes.projectId, project.id), hasEveryTerm(terms, projectSurfaceNotes.body, user.name)))
      .orderBy(desc(projectSurfaceNotes.createdAt), asc(projectSurfaceNotes.id)).limit(limit + 1),
    db.select({ id: projectUpdates.id, body: projectUpdates.body, createdAt: projectUpdates.createdAt, author: user.name })
      .from(projectUpdates).leftJoin(user, eq(user.id, projectUpdates.userId))
      .where(and(eq(projectUpdates.projectId, project.id), hasEveryTerm(terms, projectUpdates.body, user.name)))
      .orderBy(desc(projectUpdates.createdAt), asc(projectUpdates.id)).limit(limit + 1),
  ]);
  const line = (text: string | null) => searchSnippet(text, terms) ?? text?.replace(/\s+/g, " ").trim().slice(0, 140);
  const hits: ProjectSearchHit[] = [
    ...chat.map((message) => ({
      id: `chat:${message.id}`, kind: "chat" as const,
      title: line(message.content) || line(message.attachedNames) || "Message",
      detail: compact([message.author ?? "Former teammate", `#${message.channelName}`]),
      snippet: message.content && message.attachedNames ? `Attached: ${message.attachedNames}` : null,
      date: message.createdAt.toISOString(),
      href: `${base}/chat?channel=${message.channelId}&message=${message.id}`, opens: "page" as const,
    })),
    ...notes.map((note) => ({
      id: `note:${note.id}`, kind: "note" as const, title: line(note.body) || "Note",
      detail: [note.author ?? "Former teammate", note.surface === "budget" ? "Budget notes" : "Rights & MOUs notes"],
      snippet: null, date: note.createdAt.toISOString(),
      href: note.surface === "budget" ? `${base}/budget?run=main#operations-notes` : `${base}/rights`, opens: "page" as const,
    })),
    ...updates.map((update) => ({
      id: `update:${update.id}`, kind: "update" as const, title: line(update.body) || "Status update",
      detail: [update.author ?? "Former teammate", "Status update"],
      snippet: null, date: update.createdAt.toISOString(), href: `${base}#status-update`, opens: "page" as const,
    })),
  ].sort((a, b) => b.date.localeCompare(a.date));
  return { key: "messages", label: "Chat, notes and updates", hits: hits.slice(0, limit), hasMore: hits.length > limit };
}

/** Managers only: the caller checks `correspondence.view`. */
async function searchEmail({ project, terms, limit }: Scope): Promise<ProjectSearchGroup> {
  const sentAt = sql`coalesce(${emailMessages.sentAt}, ${emailMessages.createdAt})`;
  // The search index holds text for HTML-only mail; new mail may not be indexed yet.
  const body = sql<string | null>`coalesce(${emailSearch.authoredText}, ${emailMessages.bodyText}, ${emailMessages.snippet})`;
  const threads = db
    .selectDistinctOn([emailMessages.threadId], {
      threadId: emailMessages.threadId,
      messageId: emailMessages.id,
      subject: sql<string | null>`coalesce(${emailThreads.subject}, ${emailMessages.subject})`.as("thread_subject"),
      from: emailMessages.fromAddr,
      body: body.as("matching_body"),
      sentAt: sql<string>`to_char(${sentAt}, 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`.as("sent_iso"),
    })
    .from(emailMessages)
    .innerJoin(emailThreads, eq(emailThreads.id, emailMessages.threadId))
    .innerJoin(emailThreadProjects, and(
      eq(emailThreadProjects.threadId, emailThreads.id),
      eq(emailThreadProjects.projectId, project.id),
    ))
    .leftJoin(emailSearch, eq(emailSearch.messageId, emailMessages.id))
    .where(hasEveryTerm(terms, emailThreads.subject, emailMessages.subject, emailMessages.fromAddr, body))
    .orderBy(emailMessages.threadId, sql`${sentAt} desc`)
    .as("threads");
  const found = page(await db.select().from(threads)
    .orderBy(titleFirst(terms, threads.subject), desc(threads.sentAt), asc(threads.threadId))
    .limit(limit + 1), limit);
  return {
    key: "email",
    label: "Email",
    hasMore: found.hasMore,
    hits: found.rows.map((row) => ({
      id: `email:${row.messageId}`,
      kind: "email" as const,
      title: row.subject || "No subject",
      detail: compact([row.from]),
      snippet: searchSnippet(row.body, terms),
      date: row.sentAt,
      href: `/correspondence/${row.threadId}?message=${row.messageId}#message-${row.messageId}`,
      opens: "page" as const,
    })),
  };
}

/**
 * Everything in one project that this person may open and that contains every
 * typed word. With no words, lists what is left to do and the newest files.
 * Each source applies the same access rule as the page that shows it.
 */
export async function searchProject(input: {
  project: { id: string; slug: string };
  viewer: Viewer;
  query: string;
  view: ProjectSearchView;
}): Promise<ProjectSearchGroup[]> {
  const terms = projectSearchTerms(input.query);
  // One letter is not a search yet; do not answer it with unrelated records.
  if (terms.length === 0 && input.query.trim()) return [];
  const scope: Scope = {
    project: input.project, viewer: input.viewer, terms,
    limit: input.view === "all" ? PREVIEW_LIMIT : VIEW_LIMIT,
  };
  const wants = (view: ProjectSearchView) => input.view === "all" || input.view === view;
  const searching = terms.length > 0;

  // Two short rounds keep one search from holding most of the connection pool.
  const first = await Promise.all([
    wants("tasks") ? searchTasks(scope) : null,
    wants("files") ? searchFiles(scope) : null,
    wants("files") && searching ? searchAgreementText(scope) : null,
  ]);
  const second = await Promise.all([
    input.view === "all" && searching ? searchBudgetAndPrint(scope) : null,
    wants("messages") && searching ? searchMessages(scope) : null,
    wants("messages") && searching && can(input.viewer, "correspondence.view") ? searchEmail(scope) : null,
  ]);
  return [...first, ...second].filter((group): group is ProjectSearchGroup => group !== null && group.hits.length > 0);
}
