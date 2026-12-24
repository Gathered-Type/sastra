import { projectNavigation } from "@/lib/navigation";
import { isEpisodicKind } from "@/lib/projects/kinds";

/**
 * Shared shapes and pure helpers for searching inside one project. Safe for
 * client components: no database or server-only code lives here.
 */

export const PROJECT_SEARCH_VIEWS = ["all", "tasks", "files", "messages"] as const;
export type ProjectSearchView = (typeof PROJECT_SEARCH_VIEWS)[number];

export type ProjectSearchHitKind =
  | "task" | "task_done" | "file" | "drive" | "agreement"
  | "budget" | "invoice" | "quote" | "note" | "update" | "chat" | "email";

export type ProjectSearchHit = {
  id: string;
  kind: ProjectSearchHitKind;
  title: string;
  /** Short facts under the title: where it is, who it belongs to, its state. */
  detail: string[];
  /** The matching words in context, when the title alone does not explain the match. */
  snippet: string | null;
  /** A due date (YYYY-MM-DD) for unfinished tasks. */
  dueDate?: string | null;
  /** When it was sent, written, or added (ISO). */
  date?: string | null;
  href: string;
  /** Files open beside the app; everything else is a page in the app. */
  opens: "page" | "new_tab" | "download";
};

export type ProjectSearchGroup = {
  key: "tasks" | "files" | "agreements" | "budget" | "messages" | "email";
  label: string;
  hits: ProjectSearchHit[];
  hasMore: boolean;
};

const MIN_QUERY_LENGTH = 2;
const MAX_QUERY_LENGTH = 100;
const MAX_TERMS = 6;

/**
 * Invisible characters some scripts and editors put between words (Khmer and
 * Thai line breaks, for example). Text that looks the same must match, so both
 * the query and the stored text drop them.
 */
export const INVISIBLE_CHARACTERS = "\u200b\u200c\u200d\u2060\ufeff";
const INVISIBLE = new RegExp(`[${INVISIBLE_CHARACTERS}]`, "gu");
// Punctuation people leave out or swap: "cover-final", "INV:0012".
const SEPARATORS = /[\s\p{Pd}:,;|/()[\]]+/u;

export function normalizeSearchText(text: string) {
  return text.normalize("NFC").replace(INVISIBLE, "");
}

/** Lower-case search words, or none when the query is too short to run. */
export function projectSearchTerms(query: string): string[] {
  const text = normalizeSearchText(query).trim().toLowerCase().slice(0, MAX_QUERY_LENGTH);
  if (text.length < MIN_QUERY_LENGTH) return [];
  const words = text.split(SEPARATORS).filter(Boolean);
  // A query made only of punctuation stays literal instead of matching everything.
  return [...new Set(words.length ? words : [text])].slice(0, MAX_TERMS);
}

export function matchesAllTerms(text: string, terms: string[]) {
  const haystack = normalizeSearchText(text).toLowerCase();
  return terms.every((term) => haystack.includes(term));
}

const SNIPPET_LENGTH = 140;

/** One line of text around the first matching word, or null without a match. */
export function searchSnippet(text: string | null | undefined, terms: string[]) {
  if (!text) return null;
  const line = normalizeSearchText(text).replace(/\s+/g, " ").trim();
  const lower = line.toLowerCase();
  const positions = terms.map((term) => lower.indexOf(term)).filter((index) => index >= 0);
  if (positions.length === 0) return null;
  if (line.length <= SNIPPET_LENGTH) return line;
  let start = Math.max(0, Math.min(...positions) - 40);
  // Begin at a word when the script separates words with spaces.
  const space = line.indexOf(" ", start);
  if (start > 0 && space >= 0 && space - start < 20) start = space + 1;
  const end = Math.min(line.length, start + SNIPPET_LENGTH);
  return `${start > 0 ? "…" : ""}${line.slice(start, end).trim()}${end < line.length ? "…" : ""}`;
}

/** Types a browser shows safely by itself. Everything else downloads. */
export function opensInBrowser(mimeType: string) {
  return mimeType === "application/pdf" || mimeType === "text/plain" ||
    /^(audio|video)\//.test(mimeType) || (/^image\//.test(mimeType) && !mimeType.includes("svg"));
}

export type ProjectPlace = { href: string; label: string; icon: string; keywords: string[] };

/** The project's own pages and sections, so search also works as "go to". */
export function projectPlaces(options: {
  slug: string;
  kind?: string | null;
  canEditProject: boolean;
  canEditBudget: boolean;
  lectioEnabled: boolean;
}): ProjectPlace[] {
  const base = `/projects/${options.slug}`;
  const navigation = projectNavigation(options.slug, options.kind);
  const keywords: Record<string, string[]> = {
    [base]: ["home", "status", "summary"],
    [`${base}/tasks`]: ["board", "to do", "work"],
    [`${base}/chat`]: ["messages", "discussion"],
    [`${base}/rights`]: ["agreement", "license", "licence", "contract", "copyright", "publisher"],
    [`${base}/budget`]: ["money", "costs", "quotation", "funding", "price"],
    [`${base}/print`]: ["printer", "quote", "reprint", "print run"],
    [`${base}/episodes`]: ["schedule", "production", "recording"],
    [`${base}/members`]: ["team", "members", "teammate", "roles"],
  };
  const pages = [...navigation.daily, ...navigation.publishing, navigation.members].map((item) => ({
    href: item.href, label: item.label, icon: item.icon, keywords: keywords[item.href] ?? [],
  }));
  return [
    ...pages,
    ...(options.lectioEnabled ? [{ href: `${base}/translation`, label: "Translation", icon: "projects", keywords: ["lectio"] }] : []),
    ...(isEpisodicKind(options.kind) ? [] : [{ href: `${base}/tasks/pipeline`, label: "Pipeline", icon: "tasks", keywords: ["chapters", "progress", "stages"] }]),
    { href: `${base}#resources`, label: "Project resources", icon: "projects", keywords: ["files", "documents", "google drive", "folder", "upload"] },
    { href: `${base}#project-timeline`, label: "Timeline", icon: "planning", keywords: ["dates", "schedule", "deadlines"] },
    { href: `${base}#work-plan`, label: "Stages and team", icon: "planning", keywords: ["phases", "people"] },
    { href: `${base}/budget?run=main#agreements-fees`, label: "Payments", icon: "budget", keywords: ["invoices", "royalties", "license fees", "expected payments"] },
    ...(options.canEditBudget ? [{ href: `${base}/budget?run=main#partner-proposals`, label: "Partners & proposals", icon: "partners", keywords: ["funding", "quotation", "partner"] }] : []),
    ...(options.canEditProject ? [{ href: `${base}?settings=1`, label: "Project settings", icon: "settings", keywords: ["rename", "due date", "status", "delete"] }] : []),
  ];
}

/** Places whose name or keywords contain every typed word. */
export function matchingPlaces(places: ProjectPlace[], terms: string[]) {
  if (terms.length === 0) return [];
  const inLabel = (place: ProjectPlace) => matchesAllTerms(place.label, terms);
  return places
    .filter((place) => matchesAllTerms([place.label, ...place.keywords].join(" "), terms))
    .sort((a, b) => Number(inLabel(b)) - Number(inLabel(a)))
    .slice(0, 4);
}
