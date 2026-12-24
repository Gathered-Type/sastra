import { describe, expect, it } from "vitest";

import {
  compareProjectActivity,
  conversationShortcuts,
  dedupeAndSortTeamChannels,
  selectProjectDestination,
} from "./sidebar-order";

describe("chat sidebar ordering", () => {
  it("keeps the active standalone channel when an empty duplicate exists", () => {
    const channels = dedupeAndSortTeamChannels([
      {
        id: "empty",
        name: "general",
        kind: "general",
        unread: 0,
        lastMessageAt: null,
      },
      {
        id: "active",
        name: "General",
        kind: "custom",
        unread: 0,
        lastMessageAt: "2026-07-25T10:00:00.000Z",
      },
    ]);

    expect(channels.map((channel) => channel.id)).toEqual(["active"]);
  });

  it("orders unread projects before read projects and then by activity", () => {
    const projects = [
      {
        projectTitle: "Read",
        pinned: false,
        pinnedAt: null,
        unread: 0,
        lastMessageAt: "2026-07-25T12:00:00.000Z",
      },
      {
        projectTitle: "Older unread",
        pinned: false,
        pinnedAt: null,
        unread: 2,
        lastMessageAt: "2026-07-24T12:00:00.000Z",
      },
      {
        projectTitle: "Newer unread",
        pinned: false,
        pinnedAt: null,
        unread: 1,
        lastMessageAt: "2026-07-25T11:00:00.000Z",
      },
    ].sort(compareProjectActivity);

    expect(projects.map((project) => project.projectTitle)).toEqual([
      "Newer unread",
      "Older unread",
      "Read",
    ]);
  });

  it("keeps Resume on the exact last visit even when a project opens a different unread channel", () => {
    const channels = [
      {
        id: "general",
        name: "General",
        unread: 0,
        lastMessageAt: "2026-07-25T12:00:00.000Z",
        lastVisitedAt: "2026-07-25T12:00:00.000Z",
      },
      {
        id: "translation",
        name: "Translation",
        unread: 3,
        lastMessageAt: "2026-07-25T13:00:00.000Z",
        lastVisitedAt: null,
      },
    ];
    const destination = selectProjectDestination(
      channels,
      (name) => (name.toLocaleLowerCase() === "general" ? 0 : 1)
    );

    expect(destination?.id).toBe("translation");
    const projects = [{ projectTitle: "Handbook", channels }];
    const shortcuts = conversationShortcuts([], [], projects);
    expect(shortcuts.resume?.channel.id).toBe("general");
    expect(shortcuts.unread.map(item => item.channel.id)).toEqual(["translation"]);

    // A just-opened channel wins while its receipt saves. Removing access
    // must also remove that shortcut, even before the shell is remounted.
    expect(conversationShortcuts([], [], projects, "translation").resume?.channel.id).toBe("translation");
    expect(conversationShortcuts([], [], [], "translation").resume).toBeUndefined();
  });
});
