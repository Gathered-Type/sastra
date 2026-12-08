import { describe, expect, it } from "vitest";

import {
  findHolderMatch,
  holderNameIdentity,
  holderNamesEquivalent,
} from "./holder-match";

describe("publisher identity matching", () => {
  it("treats a trailing acronym as shorthand for the same publisher", () => {
    expect(holderNamesEquivalent("Example Display Archive", "Example Display Archive (EDA)"))
      .toBe(true);
    expect(findHolderMatch("EDA", [{ id: "example-display", name: "Example Display Archive (EDA)" }]))
      .toMatchObject({ id: "example-display" });
  });

  it("prefers the shorter canonical name when duplicate spellings exist", () => {
    expect(
      findHolderMatch("Example Display Archive (EDA)", [
        { id: "short", name: "Example Display Archive" },
        { id: "long", name: "Example Display Archive (EDA)" },
      ])
    ).toMatchObject({ id: "short" });
  });

  it("does not strip a meaningful parenthetical qualifier", () => {
    expect(holderNameIdentity("Example Press (UK)").base).toBe(
      "example press uk"
    );
    expect(holderNamesEquivalent("Example Press (UK)", "Example Press (US)"))
      .toBe(false);
  });

  it("does not guess when an acronym is ambiguous", () => {
    expect(
      findHolderMatch("EDA", [
        { id: "example-display", name: "Example Display Archive (EDA)" },
        { id: "united", name: "Example Drawing Archive (EDA)" },
      ])
    ).toBeNull();
  });

  it("does not collapse mere substrings", () => {
    expect(holderNamesEquivalent("Dune Bell", "Example Display Archive")).toBe(false);
  });
});
