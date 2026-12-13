import "server-only";

import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { logger } from "@/lib/logger";
import { copyProjectFile } from "./uploads";
import { readUpload, suppliedFile, generatedFile, suppliedDirectFile, generatedDirectFile } from "./upload-input";
import { decideRequest } from "./decision";
import { reviewCard, cardTypes, type CardType } from "./review-proof";
import { registerReviewResource, reviewUri } from "./review-widget";
import { directFields, operations, project, RequestError, requestKey, type Operation } from "./operations";
import { connectorPermissions, permissionKeys, type Permission } from "./permissions";
import { requestStatus, submitRequest } from "./requests";
import type { ConnectorRequestContext } from "./server";
import { channelRoster, findTasks, findTeammates, listChannels, projectLinks, projectTeam } from "./targets";

// Each native attachment can occupy 50 MB plus the transfer buffer. Bound
// these transfers across all stateless MCP requests in this server process.
let transfers = 0;
const query = z.string().trim().min(1).max(100);
export function registerActionTools(server: McpServer, context: ConnectorRequestContext) {
  const { userId, clientId, permissions } = context;
  // Clients can save tools/list on first connection, before the user has
  // granted anything. Keep definitions stable and guard each invocation with
  // the verified permissions loaded for this HTTP request.
  const enabledTools: string[] = [];
  registerReviewResource(server);
  // Only the isolated card receives the short-lived proof. Never return it
  // through content, structuredContent, status lookups or logs.
  for (const operation of Object.keys(cardTypes) as CardType[]) {
    server.registerTool(cardTypes[operation].tool, {
      description: "Submit the user's decision from the Sastra review card.",
      inputSchema: z.strictObject({ requestId: z.uuid(), decision: z.enum(["approve", "decline"]), proof: z.string().max(100) }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
      _meta: { ui: { visibility: ["app"] }, "openai/visibility": "private", "openai/widgetAccessible": true },
    }, async ({ requestId, decision, proof }) => {
      try {
        const result = await decideRequest(requestId, decision, { source: "card", context, proof, operation });
        if (!result.error) {
          const data = await requestStatus(context, requestId);
          return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data };
        }
      } catch {
        logger.warn("Assistant review unavailable", { userId, clientId });
      }
      return { isError: true, content: [{ type: "text", text: "Check the request status in Sastra before trying again." }] };
    });
  }

  function tool<T extends z.ZodObject>(anyOf: Permission[], name: string, description: string, schema: T,
    run: (input: z.infer<T>) => Promise<Record<string, unknown>>, write = false) {
    const allowed = anyOf.some(scope => permissions.includes(scope));
    const review = name.startsWith("propose_direct_message") || name === "review_direct_message" ? "direct_message" :
      anyOf.length === 1 && anyOf[0] === "uploads" ? "project_file" :
      name === "propose_channel_message" || name === "review_channel_message" ? "channel_message" : null;
    server.registerTool(name, {
      ...(review ? { _meta: { ui: { resourceUri: reviewUri[review] }, "openai/outputTemplate": reviewUri[review],
        ...(name === "propose_project_file" || name === "propose_direct_message_file" ? { "openai/fileParams": ["file"] } : {}) } } : {}),
      description, inputSchema: schema as z.ZodObject,
      annotations: { readOnlyHint: !write, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }, async (input) => {
      try {
        if (!allowed) {
          const labels = anyOf.map(scope => connectorPermissions[scope][0]).join(" or ");
          throw new RequestError("This connection needs " + labels + " in Sastra Settings → AI connector. Check the connection date.");
        }
        const data = await run(schema.parse(input));
        const card = review ? await reviewCard(context, String(data.requestId), review) : null;
        if (review) data.reviewType = review;
        if (review) data.reviewCardAvailable = Boolean(card);
        logger.info("Assistant connector tool call", { tool: name, userId, clientId });
        return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data,
          ...(card && review ? { _meta: { [cardTypes[review].metadata]: card } } : {}) };
      } catch (error) {
        logger.warn("Assistant connector request refused", { tool: name, userId, clientId });
        const text = error instanceof RequestError ? error.message : "Could not process this request. Check the input and access in Sastra.";
        return { isError: true, content: [{ type: "text", text }] };
      }
    });
    if (allowed) enabledTools.push(name);
  }

  tool(["chat", "tasks", "direct"], "get_project_team",
    "Find active project members, managers and their assigned work roles. Match workRoles, then verify the ID with list_channel_members before tagging. Ask if the role is ambiguous or unassigned.",
    z.strictObject({ project }), async input => ({ project: input.project, people: await projectTeam(input.project) }));
  tool(["chat"], "review_channel_message",
    "Reopen an existing channel post for the user to review in the assistant. Never queue a duplicate. Include reviewUrl as a fallback if no card appears.",
    z.strictObject({ requestId: z.uuid() }), async ({ requestId }) => requestStatus(context, requestId));
  tool(["chat"], "list_channels", "Find accessible team and project channels by name. No direct messages or chat history.",
    z.strictObject({ query: query.optional() }), async input => ({ channels: await listChannels(userId, input.query) }));
  tool(["chat"], "list_channel_members", "Find teammates to tag in one channel. Use their IDs only with propose_channel_message.",
    z.strictObject({ channelId: z.uuid() }), async ({ channelId }) => {
      const { channel, members } = await channelRoster(userId, channelId);
      const team = channel.project ? await projectTeam(channel.project) : [];
      return { members: members.filter(m => m.id !== userId).map(({ id, name }) => team.find(p => p.id === id) ?? { id, name }) };
    });
  async function transfer<T>(run: () => Promise<T>) {
    if (transfers >= 2) throw new RequestError("Uploads are busy. Retry shortly with the same request key.");
    transfers++;
    try {
      return await run();
    } finally {
      transfers--;
    }
  }
  async function upload(input: Parameters<typeof readUpload>[0]) {
    return transfer(async () => {
      const { bytes, metadata } = await readUpload(input);
      if ("recipientId" in input) {
        const { recipientId, message, project } = input;
        return submitRequest(context, "direct_message", input.requestKey,
          { recipientId, ...(message ? { message } : {}), ...(project ? { project } : {}), attachment: metadata }, false, bytes);
      }
      return submitRequest(context, "project_file", input.requestKey, { project: input.project, ...metadata }, false, bytes);
    });
  }
  const privateReview = " Sastra automatically @mentions the recipient. Use find_teammates or get_project_team for the recipient. Show reviewUrl. Only an applied receipt confirms delivery.";
  tool(["direct"], "propose_direct_message",
    "Draft a private DM to one teammate. Optionally attach a private copy using projectFileId from find_project_files (requires Project file links)." + privateReview,
    z.strictObject({ ...directFields, projectFileId: z.uuid().optional(), requestKey }),
    async ({ requestKey: key, ...input }) => {
      const fileId = input.projectFileId;
      if (!fileId) return submitRequest(context, "direct_message", key, input);
      if (!permissions.includes("files")) throw new RequestError("Enable Project file links to copy an existing project attachment.");
      return transfer(async () => {
        const { metadata, bytes } = await copyProjectFile(userId, fileId);
        return submitRequest(context, "direct_message", key, { ...input, attachment: metadata }, false, bytes);
      });
    }, true);
  tool(["direct"], "propose_direct_message_file",
    "Draft a private DM with a ChatGPT attachment up to 50 MB. Use the provided file object. Nothing is attached to a project." + privateReview,
    suppliedDirectFile, upload, true);
  tool(["direct"], "propose_direct_message_file_content",
    "Draft a private DM with one file from exact base64 (up to 7 MB decoded) or UTF-8 text (up to 512 KB). Never invent binary data or upload it to a project." + privateReview,
    generatedDirectFile, upload, true);
  tool(["direct"], "review_direct_message", "Reopen the same private DM and its optional attachment for approval. Include reviewUrl.",
    z.strictObject({ requestId: z.uuid() }), async ({ requestId }) => requestStatus(context, requestId));
  tool(["uploads"], "propose_project_file",
    "Stage a user-selected ChatGPT attachment up to 50 MB for review. Use the provided file object, never invent a URL. Show reviewUrl. Only after approval use get_action_status for fileLocation.",
    suppliedFile, upload, true);
  tool(["uploads"], "propose_project_file_content",
    "Stage a new project file from text (utf8) or exact base64, up to 512 KB. Never invent binary data. Show reviewUrl. Only after approval use get_action_status for fileLocation.",
    generatedFile, upload, true);
  tool(["uploads"], "review_project_file", "Reopen the same project upload for review. Include reviewUrl for inspecting the file.",
    z.strictObject({ requestId: z.uuid() }), async ({ requestId }) => requestStatus(context, requestId));
  tool(["files"], "find_project_files", "Find project attachment names and sign-in links. Sharing a link does not grant access.",
    z.strictObject({ project, query: query.optional() }),
    async input => ({ files: await projectLinks(userId, input.project, input.query) }));
  tool(["tasks"], "find_tasks", "Find tasks by title on one project, or your assigned tasks when project is omitted.",
    z.strictObject({ project: project.optional(), query: query.optional() }),
    async input => ({ tasks: await findTasks(userId, input.query, input.project) }));
  tool(["tasks", "direct"], "find_teammates", "Find a teammate by name for a task or private message. Ask the user if multiple people match.", z.strictObject({ query }),
    async input => ({ teammates: await findTeammates(input.query) }));
  tool(["personal"], "create_personal_task", "Immediately create a standalone task assigned to the connected user without review.",
    operations.create_task.schema.omit({ project: true, assigneeId: true }).extend({ requestKey }),
    async ({ requestKey: key, ...args }) => submitRequest(context, "create_task", key, args, true), true);

  for (const operation of Object.keys(operations) as Operation[]) {
    if (operation === "project_file" || operation === "direct_message") continue; // Only accept bytes via the upload tools above.
    const spec = operations[operation];
    const description = operation === "channel_message"
      ? "Draft a channel post. For each teammate being addressed, supply their ID in mentionUserIds so Sastra tags them. Use list_channels and list_channel_members first. Shows a review card when enabled."
      : spec.title + ".";
    tool([spec.permission], "propose_" + operation, description + " Queue for individual review only. Give the user the review URL. Nothing is applied yet.",
      spec.schema.extend({ requestKey }), async ({ requestKey: key, ...args }) =>
        submitRequest(context, operation, key, args), true);
  }
  tool(permissionKeys.filter(scope => scope !== "files"), "get_action_status",
    "Check this assistant's request. Only applied means the action succeeded.",
    z.strictObject({ requestId: z.uuid() }), async input => requestStatus(context, input.requestId));
  return enabledTools;
}
