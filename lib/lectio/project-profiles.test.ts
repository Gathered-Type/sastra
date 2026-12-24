import { expect, it } from "vitest";
import { changeProjectProfiles, projectProfiles, selectedProfile, suggestedMapping, suggestProjectPhases } from "./project-profiles";
import { parseProfile, type SetupProfile } from "./protocol/profile";

const book: SetupProfile = { version: 4, kind: "book", planTemplateId: "books", teamWorkflowId: "long",
  handoffPhaseTemplateId: "print", deliverFiles: true, stageMap: [{ stepKey: "translate", phaseId: "translation" }] };
const article: SetupProfile = { ...book, kind: "article", planTemplateId: "articles", teamWorkflowId: "short" };
const add = { type: "save", editing: null, revision: 4, makeDefault: false, profile: article, automatic: false } as const;

it("keeps the original inbound profile and approval until an administrator promotes a second mapping", () => {
  const legacy = { ...book, connectionApproval: { actorId: "admin" } };
  const { stored, publish } = changeProjectProfiles(legacy, add);
  expect(publish).toBeNull();
  expect(parseProfile(stored)).toEqual(book);
  expect(stored).toHaveProperty("connectionApproval", legacy.connectionApproval);
  expect(selectedProfile(stored, "5").teamWorkflowId).toBe("short");
  expect(() => selectedProfile(stored, null)).toThrow();
  expect(() => changeProjectProfiles(stored, { ...add, revision: 5 })).toThrow(/already/);
  const promoted = changeProjectProfiles(stored, { ...add, revision: 5, editing: 5, makeDefault: true });
  expect(promoted.publish).toEqual({ ...article, version: 6 });
  expect(projectProfiles(promoted.stored).profiles).toEqual([promoted.publish, book]);
  expect(() => selectedProfile(promoted.stored, "5")).toThrow();
});

it("prefers the project's template, then its type, then the first available mapping", () => {
  const options = [book, article].map(profile => ({ ...profile, templateName: profile.planTemplateId, workflowName: profile.teamWorkflowId }));
  expect(suggestedMapping(options, "articles", "book")).toBe(options[1]);
  expect(suggestedMapping(options, undefined, "article")).toBe(options[1]);
  expect(suggestedMapping(options, "custom")).toBe(options[0]);
  expect(suggestedMapping([])).toBeUndefined();
});

it("prevents stale edits and never reuses a removed mapping's version for a different workflow", () => {
  const { stored } = changeProjectProfiles({ ...book }, add);
  expect(() => changeProjectProfiles(stored, { ...add, editing: 4 })).toThrow(/changed/);
  expect(() => changeProjectProfiles(stored, { type: "remove", revision: 5, editing: 4 })).toThrow(/default/);
  const removed = changeProjectProfiles(stored, { type: "remove", revision: 5, editing: 5 });
  const replacement = changeProjectProfiles(removed.stored, { ...add, revision: 6, profile: { ...article, teamWorkflowId: "other" } });
  expect(() => selectedProfile(replacement.stored, "5")).toThrow();
  expect(selectedProfile(replacement.stored, "7").teamWorkflowId).toBe("other");
});

it("suggests project phase IDs only for unambiguous template matches and preserves steps kept in Lectio", () => {
  const profile = { ...book, stageMap: [...book.stageMap, { stepKey: "edit", phaseId: "editing" }, { stepKey: "notes", phaseId: null }] };
  const steps = ["translate", "edit", "notes", "new"].map(templateKey => ({ key: "live-" + templateKey, name: templateKey, templateKey }));
  const local = ["translation", "editing", "editing", "print"].map((sourcePhaseTemplateId, i) => ({ id: "phase" + i, name: sourcePhaseTemplateId, sourcePhaseTemplateId }));
  expect(suggestProjectPhases({ selected: profile }, steps, local, [])).toEqual({
    mapping: [{ stepKey: "live-translate", phaseId: "phase0" }, { stepKey: "live-notes", phaseId: null }], handoffPhaseId: "phase3",
  });
});

it("uses the team's step choices on older projects without template IDs, even when stages have different names", () => {
  const profile = { ...book, stageMap: [
    { stepKey: "prepare", phaseId: null }, { stepKey: "check", phaseId: "editorial" },
    { stepKey: "revise", phaseId: "editorial" }, { stepKey: "final", phaseId: "proof" },
  ] };
  const local = ["First Edit", "Final Edit", "Proofread", "Prepare", "Layout"].map(name => ({ id: name, name, sourcePhaseTemplateId: null }));
  const templates = [{ id: "editorial", name: "Editing" }, { id: "proof", name: "Proofreading" }]
    .map(t => ({ ...t, planTemplateId: "books" }));
  const steps = ["final", "prepare", "check", "revise", "layout", "other"].map(templateKey =>
    ({ key: "live-" + templateKey, name: templateKey, templateKey }));
  expect(suggestProjectPhases({ profiles: [profile], kind: "book" }, steps, local, templates).mapping).toEqual([
    { stepKey: "live-final", phaseId: "Proofread" }, { stepKey: "live-prepare", phaseId: null },
    { stepKey: "live-check", phaseId: "First Edit" }, { stepKey: "live-revise", phaseId: "First Edit" },
    { stepKey: "live-layout", phaseId: "Layout" },
  ]);
});

it("uses the matching plan over names and leaves competing plans and duplicate stage names for review", () => {
  const other = { ...book, planTemplateId: "other", stageMap: [{ stepKey: "translate", phaseId: null }] };
  const steps = [{ key: "a", name: "Draft", templateKey: "translate" }, { key: "b", name: "Edit", templateKey: null }];
  const phases = ["Draft", "Edit", "Edit"].map((name, i) => ({ id: String(i), name, sourcePhaseTemplateId: null }));
  const templates = [{ id: "translation", name: "Draft", planTemplateId: "books" }];
  expect(suggestProjectPhases({ profiles: [other, book], kind: "book" }, steps, phases, templates).mapping).toEqual([]);
  const renamed = { id: "new", name: "Language work", sourcePhaseTemplateId: "translation" };
  expect(suggestProjectPhases({ profiles: [other, book], kind: "book" }, steps, [...phases, renamed], templates).mapping)
    .toEqual([{ stepKey: "a", phaseId: "new" }]);
});
