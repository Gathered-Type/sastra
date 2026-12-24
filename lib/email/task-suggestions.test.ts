import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  emailMessages,
  emailPreferences,
  emailTaskRules,
  emailThreadProjects,
  notifications,
  projects,
  user,
} from "@/lib/db/schema";

import { ensurePrintProofTaskSuggestion, reviewForwardedEmailTasks } from "./task-suggestions";

const mocks = vi.hoisted(() => ({
  select: vi.fn(),
  insert: vi.fn(),
  notify: vi.fn(),
  aiStructured: vi.fn(),
  jevJudge: vi.fn(),
  insertTaskRow: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ db: { select: mocks.select, insert: mocks.insert } }));
vi.mock("@/lib/ai/openrouter", () => ({ aiStructured: mocks.aiStructured }));
vi.mock("@/lib/ai/typesafe", () => ({ jevJudge: mocks.jevJudge }));
vi.mock("@/lib/gmail/config", () => ({ getCorrespondenceAddress: async () => "capture@example.test" }));
vi.mock("@/lib/notifications", () => ({ notify: mocks.notify }));
vi.mock("@/lib/tasks/create", () => ({ insertTaskRow: mocks.insertTaskRow }));
vi.mock("@/lib/workspace/queries", () => ({
  getWorkspaceAiContext: async () => ({
    organization: { name: "Sample Press", aliases: [], internalEmailDomains: ["example.test"] },
    activeUsers: [{ name: "Lena Hart", email: "lena@example.test", role: "manager" }],
  }),
  getWorkspaceSettings: async () => ({ timezone: "UTC" }),
}));

const lena = { id: "lena", name: "Lena Hart", email: "lena@example.test", role: "manager" };
const capture = "capture@example.test";
const printer = "printer@press.example";
const taskInput = {
  threadId: "thread",
  messageId: "message",
  forwarderUserId: lena.id,
  forwarderNote: null,
  subject: null,
  originalSender: null,
  originalDate: null,
  forwardedAt: null,
  bodyText: null,
  bodyHtml: null,
};
const request = "Please verify the paper stock.";
const note = "Please create a task to verify the paper stock.";
const message = {
  direction: "inbound",
  from: lena.email,
  to: [capture],
  subject: "Fwd: Stock samples",
  text: "",
  html: null,
  sentAt: new Date("2026-12-01T12:00Z"),
  forwardedByUserId: lena.id,
  mailbox: capture,
};
const rows = new Map<unknown, unknown[]>();
const insertedValues = vi.fn();

function forward(to: string, cc: string, outerNote = "") {
  return [
    outerNote, "",
    "---------- Forwarded message ---------",
    `From: ${printer}`,
    `To: ${to}`,
    `Cc: ${cc}`,
    "",
    request,
    "",
    "On Tuesday Nico wrote:",
    "> Please create a task to pay the old deposit.",
  ].join("\n");
}

function modelCandidate(actionEvidence: string, extra = {}) {
  return {
    taskCandidates: [{
      actionKind: "review",
      title: "Verify the paper stock",
      confidence: 0.95,
      actionEvidence,
      ...extra,
    }],
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  rows.clear();
  rows.set(user, [lena]);
  rows.set(projects, [{ id: "project", title: "Atlas" }]);
  rows.set(emailPreferences, []);
  rows.set(emailThreadProjects, []);
  rows.set(emailTaskRules, []);
  rows.set(notifications, []);
  mocks.select.mockImplementation(() => ({
    from: (table: unknown) => {
      const query = {
        innerJoin: () => query,
        where: () => query,
        limit: () => query,
        then: (resolve: (value: unknown[]) => unknown) => resolve(rows.get(table) ?? []),
      };
      return query;
    },
  }));
  insertedValues.mockReturnValue({
    onConflictDoNothing: () => ({ returning: async () => [{ id: "suggestion" }] }),
  });
  mocks.insert.mockReturnValue({ values: insertedValues });
});

describe("task suggestions from captured mail", () => {
  it("skips a forward whose only evidence is an original request with the forwarder in Cc", async () => {
    rows.set(emailMessages, [{ ...message, text: forward("nico@example.test", lena.email) }]);

    expect(await reviewForwardedEmailTasks(taskInput)).toEqual({ created: 0, suggested: 0 });
    expect(mocks.jevJudge).not.toHaveBeenCalled();
    expect(mocks.aiStructured).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it("does not treat a note on a forward copied to the capture mailbox as a task request", async () => {
    rows.set(emailMessages, [{
      ...message,
      to: ["nico@example.test"],
      cc: [capture],
      text: forward(lena.email, "nico@example.test", note),
    }]);

    expect(await reviewForwardedEmailTasks(taskInput)).toEqual({ created: 0, suggested: 0 });
    expect(mocks.aiStructured).not.toHaveBeenCalled();
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it("saves a grounded suggestion for the forwarder in original To and excludes quoted work", async () => {
    rows.set(emailMessages, [{
      ...message,
      text: forward(lena.email, "nico@example.test"),
      attributedUserId: "original-sender-user",
    }]);
    mocks.aiStructured.mockResolvedValue(modelCandidate(request));

    expect(await reviewForwardedEmailTasks(taskInput)).toEqual({ created: 0, suggested: 1 });
    expect(mocks.aiStructured.mock.calls[0][3].metering).toMatchObject({
      scope: "workspace", userId: lena.id, operation: "classify_forwarded_task",
    });
    const prompt = JSON.parse(mocks.aiStructured.mock.calls[0][1][1].content);
    expect(prompt.forwardedEmail).toMatchObject({
      originalSender: printer, originalTo: [lena.email], originalCc: ["nico@example.test"],
      body: request,
    });
    expect(insertedValues).toHaveBeenCalledWith(expect.objectContaining({
      forwarderUserId: lena.id, assignedTo: lena.id, sourceSender: printer, mode: "implicit_review",
    }));
    expect(mocks.insertTaskRow).not.toHaveBeenCalled();
  });

  it("preserves a forwarder's explicit note for review during manual reprocessing", async () => {
    rows.set(emailMessages, [{ ...message, text: forward("nico@example.test", lena.email, note) }]);
    mocks.aiStructured.mockResolvedValue(modelCandidate(note, { explicitIntent: true, intentEvidence: note }));

    expect(await reviewForwardedEmailTasks({ ...taskInput, suggestionOnly: true }))
      .toEqual({ created: 0, suggested: 1 });
    expect(insertedValues).toHaveBeenCalledWith(expect.objectContaining({
      forwarderUserId: lena.id, assignedTo: lena.id, mode: "implicit_review",
    }));
    expect(mocks.insertTaskRow).not.toHaveBeenCalled();
  });

  it("looks at stored To for proof ownership and ignores a stale caller snapshot", async () => {
    rows.set(emailMessages, [{
      ...message,
      from: printer,
      to: [capture],
      cc: [lena.email],
      forwardedByUserId: null,
      text: "Please approve the proof.",
    }]);

    expect(await ensurePrintProofTaskSuggestion({
      threadId: "thread",
      messageId: "message",
      projectId: "project",
      toAddrs: [lena.email],
      sourceSender: printer,
      sourceSubject: "Proof",
      sourceSentAt: message.sentAt,
      bodyText: "Please approve the proof.",
    })).toBe(false);
    expect(mocks.insert).not.toHaveBeenCalled();
  });
});
