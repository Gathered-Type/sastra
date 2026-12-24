import Link from "next/link";

type MessageToken =
  | { type: "text"; value: string }
  | { type: "wiki-link" | "project-link"; value: string };

const INTERNAL_PATH =
  /(^|[\s(])(\/wiki\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+(?:#[A-Za-z0-9_-]+)?|\/projects\/[\p{L}\p{N}\p{M}_-]+(?:\/(?:tasks|members|rights|budget|chat|print|episodes|translation))?(?:#[A-Za-z0-9_-]+)?|(?:(?:\/projects\/[\p{L}\p{N}\p{M}_%-]+)?\/tasks\?(?:run=all&)?task=|\/agreements\/|\/chat\/)[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|\/correspondence\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?:\?message=([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})#message-\3)?|\/correspondence\?project=[\p{L}\p{N}\p{M}_%-]+(?:&bucket=review)?)(?=$|[\s).,!:;])/gu;

export function tokenizeAssistantWikiLinks(content: string): MessageToken[] {
  const tokens: MessageToken[] = [];
  let cursor = 0;
  for (const match of content.matchAll(INTERNAL_PATH)) {
    const index = match.index ?? 0;
    const prefix = match[1] ?? "";
    const href = match[2];
    const linkStart = index + prefix.length;
    if (linkStart > cursor) {
      tokens.push({ type: "text", value: content.slice(cursor, linkStart) });
    }
    tokens.push({ type: href.startsWith("/wiki/") ? "wiki-link" : "project-link", value: href });
    cursor = linkStart + href.length;
  }
  if (cursor < content.length) {
    tokens.push({ type: "text", value: content.slice(cursor) });
  }
  return tokens.length > 0 ? tokens : [{ type: "text", value: content }];
}

export function AssistantMessageContent({ content, onNavigate }: { content: string; onNavigate?: () => void }) {
  return tokenizeAssistantWikiLinks(content).map((token, index) =>
    token.type !== "text" ? (
      <Link
        key={`${token.value}-${index}`}
        href={token.value}
        onNavigate={onNavigate}
        prefetch={false}
        className="break-words font-medium text-primary underline decoration-primary/40 underline-offset-2 hover:decoration-primary"
      >
        {token.value.startsWith("/chat/") ? "Open conversation"
          : token.value.includes("?task=") || token.value.includes("&task=") ? "Open task"
          : token.value.startsWith("/correspondence/") ? "Open email"
          : token.value.startsWith("/agreements/") ? "Open agreement" : token.value}
      </Link>
    ) : (
      token.value
    )
  );
}
