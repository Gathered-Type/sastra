import { describe, expect, it } from "vitest";
import { appNavigation, settingsNavigation, navigationItemActive, projectNavigation } from "./navigation";
import { navigationIcons } from "@/components/navigation-icons";
import { WORKSPACE_MODULES } from "@/lib/workspace/modules";

describe("navigation permissions and preserved destinations", () => {
  it("gives every destination an icon that exists, with every module on", () => {
    // A missing icon renders `undefined` as a component and takes the whole
    // navigation, and the page around it, down for everyone who can see it.
    const access = { canManage: true, isAdmin: true, isSuperAdmin: true, enabledModules: WORKSPACE_MODULES.map(module => module.key) };
    const items = [...appNavigation(access), ...settingsNavigation(access)].flatMap(group => group.items);
    expect(items.filter(item => !navigationIcons[item.icon]).map(item => item.href)).toEqual([]);
    expect(items.map(item => item.href)).toContain("/settings/assistant-connector");
    expect(items.map(item => item.href)).toContain("/settings/backups");
  });
  it("shows sponsorships only to managers when the workspace enables it", () => {
    const paths = (access: Parameters<typeof appNavigation>[0]) => appNavigation(access).flatMap(group => group.items.map(item => item.href));
    expect(paths({ canManage: true, isAdmin: true })).not.toContain("/sponsorships");
    expect(paths({ canManage: false, isAdmin: false, enabledModules: ["sponsorships"] })).not.toContain("/sponsorships");
    expect(paths({ canManage: true, isAdmin: false, enabledModules: ["sponsorships"] })).toContain("/sponsorships");
  });
  it.each([
    { canManage: false, isAdmin: false },
    { canManage: true, isAdmin: false },
    { canManage: true, isAdmin: true },
    { canManage: true, isAdmin: true, isSuperAdmin: true },
  ])("keeps manager and admin destinations within their role boundaries (%o)", access => {
    for (const groups of [appNavigation(access), settingsNavigation(access)]) {
      const items = groups.flatMap(group => group.items);
      expect(items.filter(item => item.access === "manager").length > 0).toBe(access.canManage);
      expect(items.filter(item => item.access === "admin").length > 0).toBe(access.isAdmin);
    }
    expect(settingsNavigation(access).flatMap(group => group.items).some(item => item.access === "super_admin")).toBe(Boolean(access.isSuperAdmin));
    expect(appNavigation(access).flatMap(group => group.items).some(item => item.access === "super_admin")).toBe(false);
    // Every role reaches the assistant, and its badge, beside their daily work.
    expect(appNavigation(access)[0]).toEqual(expect.objectContaining({ label: "Daily work" }));
    expect(appNavigation(access)[0].items.map(item => item.href)).toEqual(["/dashboard", "/tasks", "/projects", "/assistant"]);
  });
  it("keeps Schedule and Workload selected inside Team planning without prefix collisions", () => {
    const planning = appNavigation({ canManage: true, isAdmin: false }).flatMap(group => group.items).find(item => item.href === "/overview")!;
    expect(navigationItemActive("/schedule", planning)).toBe(true);
    expect(navigationItemActive("/workload", planning)).toBe(true);
    expect(navigationItemActive("/overview/due-dates", planning)).toBe(true);
    expect(navigationItemActive("/overviews", planning)).toBe(false);
  });
  it.each([["book", "Print", "print"], ["article", "Print", "print"], ["podcast", "Episodes", "episodes"], ["video_series", "Videos", "episodes"]])("preserves specialist URLs for %s", (kind, label, route) => {
    const nav = projectNavigation("sample", kind);
    expect(nav.publishing.map(item => item.href)).toEqual(["/projects/sample/rights", "/projects/sample/budget", `/projects/sample/${route}`]);
    expect(nav.publishing[2].label).toBe(label);
    expect(nav.daily.map(item => item.label)).toEqual(["Overview", "Tasks", "Chat"]);
  });
});
