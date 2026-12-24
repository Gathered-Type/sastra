import "server-only";

import { slugify } from "@/lib/slug";
import { operations, type Operation } from "./operations";
import { reviewLabels } from "./review-widget";

type Field = { label: string; value: string };

// A native MCP form has one plain-text message. Format the signed preview
// only at display time, so already pending requests can use the same layout.
function projectName(value: string) {
  const match = /^(.+) \(([a-z0-9-]+)\)$/.exec(value);
  // Keep distinguishing suffixes and identifiers for renamed projects.
  return match && slugify(match[1]) === match[2] ? match[1] : value;
}

function sourceLabel(value: string) {
  // The source is a reference, never the text of an edit. Keep its context
  // without exposing mailbox paths, query strings or private sharing tokens.
  return value.replace(/https?:\/\/[^\s<>]+/gi, url => {
    try {
      const { hostname } = new URL(url);
      return hostname === "mail.google.com" ? "Gmail" : hostname;
    } catch { return "link"; }
  });
}

const fundingFields = new Set(["Project", "Source reference", "Funding partner", "Partner directory", "Work description"]);
const budgetFields = new Set(["Work description", "Word count", "Words per page", "Source pages"]);

export function nativeReview(operation: Operation, preview: readonly Field[], reviewUrl: string) {
  const setup = operation === "project_setup";
  const project = preview.find(field => field.label === "Project");
  const funding = setup && preview.some(field => field.label === "Funding partner") &&
    preview.every(field => fundingFields.has(field.label));
  const file = preview.some(field => field.label === "SHA-256");
  const labels = reviewLabels(operation);
  const title = setup && project
    ? (funding ? "Update funding details for " : "Update ") + "“" + projectName(project.value) + "”?"
    : operations[operation].title + " in Sastra?";
  const sections = [title];
  const notes: string[] = [];
  let source: string | undefined;
  let lines: string[] = [];
  function section(text: string) {
    if (lines.length) sections.push(lines.join("\n"));
    lines = [];
    sections.push(text);
  }

  for (const field of preview) {
    const { label } = field;
    let value = field.value;
    // File hashes remain available on the linked, authenticated review.
    if (label === "SHA-256" || (setup && field === project)) continue;
    if (label === "Project") value = projectName(value);
    if (setup && label === "Source reference") {
      source = sourceLabel(value);
      continue;
    }
    if (setup && label === "Partner directory") {
      notes.push("Sastra will add missing partner and contact details.");
      continue;
    }
    if (setup && label === "Notifications") {
      notes.push(value);
      continue;
    }
    if (setup && label === "Destination" && project) {
      const name = projectName(project.value);
      const prefix = name + " → ";
      if (value.startsWith(prefix)) value = value.slice(prefix.length);
    }
    if (setup && label === "Funding partner") {
      section(label + "\n" + value.replace(/^ → /, "").replace(/ · (?=[^\s]+@[^\s]+(?: · |$))/, "\n"));
      continue;
    }
    if (setup && budgetFields.has(label)) value = value.replace(/^(?:Unset)? → /, "");
    // Preserve the exact text and line breaks of messages, terms and edits.
    // Give free text a visible boundary so pasted lines cannot mimic fields.
    if (label === "Message" || label === "Work description" || label === "Body" || label === "Details") {
      section(label + "\n" + (value.includes("\n") ? "│ " + value.replaceAll("\n", "\n│ ") : value));
    } else if (value.includes("\n") || value.length > 55) {
      section(label + "\n" + value.replaceAll("\n", "\n  "));
    } else {
      lines.push(label + " · " + value);
    }
  }
  if (lines.length) sections.push(lines.join("\n"));
  if (setup) notes.push("No email, invoice or payment will be sent.");
  else if (operation === "direct_message") notes.push("Only you and this teammate can see this message.");
  else if (operation === "project_file") notes.push("Attaching this file won’t send a message.");
  else notes.push(labels.detail);
  sections.push(notes.join("\n"));
  if (source) sections.push("Source · " + source);
  if (file) sections.push("Inspect the file in Sastra\n" + reviewUrl);
  return { message: sections.join("\n\n"), approve: funding ? "Save funding details" : labels.action };
}
