// Keep the original grant names at the protocol boundary. Every authorization
// check, including the locked grant on submission, uses the same expansion.
export const groups = [
  { label: "Projects and tasks", keys: ["projects", "tasks"], buttons: ["inlineProjects", "inlineTasks"],
    detail: "Manage project details, team roles, schedules, updates, tasks, comments and time entries." },
  { label: "Agreements and finances", keys: ["setup", "budget"], buttons: ["inlineSetup", "inlineBudget"],
    detail: "Read and update rights, agreement files, contacts, costs, series goals, sponsorships, printing, invoices and payment records." },
  { label: "Messages and email", keys: ["chat", "direct", "email"], buttons: ["inlineChat", "inlineDirect", "inlineCorrespondence", "inlineEmail"],
    detail: "Read your channels and Sastra correspondence. Manage threads and send email, channel posts and private messages." },
  { label: "Files and knowledge", keys: ["files", "uploads"], buttons: ["inlineUploads"],
    detail: "Read and attach project files, read documents, manage dictionary terms, edit wiki drafts and publish pages." },
] as const;

export const methods = {
  sastra: "Review in Sastra",
  buttons: "Approval buttons in the assistant",
  replies: "Buttons and replies for new projects and tasks",
} as const;
export type Method = keyof typeof methods;
export type Group = typeof groups[number];
export type Permission = Group["keys"][number] | Group["buttons"][number] | "personal" | "chatTaskCreation" | "chatProjectCreation";
export const permissionKeys: Permission[] = [...groups.flatMap(g => [...g.keys, ...g.buttons]), "personal", "chatTaskCreation", "chatProjectCreation"];
export const reviewPath = "/settings/assistant-connector";

export function groupEnabled(group: Group, keys: readonly string[]) {
  return group.keys.some(k => keys.includes(k)) || (group.keys[0] === "projects" && keys.includes("personal"));
}

export function methodFor(keys: readonly string[]): Method {
  if (keys.includes("chatTaskCreation") || keys.includes("chatProjectCreation")) return "replies";
  return keys.some(k => k.startsWith("inline")) ? "buttons" : "sastra";
}

export function effectivePermissions(raw: readonly string[]): Permission[] {
  const result: Permission[] = [];
  for (const group of groups) {
    if (!groupEnabled(group, raw)) continue;
    result.push(...group.keys);
    if (methodFor(raw) !== "sastra") result.push(...group.buttons);
  }
  // A broader group never confers permission to skip a click.
  if (raw.includes("personal")) result.push("personal");
  if (result.includes("projects") && raw.includes("chatProjectCreation")) result.push("chatProjectCreation");
  if (result.includes("tasks") && raw.includes("chatTaskCreation")) result.push("chatTaskCreation");
  return result;
}

export function permissionLabel(key: Permission) {
  if (key === "personal") return "Automatic personal tasks";
  if (key === "chatTaskCreation" || key === "chatProjectCreation") return methods.replies;
  if (key.startsWith("inline")) return methods.buttons;
  return groups.find(g => g.keys.some(k => k === key))!.label;
}
