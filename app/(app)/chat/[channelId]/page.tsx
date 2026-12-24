import { AssistantShortcut } from "@/components/assistant/assistant-shortcut";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight, ChevronRight, Hash, FolderKanban, Users } from "lucide-react";

import { requireUser } from "@/lib/auth/guards";
import { can } from "@/lib/auth/policy";
import {
  getChannelById,
  getRecentMessages,
  listDirectMessageCandidates,
  listProjectChannels,
} from "@/lib/chat/queries";
import { listChannelPins } from "@/lib/chat/pins";
import { CHAT_LIST_HREF } from "@/lib/chat/navigation";
import {
  listAllMentionTargets,
  listMentionTargetsByIds,
  listProjectMentionTargets,
} from "@/lib/mentions/roster";
import { ChannelMembersSheet } from "@/components/chat/channel-members-sheet";
import { ConversationHeader } from "@/components/chat/conversation-header";
import { ChatThread } from "@/components/chat/chat-thread";
import {
  MessagePinsProvider,
  PinnedMessagesButton,
} from "@/components/chat/message-pins";
import { ProjectChannelTabs } from "@/components/chat/project-channel-tabs";
import { ConversationLoadingSkeleton } from "@/components/page-skeleton";
import { getWorkspaceSettings } from "@/lib/workspace/queries";
import { avatarSrc } from "@/lib/users/avatar";

export const metadata = { title: "Chat" };
export const dynamic = "force-dynamic";

export default async function ChatChannelPage({
  params,
}: {
  params: Promise<{ channelId: string }>;
}) {
  const { channelId } = await params;
  const { user } = await requireUser();

  const [channel, workspace] = await Promise.all([getChannelById(channelId, user.id), getWorkspaceSettings()]);
  const timeZone = user.timezone ?? workspace.timezone;
  if (!channel) notFound();

  const isProject = channel.kind === "project";
  const isDirect = channel.kind === "direct";
  const isCustom = channel.kind === "custom";
  const isStandup = channel.kind === "standup";
  const conversation = loadChannelConversation(channel, user.id);
  // The Suspense child rethrows errors. Handle early rejection while the
  // independent header queries are still in flight.
  void conversation.catch(() => {});
  const [projectChannels, directCandidates, pins] = await Promise.all([
    isProject && channel.projectId
      ? listProjectChannels(channel.projectId, user.id)
      : Promise.resolve([]),
    isCustom ? listDirectMessageCandidates(user.id) : Promise.resolve([]),
    listChannelPins(channel.id, user.id),
  ]);

  const Icon = isProject ? FolderKanban : isDirect ? null : Hash;
  const projectSlug = channel.projectSlug;
  const projectTitle = channel.projectTitle;
  const canManageMembers = can(user, "chat.manageMembers");
  const mobileTitle =
    isProject && projectTitle
      ? projectTitle
      : isDirect
        ? channel.directUserName
        : channel.name;
  const mobileContext = isProject
    ? `#${channel.name}`
    : isDirect
      ? "Private conversation"
      : isCustom
        ? "Private team channel"
        : isStandup ? "Private standup conversation" : "Workspace channel";

  const channelActions = (
          <div className="flex shrink-0 items-center gap-2">
            <AssistantShortcut />
            <PinnedMessagesButton />
            {isCustom ? (
              <ChannelMembersSheet
                channelId={channel.id}
                channelName={channel.name}
                members={channel.channelMembers}
                candidates={directCandidates}
                currentUserId={user.id}
                canManage={canManageMembers}
              />
            ) : null}
            {isProject && projectSlug ? <Link href={`/projects/${projectSlug}/members`} className="inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm font-medium hover:bg-muted"><Users className="size-4" />People</Link> : null}
            {isProject && projectSlug ? (
              <Link
                href={`/projects/${projectSlug}`}
                className="inline-flex size-10 shrink-0 items-center justify-center gap-1.5 rounded-lg border bg-background text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground lg:w-auto lg:px-3"
              >
                <span className="sr-only lg:not-sr-only">View project</span>
                <ArrowRight className="size-4 lg:size-3.5" />
              </Link>
            ) : null}
          </div>
  );

  return (
    <MessagePinsProvider
      key={channel.id}
      currentUserId={user.id}
      currentUserName={user.name}
      initialPins={pins}
    >
      <div className="flex h-full min-w-0 min-h-0 flex-col lg:gap-3">
        <div className="shrink-0 lg:hidden">
          <ConversationHeader refreshable title={mobileTitle ?? channel.name} subtitle={mobileContext} backHref={CHAT_LIST_HREF} actions={channelActions} />
        </div>
        <div className="surface-shadow hidden shrink-0 flex-wrap lg:flex items-center justify-between gap-2 rounded-xl border bg-card p-2 lg:gap-3 lg:p-4">
          <div className="flex min-w-0 flex-1 items-center gap-2 lg:block">
            <div className="flex min-w-0 items-center lg:hidden">
              <Link
                href={CHAT_LIST_HREF}
                className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <ArrowLeft className="size-5" />
                <span className="sr-only">Back to chats</span>
              </Link>
            </div>
            <div className="min-w-0">
              <nav
                aria-label="Chat breadcrumb"
                className="mb-2 hidden min-w-0 items-center gap-1 text-xs font-medium text-muted-foreground lg:flex"
              >
                <Link href={CHAT_LIST_HREF} className="hover:text-foreground">
                  Chat
                </Link>
                <ChevronRight className="size-3.5" />
                <span>
                  {isProject ? "Projects" : isDirect ? "Direct messages" : "Team"}
                </span>
                {isProject && projectTitle ? (
                  <>
                    <ChevronRight className="size-3.5" />
                    <span className="min-w-0 truncate">{projectTitle}</span>
                  </>
                ) : null}
                <ChevronRight className="size-3.5" />
                <span className="truncate text-foreground">
                  {isDirect ? channel.directUserName : channel.name}
                </span>
              </nav>
              <h1 className="flex min-w-0 items-center gap-2 text-base font-semibold lg:font-heading lg:text-2xl lg:tracking-tight">
                {Icon ? (
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary">
                    <Icon className="size-5" />
                  </span>
                ) : (
                  <DirectAvatar
                    name={channel.directUserName}
                    image={channel.directUserImage}
                  />
                )}
                <span className="min-w-0 truncate">
                  <span className="lg:hidden">{mobileTitle}</span>
                  <span className="hidden lg:inline">
                    {isProject && projectTitle
                      ? `${projectTitle} · ${channel.name}`
                      : isDirect
                        ? channel.directUserName
                        : channel.name}
                  </span>
                </span>
              </h1>
              <p className="truncate text-xs text-muted-foreground lg:mt-1 lg:text-sm">
                <span className="lg:hidden">{mobileContext}</span>
                <span className="hidden lg:inline">
                  {isProject
                    ? `Project ${channel.name.toLowerCase()} channel for focused decisions, files, and updates.`
                    : isDirect
                      ? "Private conversation between you and this teammate."
                      : isCustom
                        ? "Private team channel for selected teammates."
                        : "Workspace-wide channel for everyone."}
                </span>
              </p>
            </div>
          </div>
          {channelActions}
        </div>
        {isProject && projectSlug && projectChannels.length > 0 ? (
          <ProjectChannelTabs
            slug={projectSlug}
            channels={projectChannels}
            activeId={channelId}
            currentUserId={user.id}
            mode="chat"
          />
        ) : null}
        <Suspense
          key={channelId}
          fallback={
            <ConversationLoadingSkeleton
              variant={isProject ? "project" : "team"}
              fillAvailable
            />
          }
        >
          <ChannelConversation channel={channel} user={user} timeZone={timeZone} conversation={conversation} />
        </Suspense>
      </div>
    </MessagePinsProvider>
  );
}

function loadChannelConversation(
  channel: NonNullable<Awaited<ReturnType<typeof getChannelById>>>,
  userId: string
) {
  return Promise.all([
    getRecentMessages(channel.id, userId),
    channel.kind === "direct" || channel.kind === "custom"
      ? listMentionTargetsByIds(channel.participantIds)
      : channel.projectId
        ? listProjectMentionTargets(channel.projectId)
        : listAllMentionTargets(),
  ]);
}

async function ChannelConversation({
  channel,
  user,
  timeZone,
  conversation,
}: {
  timeZone: string;
  channel: NonNullable<Awaited<ReturnType<typeof getChannelById>>>;
  user: Awaited<ReturnType<typeof requireUser>>["user"];
  conversation: ReturnType<typeof loadChannelConversation>;
}) {
  const isProject = channel.kind === "project";
  const isDirect = channel.kind === "direct";
  const [messages, members] = await conversation;

  return (
    <ChatThread
      key={channel.id}
      channelId={channel.id}
      currentUserId={user.id}
      currentUserName={user.name}
      currentUserImage={user.image ?? null}
      initialMessages={messages}
      members={members}
      variant={isProject ? "project" : "team"}
      contextLabel={
        isProject
          ? `${channel.name} discourse`
          : isDirect
            ? `Conversation with ${channel.directUserName}`
            : "Team discourse"
      }
      emptyDescription={
        isProject
          ? `Keep ${channel.name.toLowerCase()} decisions, files, and updates together for this project.`
          : undefined
      }
      placeholder={
        isProject
          ? `Message #${channel.name.toLowerCase()}...`
          : isDirect
            ? `Message ${channel.directUserName}...`
            : undefined
      }
      fillAvailable
      direct={isDirect || channel.kind === "standup"}
      timeZone={timeZone}
    />
  );
}

function DirectAvatar({
  name,
  image,
}: {
  name: string | null;
  image: string | null;
}) {
  const initials = (name ?? "?")
    .split(" ")
    .map((part) => part[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  const photo = avatarSrc(image);

  return (
    <span className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border bg-primary/10 text-sm font-semibold text-primary">
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={photo} alt="" className="size-full object-cover" />
      ) : (
        initials
      )}
    </span>
  );
}
