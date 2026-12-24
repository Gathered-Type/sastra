/** Shared assistant types used by the schema, agent loop, and UI. */

export type AssistantMessageRole = "user" | "assistant" | "tool";

/** OpenAI-shaped tool call as returned by the model and persisted on a turn. */
export type StoredToolCall = {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
};

/** Read tools auto-run; write tools require approval; memory tools self-edit memory. */
export type ToolKind = "read" | "write" | "memory";

export type PendingActionStatus =
  | "pending"
  | "executing"
  | "approved"
  | "declined"
  | "executed"
  | "failed";

export type AssistantMessageStatus =
  | "complete"
  | "awaiting_approval"
  | "running"
  | "error";

export type AssistantMemoryCategory =
  | "preference"
  | "profile"
  | "working_style";

export type AssistantConversationSummary = {
  goals: string[];
  decisions: string[];
  entities: string[];
  openLoops: string[];
};

export type AssistantLessonScope = "global" | "tool" | "workflow";

/** One line of an assistant morning summary, with where it links. */
export type AssistantMorningSummaryItem = {
  /** Stable identity across days, e.g. "reply:<id>" or "task:<id>". */
  key: string;
  kind: "reply" | "follow_up" | "chat" | "task" | "teammate" | "weekly";
  /** Undated requests refer to a specific assignment, including after reassignment. */
  taskId?: string;
  assignedAt?: string;
  project?: string | null;
  examples?: { label: string; title: string; href: string; context: string | null }[];
  related?: { taskId: string; href: string; project: string | null }[];
  title: string;
  detail: string | null;
  href: string;
  /** First time listed, or it came due or was asked again since then. */
  isNew: boolean;
  /** Shown in full not long ago, so the card folds it under "Still open". */
  earlier?: boolean;
  /** Chat only: work with no task yet, so the card offers to add one. */
  canAddTask?: boolean;
};
