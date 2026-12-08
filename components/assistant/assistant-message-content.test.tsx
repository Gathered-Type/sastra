import { describe, expect, it } from "vitest";

import { tokenizeAssistantWikiLinks } from "./assistant-message-content";

describe("tokenizeAssistantWikiLinks", () => {
  it("linkifies exact internal Wiki paths with anchors", () => {
    expect(
      tokenizeAssistantWikiLinks(
        "See Marking Sample Water Levels: /wiki/example-water-tests/gauge-posts#high-water."
      )
    ).toContainEqual({
      type: "wiki-link",
      value: "/wiki/example-water-tests/gauge-posts#high-water",
    });
  });

  it("leaves external and embedded paths as plain text", () => {
    const content =
      "Do not link https://evil.example/wiki/example-water-tests/gauge-posts or javascript:/wiki/example-water-tests/gauge-posts";
    expect(tokenizeAssistantWikiLinks(content)).toEqual([
      { type: "text", value: content },
    ]);
  });
});
