import { describe, expect, it } from "vitest";

import { chatItemCheckState, shouldDropChatItem } from "./follow-through-jev";
import {
  buildChatFollowThroughContent,
  qualifyChatFollowThrough,
  type ChatFollowThroughInput,
} from "./follow-through-policy";

const at = new Date("2036-04-07T09:00:00Z");
const input: ChatFollowThroughInput = {
  conversation: { kind: "direct", name: null, projectTitle: null },
  timeZone: "UTC",
  now: new Date("2036-04-08T08:00:00Z"),
  people: [{ id: "user-mara", name: "Mara Quill" }, { id: "user-jonah", name: "Jonah Feld" }],
  earlier: [],
  latest: [
    { id: "message-1", userId: "user-jonah", content: "Can you send me the cover files by Friday?", createdAt: at, replyToId: null },
  ],
  openTasks: [{ id: "task-jonah", title: "Send the cover files", assignedTo: "user-jonah", dueDate: null }],
  openItems: [],
};
const item = { message: "M1", owner: "P1", kind: "todo", quote: "send me the cover files", title: "Send Jonah the cover files", dueDate: "2036-04-11", task: null };
const read = (change: object) => qualifyChatFollowThrough({ items: [{ ...item, ...change }], settled: [] }, input).items;

describe("what chat still asks of someone", () => {
  it("keeps an item that quotes the message, for the person asked", () => {
    expect(read({})).toEqual([expect.objectContaining({ messageId: "message-1", ownerUserId: "user-mara", dueDate: "2036-04-11" })]);
  });

  it("drops words nobody wrote, unknown people, and a reply owed to oneself", () => {
    expect(read({ quote: "pay the printer" })).toEqual([]);
    expect(read({ owner: "P9" })).toEqual([]);
    expect(read({ owner: "P2", kind: "reply" })).toEqual([]);
  });

  it("never shows one person's item as covered by another person's task", () => {
    expect(read({ task: "T1" })[0]?.taskId ?? null).toBeNull();
  });

  it("sends no record ids to the model", () => {
    expect(buildChatFollowThroughContent(input)).not.toMatch(/user-|message-1|task-jonah/);
    expect(JSON.stringify(chatItemCheckState(input, read({})[0]))).not.toMatch(/user-|message-1/);
  });

  it("drops only what the second check clearly rejects", () => {
    const judged = (real: number, settled: number) => ({ real: { noul: real }, settled: { noul: settled } });
    expect(shouldDropChatItem(judged(0.02, 0))).toBe(true);
    expect(shouldDropChatItem(judged(0.95, 0.97))).toBe(true);
    expect(shouldDropChatItem(judged(0.6, 0.3))).toBe(false);
    expect(shouldDropChatItem(null)).toBe(false);
  });
});
