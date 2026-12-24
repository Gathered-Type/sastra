import { expect, it } from "vitest";
import { hasScopes } from "./operations";
import { effectivePermissions, groups } from "./permissions";

it("upgrades each legacy grant within its group without adding automatic actions or reply approval", () => {
  expect(effectivePermissions([])).toEqual([]);
  for (const group of groups) {
    for (const key of group.keys) {
      expect(effectivePermissions([key])).toEqual(group.keys);
      const withButtons = effectivePermissions([key, group.buttons[0]]);
      expect(withButtons).toEqual([...group.keys, ...group.buttons]);
      expect(effectivePermissions(withButtons)).toEqual(withButtons);
    }
  }
  const tasks = effectivePermissions(["personal", "chatTaskCreation"]);
  expect(tasks).toContain("personal");
  expect(tasks).not.toContain("chatProjectCreation");
});

it("requires access to both sides of a cross-group proposal", () => {
  const all = effectivePermissions(["projects", "files", "email", "budget"]);
  const budget = effectivePermissions(["budget"]);
  for (const [operation, input] of [
    ["project_setup", { emailAttachmentId: "attachment" }],
    ["project_setup", { existingProjectFileId: "file" }],
    ["direct_message", { projectFileId: "file" }],
    ["send_invoice", {}],
    ["project_plan", {}],
    ["copy_project", { copyBudget: true }],
  ] as const) {
    expect(hasScopes(all, operation, input)).toBe(true);
    expect(hasScopes(budget, operation, input)).toBe(false);
    expect(hasScopes(effectivePermissions(["projects"]), operation, input)).toBe(false);
    expect(hasScopes(effectivePermissions(["email"]), operation, input)).toBe(false);
  }
});
