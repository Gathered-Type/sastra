import { describe, expect, it } from "vitest";
import { reuseChatSnapshot, reuseMessageSnapshot } from "./snapshot";

describe("recent chat snapshots", () => {
  it("keeps unchanged polling data from triggering another transcript render", () => {
    const current = [{ id: "message", content: "Hello", reactions: [], attachments: [] }];
    expect(reuseChatSnapshot(current, structuredClone(current))).toBe(current);
    expect(reuseMessageSnapshot(current, structuredClone(current))).toBe(current);
  });

  it("drops expired messages and reuses only unchanged rows as the window moves", () => {
    const current = ["old", "kept", "read"].map(id => ({ id, seenBy: [] as string[] }));
    const incoming = [
      structuredClone(current[1]),
      { id: "read", seenBy: ["reader"] },
      { id: "new", seenBy: [] },
    ];
    const next = reuseMessageSnapshot(current, incoming);
    expect(next).toEqual(incoming);
    expect(next[0]).toBe(current[1]);
    expect(next[1]).toBe(incoming[1]);
  });

  it("accepts changes within an existing message rather than using its ID as freshness", () => {
    const current = [{
      id: "message", content: "Original", editedAt: null as string | null,
      reactions: [{ emoji: "👍", count: 1, mine: false }],
      attachments: [{ id: "file", name: "Draft.pdf" }],
      replyTo: { messageId: "original", preview: "Before" },
    }];
    for (const patch of [
      { content: "Edited", editedAt: "2026-11-04T12:00:00Z" },
      { reactions: [{ emoji: "👍", count: 2, mine: true }] },
      { attachments: [{ id: "file", name: "Final.pdf" }] },
      { replyTo: { messageId: "original", preview: "After" } },
    ]) {
      const incoming = [{ ...current[0], ...patch }];
      expect(reuseMessageSnapshot(current, incoming)[0]).toBe(incoming[0]);
    }
    expect(reuseMessageSnapshot(current, [])).toEqual([]);
  });
});
