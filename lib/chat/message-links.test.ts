import { describe, expect, it } from "vitest";
import { firstMessageLink, messageLinkSegments } from "./message-links";

describe("chat web links", () => {
  it("preserves multilingual text, line breaks, punctuation, and balanced URL parentheses", () => {
    const text = "នេះជាគំរូ @Example\nTry https://example.org/wiki/Map_(sample), then www.example.com. សូមអាន!";
    const segments = messageLinkSegments(text);
    expect(segments.map(segment => segment.text).join("")).toBe(text);
    expect(segments.filter(segment => segment.type === "link")).toEqual([
      { type: "link", text: "https://example.org/wiki/Map_(sample)", href: "https://example.org/wiki/Map_(sample)" },
      { type: "link", text: "www.example.com", href: "https://www.example.com/" },
    ]);
    expect(firstMessageLink(text)).toBe("https://example.org/wiki/Map_(sample)");
  });

  it("never makes script, file, credential-bearing, or email addresses navigable", () => {
    const text = "javascript:alert(1) data:text/html,test file:///etc/passwd ftp://example.org/a https://user:pass@example.org/ name@example.org";
    expect(messageLinkSegments(text)).toEqual([{ type: "text", text }]);
    expect(firstMessageLink(text)).toBeNull();
  });
});
