import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireUser: vi.fn(),
  getLastVisitedChannelId: vi.fn(),
  redirect: vi.fn((href: string): never => {
    throw new Error(`Redirect: ${href}`);
  }),
}));

vi.mock("@/lib/auth/guards", () => ({ requireUser: mocks.requireUser }));
vi.mock("@/lib/chat/queries", () => ({
  getLastVisitedChannelId: mocks.getLastVisitedChannelId,
}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/components/chat/chat-workspace-shell", () => ({
  ChatIndexPanel: () => null,
}));

import ChatIndexPage from "@/app/(app)/chat/page";
import { ChatIndexPanel } from "@/components/chat/chat-workspace-shell";
import { CHAT_RESUME_HREF } from "./navigation";

const resume = new URL(CHAT_RESUME_HREF, "https://example.test").searchParams.get("view")!;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireUser.mockResolvedValue({ user: { id: "current-teammate" } });
  mocks.getLastVisitedChannelId.mockResolvedValue("last-channel");
});

describe("opening Chat", () => {
  it("resumes the last accessible conversation from the desktop menu", async () => {
    await expect(
      ChatIndexPage({ searchParams: Promise.resolve({ view: resume }) })
    ).rejects.toThrow("Redirect: /chat/last-channel");

    expect(mocks.getLastVisitedChannelId).toHaveBeenCalledWith("current-teammate");
    expect(mocks.redirect).toHaveBeenCalledWith("/chat/last-channel");
  });

  it("shows the conversation list when there is no accessible history", async () => {
    mocks.getLastVisitedChannelId.mockResolvedValue(null);

    const result = await ChatIndexPage({ searchParams: Promise.resolve({ view: resume }) });

    expect(result.type).toBe(ChatIndexPanel);
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it.each([undefined, "list"])("opens the list without entering a conversation for view=%s", async (view) => {
    const result = await ChatIndexPage({ searchParams: Promise.resolve({ view }) });

    expect(result.type).toBe(ChatIndexPanel);
    expect(mocks.getLastVisitedChannelId).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("requires a session before loading conversation history", async () => {
    mocks.requireUser.mockRejectedValueOnce(new Error("Sign in"));

    await expect(
      ChatIndexPage({ searchParams: Promise.resolve({ view: resume }) })
    ).rejects.toThrow("Sign in");
    expect(mocks.getLastVisitedChannelId).not.toHaveBeenCalled();
  });
});
