import { describe, expect, it } from "vitest";

import {
  deterministicKnownProjectMatch,
  evidenceUniquelyIdentifiesProject,
} from "./known-project-match";

const candidates = [
  { id: "example-ink-atlas", title: "Example Ink Atlas", slug: "example-ink-atlas" },
  {
    id: "example-sticker-album-1",
    title: "Example Sticker Album Volume 1",
    slug: "example-sticker-album-volume-1",
  },
  {
    id: "example-sticker-album-2",
    title: "Example Sticker Album Volume 2",
    slug: "example-sticker-album-volume-2",
  },
];

describe("deterministicKnownProjectMatch", () => {
  it("matches a project title within a shared-printer candidate set", () => {
    expect(
      deterministicKnownProjectMatch(
        candidates,
        "Re: Re: Example Ink Atlas\nExample follow-up about a proof."
      )
    ).toBe("example-ink-atlas");
  });

  it("does not guess when several known projects remain ambiguous", () => {
    expect(
      deterministicKnownProjectMatch(
        candidates,
        "Example note about a revised proof."
      )
    ).toBeNull();
  });

  it("uses a sole saved relationship without requiring a title mention", () => {
    expect(
      deterministicKnownProjectMatch(
        [candidates[0]],
        "Example note about a revised proof."
      )
    ).toBe("example-ink-atlas");
  });
});

describe("evidenceUniquelyIdentifiesProject", () => {
  it("accepts a partial title phrase that distinguishes one known candidate", () => {
    expect(
      evidenceUniquelyIdentifiesProject(candidates, "example-sticker-album-2", "Volume 2")
    ).toBe(true);
  });

  it("rejects generic evidence shared by several candidates", () => {
    expect(
      evidenceUniquelyIdentifiesProject(
        candidates,
        "example-sticker-album-2",
        "Example Sticker Album"
      )
    ).toBe(false);
    expect(
      evidenceUniquelyIdentifiesProject(candidates, "example-ink-atlas", "revised proof")
    ).toBe(false);
  });
});
