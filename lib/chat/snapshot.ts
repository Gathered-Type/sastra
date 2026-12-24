/**
 * Recent-chat responses are JSON snapshots. Keep the current state when a poll
 * hasn't changed anything, so it doesn't rebuild the transcript and pin menus.
 * Compare the full payload (including edits, reactions, files and reply previews),
 * after optimistic reconciliation. IDs alone aren't a freshness check.
 * No snapshots are cached beyond the component's existing state.
 */
export function reuseChatSnapshot<T>(current: T, incoming: T): T {
  return JSON.stringify(current) === JSON.stringify(incoming) ? current : incoming;
}

// A full recent window shifts on every arrival. Match by ID across positions,
// then compare the reconciled payload before reusing a memoized row.
export function reuseMessageSnapshot<T extends { id: string }>(current: T[], incoming: T[]): T[] {
  if (reuseChatSnapshot(current, incoming) === current) return current;
  const previous = new Map(current.map(message => [message.id, message]));
  return incoming.map(message => {
    const saved = previous.get(message.id);
    return saved ? reuseChatSnapshot(saved, message) : message;
  });
}
