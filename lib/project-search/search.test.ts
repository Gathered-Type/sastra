import { describe, expect, it } from "vitest";

import { matchesAllTerms, matchingPlaces, projectPlaces, projectSearchTerms, searchSnippet } from "./search";

describe("project search words", () => {
  it("ignores hidden spaces and accent encoding, so pasted text still matches", () => {
    expect(matchesAllTerms("ពិនិត្យ\u200bអត្ថបទ", projectSearchTerms("ពិនិត្យអត្ថបទ"))).toBe(true);
    expect(matchesAllTerms("re\u0301sume\u0301.pdf", projectSearchTerms("résumé"))).toBe(true);
  });

  it("matches every word in any order and skips single letters", () => {
    expect(matchesAllTerms("quiet-harbor_cover-final.pdf", projectSearchTerms("final cover"))).toBe(true);
    expect(matchesAllTerms("quiet-harbor_cover-final.pdf", projectSearchTerms("cover draft"))).toBe(false);
    expect(projectSearchTerms("a")).toEqual([]);
  });

  it("shows the part of a long text that matched", () => {
    expect(searchSnippet(`${"Earlier text. ".repeat(40)}Send the barcode as a vector file.`, ["barcode"])).toContain("barcode");
  });
});

describe("project places", () => {
  const options = { slug: "quiet-harbor", kind: "book", canEditProject: false, canEditBudget: false, lectioEnabled: false };
  it("offers settings only to people who can change them", () => {
    const find = (canEditProject: boolean) => matchingPlaces(projectPlaces({ ...options, canEditProject }), ["settings"]);
    expect(find(false)).toEqual([]);
    expect(find(true)).toHaveLength(1);
  });
});
