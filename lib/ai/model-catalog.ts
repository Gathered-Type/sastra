/**
 * Curated OpenRouter model catalog + per-task metadata for the admin Settings ▸ AI
 * picker. Pure data (no server imports) so the client component can render it.
 *
 * Prices are indicative USD per 1M tokens (input/output) as of October 2026 and are
 * for guidance only — actual spend is billed by OpenRouter's returned `usage.cost`.
 * Any OpenRouter `provider/model` slug also works via the "Custom…" option, so this
 * list does not need to be exhaustive.
 */

export type ModelTier = "cheap" | "balanced" | "premium";

export type CatalogModel = {
  slug: string;
  label: string;
  tier: ModelTier;
  /** Indicative USD per 1M input tokens. */
  inPrice: number;
  /** Indicative USD per 1M output tokens. */
  outPrice: number;
  /** Reads images/PDFs natively (required for the doc_import task). */
  vision?: boolean;
  notes?: string;
};

export const MODEL_CATALOG: CatalogModel[] = [
  // ── Cheap ──
  {
    slug: "google/gemini-3.5-flash-lite",
    label: "Gemini 3.5 Flash Lite",
    tier: "cheap",
    inPrice: 0.3,
    outPrice: 2.5,
    vision: true,
    notes: "Fast, efficient multimodal model for simple tasks.",
  },
  {
    slug: "deepseek/deepseek-v4.1-flash",
    label: "DeepSeek V4.1 Flash",
    tier: "cheap",
    inPrice: 0.0632,
    outPrice: 0.12,
    vision: true,
    notes: "Efficient general reasoning with native image input.",
  },
  {
    slug: "anthropic/claude-haiku-5.5",
    label: "Claude Haiku 5.5",
    tier: "cheap",
    inPrice: 0.1,
    outPrice: 0.5,
    vision: true,
    notes: "Fast, 1M context. Rates shown for prompts up to 100K; above that, $0.50/$2.50 per 1M.",
  },
  {
    slug: "openai/gpt-6-luna",
    label: "GPT-6 Luna",
    tier: "cheap",
    inPrice: 0.1,
    outPrice: 0.5,
    notes: "Accurate short summaries and chat follow-through in our tests.",
  },
  // ── Balanced ──
  {
    slug: "google/gemini-3.8-flash",
    label: "Gemini 3.8 Flash",
    tier: "balanced",
    inPrice: 0.825,
    outPrice: 4.125,
    vision: true,
    notes: "Strong tool-calling, 1M context.",
  },
  {
    slug: "openai/gpt-5.4-mini",
    label: "GPT-5.4 Mini",
    tier: "balanced",
    inPrice: 0.75,
    outPrice: 4.5,
    vision: true,
    notes: "Latest Mini; reliable tool-calling with our current API integration.",
  },
  // ── Premium ──
  {
    slug: "openai/gpt-5.6-sol",
    label: "GPT-5.6 Sol",
    tier: "premium",
    inPrice: 4.0,
    outPrice: 20.0,
    vision: true,
    notes: "Long-context reasoning with Chat Completions tools; agreement Q&A fallback.",
  },
  {
    slug: "anthropic/claude-sonnet-5.5",
    label: "Claude Sonnet 5.5",
    tier: "premium",
    inPrice: 2.0,
    outPrice: 10.0,
    vision: true,
    notes: "Best writing/tone + instruction-following. 1M context.",
  },
  {
    slug: "anthropic/claude-sonnet-5",
    label: "Claude Sonnet 5",
    tier: "premium",
    inPrice: 2.0,
    outPrice: 10.0,
    vision: true,
    notes: "Previous Sonnet; fallback for email drafting.",
  },
  {
    slug: "google/gemini-3.1-pro-preview",
    label: "Gemini 3.1 Pro (Preview)",
    tier: "premium",
    inPrice: 2.0,
    outPrice: 12.0,
    vision: true,
    notes: "Flagship reasoning; strong vision.",
  },
  {
    slug: "anthropic/claude-opus-5.5",
    label: "Claude Opus 5.5",
    tier: "premium",
    inPrice: 4.0,
    outPrice: 20.0,
    vision: true,
    notes: "Top intelligence; use only where depth is worth it.",
  },
];

export const TIER_ORDER: ModelTier[] = ["cheap", "balanced", "premium"];

export const TIER_LABELS: Record<ModelTier, string> = {
  cheap: "Cheap",
  balanced: "Balanced",
  premium: "Premium",
};

export type TaskMeta = {
  label: string;
  description: string;
  /** Recommended default OpenRouter slug for this task. */
  recommended: string;
  /** Display order in the admin list (lower = first). */
  order: number;
  /** Capability the task requires — flagged in the picker if the model lacks it. */
  requires?: "vision";
};

/** Metadata for every configurable AI task (keyed by `ai_task_models.taskKey`). */
export const TASK_META: Record<string, TaskMeta> = {
  assistant: {
    label: "Assistant (agentic)",
    description:
      "The in-app helper that runs tools on your behalf. High-volume and cost-gated per user — favour a cheap, reliable tool-calling model.",
    recommended: "openai/gpt-5.4-mini",
    order: 0,
  },
  assistant_complex: {
    label: "Assistant (complex workflows)",
    description:
      "Handles multi-step, correspondence, rights, finance, and destructive workflows. Routed selectively and still approval-gated.",
    recommended: "openai/gpt-5.4-mini",
    order: 1,
  },
  assistant_summary: {
    label: "Assistant conversation summaries",
    description:
      "Compacts older turns into structured conversation state. This is separate from durable user memory.",
    recommended: "openai/gpt-5.4-mini",
    order: 2,
  },
  assistant_reflection: {
    label: "Assistant reflection",
    description:
      "Studies redacted, settled failures and corrections to propose review-only procedural lessons.",
    recommended: "openai/gpt-5.4-mini",
    order: 3,
  },
  project_update_review: {
    label: "Daily project update review",
    description:
      "Compares new project status updates with tasks, blockers, budget, rights, and deadlines to suggest manager follow-ups.",
    recommended: "openai/gpt-6-luna",
    order: 4,
  },
  chat_follow_through: {
    label: "Chat follow-through",
    description:
      "Reads new chat and direct messages for questions with no answer and work with no task, for each person's morning summary. Runs only when chat reading is turned on.",
    recommended: "openai/gpt-6-luna",
    order: 4,
  },
  email_project_signal: {
    label: "Correspondence signal detection",
    description:
      "Reviews inbound correspondence and suggests possible new publishing projects, rights holders, funding partners, and printers for manager review.",
    recommended: "openai/gpt-5.4-mini",
    order: 5,
  },
  email_task_signal: {
    label: "Forwarded email task detection",
    description:
      "Finds concrete follow-up work in deliberate internal forwards. Explicit instructions can create a self-owned task; inferred work always requires review.",
    recommended: "openai/gpt-5.4-mini",
    order: 6,
  },
  email_follow_up_summary: {
    label: "External email follow-up summaries",
    description:
      "Turns the newest outbound project email into a short waiting-state summary while ignoring quoted history.",
    recommended: "openai/gpt-5.4-mini",
    order: 7,
  },
  email_reply_tracking: {
    label: "Replies owed",
    description:
      "Finds questions and requests that outside senders ask the team, picks who owes the reply, and marks them answered or handed off when a teammate replies. Also reads which print quantity a partner chose in reply to a proposal.",
    recommended: "openai/gpt-5.4-mini",
    order: 7,
  },
  email_rights_document: {
    label: "Email rights documents",
    description:
      "Reads only project-linked PDFs that look like signed agreements or license-fee receipts, then prepares a manager-reviewed update.",
    recommended: "openai/gpt-5.4-mini",
    order: 8,
    requires: "vision",
  },
  assistant_eval: {
    label: "Assistant lesson evaluator",
    description:
      "Runs repeated blind champion/challenger checks before a proposed lesson can be approved.",
    recommended: "openai/gpt-5.4-mini",
    order: 6,
  },
  email_draft: {
    label: "Email drafting",
    description:
      "Composes rights, partner, print, and finance emails for your approval. Writing quality and tone matter here, so a stronger model is usually worth it.",
    recommended: "anthropic/claude-sonnet-5.5",
    order: 8,
  },
  planner: {
    label: "Project planner",
    description:
      "Runs the planning interview and generates the structured project/task plan. Needs reliable structured output.",
    recommended: "anthropic/claude-sonnet-5.5",
    order: 8,
  },
  doc_import: {
    label: "Document import",
    description:
      "Reads MoU/licence PDFs and extracts structured budget/rights data. Requires a vision-capable model.",
    recommended: "anthropic/claude-sonnet-5.5",
    order: 9,
    requires: "vision",
  },
  agreement_ocr: {
    label: "Agreement OCR cleanup",
    description:
      "Faithfully cleans and returns text from scanned MoU and License PDFs after the PDF OCR parser runs. A cheaper model is usually sufficient.",
    recommended: "openai/gpt-5.4-mini",
    order: 9,
  },
  agreement_qa: {
    label: "Agreement Q&A",
    description:
      "Answers read-only questions from selected project MoU and License text with server-validated clause citations. Long context and precise structured output matter.",
    recommended: "anthropic/claude-sonnet-5.5",
    order: 10,
  },
  standup_insights: {
    label: "Standup insights",
    description:
      "Summarises standups and flags impediments. Low-stakes background task — a cheap model is fine.",
    recommended: "anthropic/claude-haiku-5.5",
    order: 10,
  },
  donation_csv_format: {
    label: "Donation CSV columns",
    description:
      "Suggests which column holds the date, donor, and amount in a new donation CSV format. Sees column names and masked value patterns only.",
    recommended: "openai/gpt-5.4-mini",
    order: 10,
  },
  print_quote_extract: {
    label: "Print quote extraction",
    description:
      "Reads printer quote/invoice PDFs or images and extracts quantity, pricing, and specs. Requires a vision-capable model.",
    recommended: "anthropic/claude-sonnet-5.5",
    order: 10,
    requires: "vision",
  },
};

/** Look up catalog metadata for a slug (undefined for custom slugs). */
export function findModel(slug: string): CatalogModel | undefined {
  return MODEL_CATALOG.find((m) => m.slug === slug);
}

/** Whether a slug is known to be vision-capable (false for unknown custom slugs). */
export function isVisionModel(slug: string): boolean {
  return findModel(slug)?.vision ?? false;
}

/** Compact price hint like "$0.25/$2 per 1M" for a slug, or null if unknown. */
export function priceHint(slug: string): string | null {
  const m = findModel(slug);
  if (!m) return null;
  const fmt = (n: number) => (Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`);
  return `${fmt(m.inPrice)}/${fmt(m.outPrice)} per 1M`;
}
