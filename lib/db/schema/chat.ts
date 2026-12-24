import { sql } from "drizzle-orm";
import {
  date,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { user } from "./auth";
import { projects } from "./projects";
import { tasks } from "./tasks";
import { channelKind, messageStatus } from "./enums";

export const chatChannels = pgTable(
  "chat_channels",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id").references(() => projects.id, {
      onDelete: "cascade",
    }),
    name: text("name").notNull(),
    kind: channelKind("kind").notNull().default("custom"),
    // Stable sorted user-id pair for a one-to-one direct conversation.
    directKey: text("direct_key"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("chat_channels_project_name_uq").on(t.projectId, t.name),
    uniqueIndex("chat_channels_direct_key_uq").on(t.directKey),
  ]
);

/** Membership is enforced for direct and custom team channels at every boundary. */
export const chatChannelMembers = pgTable(
  "chat_channel_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    channelId: uuid("channel_id")
      .notNull()
      .references(() => chatChannels.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("chat_channel_members_unique").on(t.channelId, t.userId),
    index("chat_channel_members_user_idx").on(t.userId, t.channelId),
  ]
);

export const projectChatPins = pgTable(
  "project_chat_pins",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("project_chat_pins_unique").on(t.projectId, t.userId),
    index("project_chat_pins_user_idx").on(t.userId, t.createdAt),
  ]
);

/** id is a UUID v7 generated in app (time-sortable → doubles as the cursor). */
export const chatMessages = pgTable(
  "chat_messages",
  {
    id: uuid("id").primaryKey(),
    channelId: uuid("channel_id")
      .notNull()
      .references(() => chatChannels.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    content: text("content"),
    status: messageStatus("status").notNull().default("sent"),
    clientNonce: text("client_nonce"),
    replyToId: uuid("reply_to_id"),
    editedAt: timestamp("edited_at"),
    deletedAt: timestamp("deleted_at"),
    // A message has at most one shared pin per conversation. Anyone who can
    // read the conversation may pin or unpin it; deleting the message clears it.
    pinnedAt: timestamp("pinned_at"),
    pinnedByUserId: text("pinned_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    // Bumped on status/edit/delete/attach/pin so realtime can detect any change.
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => [
    index("chat_messages_channel_idx").on(t.channelId, t.id),
    index("chat_messages_channel_pinned_idx")
      .on(t.channelId, t.pinnedAt)
      .where(sql`${t.pinnedAt} is not null`),
  ]
);

export const messageReactions = pgTable(
  "message_reactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    messageId: uuid("message_id")
      .notNull()
      .references(() => chatMessages.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    emoji: text("emoji").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("message_reactions_unique").on(t.messageId, t.userId, t.emoji),
  ]
);

export const channelReads = pgTable(
  "channel_reads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    channelId: uuid("channel_id")
      .notNull()
      .references(() => chatChannels.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    lastReadMessageId: uuid("last_read_message_id"),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => [uniqueIndex("channel_reads_unique").on(t.channelId, t.userId)]
);

/**
 * What a conversation still asks of one person: a question to answer, or work
 * someone asked for or promised. Found by the assistant before the morning
 * summary (`lib/chat/follow-through.ts`). Only the owner ever sees a row, and
 * only while they can read the conversation and the message still exists.
 */
export const chatFollowThroughItems = pgTable(
  "chat_follow_through_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    channelId: uuid("channel_id")
      .notNull()
      .references(() => chatChannels.id, { onDelete: "cascade" }),
    messageId: uuid("message_id")
      .notNull()
      .references(() => chatMessages.id, { onDelete: "cascade" }),
    ownerUserId: text("owner_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    kind: text("kind").$type<"reply" | "todo">().notNull(),
    title: text("title").notNull(),
    dueDate: date("due_date"),
    // open: still waiting. settled: later messages finished it. done: the
    // owner said so, or added a task for it.
    status: text("status").$type<"open" | "settled" | "done">().notNull().default("open"),
    // The owner's task that covers it. An item with a task is not suggested.
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    closedAt: timestamp("closed_at"),
  },
  (t) => [
    index("chat_follow_through_owner_idx").on(t.ownerUserId, t.status),
    index("chat_follow_through_channel_idx").on(t.channelId, t.status),
  ]
);

/** How far the assistant has read each conversation. */
export const chatFollowThroughReads = pgTable("chat_follow_through_reads", {
  channelId: uuid("channel_id")
    .primaryKey()
    .references(() => chatChannels.id, { onDelete: "cascade" }),
  throughMessageId: uuid("through_message_id").notNull(),
  readAt: timestamp("read_at").defaultNow().notNull(),
});
