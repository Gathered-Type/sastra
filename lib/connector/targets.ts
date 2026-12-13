import "server-only";

import { createHash } from "node:crypto";
import { and, asc, desc, eq, ilike, inArray, isNotNull, or } from "drizzle-orm";
import { lineAmount } from "@/lib/budget/compute";
import { canAccessFile } from "@/lib/chat/access";
import { channelAccessCondition } from "@/lib/chat/access-sql";
import { db } from "@/lib/db";
import { chatChannels, fileAttachments, files, projectBudgetSettings, projectManagers, projectMembers, projectRoles, projects, tasks, user, workspaceSettings } from "@/lib/db/schema";
import { getCorrespondenceAddress } from "@/lib/gmail/config";
import { listProjectPeople } from "@/lib/projects/people";
import { escapeLikePattern } from "@/lib/tasks/search";
import { connectorResourceUrl } from "./config";
import { projectSource } from "./uploads";
import { channelPost, tagRecipient, parseOperation, RequestError, type Operation } from "./operations";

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
  for (const file of rows) {
    if (await canAccessFile(file.id, userId)) {
      links.push({ fileId: file.id, name: file.name, location: new URL("/api/files/" + file.id + "/download", connectorResourceUrl()!).href });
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
  const args: Record<string, unknown> = { ...parsed };
  const preview: { label: string; value: string }[] = [];
  const add = (label: string, value: string) => preview.push({ label, value });
  const versions: unknown[] = [];
  if ("recipientId" in parsed) {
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
      if ("unitPrice" in parsed) {
        const [currency] = await db.select({ project: projectBudgetSettings.currency, fallback: workspaceSettings.defaultCurrency })
          .from(workspaceSettings).leftJoin(projectBudgetSettings, eq(projectBudgetSettings.projectId, p.id))
          .where(eq(workspaceSettings.id, "workspace"));
        const code = currency.project ?? currency.fallback;
        add("Internal cost", code + " " + lineAmount(parsed.quantity, parsed.unitPrice));
        add("Partner amount", code + " " + lineAmount(parsed.quantity, parsed.partnerUnitPrice));
      }
      delete args.project;
      if (operation === "log_correspondence") args.projectSlug = p.slug;
      else args.projectId = p.id;
    }
    if ("taskId" in parsed) {
      const [task] = await db.select({ title: tasks.title, project: projects.slug, projectId: tasks.projectId,
        assignedTo: tasks.assignedTo, updated: tasks.updatedAt }).from(tasks)
        .leftJoin(projects, eq(projects.id, tasks.projectId))
        .where(and(eq(tasks.id, parsed.taskId), availableTask(userId)));
      if (!task) throw new RequestError("Choose an available task.");
      add("Task", task.title + " (" + (task.project ?? "personal") + ")");
      versions.push(task);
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
    }
    for (const [key, label] of Object.entries(labels)) {
      if (args[key] !== undefined) add(label, String(args[key]));
    }
  }
  const fingerprint = createHash("sha256").update(JSON.stringify([operation, parsed, preview, versions])).digest("hex");
  return { args, preview, fingerprint };
}
