import { describe, expect, it } from "vitest";

import { matchGrantProjects, matchProjects } from "./match";

const grantProjects = [
  { id: "a", title: "Sample repair demonstrations", slug: "restoration", partnerName: "Example Cogwheel Fund", budgetTotalCents: 794_000 },
  { id: "b", title: "Example park bulletin", slug: "dispatch", partnerName: "Example Cogwheel Fund", budgetTotalCents: 327_500 },
  { id: "c", title: "Sample Folding Card Atlas", slug: "sample-folding-card-atlas", partnerName: "Example Cogwheel Fund", budgetTotalCents: 1_845_000 },
  { id: "d", title: "Sample picture index", slug: "photos", partnerName: "Example Cogwheel Fund", budgetTotalCents: 631_500 },
  { id: "e", title: "Example Mosaic Workshop", slug: "example-mosaic-workshop", partnerName: "Example Compass Club", budgetTotalCents: 211_365 },
  { id: "f", title: "No partner", slug: "none", partnerName: null, budgetTotalCents: 100_000 },
];

describe("matchGrantProjects", () => {
  it("finds the funder's projects and confirms the total reconciles", () => {
    const match = matchGrantProjects("Example Cogwheel Fund", 3_598_000, grantProjects);
    expect(match).not.toBeNull();
    expect(match!.siblings.map((s) => s.id)).toEqual(["a", "b", "c", "d"]);
    expect(match!.totalCents).toBe(3_598_000);
    expect(match!.matchesTotal).toBe(true);
  });

  it("matches the partner even when the agreement total differs", () => {
    const match = matchGrantProjects("Example Cogwheel Fund", 9_999_999, grantProjects);
    expect(match!.siblings).toHaveLength(4);
    expect(match!.matchesTotal).toBe(false);
  });

  it("normalizes partner punctuation/case", () => {
    const match = matchGrantProjects("example  cogwheel fund!", null, grantProjects);
    expect(match!.siblings).toHaveLength(4);
    expect(match!.matchesTotal).toBe(false); // no total supplied
  });

  it("returns null when no project shares the funder", () => {
    expect(matchGrantProjects("Rainbird Audio", 425, grantProjects)).toBeNull();
  });

  it("returns null for an empty/blank partner", () => {
    expect(matchGrantProjects("", 100, grantProjects)).toBeNull();
    expect(matchGrantProjects(null, 100, grantProjects)).toBeNull();
  });
});

describe("matchProjects (title)", () => {
  it("prefers an exact normalized title match", () => {
    const hits = matchProjects("Sample repair demonstrations", grantProjects);
    expect(hits[0].exact).toBe(true);
    expect(hits[0].project.id).toBe("a");
  });
});
