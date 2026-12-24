import "server-only";
import { and, asc, eq, isNull } from "drizzle-orm";
import type { z } from "zod";

import { db } from "@/lib/db";
import { addDictionaryTerm, removeDictionaryTerm, updateDictionaryTermAliases } from "@/lib/dictionary/actions";
import { dictionaryTerms, wikiPages, wikiSubjects, type WikiContentNode } from "@/lib/db/schema";
import { createWikiPage, createWikiSubject, publishWikiPage, trashWikiPage, updateWikiPageDraft } from "@/lib/wiki/actions";
import type { wikiChange } from "./change-input";
import { describe, requireRow, type Approved, type Review } from "./change-review";
import { RequestError } from "./operations";

const visible = and(isNull(wikiPages.deletedAt), isNull(wikiSubjects.deletedAt));
async function draft(id: string) {
  const [row] = await db.select({ id: wikiPages.id, subject: wikiSubjects.title, subjectId: wikiSubjects.id,
    title: wikiPages.draftTitle, summary: wikiPages.draftSummary, version: wikiPages.draftVersion,
    text: wikiPages.draftSearchText, content: wikiPages.draftContent, publishedAt: wikiPages.publishedAt })
    .from(wikiPages).innerJoin(wikiSubjects, eq(wikiSubjects.id, wikiPages.subjectId))
    .where(and(visible, eq(wikiPages.id, id)));
  return requireRow(row);
}

export async function wikiIndex({ pageId, offset = 0 }: { pageId?: string; offset?: number }) {
  if (pageId) {
    const { content, text, ...meta } = await draft(pageId);
    return { ...meta, text: text.slice(offset, offset + 12000), length: text.length, plainText: plainText(content) };
  }
  const terms = await db.select({ id: dictionaryTerms.id, term: dictionaryTerms.term, aliases: dictionaryTerms.aliases })
    .from(dictionaryTerms).orderBy(dictionaryTerms.term, dictionaryTerms.id).limit(100).offset(offset);
  const subjects = await db.select({ id: wikiSubjects.id, title: wikiSubjects.title })
    .from(wikiSubjects).where(isNull(wikiSubjects.deletedAt)).orderBy(asc(wikiSubjects.title), asc(wikiSubjects.id)).limit(100).offset(offset);
  const pages = await db.select({ id: wikiPages.id, title: wikiPages.draftTitle, subject: wikiSubjects.title,
    subjectId: wikiSubjects.id, publishedAt: wikiPages.publishedAt }).from(wikiPages)
    .innerJoin(wikiSubjects, eq(wikiSubjects.id, wikiPages.subjectId)).where(visible)
    .orderBy(asc(wikiPages.draftTitle), asc(wikiPages.id)).limit(100).offset(offset);
  return { subjects, pages, terms };
}

function plainText(node: WikiContentNode): boolean {
  return ["doc", "paragraph", "text", "hardBreak"].includes(node.type) &&
    !node.marks?.length && (!node.content || node.content.every(plainText));
}

export async function prepareWiki(input: z.infer<typeof wikiChange>, review: Review): Promise<Approved> {
  const c = input.change;
  describe(c, review);
  if (c.type === "add_term") return () => addDictionaryTerm(c.term);
  if (c.type === "remove_term" || c.type === "replace_aliases") {
    const [row] = await db.select({ term: dictionaryTerms.term, aliases: dictionaryTerms.aliases })
      .from(dictionaryTerms).where(eq(dictionaryTerms.id, c.termId));
    review.show("Current workspace term and aliases", [requireRow(row).term, ...row.aliases].join(", "));
    return () => c.type === "remove_term" ? removeDictionaryTerm(c.termId) : updateDictionaryTermAliases(c.termId, c.aliases);
  }
  if (c.type === "create_subject") return () => createWikiSubject(c);
  if (c.type === "create_page") {
    const [subject] = await db.select({ title: wikiSubjects.title }).from(wikiSubjects)
      .where(and(eq(wikiSubjects.id, c.subjectId), isNull(wikiSubjects.deletedAt)));
    review.show("Subject", requireRow(subject).title);
    return () => createWikiPage(c);
  }
  const page = await draft(c.pageId);
  review.show("Wiki page", page.subject + " / " + page.title);
  review.track(page);
  if (c.type === "trash_page") {
    review.show("Effect", "Remove this page and its published version from the wiki.");
    return () => trashWikiPage(page.id);
  }
  if (c.type === "publish_page") {
    if (!plainText(page.content) || page.text.length > 12000) throw new RequestError("Review and publish this formatted or long page in Sastra.");
    review.show("Publish to the workspace", page.text);
    return () => publishWikiPage(page.id, page.version);
  }
  const paragraphs = c.body.split(/\r?\n/).map(text => ({ type: "paragraph", content: text ? [{ type: "text", text }] : [] }));
  return () => updateWikiPageDraft({ pageId: page.id, title: page.title, summary: page.summary,
    expectedVersion: page.version, content: { ...page.content, content: [...page.content.content ?? [], ...paragraphs] } });
}
