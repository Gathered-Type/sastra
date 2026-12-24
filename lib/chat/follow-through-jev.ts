/**
 * A second look at each thing found in chat, before it reaches someone's
 * morning list. A wrong item costs the reader's trust, so two typed questions
 * check that the message really asks this person for something and that nothing
 * later settled it.
 *
 * Measured on 71 suggestions five models made from a month of real chat, each
 * labeled by two judges (December 2026, jev-1.16.0): at 0.1 this dropped 11 of
 * 13 wrong suggestions and 1 of 54 right ones.
 *
 * Pure so the rule stays testable.
 */
import { noul } from "@typesafe-ai/sdk";

import type { ChatFollowThroughInput, ChatFollowThroughItem } from "./follow-through-policy";

export const CHAT_ITEM_DROP_MAX = 0.1;

const CONTEXT_MESSAGES = 40;
const MESSAGE_CHARS = 900;

export function chatItemCheckState(input: ChatFollowThroughInput, item: ChatFollowThroughItem) {
  const names = new Map(input.people.map((person) => [person.id, person.name]));
  return {
    conversation: input.conversation.kind === "direct" ? "direct message" : "group channel",
    messages: [...input.earlier, ...input.latest].slice(-CONTEXT_MESSAGES).map((message) => {
      const author = (message.userId && names.get(message.userId)) ?? "Someone";
      const mark = message.id === item.messageId ? ">>> " : "";
      return `${mark}${author}: ${message.content.slice(0, MESSAGE_CHARS)}`;
    }),
    markedMessage: "the one starting with >>>",
    listedFor: names.get(item.ownerUserId) ?? "Someone",
    listedAs: item.title,
  };
}

export function chatItemCheckQuestions() {
  return {
    real: noul(
      "In the message marked with >>>, was the person in `listedFor` asked for something, or did they promise something?",
      {
        true: "The marked message asks this person a question, asks them to do something, or is this person promising to do something.",
        false: "The marked message only shares news, thanks, or is meant for someone else.",
      }
    ),
    settled: noul(
      "Do the messages after the one marked with >>> show that the matter in `listedAs` was already answered, finished, or withdrawn?",
      {
        true: "A later message answers the question, says the work is done, or drops it.",
        false: "Nothing later settles it, or there are no later messages.",
      }
    ),
  };
}

/** A missing judgment keeps the item, as every Jev check does. */
export function shouldDropChatItem(
  judgment: { real: { noul: number }; settled: { noul: number } } | null | undefined
): boolean {
  if (!judgment) return false;
  const score = judgment.real.noul * (1 - judgment.settled.noul);
  return Number.isFinite(score) && score < CHAT_ITEM_DROP_MAX;
}
