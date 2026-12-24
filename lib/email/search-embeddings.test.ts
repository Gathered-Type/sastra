import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const update = vi.fn();
  const claim = vi.fn();
  const transaction = vi.fn(async (run) => run({
    select: () => ({
      from: () => ({
        innerJoin: () => ({
          innerJoin: () => ({
            where: () => ({
              orderBy: () => ({ limit: () => ({ for: claim }) }),
            }),
          }),
        }),
      }),
    }),
    update: () => ({ set: update }),
  }));
  return {
    aiEmbed: vi.fn(),
    checkBudget: vi.fn(),
    resolveKey: vi.fn(),
    transaction,
    claim,
    update,
  };
});

vi.mock("@/lib/db", () => ({ db: { transaction: mocks.transaction } }));
vi.mock("@/lib/ai/keys", () => ({ resolveOpenRouterApiKey: mocks.resolveKey }));
vi.mock("@/lib/ai/usage", () => ({
  AiBudgetExceededError: class extends Error {},
  assertWorkspaceAiBudget: mocks.checkBudget,
}));
vi.mock("@/lib/ai/openrouter", () => ({
  aiEmbed: mocks.aiEmbed,
  WIKI_EMBEDDING_DIMENSIONS: 1024,
  WIKI_EMBEDDING_MODEL: "qwen/qwen3-embedding-8b",
}));

import { AiBudgetExceededError } from "@/lib/ai/usage";
import { EMAIL_EMBEDDING_MODEL, embedEmailQuery, embedPendingEmails } from "./search-embeddings";

const vector = Array<number>(1024).fill(0.25);
const message = {
  messageId: "mock-message",
  subject: "Re: Printing schedule",
  authoredText: "The revised proof is due Friday.",
  historyText: "Sensitive previous reply",
  contentHash: "mock-hash",
  attempts: 0,
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("EMAIL_SEARCH_EMBEDDINGS_ENABLED", undefined);
  mocks.resolveKey.mockResolvedValue("mock-key");
  mocks.claim.mockResolvedValue([message]);
  mocks.aiEmbed.mockResolvedValue({ model: EMAIL_EMBEDDING_MODEL.toUpperCase(), embeddings: [vector] });
  mocks.update.mockReturnValue({ where: () => ({ returning: async () => [{ messageId: message.messageId }] }) });
});

afterEach(() => vi.unstubAllEnvs());

describe("correspondence embeddings", () => {
  it("sends only the subject topic and authored message through strict, metered routing", async () => {
    mocks.claim.mockResolvedValue([message, {
      ...message, messageId: "acknowledgment", authoredText: "Thanks!",
    }]);
    expect(await embedPendingEmails()).toBe(1);
    expect(mocks.aiEmbed).toHaveBeenCalledExactlyOnceWith(
      ["Printing schedule\n\nThe revised proof is due Friday."],
      expect.objectContaining({
        strictPrivacy: true,
        retries: 0,
        metering: expect.objectContaining({ scope: "workspace", feature: "correspondence" }),
      }),
    );
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ embeddingStatus: "skipped" }));
  });

  it("leaves the queue alone when AI is paused or lacks a key", async () => {
    mocks.checkBudget.mockRejectedValueOnce(new AiBudgetExceededError("Paused"));
    expect(await embedPendingEmails()).toBe(0);
    mocks.resolveKey.mockResolvedValue(null);
    expect(await embedPendingEmails()).toBe(0);
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.aiEmbed).not.toHaveBeenCalled();
  });

  it("returns an acquired row to the queue when a provider budget refusal arrives", async () => {
    mocks.aiEmbed.mockRejectedValue(new AiBudgetExceededError("Paused"));
    expect(await embedPendingEmails()).toBe(0);
    expect(mocks.update).toHaveBeenLastCalledWith(expect.objectContaining({
      embeddingStatus: "pending",
      embeddingAttempts: 0,
      nextEmbeddingAttemptAt: expect.any(Date),
    }));
  });

  it("meters query embeddings against the workspace and honors the opt-out", async () => {
    expect(await embedEmailQuery("When is the proof due?", "mock-user")).toEqual(vector);
    expect(mocks.aiEmbed).toHaveBeenCalledExactlyOnceWith(
      [expect.stringContaining("Query: When is the proof due?")],
      expect.objectContaining({
        strictPrivacy: true,
        metering: expect.objectContaining({
          scope: "workspace", feature: "correspondence", actorUserId: "mock-user",
        }),
      }),
    );
    expect(await embedEmailQuery("When is the proof due?", "mock-user")).toEqual(vector);
    vi.stubEnv("EMAIL_SEARCH_EMBEDDINGS_ENABLED", "false");
    expect(await embedEmailQuery("When is the proof due?", "mock-user")).toBeNull();
    expect(mocks.aiEmbed).toHaveBeenCalledTimes(1);
  });
});
