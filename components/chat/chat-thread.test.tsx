import { Children, isValidElement, useEffect, type ReactNode, type DragEvent } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { deleteMessage, markChannelRead, postMessage, setMessageStatus, toggleReaction } from "@/lib/chat/actions";
import type { ChatMessageView } from "@/lib/chat/queries";
import { replyPreview } from "@/lib/chat/replies";
import { syncChannelRead } from "@/lib/chat/read-client";
import { confirmDialog } from "@/lib/dialog-requests";
import { toast } from "sonner";
import { ChatThread } from "./chat-thread";
import { editMessage } from "@/lib/chat/edit-actions";
import type { MessageEditDraft } from "@/lib/chat/edit-state";
import { prepareChatVideo } from "@/lib/chat/video-client";
import { prepareVoiceMessage } from "@/lib/chat/voice-client";
import { uploadFileBytes } from "@/lib/files/upload-progress";
import { VoiceDraftPreview, type VoiceDraft } from "@/components/chat/voice-recorder";
import { MessageScrollerButton, MessageScrollerContent, MessageScrollerViewport } from "@/components/ui/message-scroller";

// Exercise the thread's event handlers in the repository's Node test environment.
// Retain hook state across explicit renders without mounting browser-only children.
const hooks = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0 }));
const refreshFrequentReactions = vi.hoisted(() => vi.fn());
vi.mock("./use-frequent-reactions", () => ({
  useFrequentReactions: () => ({ emojis: ["👍"], refresh: refreshFrequentReactions }),
}));
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useEffect: vi.fn(),
  useCallback: (callback: unknown) => callback,
  useMemo: (calculate: () => unknown) => calculate(),
  useState(initial: unknown) {
    const index = hooks.cursor++;
    if (!(index in hooks.values)) hooks.values[index] = initial;
    return [hooks.values[index], (next: unknown) => {
      hooks.values[index] = typeof next === "function" ? next(hooks.values[index]) : next;
    }];
  },
  useRef(initial: unknown) {
    const index = hooks.cursor++;
    if (!(index in hooks.values)) hooks.values[index] = { current: initial };
    return hooks.values[index];
  },
}));
vi.mock("@/hooks/use-user-active", () => ({ useUserActive: () => false }));
vi.mock("@/components/chat/chat-navigation-context", () => ({
  useChatNavigation: () => ({ pendingChannelId: null }),
}));
vi.mock("@/components/chat/message-pins", () => ({
  useMessagePins: () => ({ beginPinsFetch: () => vi.fn(), pinFor: vi.fn(), isPending: () => false, forgetMessage: vi.fn() }),
}));
vi.mock("@/lib/dialog-requests", () => ({ confirmDialog: vi.fn() }));
vi.mock("@/lib/chat/edit-actions", () => ({ editMessage: vi.fn() }));
vi.mock("@/lib/chat/video-client", () => ({ prepareChatVideo: vi.fn() }));
vi.mock("@/lib/chat/voice-client", () => ({ prepareVoiceMessage: vi.fn(async (file: File, durationMs: number) => ({ file, metadata: { durationMs } })) }));
vi.mock("@/lib/files/upload-progress", () => ({ uploadFileBytes: vi.fn() }));
vi.mock("@/lib/chat/actions", () => ({
  postMessage: vi.fn(), setMessageStatus: vi.fn(), markChannelRead: vi.fn(),
  deleteMessage: vi.fn(), toggleReaction: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

function elements(node: ReactNode): Array<React.ReactElement<Record<string, unknown>>> {
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...Children.toArray(node.props.children as ReactNode).flatMap(elements)];
}

function render(loading = false, initialMessages: ChatMessageView[] = [], direct = false) {
  hooks.cursor = 0;
  const tree = ChatThread({
    channelId: "channel", currentUserId: "me", currentUserName: "Teammate",
    currentUserImage: null, initialMessages, loading, timeZone: "UTC", direct,
  });
  const all = elements(tree);
  return {
    viewport: all.find(element => element.type === MessageScrollerViewport)!.props as React.ComponentProps<typeof MessageScrollerViewport>,
    content: all.find(element => element.type === MessageScrollerContent)!.props as React.ComponentProps<typeof MessageScrollerContent>,
    jumpToLatest: all.find(element => element.type === MessageScrollerButton)?.props as React.ComponentProps<typeof MessageScrollerButton> | undefined,
    thread: all.find((element) => "data-chat-thread" in element.props)!.props as React.ComponentProps<"section">,
    files: all.filter((element) => element.props.file instanceof File),
    dropHint: all.some((element) => element.props.children === "Drop files to attach"),
    alerts: all.filter((element) => element.props.role === "alert").map((element) => Children.toArray(element.props.children as ReactNode).join("")),
    send: all.find((element) => element.props["aria-label"] === "Send")?.props ?? {},
    fileProgress: all.find(element => element.props.value && typeof element.props.value === "object" && "phase" in element.props.value)?.props as {
      value: { phase: string; progress: number | null };
    } | undefined,
    voiceRecorder: all.find(element => "onRecorded" in element.props)?.props as { onRecorded: (draft: VoiceDraft) => void } | undefined,
    composer: all.find((element) => "placeholder" in element.props)?.props ?? {},
    editor: all.find(element => "draft" in element.props && "onSave" in element.props)?.props as { draft: MessageEditDraft; onSave: () => void; onCancel: () => void; onChange: (text: string) => void } | undefined,
    replyComposer: all.find((element) => "data-reply-composer" in element.props),
    cancelReply: all.find((element) => element.props["aria-label"] === "Cancel reply")?.props.onClick as (() => void) | undefined,
    rows: all.filter((element) => "m" in element.props).map((element) => element.props as {
      outgoing?: { files: File[]; cancel: () => void };
      m: ChatMessageView; reactionPending: boolean; editPending: boolean;
      onEdit: (message: ChatMessageView) => void; onReact: (id: string, emoji: string) => void;
      onDelete: (id: string) => Promise<void>; onReply: (message: ChatMessageView) => void;
    }),
  };
}

function drag(files: File[] = [], types = ["Files"]) {
  return {
    preventDefault: vi.fn(),
    dataTransfer: { types, files, dropEffect: "none" },
  } as unknown as DragEvent<HTMLElement>;
}

const powerpoint = () => new File(["slides"], "sample-slides.pptx", {
  type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
});

beforeEach(() => {
  hooks.values = [];
  hooks.cursor = 0;
  vi.clearAllMocks();
  vi.mocked(postMessage).mockResolvedValue({ id: "message" });
  vi.mocked(setMessageStatus).mockResolvedValue(undefined);
  vi.mocked(confirmDialog).mockResolvedValue(true);
  vi.mocked(uploadFileBytes).mockResolvedValue(undefined);
});
afterEach(() => vi.unstubAllGlobals());

describe("channel alert confirmation", () => {
  it("does not send twice while confirming, and cancellation preserves the draft and files", async () => {
    let resolveConfirmation!: (value: boolean) => void;
    vi.mocked(confirmDialog).mockImplementation(() => new Promise(resolve => { resolveConfirmation = resolve; }));
    (render().composer.onChange as (text: string) => void)("@channel Review today");
    const file = powerpoint();
    render().thread.onDrop!(drag([file]));
    (render().send.onClick as () => void)();
    (render().send.onClick as () => void)();
    expect(confirmDialog).toHaveBeenCalledOnce();
    expect(postMessage).not.toHaveBeenCalled();
    expect(render().rows).toEqual([]);
    resolveConfirmation(false);
    await vi.waitFor(() => expect(render().send.disabled).toBe(false));
    expect(render().composer.value).toBe("@channel Review today");
    expect(render().files[0].props.file).toBe(file);
    expect(postMessage).not.toHaveBeenCalled();
  });

  it.each([false, true])("shows a confirmed send immediately and settles or restores it (failure: %s)", async fail => {
    let finish!: (value: { id: string }) => void;
    let reject!: (error: Error) => void;
    vi.mocked(postMessage).mockImplementation(() => new Promise((resolve, failure) => { finish = resolve; reject = failure; }));
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Offline")));
    (render().composer.onChange as (text: string) => void)("@channel Review today");
    (render().send.onClick as () => void)();
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledOnce());
    expect(confirmDialog).toHaveBeenCalledWith(expect.any(String), { title: "Notify everyone?", confirmLabel: "Send and notify" });
    expect(render().rows[0].m).toMatchObject({ status: "uploading", content: "@channel Review today" });
    expect(render().composer.value).toBe("");
    if (fail) reject(new TypeError("Offline"));
    else finish({ id: "saved" });
    await vi.waitFor(() => expect(render().rows.some(row => row.m.id.startsWith("pending-"))).toBe(false));
    if (fail) {
      expect(render().composer.value).toBe("@channel Review today");
      expect(render().rows).toEqual([]);
      expect(toast.error).toHaveBeenCalledWith("Could not send. Check your connection and try again.");
    } else expect(render().rows[0].m).toMatchObject({ id: "saved", status: "sent" });
  });

  it("keeps direct conversations on their existing send path", () => {
    (render(false, [], true).composer.onChange as (text: string) => void)("@channel Hello");
    (render(false, [], true).send.onClick as () => void)();
    expect(confirmDialog).not.toHaveBeenCalled();
    expect(render(false, [], true).composer.channelMentions).toBe(false);
  });
});

it("records visible visits but never acknowledges a hidden chat or unread history", async () => {
  const page = { hidden: true, addEventListener: vi.fn(), removeEventListener: vi.fn() };
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", {
    requestAnimationFrame: (callback: FrameRequestCallback) => { callback(0); return 1; },
    cancelAnimationFrame: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  const message: ChatMessageView = {
    id: "last-message", userId: "me", authorName: "Teammate", authorImage: null,
    content: "Hello", status: "sent", createdAt: "2036-08-06T15:00:00.000Z",
    isMine: true, reactions: [], attachments: [], replyTo: null, editedAt: null,
  };
  const view = render(false, [message]);
  const viewport = { clientHeight: 600, scrollHeight: 1800, scrollTop: 0 };
  (view.viewport.ref as React.RefObject<unknown>).current = viewport;
  const enterConversation = vi.mocked(useEffect).mock.calls.find(
    ([, dependencies]) => dependencies?.[0] === "channel" && dependencies?.[1] === message.id
  )![0];

  enterConversation();
  expect(markChannelRead).not.toHaveBeenCalled();
  page.hidden = false;
  view.viewport.onScroll!({} as React.UIEvent<HTMLDivElement>);
  expect(markChannelRead).toHaveBeenCalledWith("channel", message.id);
  await syncChannelRead("channel", message.id, "me");
  vi.mocked(markChannelRead).mockClear();
  // React reconnects effects when a cached route becomes visible again.
  enterConversation();

  expect(markChannelRead).toHaveBeenCalledWith("channel", message.id);
  await syncChannelRead("channel", message.id, "me");
  vi.mocked(markChannelRead).mockClear();
  // A newer message can arrive while the teammate is reading older messages.
  // Polling replaces the server message state in the same mounted thread.
  const state = hooks.values.findIndex(value => Array.isArray(value) && value[0] === message);
  hooks.values[state] = [message, { ...message, id: "new-message" }];
  const historyView = render(false, [message]);
  viewport.scrollTop = 1160; // Near the bottom, but the newest reply is not fully visible.
  historyView.viewport.onScroll!({} as React.UIEvent<HTMLDivElement>);
  expect(markChannelRead).not.toHaveBeenCalled();
  viewport.scrollTop = 1200;
  historyView.viewport.onScroll!({} as React.UIEvent<HTMLDivElement>);
  expect(markChannelRead).toHaveBeenCalledWith("channel", "new-message");
  await syncChannelRead("channel", "new-message", "me");
});

// A resized viewport or late image must not strand a reopened chat above its
// newest reply, but the same resize must preserve deliberate history reading.
it("follows layout changes until the reader scrolls up, and resumes on reopening", () => {
  vi.stubGlobal("document", { hidden: false, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  const frames: FrameRequestCallback[] = [];
  const listeners = new Map<string, (event: PageTransitionEvent) => void>();
  vi.stubGlobal("window", {
    requestAnimationFrame: (callback: FrameRequestCallback) => frames.push(callback),
    cancelAnimationFrame: vi.fn(),
    addEventListener: (name: string, listener: (event: PageTransitionEvent) => void) => listeners.set(name, listener),
    removeEventListener: (name: string) => listeners.delete(name),
  });
  let resize!: () => void;
  const observe = vi.fn();
  const disconnect = vi.fn();
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { resize = callback; }
    observe = observe;
    disconnect = disconnect;
  });
  const view = render(false, [{
    id: "newest", userId: "me", authorName: "Teammate", authorImage: null,
    content: "Latest reply", status: "sent", createdAt: "2036-08-06T15:00:00.000Z",
    isMine: true, reactions: [], attachments: [], replyTo: null, editedAt: null,
  }]);
  const viewport = { clientHeight: 600, scrollHeight: 1800, scrollTop: 0 };
  const content = {};
  (view.viewport.ref as React.RefObject<unknown>).current = viewport;
  (view.content.ref as React.RefObject<unknown>).current = content;
  const cleanups = vi.mocked(useEffect).mock.calls.map(([effect]) => effect());
  const flushFrames = () => { frames.splice(0).forEach(callback => callback(0)); };
  const scroll = () => view.viewport.onScroll!({} as React.UIEvent<HTMLDivElement>);
  flushFrames();
  expect(viewport.scrollTop).toBe(1200);
  expect(observe.mock.calls.map(([target]) => target)).toEqual([content, viewport]);

  // Model the passive scroll event arriving before a viewport/media resize.
  viewport.clientHeight = 350;
  viewport.scrollHeight = 2200;
  scroll();
  resize();
  expect(viewport.scrollTop).toBe(1850);

  view.viewport.onWheel!({ deltaY: -300 } as React.WheelEvent<HTMLDivElement>);
  viewport.scrollTop = 900;
  scroll();
  viewport.scrollHeight = 2600;
  resize();
  expect(viewport.scrollTop).toBe(900);

  // The return-to-latest control opts back in to following subsequent resizes.
  view.jumpToLatest!.onClick!({} as React.MouseEvent<HTMLButtonElement>);
  resize();
  expect(viewport.scrollTop).toBe(2250);
  view.viewport.onTouchStart!({ touches: [{ clientY: 100 }] } as unknown as React.TouchEvent<HTMLDivElement>);
  view.viewport.onTouchMove!({ touches: [{ clientY: 200 }] } as unknown as React.TouchEvent<HTMLDivElement>);
  viewport.scrollTop = 900;
  scroll();
  viewport.clientHeight = 500;
  resize();
  expect(viewport.scrollTop).toBe(900);

  listeners.get("pageshow")!({ persisted: true } as PageTransitionEvent);
  flushFrames();
  expect(viewport.scrollTop).toBe(2100);
  for (const cleanup of cleanups) if (typeof cleanup === "function") cleanup();
  expect(disconnect).toHaveBeenCalledOnce();
  expect(listeners.size).toBe(0);
});

// Leaving a conversation must release the audio URL; cached drafts must play
// again when React reconnects the preview's effects.
it("releases and recreates the recorded preview URL across navigation", () => {
  const create = vi.spyOn(URL, "createObjectURL").mockReturnValueOnce("blob:first").mockReturnValueOnce("blob:resumed");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  const draft: VoiceDraft = {
    file: new File(["recording"], "voice.webm", { type: "audio/webm" }), durationMs: 1000,
  };
  hooks.cursor = 0;
  const preview = VoiceDraftPreview({ draft, onDiscard: vi.fn() });
  const audio = { src: "", removeAttribute: vi.fn(), load: vi.fn() };
  const audioRef = elements(preview).find(element => element.type === "audio")!.props.ref as { current: unknown };
  audioRef.current = audio;
  const ownPreview = vi.mocked(useEffect).mock.calls.find(([, dependencies]) => dependencies?.[0] === draft.file)![0];
  const cleanup = ownPreview();
  expect(create).toHaveBeenCalledWith(draft.file);
  expect(audio.src).toBe("blob:first");
  if (typeof cleanup !== "function") throw new Error("Preview cleanup was not registered");
  cleanup();
  expect(revoke).toHaveBeenCalledWith("blob:first");
  const resumedCleanup = ownPreview();
  expect(create).toHaveBeenCalledTimes(2);
  expect(audio.src).toBe("blob:resumed");
  if (typeof resumedCleanup !== "function") throw new Error("Resumed cleanup was not registered");
  resumedCleanup();
  expect(revoke).toHaveBeenLastCalledWith("blob:resumed");
  create.mockRestore();
  revoke.mockRestore();
});

describe("chat file drops", () => {
  it("keeps the drop hint visible across nested elements and clears it on exit", () => {
    render().thread.onDragEnter!(drag());
    expect(render().dropHint).toBe(true);
    render().thread.onDragEnter!(drag());
    render().thread.onDragLeave!(drag());
    expect(render().dropHint).toBe(true);
    render().thread.onDragLeave!(drag());
    expect(render().dropHint).toBe(false);
    render().thread.onDragLeave!(drag());
    render().thread.onDragEnter!(drag());
    expect(render().dropHint).toBe(true);
  });

  it("adds multiple files, including PowerPoint, without uploading or changing text", () => {
    const first = powerpoint();
    const second = new File(["notes"], "notes.txt", { type: "text/plain" });
    (render().composer.onChange as (text: string) => void)("Draft message");
    render().thread.onDragEnter!(drag());
    const over = drag();
    render().thread.onDragOver!(over);
    expect(over.preventDefault).toHaveBeenCalled();
    expect(over.dataTransfer.dropEffect).toBe("copy");
    const drop = drag([first, second]);
    render().thread.onDrop!(drop);
    expect(drop.preventDefault).toHaveBeenCalled();
    expect(render().files.map((element) => element.props.file)).toEqual([first, second]);
    expect(render().composer.value).toBe("Draft message");
    expect(render().dropHint).toBe(false);
    expect(postMessage).not.toHaveBeenCalled();
    render().thread.onDrop!(drag([second]));
    expect(render().files).toHaveLength(3);
    (render().files[0].props.onRemove as () => void)();
    expect(render().files.map((element) => element.props.file)).toEqual([second, second]);
  });

  it("leaves text and link drags to the browser", () => {
    const event = drag([], ["text/plain", "text/uri-list"]);
    const { thread } = render();
    thread.onDragEnter!(event);
    thread.onDragOver!(event);
    thread.onDrop!(event);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(render().dropHint).toBe(false);
    expect(render().files).toHaveLength(0);
  });

  it("blocks file navigation and draft changes while a conversation loads", () => {
    const event = drag([powerpoint()]);
    const { thread } = render(true);
    thread.onDragEnter!(event);
    thread.onDragOver!(event);
    thread.onDrop!(event);
    expect(event.preventDefault).toHaveBeenCalled();
    expect(event.dataTransfer.dropEffect).toBe("none");
    expect(render(true).dropHint).toBe(false);
    expect(render(true).files).toHaveLength(0);
  });

  it.each([false, true])("keeps upload feedback and recoverable files (failure: %s)", async (fail) => {
    let finishUpload!: (response: Response) => void;
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/recent")) return Response.json({ messages: [], pins: [] });
      if (url.endsWith("/presign")) return new Promise<Response>((resolve) => { finishUpload = resolve; });
      return Response.json({});
    });
    vi.stubGlobal("fetch", fetchMock);
    const file = powerpoint();
    render().thread.onDrop!(drag([file]));
    (render().send.onClick as () => void)();
    expect(render().send.disabled).toBe(true);
    expect(render().files).toHaveLength(0);
    expect(render().rows[0].outgoing?.files).toEqual([file]);
    const blockedDrop = drag([powerpoint()]);
    render().thread.onDrop!(blockedDrop);
    expect(blockedDrop.preventDefault).toHaveBeenCalled();
    expect(render().rows[0].outgoing?.files).toEqual([file]);
    await vi.waitFor(() => expect(finishUpload).toBeTypeOf("function"));
    finishUpload(fail
      ? Response.json({ error: "Upload failed. Try again." }, { status: 400 })
      : Response.json({ fileId: "file", uploadUrl: "https://uploads.test/file" }));
    await vi.waitFor(() => expect(setMessageStatus).toHaveBeenCalledWith("message", fail ? "failed" : "sent"));
    await vi.waitFor(() => expect(render().fileProgress).toBeUndefined());
    expect(render().files.map((element) => element.props.file)).toEqual(fail ? [file] : []);
    if (fail) expect(toast.error).toHaveBeenCalledWith("sample-slides.pptx: Upload failed. Try again.");
    else expect(fetchMock.mock.calls.map(([url]) => url)).toContain("/api/files/complete");
  });
});

it("keeps one caption and preview through a partial server echo and recovers only the failed file", async () => {
  const image = new File(["image"], "sample.png", { type: "image/png" });
  const slides = powerpoint();
  const caption = "Draft pages";
  let finish!: () => void;
  vi.mocked(uploadFileBytes).mockImplementationOnce((_url, _file, report) => {
    report(0.42);
    return new Promise(resolve => { finish = resolve; });
  });
  vi.stubGlobal("fetch", vi.fn(async (url: string, options: RequestInit) => {
    if (url.endsWith("/recent")) throw new TypeError("Offline");
    if (url.endsWith("/complete")) return Response.json({ attachmentId: "saved-image" });
    if (JSON.parse(String(options.body)).fileName === slides.name) return Response.json({ error: "Try again." }, { status: 400 });
    return Response.json({ fileId: "image", uploadUrl: "https://uploads.test/image" });
  }));
  const original = savedMessage();
  (render(false, [original]).composer.onChange as (text: string) => void)(caption);
  render().thread.onDrop!(drag([image, slides]));
  (render().send.onClick as () => void)();
  await vi.waitFor(() => expect(render().fileProgress?.value.progress).toBe(0.42));
  const { clientNonce } = vi.mocked(postMessage).mock.calls[0][0];
  const state = hooks.values.findIndex(value => Array.isArray(value) && value[0] === original);
  hooks.values[state] = [original, { ...original, id: "message", clientNonce, content: caption, status: "uploading" }];
  const pending = render().rows.filter(row => row.m.content === caption);
  expect(pending).toHaveLength(1);
  expect(pending[0].outgoing?.files).toEqual([image, slides]);
  (render().composer.onChange as (text: string) => void)("Next draft");
  finish();
  await vi.waitFor(() => expect(render().rows[1].m.status).toBe("sent"));
  expect(render().rows[1].m.attachments.map(file => file.attachmentId)).toEqual(["saved-image"]);
  expect(render().files.map(element => element.props.file)).toEqual([slides]);
  expect(render().composer.value).toBe("Next draft");
  expect(postMessage).toHaveBeenCalledOnce();
});

describe("video attachment delivery", () => {
  it("keeps an uploaded voice recording without a false receipt if confirmation fails", async () => {
    vi.mocked(setMessageStatus).mockRejectedValueOnce(new TypeError("Offline"));
    const file = new File(["voice recording"], "voice.webm", { type: "audio/webm;codecs=opus" });
    const finalized = new File(["finalized audio"], "ready.webm", { type: "audio/webm;codecs=opus" });
    vi.mocked(prepareVoiceMessage).mockResolvedValueOnce({ file: finalized, metadata: { durationMs: 1000 } });
    const fetchMock = vi.fn(async (url: string) => url.endsWith("/recent") ? Response.json({}, { status: 503 })
      : url.endsWith("/presign") ? Response.json({ fileId: "voice", uploadUrl: "https://uploads.test/voice" }) : Response.json({ attachmentId: "recording" }));
    vi.stubGlobal("fetch", fetchMock);
    render().voiceRecorder!.onRecorded({ file, durationMs: 1000 });
    (render().send.onClick as () => void)();
    await vi.waitFor(() => expect(setMessageStatus).toHaveBeenCalledWith("message", "sent"));
    expect(prepareChatVideo).not.toHaveBeenCalled();
    expect(render().rows[0].m).toMatchObject({
      status: "uploading", attachments: [{ attachmentId: "recording", label: "voice" }],
    });
    expect(render().fileProgress).toBeUndefined();
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("confirm delivery"));
    const complete = (fetchMock.mock.calls as unknown as [string, RequestInit][]).find(([url]) => url.endsWith("/complete"))!;
    expect(JSON.parse(complete[1].body as string)).toMatchObject({ fileId: "voice", label: "voice", audioMetadata: { durationMs: 1000 } });
    expect(uploadFileBytes).toHaveBeenCalledWith("https://uploads.test/voice", finalized, expect.any(Function));
  });
  it.each([false, true])("prepares before posting, uploads the smaller file, and preserves failed originals (failure: %s)", async fail => {
    const original = new File(["original video bytes"], "sample-clip.mov", { type: "video/quicktime" });
    const compressed = new File(["mp4"], "phone.mp4", { type: "video/mp4" });
    let finish!: (value: { file: File }) => void;
    vi.mocked(prepareChatVideo).mockImplementation((_file, _quality, _signal, onProgress) => {
      onProgress({ progress: 0.3, height: 720 });
      return new Promise(resolve => { finish = resolve; });
    });
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/recent")) return Response.json({ messages: [], pins: [] });
      if (url.endsWith("/presign")) return fail ? Response.json({ error: "Try again." }, { status: 400 })
        : Response.json({ fileId: "file", uploadUrl: "https://uploads.test/video" });
      return Response.json({});
    });
    vi.stubGlobal("fetch", fetchMock);
    render().thread.onDrop!(drag([original]));
    const send = render().send.onClick as () => void;
    send(); send();
    expect(prepareChatVideo).toHaveBeenCalledTimes(1);
    expect(postMessage).not.toHaveBeenCalled();
    expect(render().fileProgress?.value).toMatchObject({ phase: "preparing", progress: 0.3 });
    finish({ file: compressed });
    await vi.waitFor(() => expect(setMessageStatus).toHaveBeenCalledWith("message", fail ? "failed" : "sent"));
    await vi.waitFor(() => expect(render().send.disabled).toBe(!fail)); // empty composer disables Send after success
    expect(render().files.map(element => element.props.file)).toEqual(fail ? [original] : []);
    const presign = (fetchMock.mock.calls as unknown as [string, RequestInit][]).find(([url]) => url.endsWith("/presign"))!;
    expect(JSON.parse(presign[1].body as string)).toMatchObject({ fileName: "phone.mp4", contentType: "video/mp4", sizeBytes: compressed.size });
    if (!fail) expect(uploadFileBytes).toHaveBeenCalledWith("https://uploads.test/video", compressed, expect.any(Function));
  });

  it.each(["cancel", "error"])("restores the draft before any server message on preparation %s", async outcome => {
    const file = new File(["phone clip"], "clip.mov", { type: "video/quicktime" });
    let fail!: (error: Error) => void;
    vi.mocked(prepareChatVideo).mockImplementation((_file, _quality, signal) => new Promise((_resolve, reject) => {
      fail = reject;
      signal.addEventListener("abort", () => reject(new DOMException("Cancelled", "AbortError")));
    }));
    (render().composer.onChange as (value: string) => void)("Check the sample clip");
    render().thread.onDrop!(drag([file]));
    (render().send.onClick as () => void)();
    expect(render().fileProgress?.value.phase).toBe("preparing");
    if (outcome === "cancel") render().rows[0].outgoing!.cancel();
    else fail(new Error("This browser cannot prepare this video. Choose Original under 50 MB."));
    await vi.waitFor(() => expect(render().send.disabled).toBe(false));
    expect(render().composer.value).toBe("Check the sample clip");
    expect(render().files.map(element => element.props.file)).toEqual([file]);
    expect(postMessage).not.toHaveBeenCalled();
    if (outcome === "error") expect(render().alerts.join(" ")).toContain("Choose Original");
    else expect(toast.error).not.toHaveBeenCalled();
  });
});

const savedMessage = (): ChatMessageView => ({
  id: 'saved', userId: 'me', authorName: 'Teammate', authorImage: null,
  content: 'Check the sample map', createdAt: '2036-08-04T13:00:00Z', editedAt: null, status: 'sent',
  isMine: true, attachments: [], reactions: [{ emoji: '👍', count: 1, mine: false }], replyTo: null,
});

describe('conversation action feedback', () => {
  it('keeps the normal draft and files when editing is cancelled', () => {
    const file = powerpoint();
    (render(false, [savedMessage()]).composer.onChange as (text: string) => void)('Keep this draft');
    render().thread.onDrop!(drag([file]));
    const row = render().rows[0];
    row.onEdit(row.m);
    expect(render().editor?.draft.text).toBe('Check the sample map');
    render().editor!.onChange('An unsaved sample edit');
    render().editor!.onCancel();
    expect(render().composer.value).toBe('Keep this draft');
    expect(render().files.map(element => element.props.file)).toEqual([file]);
    expect(render().rows[0].m.content).toBe('Check the sample map');
    expect(editMessage).not.toHaveBeenCalled();
  });
  it.each([false, true])('edits immediately and settles or restores the editor (failure: %s)', async fail => {
    let finish!: (value: Awaited<ReturnType<typeof editMessage>>) => void;
    let reject!: (error: Error) => void;
    vi.mocked(editMessage).mockImplementation(() => new Promise((resolve, failed) => { finish = resolve; reject = failed; }));
    (render(false, [savedMessage()]).composer.onChange as (text: string) => void)('Keep this draft');
    const row = render().rows[0];
    row.onEdit(row.m);
    render().editor!.onChange('Corrected text');
    const save = render().editor!.onSave;
    save(); save();
    expect(editMessage).toHaveBeenCalledTimes(1);
    expect(render().rows[0].m.content).toBe('Corrected text');
    expect(render().rows[0].m.editedAt).toBeTruthy();
    expect(render().rows[0].editPending).toBe(true);
    expect(render().composer.value).toBe('Keep this draft');
    if (fail) reject(new TypeError('Failed to fetch'));
    else finish({ ok: true, data: { id: 'saved', content: 'Corrected text', editedAt: '2036-08-06T15:30:00Z' } });
    await vi.waitFor(() => expect(render().rows[0].editPending).toBe(false));
    expect(render().rows[0].m.content).toBe(fail ? 'Check the sample map' : 'Corrected text');
    if (fail) {
      expect(render().editor?.draft.text).toBe('Corrected text');
      expect(render().editor?.draft.error).toContain('Could not save');
      expect(render().rows[0].m.editedAt).toBeNull();
      render().editor!.onCancel();
      expect(render().composer.value).toBe('Keep this draft');
    } else expect(render().rows[0].m.editedAt).toBe('2036-08-06T15:30:00Z');
  });
  it('does not start editing another person’s message', () => {
    const other = { ...savedMessage(), userId: 'someone-else', isMine: false };
    render(false, [other]).rows[0].onEdit(other);
    expect(render().editor).toBeUndefined();
  });
  it.each([false, true])('shows a pending reply and settles or restores the draft and reply context (failure: %s)', async (fail) => {
    let finish!: (value: { id: string }) => void;
    let reject!: (reason: Error) => void;
    vi.mocked(postMessage).mockImplementation(() => new Promise((resolve, fail) => { finish = resolve; reject = fail; }));
    const original = { ...savedMessage(), id: 'original', userId: 'other', authorName: 'Alex', content: 'Which headings?' };
    const quote = replyPreview(original);
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ messages: [original, { ...savedMessage(), replyTo: quote }], pins: [] })));
    render(false, [original]).rows[0].onReply(original);
    expect(render().replyComposer).toBeDefined();
    (render().composer.onChange as (text: string) => void)('Check the sample map');
    (render().send.onClick as () => void)();
    expect(render().rows[1].m.id).toMatch(/^pending-/);
    expect(render().rows[1].m.status).toBe('uploading');
    expect(render().rows[1].m.replyTo).toEqual(quote);
    expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ replyToId: 'original' }));
    expect(render().replyComposer).toBeUndefined();
    expect(render().composer.value).toBe('');
    expect(render().send.disabled).toBe(true);
    if (fail) reject(new Error('Please retry.'));
    else finish({ id: 'saved' });
    await vi.waitFor(() => expect(render().send.disabled).toBe(fail ? false : true));
    await vi.waitFor(() => expect(render().rows.some(row => row.m.id.startsWith('pending-'))).toBe(false));
    if (fail) {
      expect(render().composer.value).toBe('Check the sample map');
      expect(render().replyComposer).toBeDefined();
      expect(render().rows.map(row => row.m.id)).toEqual(['original']);
      expect(toast.error).toHaveBeenCalledWith('Please retry.');
      expect(render().alerts).toEqual(['Please retry. Your draft is restored.']);
      (render().composer.onChange as (text: string) => void)('Updated draft');
      expect(render().alerts).toEqual([]);
    } else {
      expect(render().rows[1].m).toMatchObject({ id: 'saved', replyTo: quote });
      expect(render().replyComposer).toBeUndefined();
    }
  });

  it('cancels reply context without losing text or files or sending anything', () => {
    const original = savedMessage();
    render(false, [original]).rows[0].onReply(original);
    (render().composer.onChange as (text: string) => void)('Keep my draft');
    const file = powerpoint();
    render().thread.onDrop!(drag([file]));
    render().cancelReply!();
    expect(render().replyComposer).toBeUndefined();
    expect(render().composer.value).toBe('Keep my draft');
    expect(render().files[0].props.file).toBe(file);
    expect(postMessage).not.toHaveBeenCalled();
  });

  it('retains a successfully saved reply when its follow-up refresh fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const original = savedMessage();
    render(false, [original]).rows[0].onReply(original);
    (render().composer.onChange as (text: string) => void)('Sample reply text');
    (render().send.onClick as () => void)();
    await vi.waitFor(() => expect(render().rows.some(row => row.m.id.startsWith('pending-'))).toBe(false));
    expect(render().rows[1].m).toMatchObject({ id: 'message', status: 'sent', replyTo: replyPreview(original) });
    expect(render().composer.value).toBe('');
    expect(render().replyComposer).toBeUndefined();
    expect(render().alerts).toEqual([]);
    expect(postMessage).toHaveBeenCalledTimes(1);
  });

  it('explains a connection failure and keeps the draft ready to retry', async () => {
    vi.mocked(postMessage).mockRejectedValue(new TypeError('Failed to fetch'));
    (render().composer.onChange as (text: string) => void)('Keep this draft');
    (render().send.onClick as () => void)();
    await vi.waitFor(() => expect(render().composer.value).toBe('Keep this draft'));
    expect(render().alerts).toEqual(['Could not send. Check your connection and try again. Your draft is restored.']);
    expect(render().rows).toEqual([]);
  });

  it.each([false, true])('updates a reaction immediately and reconciles its result (failure: %s)', async fail => {
    let finish!: () => void;
    let reject!: (reason: Error) => void;
    vi.mocked(toggleReaction).mockImplementation(() => new Promise<void>((resolve, fail) => { finish = resolve; reject = fail; }));
    const row = render(false, [savedMessage()]).rows[0];
    row.onReact(row.m.id, '👍');
    expect(render().rows[0].m.reactions).toEqual([{ emoji: '👍', count: 2, mine: true }]);
    expect(render().rows[0].reactionPending).toBe(true);
    expect(refreshFrequentReactions).not.toHaveBeenCalled();
    if (fail) reject(new Error('Offline'));
    else finish();
    await vi.waitFor(() => expect(render().rows[0].reactionPending).toBe(false));
    expect(render().rows[0].m.reactions).toEqual([{ emoji: '👍', count: fail ? 1 : 2, mine: !fail }]);
    expect(refreshFrequentReactions).toHaveBeenCalledTimes(fail ? 0 : 1);
    if (fail) expect(toast.error).toHaveBeenCalledWith('Could not update the reaction.');
  });

  it('blocks duplicate reactions before the next render', async () => {
    let finish!: () => void;
    vi.mocked(toggleReaction).mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
    const row = render(false, [savedMessage()]).rows[0];
    row.onReact(row.m.id, '👍'); row.onReact(row.m.id, '👍');
    expect(toggleReaction).toHaveBeenCalledTimes(1);
    expect(render().rows[0].m.reactions[0].count).toBe(2);
    finish();
    await vi.waitFor(() => expect(render().rows[0].reactionPending).toBe(false));
  });

  it('confirms deletion, removes immediately, and restores on failure', async () => {
    let reject!: (reason: Error) => void;
    vi.mocked(deleteMessage).mockImplementation(() => new Promise<void>((_, fail) => { reject = fail; }));
    const row = render(false, [savedMessage()]).rows[0];
    await row.onDelete(row.m.id);
    expect(confirmDialog).toHaveBeenCalled();
    expect(render().rows).toEqual([]);
    reject(new Error('Offline'));
    await vi.waitFor(() => expect(render().rows[0].m.id).toBe('saved'));
    expect(toast.error).toHaveBeenCalledWith('Could not delete the message.');
  });
});
