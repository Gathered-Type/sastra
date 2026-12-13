export const connectorPermissions = {
  chat: ["Channel messages", "Find channels, teammates and assigned project roles. Review each message and its tags before sending."],
  inlineChat: ["Review channel posts in your assistant", "Let this app submit your approval or decline from a review card. Only enable this for an app you trust to keep the controls private and wait for your click."],
  direct: ["Private messages and attachments", "Find a teammate and prepare a private message with an optional file. Each send needs your approval. The assistant cannot read conversations."],
  inlineDirect: ["Review private messages in your assistant", "Let this app submit your decision for a private message and its attachment. Enable only for a trusted app that keeps review controls private and waits for your click."],
  files: ["Project file links", "Find names and sign-in links for files attached to projects. File contents stay in Sastra."],
  uploads: ["Project file uploads", "Let the assistant stage files privately for review. Each approved file becomes available to active workspace members."],
  inlineUploads: ["Review uploads in your assistant", "Let this app submit your decision for each project file. Enable only for a trusted app that keeps review controls private and waits for your click."],
  tasks: ["Tasks", "Find project tasks, your tasks, teammates and assigned project roles. Review task creation, changes and assignments."],
  personal: ["Create personal tasks automatically", "Allow new tasks assigned only to you, outside projects, without review."],
  projects: ["Projects", "Review new projects and changes to proposed completion dates."],
  budget: ["Budget lines", "Review each new project cost and its partner rate."],
  email: ["Email", "Review outgoing email and correspondence records. The assistant cannot read your inbox."],
} as const;

export type Permission = keyof typeof connectorPermissions;
export const permissionKeys = Object.keys(connectorPermissions) as Permission[];
export const reviewPath = "/settings/assistant-connector";
