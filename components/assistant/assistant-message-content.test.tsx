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

it("only links supported project destinations and the project-filtered inbox", () => {
  const paths = "/projects/a-book/budget#partner-proposals /correspondence?project=a-book&bucket=review";
  expect(tokenizeAssistantWikiLinks(paths).filter(t => t.type === "project-link").map(t => t.value)).toEqual(paths.split(" "));
  const unsafe = "https://outside.example/projects/a-book /projects/../settings /projects/book/admin /projects/book?next=elsewhere";
  expect(tokenizeAssistantWikiLinks(unsafe)).toEqual([{ type: "text", value: unsafe }]);
});

it("links a conversation by its exact id only", () => {
  const path = "/chat/01a28a32-e304-7527-aea2-70761cfe17f2";
  expect(tokenizeAssistantWikiLinks(`Link: ${path}.`)).toContainEqual({ type: "project-link", value: path });
  expect(tokenizeAssistantWikiLinks("/chat/settings")).toEqual([{ type: "text", value: "/chat/settings" }]);
});

it("opens the exact recommended task without accepting arbitrary query parameters", () => {
  const id = "01a28a32-e304-7527-aea2-70761cfe17f2";
  const links = [`/tasks?task=${id}`, `/projects/example/tasks?run=all&task=${id}`, `/agreements/${id}`];
  expect(tokenizeAssistantWikiLinks(links.join(" ")).filter(t => t.type !== "text").map(t => t.value)).toEqual(links);
  const unsafe = `/tasks?task=${id}&next=outside`;
  expect(tokenizeAssistantWikiLinks(unsafe)).toEqual([{type: "text", value: unsafe}]);
});

it("links the precise source email and refuses a mismatched message anchor", () => {
  const id = "01a28a32-e304-7527-aea2-70761cfe17f2";
  const path = `/correspondence/${id}?message=${id}#message-${id}`;
  expect(tokenizeAssistantWikiLinks(path)).toEqual([{type: "project-link", value: path}]);
  const unsafe = path.slice(0,-1) + "3";
  expect(tokenizeAssistantWikiLinks(unsafe)).toEqual([{type: "text", value: unsafe}]);
});
