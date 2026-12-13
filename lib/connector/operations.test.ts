import { expect, it } from "vitest";
import { z } from "zod";
import { channelPost, operations, parseOperation, tagRecipient } from "./operations";

const roster = [
  { id: "author", name: "Zoe" },
  { id: "layout", name: "Mina Patel" },
  { id: "editor", name: "Mina Wood", email: "reviewer@example.test" },
];
const post = {
  channelId: "114211a3-5d85-4306-859f-70898ade3d30",
  mentionUserIds: ["layout"],
  message: "The layout is ready.",
  fileLocation: "https://files.example.test/cover.pdf",
};

it("tags the exact teammate even when first names collide", () => {
  expect(channelPost(post, roster, "author").content)
    .toBe("@Mina Patel\nThe layout is ready.\nhttps://files.example.test/cover.pdf");
  expect(() => channelPost(post, [...roster, { id: "other", name: "Mina Patel" }], "author")).toThrow();
  expect(() => channelPost(post, roster.slice(2), "author")).toThrow();
});

it("tags an addressed teammate exactly once, including greetings and attachment-only DMs", () => {
  const pair = roster.slice(0, 2);
  const recipient = pair[1];
  expect(tagRecipient("Mina, here is the artwork.", recipient, pair)).toBe("@Mina Patel, here is the artwork.");
  expect(tagRecipient("Hi Mina Patel, here it is.", recipient, pair)).toBe("Hi @Mina Patel, here it is.");
  expect(tagRecipient("Hi @Mina Patel, thanks.", recipient, pair)).toBe("Hi @Mina Patel, thanks.");
  expect(tagRecipient("", recipient, pair)).toBe("@Mina Patel");
  expect(channelPost({ ...post, message: "Mina, check this." }, roster, "author").content)
    .toBe("@Mina Patel, check this.\n" + post.fileLocation);
  expect(() => tagRecipient("@channel please check.", recipient, pair)).toThrow();
  expect(() => tagRecipient("Hi @Zoe", recipient, pair)).toThrow();
});

it("blocks broadcasts and implicit recipients in the whole rendered post", () => {
  expect(() => channelPost({ ...post, message: "Hi @channel" }, roster, "author")).toThrow();
  expect(() => channelPost({ ...post, fileLocation: "/files/@reviewer/proof.pdf" }, roster, "author")).toThrow();
});

it("never accepts extra destinations or execution flags through a proposal", () => {
  expect(() => parseOperation("channel_message", { ...post, approved: true })).toThrow();
  expect(() => parseOperation("draft_email", {
    to: "person@example.test", subject: "Draft", body: "Notes", cc: "someone@example.test",
  })).toThrow();
});

it("keeps Unicode property escapes out of tool discovery while rejecting control characters on submission", () => {
  for (const { schema } of Object.values(operations)) {
    const input = z.toJSONSchema(schema, { io: "input" });
    expect(JSON.stringify(input)).not.toMatch(/\\[pP]\{/);
  }
  for (const title of ["Review\u0007layout", "Review\u0085layout", "Review\u202elayout"]) {
    expect(() => parseOperation("create_task", { title })).toThrow();
  }
  expect(parseOperation("create_task", { title: "ពិនិត្យសៀវភៅ" })).toEqual({ title: "ពិនិត្យសៀវភៅ" });
});
