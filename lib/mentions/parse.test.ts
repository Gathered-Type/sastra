import { describe, expect, it } from "vitest";

import { findMentionedIds, hasChannelMention, tokenizeMentions, type MentionUser } from "./parse";

const tal: MentionUser = {
  id: "u-tal",
  name: "Sample Editor",
  email: "tal@example.com",
};
const exampleEditor: MentionUser = { id: "u-exampleEditor", name: "ExampleEditor", email: "exampleEditor@team.example.org" };
const talThistlebay: MentionUser = {
  id: "u-tal-2",
  name: "Sample Reviewer",
  email: "sreviewer@example.com",
};
const roster = [tal, exampleEditor, talThistlebay];

describe("findMentionedIds", () => {
  it("matches a full multi-word display name", () => {
    expect(findMentionedIds("hey @Sample Editor can you look?", roster)).toEqual([
      "u-tal",
    ]);
  });

  it("matches a spaceless name and email local-part", () => {
    expect(findMentionedIds("@SampleEditor + @sreviewer", roster).sort()).toEqual(
      ["u-tal", "u-tal-2"].sort()
    );
  });

  it("prefers the longest handle so a full name beats a shared first name", () => {
    // Both users share the first name; the full name disambiguates.
    expect(findMentionedIds("@Sample Reviewer hi", roster)).toEqual(["u-tal-2"]);
  });

  it("does not treat an email address as a mention", () => {
    expect(findMentionedIds("write to tal@example.com please", roster)).toEqual(
      []
    );
  });

  it("de-dupes repeated mentions of the same person", () => {
    expect(findMentionedIds("@ExampleEditor @ExampleEditor @exampleEditor", roster)).toEqual(["u-exampleEditor"]);
  });

  it("requires a boundary before the @ so mid-word @ is ignored", () => {
    expect(findMentionedIds("foo@ExampleEditor", roster)).toEqual([]);
  });

  it("matches when the mention is followed by punctuation", () => {
    expect(findMentionedIds("thanks @ExampleEditor!", roster)).toEqual(["u-exampleEditor"]);
  });
});

describe("tokenizeMentions", () => {
  it("splits text into text and mention segments", () => {
    expect(tokenizeMentions("hi @ExampleEditor ok", roster)).toEqual([
      { type: "text", text: "hi " },
      { type: "mention", text: "@ExampleEditor", user: exampleEditor },
      { type: "text", text: " ok" },
    ]);
  });
});

// An accidental broadcast interrupts the whole team; literal examples and
// partial handles must stay harmless while deliberate mentions still work.
it("recognizes deliberate channel alerts without broadcasting literals or partial handles", () => {
  for (const text of ["@channel Update", "Please review (@CHANNEL).", "Hi\n@channel!"]) {
    expect(hasChannelMention(text), text).toBe(true);
  }
  for (const text of [
    "me@channel.test", "@channels", "@channel_team", "@channel-team",
    "`@channel`", "```\n@channel\n```", "Use `@channel", "``literal ` @channel``",
    "https://example.org/@channel", "https://example.org/?@channel",
  ]) {
    expect(hasChannelMention(text), text).toBe(false);
  }
  expect(hasChannelMention("`@channel` then @channel please review")).toBe(true);
  expect(tokenizeMentions("@channel", roster)).toEqual([{ type: "text", text: "@channel" }]);
  expect(tokenizeMentions("@channel", roster, true)).toEqual([{ type: "channel", text: "@channel" }]);
  const channelNamedTeammate = { id: "channel-person", name: "Channel Smith" };
  expect(hasChannelMention("@Channel Smith please review", [channelNamedTeammate])).toBe(false);
  expect(findMentionedIds("@Channel Smith please review", [channelNamedTeammate])).toEqual(["channel-person"]);
});
