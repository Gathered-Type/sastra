import { describe, expect, it } from "vitest";

import {
  availableTools,
  getTool,
  isToolAllowed,
  isWriteTool,
} from "./tools";

describe("assistant project blueprint tool", () => {
  it("is review-first and restricted to managers", () => {
    expect(getTool("create_project_with_budget")).toBeDefined();
    for (const name of ["create_project", "create_project_with_budget", "create_project_from_existing"]) {
      expect(isWriteTool(name)).toBe(true);
      expect(isToolAllowed("member", name)).toBe(false);
      expect(isToolAllowed("manager", name)).toBe(true);
    }
  });

  it("is routed into project-and-budget conversations", () => {
    const names = availableTools(
      "manager",
      "Create a booklet and a series of 17 clips and set up each budget and partner quote"
    ).map((tool) => (tool.type === "function" ? tool.function.name : ""));
    expect(names).toContain("create_project_with_budget");
  });
});

describe("assistant chat pin tools", () => {
  it("lists pins without approval and unpins only after approval", () => {
    expect(getTool("list_pinned_messages")?.kind).toBe("read");
    expect(isToolAllowed("member", "list_pinned_messages")).toBe(true);
    expect(isWriteTool("unpin_chat_message")).toBe(true);
    expect(isToolAllowed("member", "unpin_chat_message")).toBe(true);
    expect(getTool("unpin_chat_message")?.parameters.required).toEqual([
      "messageId",
    ]);
  });

  it("is routed into pin conversations", () => {
    const names = availableTools(
      "member",
      "What is pinned in the cover design channel? Unpin the old budget note."
    ).map((tool) => (tool.type === "function" ? tool.function.name : ""));
    expect(names).toContain("list_pinned_messages");
    expect(names).toContain("unpin_chat_message");
  });
});

describe("assistant current-project safeguards", () => {
  it("reads existing costs and requires individual approval for portion invoices", () => {
    expect(getTool("get_project_budget")?.kind).toBe("read");
    for (const name of ["get_project_budget", "create_budget_invoice", "add_budget_line"]) {
      expect(isToolAllowed("member", name)).toBe(false);
      expect(isToolAllowed("manager", name)).toBe(true);
    }
    expect(isWriteTool("create_budget_invoice")).toBe(true);
    expect(getTool("create_budget_invoice")?.riskLevel).toBe("high");
    const names = availableTools("manager", "I just need an invoice for the audiobook").map((tool) =>
      tool.type === "function" ? tool.function.name : ""
    );
    expect(names).toContain("get_project_budget");
    expect(names).toContain("create_budget_invoice");
    expect(names).toContain("add_budget_line");
  });
  it("keeps current-project and correction tools available for short follow-ups", () => {
    const names = availableTools("manager", "yes").map((tool) =>
      tool.type === "function" ? tool.function.name : ""
    );

    expect(names).toContain("get_current_project");
    expect(names).toContain("create_project");
    expect(names).toContain("create_project_with_budget");
    expect(names).toContain("create_project_from_existing");
    expect(names).toContain("get_project_schedule_advice");
    expect(names).toContain("set_project_completion_date");
    expect(names).toContain("move_task_to_project");
  });

  it("keeps schedule reads and completion writes manager-only", () => {
    expect(isToolAllowed("member", "get_project_schedule_advice")).toBe(false);
    expect(isToolAllowed("manager", "get_project_schedule_advice")).toBe(true);
    expect(isToolAllowed("member", "set_project_completion_date")).toBe(false);
    expect(isToolAllowed("manager", "set_project_completion_date")).toBe(true);
    expect(isWriteTool("set_project_completion_date")).toBe(true);
  });

  it("requires a project assertion before permanent task deletion", () => {
    const tool = getTool("delete_task");

    expect(tool?.parameters.required).toEqual(["taskId", "projectId"]);
    expect(tool?.riskLevel).toBe("high");
  });
});

describe("assistant follow-through tools", () => {
  const names = (role: "member" | "manager", text: string) =>
    availableTools(role, text).map((tool) => (tool.type === "function" ? tool.function.name : ""));

  it("offers what a reply to the morning summary needs, whatever words are used", () => {
    expect(names("manager", "what do I still owe?")).toContain("list_my_follow_through");
    expect(names("manager", "draft the reply to Mara")).toEqual(
      expect.arrayContaining(["list_my_follow_through", "get_email_thread", "draft_email"])
    );
    expect(names("manager", "snooze that for 3 days")).toContain("snooze_reply");
    expect(names("manager", "mark it done")).toContain("mark_reply_done");
    expect(names("manager", "stop my morning summary")).toContain("set_morning_summary");
  });

  it("keeps settling replies review-first and manager-only", () => {
    for (const name of ["mark_reply_done", "snooze_reply"]) {
      expect(isWriteTool(name)).toBe(true);
      expect(isToolAllowed("member", name)).toBe(false);
      expect(isToolAllowed("manager", name)).toBe(true);
    }
    expect(names("member", "snooze that, mark it done")).not.toContain("snooze_reply");
    expect(isWriteTool("set_morning_summary")).toBe(true);
    expect(isToolAllowed("member", "set_morning_summary")).toBe(true);
  });
});
