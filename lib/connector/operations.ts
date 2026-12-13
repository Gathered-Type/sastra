import { z } from "zod";
import { findMentionedIds, handlesFor, hasChannelMention, tokenizeMentions, type MentionUser } from "@/lib/mentions/parse";
import { CONNECTOR_PATH, connectorResourceUrl } from "./config";
import type { Permission } from "./permissions";

export class RequestError extends Error {}

// Keep Unicode checks server-side. A Zod regex is published as a JSON Schema
// pattern, where clients without Unicode property escapes can reject tools/list.
const text = (max: number) => z.string().trim().min(1).max(max)
  .refine(value => !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value));
const body = z.string().trim().min(1).max(8000)
  .refine(value => !/[\u202a-\u202e\u2066-\u2069]/u.test(value) && !/\p{Cc}/u.test(value.replace(/[\n\t]/g, "")));
export const project = text(200).describe("Project identifier from find_projects.");
const title = text(250);
const dueDate = z.iso.date().optional();
const priority = z.enum(["low", "medium", "high", "urgent"]).optional();
const taskId = z.uuid();
const assigneeId = text(200);
const description = body.optional();
const price = z.number().min(0).max(100000000).multipleOf(0.0001);
const location = text(2048).refine((value) => {
  if (!value.includes("://")) return !/^[a-z]+:/i.test(value);
  try {
    const url = new URL(value);
    if (url.username || url.password || /\s/.test(value)) return false;
    if (url.protocol === "https:") return true;
    // The resource helper permits HTTP only for a loopback installation.
    return url.protocol === "http:" && url.origin + CONNECTOR_PATH === connectorResourceUrl() &&
      /^\/api\/files\/[0-9a-f-]{36}\/download$/.test(url.pathname) && !url.search && !url.hash;
  } catch { return false; }
}, "Use a file path or an HTTPS link.");
export const requestKey = z.string().regex(/^[a-zA-Z0-9_-]{8,100}$/)
  .describe("Unique key for this request. Reuse exactly on retries.");

export const directFields = {
  recipientId: text(200).describe("One active teammate ID from find_teammates or get_project_team."),
  message: body.optional().describe("Plain text. Sastra tags the recipient automatically. Required unless sending an attachment."),
  project: project.optional().describe("Provide the project when choosing the recipient by assigned work role."),
};
const fileMetadata = { name: text(200), mime: text(150), size: z.number().int().positive(), sha256: text(64) };

export const operations = {
  direct_message: {
    permission: "direct", title: "Send private message",
    schema: z.strictObject({ ...directFields, attachment: z.strictObject(fileMetadata).optional(),
      projectFileId: z.uuid().optional() }),
  },
  // Internal metadata only. File bytes and temporary download URLs must never enter the request log.
  project_file: {
    permission: "uploads", title: "Attach file to project",
    schema: z.strictObject({ project, ...fileMetadata }),
  },
  channel_message: {
    permission: "chat", title: "Send channel message",
    schema: z.strictObject({
      channelId: z.uuid(), project: project.optional().describe("Project for role-based tags, including in team channels."),
      message: body.describe("Plain text without @tags. Use mentionUserIds instead."),
      mentionUserIds: z.array(assigneeId).max(10).optional(),
      fileLocation: location.optional().describe("Optional HTTPS link or file path to append on a separate line."),
    }),
  },
  create_task: {
    permission: "tasks", title: "Create task",
    schema: z.strictObject({ title, description, project: project.optional(), assigneeId: assigneeId.optional(), dueDate, priority }),
  },
  update_task: {
    permission: "tasks", title: "Edit task",
    schema: z.strictObject({ taskId, title: title.optional(), description, dueDate, priority }),
  },
  assign_task: {
    permission: "tasks", title: "Assign task",
    schema: z.strictObject({ taskId, assigneeId }),
  },
  set_task_status: {
    permission: "tasks", title: "Change task status",
    schema: z.strictObject({ taskId, status: z.enum(["todo", "in_progress", "review", "done"]) }),
  },
  create_project: {
    permission: "projects", title: "Create project",
    schema: z.strictObject({ title, kind: z.enum(["book", "article", "podcast", "video_series", "other"]), description, dueDate, priority }),
  },
  set_project_completion_date: {
    permission: "projects", title: "Set proposed project completion date",
    schema: z.strictObject({ project, completionDate: z.iso.date() }),
  },
  add_budget_line: {
    permission: "budget", title: "Add budget line",
    schema: z.strictObject({ project, label: text(200), group: z.enum(["book_publishing", "additional_media"]),
      unit: z.enum(["words", "pages", "cover", "project", "flat"]), quantity: z.number().positive().max(100000000).multipleOf(0.01),
      unitPrice: price, partnerUnitPrice: price }),
  },
  draft_email: {
    permission: "email", title: "Send email",
    schema: z.strictObject({ to: z.email().max(254), subject: title, body }),
  },
  log_correspondence: {
    permission: "email", title: "Log correspondence",
    schema: z.strictObject({ project: project.optional(), subject: title, from: text(254), body, direction: z.enum(["inbound", "outbound"]) }),
  },
} as const satisfies Record<string, {permission: Permission; title: string; schema: z.ZodObject}>;

export type Operation = keyof typeof operations;
export function isOperation(name: string): name is Operation {
  return Object.hasOwn(operations, name);
}

export function parseOperation(name: Operation, raw: unknown) {
  const args = operations[name].schema.parse(raw);
  if ("recipientId" in args && !args.message && !args.attachment) throw new RequestError("Include a message or attachment.");
  if (name === "update_task" && Object.keys(args).length === 1) throw new RequestError("Specify a task change.");
  return args;
}

// Use the same handles and token boundaries as the chat renderer. The ID
// comes from the reviewed destination, never from guessing who a name means.
export function tagRecipient(message: string, recipient: MentionUser, members: MentionUser[]) {
  const name = recipient.name.trim();
  const tag = "@" + name;
  const ambiguous = (handle: string) => members.some(other => other.id !== recipient.id &&
    handlesFor(other).some(value => value.toLowerCase() === handle.toLowerCase()));
  if (!name || ambiguous(name) || hasChannelMention(message, members)) {
    throw new RequestError("Choose an unambiguous recipient and omit channel-wide mentions.");
  }
  let content = message;
  const existing = tokenizeMentions(message, members).filter(segment => segment.type === "mention");
  if (!existing.length) {
    // Turn a leading greeting into a mention without repeating the person's name.
    const greeting = /^(?:(?:hi|hello|hey|dear)\s+)?/i.exec(message)![0];
    const start = message.slice(greeting.length);
    const addressed = [name, name.split(/\s+/)[0]].find(handle =>
      start.slice(0, handle.length).toLowerCase() === handle.toLowerCase() &&
      (!start.slice(handle.length) || /^[,!:?។，]/.test(start.slice(handle.length))));
    content = addressed ? greeting + tag + start.slice(addressed.length) : [tag, message].filter(Boolean).join("\n");
  }
  const mentions = tokenizeMentions(content, members).filter(segment => segment.type === "mention");
  if (mentions.length !== 1 || mentions[0].user.id !== recipient.id ||
    ambiguous(mentions[0].text.slice(1)) || hasChannelMention(content, members)) {
    throw new RequestError("Use plain text and let Sastra tag the selected recipient once.");
  }
  return content;
}

export function channelPost(input: z.infer<typeof operations.channel_message.schema>, members: MentionUser[], actor: string) {
  const ids = input.mentionUserIds ?? [];
  const mentions = ids.map(id => {
    const member = members.find(person => person.id === id);
    if (!member || id === actor || members.some(other => other.id !== id &&
      handlesFor(other).some(handle => handle.toLowerCase() === member.name.trim().toLowerCase()))) {
      throw new RequestError("Choose an unambiguous teammate in this channel.");
    }
    return "@" + member.name.trim();
  });
  const addressed = ids.length === 1
    ? tagRecipient(input.message, members.find(person => person.id === ids[0])!, members)
    : [mentions.join(" "), input.message].filter(Boolean).join("\n");
  const content = [addressed, input.fileLocation].filter(Boolean).join("\n");
  const actual = findMentionedIds(content, members);
  if (hasChannelMention(content, members) || actual.length !== ids.length || actual.some((id, i) => id !== ids[i])) {
    throw new RequestError("Use only explicit teammate tags. Channel-wide mentions are unavailable.");
  }
  return { content, mentions };
}
