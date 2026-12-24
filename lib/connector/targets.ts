import "server-only";

import { createHash } from "node:crypto";
import { and, asc, desc, eq, ilike, inArray, isNotNull, or, sql } from "drizzle-orm";
import { lineAmount } from "@/lib/budget/compute";
import { canAccessFile } from "@/lib/chat/access";
import { channelAccessCondition } from "@/lib/chat/access-sql";
import { db } from "@/lib/db";
import { chatChannels, fileAttachments, files, projectBudgetSettings, projectManagers, projectMembers, projectRoles, projects, rightsItems, tasks, user, workspaceSettings } from "@/lib/db/schema";
import { getCorrespondenceAddress } from "@/lib/gmail/config";
import { listProjectPeople } from "@/lib/projects/people";
import { escapeLikePattern } from "@/lib/tasks/search";
import { connectorResourceUrl } from "./config";
import { withOperationOwner } from "@/lib/auth/operation-actor";
import { createProjectFromExisting, previewProjectFromExisting } from "@/lib/projects/create-from-project";
import { replyContext } from "@/lib/email/queries";
import { emailThreads, partners } from "@/lib/db/schema";
import { getWorkspaceSettings } from "@/lib/workspace/queries";
import { createProjectFromBlueprint } from "@/lib/projects/create-from-blueprint";
import { blueprintBudgetTotals } from "@/lib/projects/project-blueprint";
import { prepareWiki } from "./knowledge";
import { prepareWork } from "./work";
import { prepareFinance, prepareInvoiceEmail } from "./finance";
import { prepareCommunication } from "./correspondence";
import { describe, resolveProject, type Approved } from "./change-review";
import { prepareSetup } from "./project-setup";
import { projectSource } from "./uploads";
import { operations, channelPost, tagRecipient, parseOperation, RequestError, type Operation } from "./operations";

const channelFields = {
  channelId: chatChannels.id, name: chatChannels.name, kind: chatChannels.kind,
  project: projects.slug, projectTitle: projects.title,
};
function channelFilter(userId: string) {
  return and(inArray(chatChannels.kind, ["general", "project", "custom"]), channelAccessCondition(userId));
}
const matching = (query?: string) => "%" + escapeLikePattern(query ?? "") + "%";

export function listChannels(userId: string, query?: string) {
  return db.select(channelFields).from(chatChannels).leftJoin(projects, eq(projects.id, chatChannels.projectId))
    .where(and(channelFilter(userId), query ? or(ilike(chatChannels.name, matching(query)),
      ilike(projects.title, matching(query))) : undefined))
    .orderBy(asc(chatChannels.name)).limit(100);
}

/** Work roles are the jobs assigned on this project, never a person's global skills or defaults. */
export async function projectTeam(project: string) {
  const [row] = await db.select({ id: projects.id }).from(projects).where(eq(projects.slug, project));
  if (!row) throw new RequestError("Choose a project from find_projects.");
  const [people, managers, jobs] = await Promise.all([
    listProjectPeople(row.id),
    db.select({ id: projectManagers.userId }).from(projectManagers).where(eq(projectManagers.projectId, row.id)),
    db.select({ id: projectMembers.userId, label: projectRoles.label }).from(projectMembers)
      .innerJoin(projectRoles, eq(projectRoles.id, projectMembers.projectRoleId))
      .where(eq(projectMembers.projectId, row.id)).orderBy(asc(projectRoles.label)),
  ]);
  return people.map(({ id, name }) => ({
    id, name, membership: managers.some(m => m.id === id) ? "Project manager" : "Project member",
    workRoles: jobs.filter(job => job.id === id).map(job => job.label),
  }));
}

export async function channelRoster(userId: string, channelId: string) {
  const [channel] = await db.select(channelFields).from(chatChannels)
    .leftJoin(projects, eq(projects.id, chatChannels.projectId))
    .where(and(channelFilter(userId), eq(chatChannels.id, channelId)));
  if (!channel) throw new RequestError("Choose a channel returned by list_channels.");
  const members = await db.select({ id: user.id, name: user.name, email: user.email })
    .from(user).innerJoin(chatChannels, eq(chatChannels.id, channelId))
    .where(and(eq(user.isActive, true), eq(user.isBot, false), channelAccessCondition(user.id), channelFilter(userId)))
    .orderBy(asc(user.id));
  if (!members.some(m => m.id === userId)) throw new RequestError("Channel access changed.");
  return { channel, members };
}

export async function projectLinks(userId: string, project: string, query?: string) {
  const rows = await db.select({ id: files.id, name: files.originalName }).from(files)
    .innerJoin(fileAttachments, eq(fileAttachments.fileId, files.id))
    .innerJoin(projects, eq(projects.id, fileAttachments.targetId))
    .where(and(eq(projects.slug, project), eq(fileAttachments.targetType, "project"),
      eq(files.purpose, "workspace_attachment"), eq(files.status, "ready"), ilike(files.originalName, matching(query))))
    .orderBy(desc(files.createdAt)).limit(20);
  const links = [];
  const origin = connectorResourceUrl();
  for (const file of rows) {
    if (await canAccessFile(file.id, userId)) {
      links.push({ fileId: file.id, name: file.name, location: origin ? new URL("/api/files/" + file.id + "/download", origin).href : "/api/files/" + file.id + "/download" });
    }
  }
  return links;
}

const availableTask = (userId: string) => or(isNotNull(tasks.projectId), eq(tasks.assignedTo, userId));
export function findTasks(userId: string, query?: string, project?: string) {
  return db.select({ taskId: tasks.id, title: tasks.title, status: tasks.status, project: projects.slug,
    dueDate: tasks.dueDate, priority: tasks.priority, assigneeId: tasks.assignedTo }).from(tasks)
    .leftJoin(projects, eq(projects.id, tasks.projectId))
    .where(and(project ? eq(projects.slug, project) : eq(tasks.assignedTo, userId), ilike(tasks.title, matching(query))))
    .orderBy(desc(tasks.updatedAt)).limit(50);
}
const active = and(eq(user.isActive, true), eq(user.isBot, false));
export function findTeammates(query: string) {
  return db.select({ id: user.id, name: user.name }).from(user)
    .where(and(active, ilike(user.name, matching(query)))).orderBy(asc(user.name)).limit(50);
}

const labels: Record<string, string> = {
  title: "Title", description: "Details", priority: "Priority", dueDate: "Due date", status: "New status",
  kind: "Project type", completionDate: "Proposed completion", label: "Cost", group: "Group", unit: "Unit",
  quantity: "Quantity", unitPrice: "Internal unit price", partnerUnitPrice: "Partner unit price",
  to: "To", subject: "Subject", body: "Message", from: "From", direction: "Direction",
};

// Resolve IDs before displaying a request and again before executing it. Never take
// target descriptions, a sender, a tool name or replacement input from the review form.
export async function prepareAction(operation: Operation, input: unknown, userId: string) {
  const parsed = parseOperation(operation, input);
  let taskSnapshot;
  let previousDate;
  let reviewedCurrency;
  const args: Record<string, unknown> = { ...parsed };
  const preview: { label: string; value: string }[] = [];
  const add = (label: string, value: string) => preview.push({ label, value });
  const versions: unknown[] = [];
  let setup;
  let run: Approved | undefined;
  const review = { show: add, track: (value: unknown) => versions.push(value) };
  if (operation === "wiki_change") {
    run = await prepareWiki(operations.wiki_change.schema.parse(parsed), review);
  } else if (operation === "project_plan") {
    const { plan, currency } = operations.project_plan.schema.parse(parsed);
    const settings = await getWorkspaceSettings();
    if (currency !== settings.defaultCurrency) throw new RequestError("The workspace uses " + settings.defaultCurrency + ". Confirm amounts in that currency.");
    const { internalCents, partnerCents } = blueprintBudgetTotals(plan.budgetLines);
    if (![internalCents, partnerCents].every(total => Number.isSafeInteger(total) && total <= 1e11)) throw new RequestError("Check the budget totals.");
    describe({ ...plan, sourceLanguage: plan.sourceLanguage ?? settings.sourceLanguage,
      targetLanguage: plan.targetLanguage ?? settings.targetLanguage,
      deductionPercent: plan.deductionPercent ?? settings.defaultFundingDeductionBps / 100 }, review);
    add("Estimated cost", currency + " " + (internalCents / 100).toFixed(2));
    add("Partner quote", currency + " " + (partnerCents / 100).toFixed(2));
    const matches = plan.partnerName ? await db.select({ id: partners.id, name: partners.name }).from(partners)
      .where(sql`lower(${partners.name}) = lower(${plan.partnerName})`).limit(2) : [];
    if (matches.length > 1) throw new RequestError("Several partners match. Omit the partner and confirm the directory entry in Sastra.");
    if (plan.partnerName) add("Directory link", matches[0]?.name ?? "Name only. No matching organization.");
    versions.push(matches);
    run = () => createProjectFromBlueprint(plan, { partnerId: matches[0]?.id ?? null, currency });
  } else if (operation === "work_change") {
    run = await prepareWork(operations.work_change.schema.parse(parsed), userId, review);
  } else if (operation === "finance_change") {
    run = await prepareFinance(operations.finance_change.schema.parse(parsed), review);
  } else if (operation === "communication_change") {
    run = await prepareCommunication(operations.communication_change.schema.parse(parsed), userId, review);
  } else if (operation === "send_invoice") {
    run = await prepareInvoiceEmail(operations.send_invoice.schema.parse(parsed), review);
  } else if (operation === "copy_project") {
    const { project, ...fields } = operations.copy_project.schema.parse(parsed);
    const source = await resolveProject(project);
    const data = { sourceProjectId: source.id, ...fields };
    const plan = await withOperationOwner(userId, () => previewProjectFromExisting(data));
    add("New project", plan.description);
    versions.push(plan.fingerprint);
    run = async () => (await createProjectFromExisting(data, plan.fingerprint)).projectId;
  } else if (operation === "project_setup") {
    setup = await prepareSetup(operations.project_setup.schema.parse(parsed), userId);
    preview.push(...setup.preview);
    versions.push(setup.digest);
  } else if ("recipientId" in parsed) {
    const members = await db.select({ id: user.id, name: user.name, email: user.email }).from(user)
      .where(and(active, or(eq(user.id, parsed.recipientId), eq(user.id, userId))));
    const person = members.find(member => member.id === parsed.recipientId);
    if (!person || userId === parsed.recipientId) throw new RequestError("Choose another active teammate.");
    args.recipientName = person.name;
    args.recipientEmail = person.email;
    add("Private to", person.name + " (" + person.email + ")");
    if (parsed.project) {
      const member = (await projectTeam(parsed.project)).find(p => p.id === parsed.recipientId);
      if (!member) throw new RequestError("Choose someone assigned to this project.");
      add("Project role", [parsed.project, member.membership, ...member.workRoles].join(" · "));
      versions.push(member);
    }
    const content = tagRecipient(parsed.message ?? "", person, members);
    args.message = content;
    add("Message", content);
    if (parsed.projectFileId) {
      const source = await projectSource(userId, parsed.projectFileId);
      add("Copy from", source.project + " · Original project access stays the same.");
      versions.push(source.file.id, source.file.originalName, source.file.sizeBytes, source.file.r2Key);
    }
    if (parsed.attachment) {
      add("Attachment", parsed.attachment.name);
      add("Type", parsed.attachment.mime);
      add("Size", parsed.attachment.size.toLocaleString("en-US") + " bytes");
      add("SHA-256", parsed.attachment.sha256);
    }
  } else if ("channelId" in parsed) {
    const { channel, members } = await channelRoster(userId, parsed.channelId);
    const { mentions, content } = channelPost(parsed, members, userId);
    add("Channel", "#" + channel.name + (channel.projectTitle && channel.projectTitle !== channel.name ? " · " + channel.projectTitle : ""));
    add("Audience", (channel.kind === "general" ? "All teammates" : "Channel members") + " (" + members.length + ")");
    if (parsed.project && channel.project && parsed.project !== channel.project) {
      throw new RequestError("Choose a channel for the same project.");
    }
    const project = channel.project ?? parsed.project;
    const team = project && mentions.length ? await projectTeam(project) : [];
    if (parsed.project && parsed.mentionUserIds?.some(id => !team.some(person => person.id === id))) {
      throw new RequestError("Choose a teammate assigned to that project.");
    }
    if (parsed.project && !channel.project) add("Project for tags", parsed.project);
    if (mentions.length) add("Notify", mentions.map((mention, i) => {
      const person = team.find(m => m.id === parsed.mentionUserIds?.[i]);
      return person ? [mention, person.membership, ...person.workRoles].join(" · ") : mention;
    }).join("\n"));
    add("Message", content);
    versions.push(channel, members.map(m => m.id));
    args.content = content;
  } else {
    if ("project" in parsed && parsed.project) {
      const [p] = await db.select({ id: projects.id, title: projects.title, slug: projects.slug })
        .from(projects).where(eq(projects.slug, parsed.project));
      if (!p) throw new RequestError("Choose a project from find_projects.");
      add("Project", p.title + " (" + p.slug + ")");
      versions.push(p.id);
      if ("sha256" in parsed) {
        add("File", parsed.name);
        add("Type", parsed.mime);
        add("Size", parsed.size.toLocaleString("en-US") + " bytes");
        add("Access", "All active workspace members can download this new file.");
        add("SHA-256", parsed.sha256);
      }
      if (operation === "set_project_completion_date") {
        const [agreement] = await db.select({ id: rightsItems.id }).from(rightsItems)
          .where(and(eq(rightsItems.projectId, p.id), isNotNull(rightsItems.completeByDate))).limit(1);
        if (agreement) throw new RequestError("A signed agreement already sets the completion deadline.");
        const [current] = await db.select({ date: projects.proposedCompletionDate }).from(projects).where(eq(projects.id, p.id));
        previousDate = current.date;
        add("Current proposal", previousDate ?? "No date set");
      }
      if ("unitPrice" in parsed) {
        const [currency] = await db.select({ project: projectBudgetSettings.currency, fallback: workspaceSettings.defaultCurrency })
          .from(workspaceSettings).leftJoin(projectBudgetSettings, eq(projectBudgetSettings.projectId, p.id))
          .where(eq(workspaceSettings.id, "workspace"));
        const code = currency.project ?? currency.fallback;
        reviewedCurrency = code;
        add("Internal cost", code + " " + lineAmount(parsed.quantity, parsed.unitPrice));
        add("Partner amount", code + " " + lineAmount(parsed.quantity, parsed.partnerUnitPrice));
      }
      delete args.project;
      args.projectId = p.id;
    }
    if ("taskId" in parsed) {
      const [task] = await db.select({ createdBy: tasks.createdBy, title: tasks.title, project: projects.slug, projectId: tasks.projectId,
        assignedTo: tasks.assignedTo, updated: tasks.updatedAt }).from(tasks)
        .leftJoin(projects, eq(projects.id, tasks.projectId))
        .where(and(eq(tasks.id, parsed.taskId), availableTask(userId)));
      if (!task) throw new RequestError("Choose an available task.");
      add("Task", task.title + " (" + (task.project ?? "personal") + ")");
      taskSnapshot = task;
      versions.push({ title: task.title, project: task.project, projectId: task.projectId, assignedTo: task.assignedTo, updated: task.updated });
    }
    if ("assigneeId" in parsed && parsed.assigneeId) {
      const [person] = await db.select({ name: user.name, email: user.email }).from(user)
        .where(and(active, eq(user.id, parsed.assigneeId)));
      if (!person) throw new RequestError("Choose an active teammate.");
      add("Assign to", person.name + " (" + person.email + ")");
    } else if (operation === "create_task") add("Assign to", "You");
    if (operation === "draft_email") {
      const address = await getCorrespondenceAddress();
      if (!address) throw new RequestError("Set up correspondence email in Sastra first.");
      add("From", address);
      const email = operations.draft_email.schema.parse(parsed);
      if (email.ccEmails?.length) add("Cc", email.ccEmails.join(", "));
      const threadId = email.threadId;
      if (threadId) {
        const [thread] = await db.select({ subject: emailThreads.subject, last: emailThreads.lastMessageAt })
          .from(emailThreads).where(eq(emailThreads.id, threadId));
        const reply = await withOperationOwner(userId, () => replyContext(threadId));
        if (!thread || !reply) throw new RequestError("Check the correspondence thread.");
        add("Reply in", thread.subject ?? threadId);
        versions.push(thread, reply);
        Object.assign(args, reply);
      }
    }
    for (const [key, label] of Object.entries(labels)) {
      if (args[key] !== undefined) add(label, String(args[key]));
    }
  }
  const fingerprint = createHash("sha256").update(JSON.stringify([operation, parsed, preview, versions])).digest("hex");
  if (JSON.stringify(preview).length > 48000) throw new RequestError("Split this change into smaller reviews.");
  return { args, preview, fingerprint, taskSnapshot, previousDate, reviewedCurrency, setup, run };
}
