export const projectToolbar = {
  compact:
    "grid gap-3 @[44rem]/projects:grid-cols-[minmax(0,1fr)_auto] @[76rem]/projects:hidden",
  actions:
    "grid grid-cols-[minmax(7rem,2fr)_minmax(0,3fr)] gap-2 @[44rem]/projects:grid-cols-[8rem_13rem]",
  expanded:
    "hidden gap-2 @[76rem]/projects:grid @[76rem]/projects:grid-cols-[minmax(0,1fr)_7.75rem_9.75rem_13.5rem_10rem_14.5rem_auto]",
} as const;
