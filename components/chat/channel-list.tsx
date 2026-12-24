"use client";

import {
  useMemo,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
} from "react";
import { useLinkStatus } from "next/link";
import { NavigationLink as Link } from "@/components/navigation-link";
import {
  ArrowRight,
  FolderKanban,
  History,
  ListFilter,
  Hash,
  Loader2,
  Languages,
  LayoutTemplate,
  Megaphone,
  PenLine,
  Pin,
} from "lucide-react";

import type {
  ChannelListItem,
  DirectMessageCandidate,
  DirectMessageListItem,
  ProjectChatSummary,
  ProjectSidebarChannel,
} from "@/lib/chat/queries";
import { SearchInput } from "@/components/ui/search-input";
import { Button } from "@/components/ui/button";
import { useChatReadReceipts, withSavedChannelRead } from "@/lib/chat/read-client";
import { compareConversationActivity, compareProjectActivity, conversationShortcuts, selectProjectDestination } from "@/lib/chat/sidebar-order";
import { avatarSrc } from "@/lib/users/avatar";
import { cn } from "@/lib/utils";
import { useChatNavigation } from "./chat-navigation-context";
import { CreateChannelDialog } from "./create-channel-dialog";
import { ProjectPinToggle } from "./project-pin-toggle";
import { NewDirectMessagePopover } from "./new-direct-message-popover";

const RECENT_PROJECT_LIMIT = 12;

type ChannelListProps = {
  currentUserId: string;
  channels: ChannelListItem[];
  directMessages: DirectMessageListItem[];
  directCandidates: DirectMessageCandidate[];
  projects: ProjectChatSummary[];
  activeId?: string;
  activeProjectId?: string | null;
  canCreate?: boolean;
};

export function ChannelList(props: ChannelListProps) {
  const { activeId, currentUserId } = props;
  const { channels: savedReads } = useChatReadReceipts(currentUserId);
  const { directMessages, channels, projects } = useMemo(() => {
    if (!savedReads.size) return props;
    const applyRead = <T extends ProjectSidebarChannel>(channel: T) => withSavedChannelRead(channel, savedReads);
    return {
      directMessages: props.directMessages.map(applyRead).sort(compareConversationActivity),
      channels: props.channels.map(applyRead).sort(compareConversationActivity),
      projects: props.projects.map(project => {
        const channels = project.channels.map(applyRead);
        if (channels.every((channel, index) => channel === project.channels[index])) return project;
        // The server supplies the project channel order used to break activity ties.
        const destination = selectProjectDestination(channels, name => channels.findIndex(channel => channel.name === name));
        if (!destination) return project;
        return {
          ...project,
          channels,
          unread: channels.reduce((total, channel) => total + channel.unread, 0),
          hrefChannelId: destination.id,
          hrefChannelName: destination.name,
          hrefChannelVisitedAt: destination.lastVisitedAt,
        };
      }).sort(compareProjectActivity),
    };
  }, [props, savedReads]);
  const { pendingChannelId: pendingId, beginNavigation } = useChatNavigation();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [lastOpenedId, setLastOpenedId] = useState(activeId);
  if (activeId && activeId !== lastOpenedId) setLastOpenedId(activeId);
  const { resume, unread } = useMemo(
    () => conversationShortcuts(directMessages, channels, projects, lastOpenedId),
    [directMessages, channels, projects, lastOpenedId]
  );
  const [query, setQuery] = useState("");
  const [showAllRecent, setShowAllRecent] = useState(false);
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const unreadMatches = unreadOnly
    ? unread.filter(({ channel, label }) => channel.id !== activeId && label.toLocaleLowerCase().includes(normalizedQuery))
    : [];
  return (
    <nav aria-label="Conversations">
      <div className={cn("mb-3 flex items-center justify-between gap-2", !unreadOnly && "lg:hidden")}>
        <h1 className="font-heading text-2xl font-semibold lg:hidden">Chat</h1>
        <Button
          variant={unreadOnly ? "default" : "outline"}
          className="min-h-11 rounded-full"
          aria-pressed={unreadOnly}
          onClick={() => setUnreadOnly(!unreadOnly)}
        >
          <ListFilter aria-hidden />
          Unread
          {unread.length > 0 ? (
            <span className="tabular-nums">
              {unread.length}
              <span className="sr-only">{unread.length === 1 ? " conversation" : " conversations"}</span>
            </span>
          ) : null}
        </Button>
      </div>
      <div className="surface-shadow rounded-xl border bg-card p-2 text-card-foreground">
        <div className="px-1 pb-1 pt-0.5">
          <SearchInput
            value={query}
            onValueChange={setQuery}
            aria-label="Find a conversation"
            placeholder="Find a conversation"
            clearLabel="Clear conversation search"
            className="bg-background lg:h-10"
          />
        </div>
        {unreadOnly ? (
          <div className="space-y-1 py-2">
            {unreadMatches.map(({ channel, label }) => (
              <Link
                key={channel.id}
                href={`/chat/${channel.id}`}
                onNavigate={() => beginNavigation(channel.id)}
                className="flex min-h-12 items-center gap-2 rounded-lg px-2.5 py-2 text-sm font-semibold transition-colors hover:bg-muted"
              >
                <span className="min-w-0 flex-1 wrap-anywhere">{label}</span>
                <UnreadBadge active={false} count={channel.unread} />
                <PendingHint pending={pendingId === channel.id} />
              </Link>
            ))}
            {!unreadMatches.length ? (
              <div role="status" className="py-6 text-center text-sm text-muted-foreground">
                <p>{normalizedQuery ? "No unread conversations match your search." : "No unread conversations."}</p>
                <Button variant="link" onClick={() => { setUnreadOnly(false); setQuery(""); }}>
                  Show all conversations
                </Button>
              </div>
            ) : null}
          </div>
        ) : (
          <>
            {resume && !normalizedQuery ? (
              <Link
                href={`/chat/${resume.channel.id}`}
                className="mx-1 my-2 flex min-h-12 items-center gap-2 rounded-lg bg-primary/8 px-2.5 py-2 text-sm text-accent-foreground hover:bg-primary/12 lg:hidden"
              >
                <History className="size-4 shrink-0" aria-hidden />
                <span className="shrink-0 font-medium">Resume</span>
                <span className="min-w-0 flex-1 text-foreground wrap-anywhere">{resume.label}</span>
                <ResumeIndicator />
              </Link>
            ) : null}
            <ConversationGroups
              {...props}
              directMessages={directMessages}
              channels={channels}
              projects={projects}
              query={query}
              showAllRecent={showAllRecent}
              onShowAll={() => setShowAllRecent(true)}
            />
          </>
        )}
      </div>
    </nav>
  );
}

function ResumeIndicator() {
  const { pending } = useLinkStatus();
  return pending ? <PendingHint pending /> : <ArrowRight className="size-4 shrink-0" aria-hidden />;
}

function ConversationGroups({
  currentUserId,
  channels,
  directMessages,
  directCandidates,
  projects,
  activeId,
  activeProjectId,
  canCreate = false,
  query,
  showAllRecent,
  onShowAll,
}: ChannelListProps & {
  query: string;
  showAllRecent: boolean;
  onShowAll: () => void;
}) {
  const { pendingChannelId: pendingId, beginNavigation } = useChatNavigation();
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const matchesQuery = (value: string) =>
    value.toLocaleLowerCase().includes(normalizedQuery);
  const visibleDirectMessages = directMessages.map((message) =>
    message.id === activeId ? { ...message, unread: 0 } : message
  );
  const visibleChannels = channels.map((channel) =>
    channel.id === activeId ? { ...channel, unread: 0 } : channel
  );
  const visibleProjects = projects.map((project) => {
    const activeChannelUnread =
      project.channels.find((channel) => channel.id === activeId)?.unread ?? 0;
    if (activeChannelUnread === 0) return project;

    return {
      ...project,
      unread: Math.max(0, project.unread - activeChannelUnread),
      channels: project.channels.map((channel) =>
        channel.id === activeId ? { ...channel, unread: 0 } : channel
      ),
    };
  });
  const filteredDirectMessages = normalizedQuery
    ? visibleDirectMessages.filter((message) => matchesQuery(message.name))
    : visibleDirectMessages;
  const filteredChannels = normalizedQuery
    ? visibleChannels.filter((channel) => matchesQuery(channel.name))
    : visibleChannels;
  const filteredProjects = normalizedQuery
    ? visibleProjects.filter(
        (project) =>
          matchesQuery(project.projectTitle) ||
          project.channels.some((channel) => matchesQuery(channel.name))
      )
    : visibleProjects;
  const pinnedProjects = filteredProjects.filter((project) => project.pinned);
  const unreadProjects = filteredProjects.filter(
    (project) => !project.pinned && project.unread > 0
  );
  const recentProjects = filteredProjects.filter(
    (project) => !project.pinned && project.unread === 0
  );
  const visibleRecentProjects =
    normalizedQuery || showAllRecent
      ? recentProjects
      : recentProjects.filter(
          (project, index) =>
            index < RECENT_PROJECT_LIMIT ||
            project.projectId === activeProjectId
        );
  const hiddenRecentCount =
    recentProjects.length - visibleRecentProjects.length;
  const hasSearchResults =
    filteredDirectMessages.length > 0 ||
    filteredChannels.length > 0 ||
    filteredProjects.length > 0;
  const visibleProjectId = activeProjectId ?? null;

  function handleProjectNavigate(
    event: MouseEvent<HTMLAnchorElement>,
    channelId: string
  ) {
    if (shouldUseNativeNavigation(event)) return;
    beginNavigation(channelId);
  }

  function shouldUseNativeNavigation(event: MouseEvent<HTMLAnchorElement>) {
    return (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.altKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.currentTarget.target === "_blank"
    );
  }

  function handleTeamNavigate(
    event: MouseEvent<HTMLAnchorElement>,
    href: string
  ) {
    if (shouldUseNativeNavigation(event)) return;
    const channelId = href.split("/").pop();
    if (channelId) beginNavigation(channelId);
  }

  return (
    <>
      <DirectSection
        messages={filteredDirectMessages}
        candidates={normalizedQuery ? [] : directCandidates}
        activeId={activeId}
        pendingId={pendingId}
        onNavigate={handleTeamNavigate}
      />
      <Section
        title="Team"
        channels={filteredChannels}
        activeId={activeId}
        pendingId={pendingId}
        onNavigate={handleTeamNavigate}
        action={
          canCreate && !normalizedQuery ? (
            <CreateChannelDialog candidates={directCandidates} currentUserId={currentUserId} />
          ) : undefined
        }
      />
      <ProjectSection
        title="Pinned Projects"
        projects={pinnedProjects}
        activeId={activeId}
        activeProjectId={activeProjectId}
        visibleProjectId={visibleProjectId}
        pendingId={pendingId}
        onNavigate={handleProjectNavigate}
      />
      <ProjectSection
        title="New activity"
        projects={unreadProjects}
        activeId={activeId}
        activeProjectId={activeProjectId}
        visibleProjectId={visibleProjectId}
        pendingId={pendingId}
        onNavigate={handleProjectNavigate}
      />
      <ProjectSection
        title="Recent Projects"
        projects={visibleRecentProjects}
        activeId={activeId}
        activeProjectId={activeProjectId}
        visibleProjectId={visibleProjectId}
        pendingId={pendingId}
        onNavigate={handleProjectNavigate}
        hiddenCount={hiddenRecentCount}
        onShowAll={onShowAll}
      />
      {normalizedQuery && !hasSearchResults ? (
        <p className="px-3 py-8 text-center text-sm text-muted-foreground">
          No conversations match “{query.trim()}”.
        </p>
      ) : null}
    </>
  );
}

const PROJECT_ICONS: Record<string, typeof Hash> = {
  general: Hash,
  translation: Languages,
  editing: PenLine,
  layout: LayoutTemplate,
  marketing: Megaphone,
};

function ProjectSection({
  title,
  projects,
  activeId,
  activeProjectId,
  visibleProjectId,
  pendingId,
  onNavigate,
  hiddenCount = 0,
  onShowAll,
}: {
  title: string;
  projects: ProjectChatSummary[];
  activeId?: string;
  activeProjectId?: string | null;
  visibleProjectId?: string | null;
  pendingId?: string | null;
  onNavigate?: (
    event: MouseEvent<HTMLAnchorElement>,
    channelId: string
  ) => void;
  hiddenCount?: number;
  onShowAll?: () => void;
}) {
  if (projects.length === 0) return null;

  return (
    <div className="space-y-1 py-2">
      <div className="flex items-center gap-2 px-2.5 pb-1">
        {title === "Pinned Projects" ? (
          <Pin className="size-3 text-muted-foreground/60" />
        ) : null}
        <p className="text-[0.68rem] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          {title}
        </p>
      </div>
      <div className="space-y-1">
        {projects.map((project) => (
          <ProjectRow
            key={project.projectId}
            project={project}
            activeId={activeId}
            active={project.projectId === activeProjectId}
            expanded={project.projectId === visibleProjectId}
            pendingId={pendingId}
            onNavigate={onNavigate}
          />
        ))}
      </div>
      {hiddenCount > 0 && onShowAll ? (
        <button
          type="button"
          onClick={onShowAll}
          className="mt-1 min-h-9 w-full rounded-lg px-2.5 text-left text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          Show {hiddenCount} more
        </button>
      ) : null}
    </div>
  );
}

function ProjectRow({
  project,
  activeId,
  active,
  expanded,
  pendingId,
  onNavigate,
}: {
  project: ProjectChatSummary;
  activeId?: string;
  active: boolean;
  expanded: boolean;
  pendingId?: string | null;
  onNavigate?: (
    event: MouseEvent<HTMLAnchorElement>,
    channelId: string
  ) => void;
}) {
  return (
    <div
      data-hover-actions
      className={cn(
        "group rounded-lg transition-colors",
        active || expanded ? "bg-muted/80" : "hover:bg-muted/60"
      )}
    >
      <div className="flex items-start gap-1">
        <Link
          href={`/chat/${project.hrefChannelId}`}
          aria-current={active ? "page" : undefined}
          onClick={(event) => onNavigate?.(event, project.hrefChannelId)}
          className="flex min-h-14 min-w-0 flex-1 items-start gap-2 rounded-lg px-2.5 py-2 text-sm"
        >
          <FolderKanban
            className={cn(
              "mt-0.5 size-4 shrink-0",
              active || project.unread > 0
                ? "text-primary"
                : "text-muted-foreground"
            )}
          />
          <span className="min-w-0 flex-1">
            <span
              className={cn(
                "block truncate",
                active || project.unread > 0
                  ? "font-semibold text-foreground"
                  : "font-medium text-muted-foreground"
              )}
            >
              {project.projectTitle}
            </span>
            <span className="mt-0.5 block truncate text-xs text-muted-foreground">
              {project.unread > 0
                ? `${project.unread} new · ${project.hrefChannelName}`
                : project.hrefChannelVisitedAt
                ? `Resume ${project.hrefChannelName}`
                : `Open ${project.hrefChannelName}`}
            </span>
          </span>
          {project.unread > 0 ? (
            <UnreadBadge active={active} count={project.unread} />
          ) : null}
          <PendingHint pending={pendingId === project.hrefChannelId} />
        </Link>
        <ProjectPinToggle
          projectId={project.projectId}
          projectTitle={project.projectTitle}
          pinned={project.pinned}
          className="mr-1 mt-1"
          revealOnHover={!project.pinned}
        />
      </div>

      {expanded ? (
        <div
          className="chat-project-channel-panel grid overflow-hidden px-2 pl-8"
          data-state="opening"
        >
          <div className="min-h-0 space-y-1 overflow-hidden pb-2">
            {project.channels.map((channel, index) => (
              <div
                key={channel.id}
                className="chat-project-channel-item"
                style={
                  {
                    animationDelay: `${60 + index * 32}ms`,
                  } as CSSProperties
                }
              >
                <ProjectChannelRow
                  channel={channel}
                  active={channel.id === activeId}
                  pending={channel.id === pendingId}
                  onNavigate={onNavigate}
                />
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function ProjectChannelRow({
  channel,
  active,
  pending,
  onNavigate,
}: {
  channel: ProjectSidebarChannel;
  active: boolean;
  pending: boolean;
  onNavigate?: (
    event: MouseEvent<HTMLAnchorElement>,
    channelId: string
  ) => void;
}) {
  const Icon = PROJECT_ICONS[channel.name.toLowerCase()] ?? Hash;
  return (
    <Link
      href={`/chat/${channel.id}`}
      aria-current={active ? "page" : undefined}
      onClick={(event) => onNavigate?.(event, channel.id)}
      className={cn(
        "flex min-h-9 items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm transition-colors",
        active
          ? "bg-primary font-medium text-primary-foreground shadow-sm"
          : "text-muted-foreground hover:bg-background hover:text-foreground"
      )}
    >
      <Icon className="size-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{channel.name}</span>
      {channel.unread > 0 ? (
        <UnreadBadge active={active} count={channel.unread} />
      ) : null}
      <PendingHint pending={pending} />
    </Link>
  );
}

function Section({
  title,
  channels,
  activeId,
  pendingId,
  action,
  onNavigate,
}: {
  title: string;
  channels: ChannelListItem[];
  activeId?: string;
  pendingId?: string | null;
  action?: ReactNode;
  onNavigate?: (event: MouseEvent<HTMLAnchorElement>, href: string) => void;
}) {
  if (channels.length === 0 && !action) return null;
  return (
    <div className="space-y-1 py-2">
      <div className="flex items-center justify-between gap-2 px-2.5 pb-1">
        <p className="text-[0.68rem] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          {title}
        </p>
        {action}
      </div>
      {channels.map((c) => {
        const active = c.id === activeId;
        return (
          <Link
            key={c.id}
            href={`/chat/${c.id}`}
            aria-current={active ? "page" : undefined}
            onClick={(event) => onNavigate?.(event, `/chat/${c.id}`)}
            className={cn(
              "flex min-h-11 items-center gap-2 rounded-lg px-2.5 py-2 text-sm transition-[background-color,color,box-shadow] lg:min-h-10",
              active
                ? "bg-primary font-medium text-primary-foreground shadow-sm"
                : c.unread > 0
                  ? "font-semibold text-foreground hover:bg-muted"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
            )}
          >
            <Hash className="size-4 shrink-0" />
            <span className="min-w-0 flex-1 truncate">{c.name}</span>
            {c.unread > 0 ? <UnreadBadge active={active} count={c.unread} /> : null}
            <PendingHint pending={pendingId === c.id} />
          </Link>
        );
      })}
    </div>
  );
}

function DirectSection({
  messages,
  candidates,
  activeId,
  pendingId,
  onNavigate,
}: {
  messages: DirectMessageListItem[];
  candidates: DirectMessageCandidate[];
  activeId?: string;
  pendingId?: string | null;
  onNavigate?: (event: MouseEvent<HTMLAnchorElement>, href: string) => void;
}) {
  if (messages.length === 0 && candidates.length === 0) return null;
  return (
    <div className="space-y-1 py-2">
      <div className="flex items-center justify-between gap-2 px-2.5 pb-1">
        <p className="text-[0.68rem] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Direct messages
        </p>
        {candidates.length > 0 ? (
          <NewDirectMessagePopover candidates={candidates} />
        ) : null}
      </div>
      {messages.map((message) => {
        const active = message.id === activeId;
        const photo = avatarSrc(message.image);
        const initials = message.name
          .split(" ")
          .map((part) => part[0])
          .slice(0, 2)
          .join("")
          .toUpperCase();
        return (
          <Link
            key={message.id}
            href={`/chat/${message.id}`}
            aria-current={active ? "page" : undefined}
            onClick={(event) =>
              onNavigate?.(event, `/chat/${message.id}`)
            }
            className={cn(
              "flex min-h-11 items-center gap-2 rounded-lg px-2.5 py-2 text-sm transition-[background-color,color,box-shadow]",
              active
                ? "bg-primary font-medium text-primary-foreground shadow-sm"
                : message.unread > 0
                  ? "font-semibold text-foreground hover:bg-muted"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
            )}
          >
            <span className="flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-current/10 bg-background/15 text-[0.65rem] font-semibold">
              {photo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={photo} alt="" className="size-full object-cover" />
              ) : (
                initials
              )}
            </span>
            <span className="min-w-0 flex-1 truncate">{message.name}</span>
            {message.unread > 0 ? (
              <UnreadBadge active={active} count={message.unread} />
            ) : null}
            <PendingHint pending={pendingId === message.id} />
          </Link>
        );
      })}
    </div>
  );
}

function PendingHint({ pending }: { pending: boolean }) {
  return (
    <span className="flex size-4 shrink-0 items-center justify-center">
      {pending ? (
        <>
          <Loader2 className="size-3.5 motion-safe:animate-spin" aria-hidden />
          <span className="sr-only">Loading conversation</span>
        </>
      ) : null}
    </span>
  );
}

function UnreadBadge({ active, count }: { active: boolean; count: number }) {
  return (
    <span
      className={cn(
        "shrink-0 rounded-full px-1.5 text-xs font-medium tabular-nums",
        active
          ? "bg-primary-foreground/18 text-primary-foreground"
          : "bg-primary text-primary-foreground"
      )}
    >
      {count > 9 ? "9+" : count}
    </span>
  );
}
