import { expect, it } from "vitest";
import { homePaths, projectPaths, type ProjectFacts } from "./project-guide";

const work: ProjectFacts = {
  slug: "sample", kind: "book", status: "planning", canPlan: true,
  people: 2, open: 3, mine: 1, unassigned: 1, undated: 2, taskCount: 4,
};
const management = {
  costs: 1, agreements: "license_only", mou: null, license: "in_progress", copyright: false,
  quotes: true, selectedCopies: 1200, shipping: false, reviewedPrice: false, reprint: false,
};

it("keeps operational guides out of member and delegated planner views", () => {
  expect(projectPaths({ ...work, canPlan: false }).map(p => p.key)).toEqual(["tasks"]);
  const planner = projectPaths(work);
  expect(planner.map(p => p.key)).toEqual(["plan", "tasks"]);
  expect(planner[0].steps[planner[0].start].title).toBe("Assign the work");
  expect(homePaths(2, 0, false).some(p => p.key === "email")).toBe(false);
});

it("resumes a selected estimate at missing shipping without proposing it for a reviewed price or reprint", () => {
  const paths = projectPaths({ ...work, management });
  const print = paths.find(p => p.key === "print")!;
  expect(print.steps[print.start].title).toBe("Check shipping");
  expect(paths.find(p => p.key === "rights")!.steps.some(s => s.href.includes("rights-mou"))).toBe(false);
  for (const override of [{ reviewedPrice: true }, { reprint: true }]) {
    const current = projectPaths({ ...work, management: { ...management, ...override } });
    expect(current.find(p => p.key === "print")!.steps.some(s => s.title === "Check shipping")).toBe(false);
  }
  const closed = projectPaths({ ...work, management, status: "completed" });
  expect(closed.map(p => p.key)).toEqual(["history"]);
});

it("keeps setup and updates on the main budget and respects a decision to skip printing", () => {
  const guide = (hasBudget: boolean) => projectPaths({ ...work, printFundingStatus: "not_required",
    management: { ...management, hasBudget, costs: 0 } });
  expect(guide(false).find(p => p.key === "budget")?.steps[0].href).toBe("/projects/sample/budget?run=main#budget-setup");
  expect(guide(true).find(p => p.key === "budget")?.steps[0].href).toBe("/projects/sample/budget?run=main#update-budget");
  expect(guide(true).some(p => p.key === "print")).toBe(false);
});
