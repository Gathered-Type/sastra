When searching code, use the built-in Grep and Glob tools instead of
piping shell commands through xargs, $(...), or find -exec.
<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

For a fresh installation read [setup/README.md](setup/README.md) first. For self-hosting, price the full plan in the owner’s region and prepare private settings with `node setup/host.mjs`. Use `node setup.mjs` only for a local trial. Obtain approval before charges, DNS changes or public access. Verify sign-in, persistence and restore before handoff. Keep secrets out of chat, logs and Git.

**Helping a user contribute.** If a fix, translation or clearer instruction could help another team, offer to prepare a small pull request for [the public project](https://github.com/Gathered-Type/sastra). Follow [CONTRIBUTING.md](CONTRIBUTING.md) and check for existing work first. Keep site settings, content and private history local. Show the user the exact changes, test results and proposed text. Get their approval before creating a public fork, pushing or posting anything. If they decline, finish locally. Maintainer publishing instructions apply only to maintainers.

# AI context index

Start with `.ai/repo-map.md` for a compact map of routes, schema exports,
commands, and domain files. Load `.ai/domains/<slug>.md` only when the task
touches that area. The `.ai/` files are generated; do not edit them by hand.
After changing routes, exported symbols, schema files, or major domain
structure, run `pnpm ai:map` and include the generated changes.

Claude-specific path rules live in `.claude/rules/`. Codex should also consult
the matching rule manually when touching those paths.

# Test value and verification scope

Read `.claude/rules/testing.md` before adding, changing, or pruning tests.
Each new test must protect against a specific production failure whose
consequence justifies its execution and maintenance. Reuse or update existing
coverage first; do not add tests just because a file changed, another input is
possible, or a coverage count can increase. Copy, styling, documentation, and
mechanically equivalent changes do not require new tests on their own.

Keep representative coverage for consequential behavior, including permissions,
financial correctness, data integrity, and failure recovery. Run focused checks
during development and retain the existing full checks required before a PR.
This policy governs the value of new coverage; it does not bypass CI or the
mutation-feedback verification requirements below.

Run the checks on your machine before you push: `pnpm typecheck`, `pnpm lint`
and `pnpm test`, plus `pnpm test:browser` for interface changes. Keep a pull
request as a draft while you iterate, since hosted checks skip drafts, and mark
it ready once the local checks pass. Push finished work together: every push
to a ready pull request runs the full suite again, and hosted minutes are
limited.

# Help documentation upkeep

`content/help/*.md` is the single source of truth for user-facing help. It powers
two surfaces, so it must stay accurate as the product changes:

- the in-app **Help** page (`app/(app)/help/page.tsx` +
  `components/help/help-browser.tsx`), and
- the in-app **assistant**, which is grounded in these docs through the
  `search_help_docs` tool and a topics index in its system prompt
  (`lib/assistant/tools.ts`, `lib/assistant/prompt.ts`, `lib/help/content.ts`).

The assistant only describes features the docs (or a live tool result) confirm,
and it tells users a feature "may not exist" when the docs don't cover it. So
**whenever you add, change, rename, or remove a user-facing feature, update the
matching `content/help/<topic>.md` in the same change** — add a new file for a new
feature area, and keep the `summary`, `keywords`, and `roles` frontmatter current
(they drive assistant search, the topics index, and the role badge). Stale docs
make the assistant give users wrong or "that feature doesn't exist" answers. Full
details in `.claude/rules/help-docs.md`.

# Optimistic UI and action feedback

Every new or changed user-facing mutation must define its feedback behavior as
part of the feature, not as follow-up polish. The default is optimistic UX: when
the expected result is predictable and reversible, update the visible client
state immediately, let the server action continue in the background, then
reconcile with the server result.

Use these rules:

- For creates, edits, toggles, reorders, assignments, and status changes, update
  the affected UI immediately. Use temporary IDs for newly created records when
  necessary.
- For destructive actions, obtain any required confirmation first, then remove
  the item from the UI immediately while the confirmed server action runs.
- Snapshot enough prior state to roll back exactly if the action fails. Show a
  clear error toast or inline error after rollback and preserve recoverable user
  input.
- Reconcile successful actions with canonical server data using the returned
  result and/or `router.refresh()`. Do not leave temporary records or stale
  derived totals behind.
- Prevent duplicate submission for the action in flight, but do not disable
  unrelated controls or block the whole surface unnecessarily.
- Use truthful pending/progress UI instead of pretending completion when the
  outcome is not predictable or locally reversible. Examples include file
  uploads, imports, AI generation/extraction, email sending, external API work,
  payment processing, and server-computed bulk operations. Show determinate
  progress when available; otherwise use a focused spinner or pending label.
- Keep review-first and confirmation requirements for sensitive finance,
  permissions, correspondence, and other high-impact actions. Optimistic UI
  must never bypass authorization, validation, or explicit-send boundaries.
- Add purposeful motion only when it clarifies the state change (for example a
  short item enter/exit transition). Respect reduced-motion preferences and do
  not delay the actual action for decorative animation.

Prefer the shared patterns in `hooks/use-optimistic-action.ts`,
`hooks/use-prop-state.ts`, and `lib/actions/result.ts`. When adding a new client
mutation, keep `lib/actions/interaction-policy.ts` and its regression test
current so every action is explicitly classified as optimistic, confirmed
destructive, progress-based, navigation, or read-only.

Verification must exercise the immediate state, the settled success state, and
the failure/rollback state. For visible interaction changes, also follow the
browser workflow below and inspect at least one intermediate animation or
pending state when applicable.

# Organization portability

Sastra is deployed as one organization per instance. Never hard-code an
organization name, teammate, email/domain, language pair, territory, currency,
timezone, finance recipient, fund label, print location, or invoice identity in
application behavior. Read organization identity and operating defaults from
`workspace_settings`; secrets and provider credentials remain environment
variables.

AI features must use the shared workspace-context builder so active users and
organization aliases/domains are treated as internal. New projects snapshot
workspace defaults, while existing project overrides always win and must not be
silently rewritten after a Settings change. Baseline deploy bootstrapping may
insert missing roles/templates/system rows but must never overwrite admin edits.

# Database backups

Super admins save a copy of the whole PostgreSQL database from
`/settings/backups`. The capability is `backups.manage` (`super_admin` only).
Workspace admins do not see the setting, the history, or **Back up now**.

Storage uses only `BACKUP_S3_ENDPOINT`, `BACKUP_S3_BUCKET`,
`BACKUP_S3_ACCESS_KEY_ID`, and `BACKUP_S3_SECRET_ACCESS_KEY`. Optional:
`BACKUP_S3_REGION` (default `auto`) and `BACKUP_S3_PREFIX` (default `sastra`).
If any required variable is missing, scheduled backups do nothing and the
button stays off. Never reuse the file bucket (`R2_*` / `S3_*`) or its
credentials. The app must build, start, and pass tests without these variables.

The minute cron tick runs `database-backup` about once an hour. That check is
cheap and must not throw. When a backup is due, the dump continues in the app
process after the tick responds. One backup runs at a time, guarded by a
Postgres session advisory lock on a direct connection (`DATABASE_MIGRATION_URL`,
or `DATABASE_URL` when that is unset). A transaction-mode pooler cannot hold
that lock. The app checks the session after acquiring and refuses with an
admin-visible message when the lock does not hold. That check is best-effort;
operators behind a pooler must set the direct URL. A client older than the
server fails with a message on the settings page.
Restoring needs the `vector` extension. Each installation needs its own
bucket or its own `BACKUP_S3_PREFIX`, because retention follows the object
name pattern under that prefix. Recommend a bucket lifecycle rule that aborts
incomplete multipart uploads. A verified object is kept even when recording
its success fails. After a restore, point both database URLs at the new
database before restarting.

Operator steps are in `docs/self-hosting/database-backups.md`. With storage
configured and no successful backup yet, the first due check starts a backup
immediately. Set the variables only when the private bucket is ready. Rebuild
the image so `pg_dump` is present (`PG_CLIENT_VERSION`, default 18). The
migration runs on container start when `MIGRATE_ON_START` is not `false`.

# Working copy and public repository

This project lives in two repositories. Maintainers develop in a private working
copy, which also runs one live installation. The open source project at
`https://github.com/Gathered-Type/sastra` is generated from that working copy by
an export, so each update arrives there as a snapshot. Run
`git remote get-url origin` to see which one you are in.

- Write each feature or fix once, in the working copy, in a form that is safe to
  publish: no installation-specific names, addresses or data in shared code, and
  invented examples in tests, fixtures, help text and comments. Invent an
  example outright instead of altering a real value.
- Do not develop in a checkout of the public repository. The next export
  replaces its tracked files, so a change made only there is lost. Make the
  change in the working copy and publish it from there.
- This describes how the maintainers work. In your own installation or fork,
  change the code freely.

# GitHub handoff / deployment verification

When the user asks to commit, merge, push, or get changes onto GitHub for
Coolify:

1. Run `git status --short --branch` and identify any uncommitted local changes.
2. If there are uncommitted local changes, do not say "everything is pushed" or
   "Coolify can see it." First decide whether those local changes are part of
   the user's requested update. If they are, commit and push them. If they are
   not, explicitly tell the user they remain local and are not deployed.
3. Commit all intended changes before saying they are on GitHub. Uncommitted
   files are local only and Coolify cannot deploy them.
4. Push the target branch, usually `main`, with `git push origin main`.
5. Verify GitHub's remote ref after pushing:
   - `git rev-parse HEAD`
   - `git ls-remote origin refs/heads/main`
6. After the intended changes are merged and pushed, complete the required
   local cleanup below before the final handoff. Cleanup is part of the merge
   task; do not wait for a separate user request.
7. Only tell the user the intended changes are merged/pushed when there are no
   relevant uncommitted local changes left and the remote SHA matches the local
   `HEAD`. Include the short SHA in the response so Coolify deploy logs can be
   compared against it.

## Required local cleanup after merging

Run this after a successful merge and push, including completed changes committed
directly to `main`. Keep the primary checkout and any work still in progress.

1. Inspect `git worktree list --porcelain`, each candidate worktree's
   `git status --short`, local branches, and `git stash list`. Check for active
   use, uncommitted changes, untracked files, and symlinks before removing a
   checkout. Run Git cleanup mutations sequentially.
2. Remove inactive, clean task/release worktrees whose changes are integrated
   into the target branch with `git worktree remove <path>`. Preserve dirty
   worktrees and existing stashes. Never force-remove uncommitted work or follow
   symlinks into shared environment files, another checkout, or retained backups.
3. Delete retired local branches only after proving their changes are integrated:
   ancestry with `git merge-base --is-ancestor <branch> <target>`, or patch
   equivalence with `git cherry <target> <branch>` showing no `+` entries.
   For branches with merge commits, also check for unique merge-resolution
   changes; `git cherry` alone does not cover them.
   Preserve branches with unique commits, explicit backup branches, and branches
   still used by a retained worktree. Do not delete remote branches as part of
   routine local cleanup.
4. Prune stale worktree metadata with `git worktree prune` and obsolete
   remote-tracking refs with `git fetch origin --prune`. Remove temporary
   screenshots, logs, and fixtures created for the completed task, and stop its
   browser/dev processes when no longer needed. Preserve unrelated local
   tooling, user files, credentials, and shared caches.
5. Recheck `git status --short --branch`, `git worktree list`, and the stash list.
   Report what was removed and anything intentionally retained, especially dirty
   worktrees, unique commits, stashes, or unrelated files that remain local.

# UI components (UI SDK)

Interactive behavior (keyboard, focus, dismissal, popups, selection, ARIA)
comes from UI SDK: `@ui-sdk/react` and `@ui-sdk/core`, pinned to an exact beta
version. Before UI work, follow the `ui-sdk` skill (`.agents/skills/ui-sdk`)
and read `node_modules/@ui-sdk/react/docs/llms.txt`, then only the component
pages you need (`docs/components/<name>.md`). To build a component UI SDK does
not ship, search `docs/core.md` by heading and read `docs/rendering.md`. Do not
read `dist/*.js`.

- **Use the relevant skills.** For UI work, read `DESIGN.md` and apply the
  installed `ui-sdk` skill together with the relevant design skill, such as
  `impeccable` for layout, clarity, accessibility, and polish. Apply the React
  best-practices skill when changing React components. Skills complement the
  shared component system; they do not replace it with another UI library.
- **Forms use SDK controls.** Use the shared `Button`, `Input`, `Select`, and
  `Field`/`FieldLabel` wrappers for new or reworked forms. Do not substitute a
  bare native select when the SDK Select fits. Keep labels visible, align
  control heights, and verify submitted values and form reset behavior.
- **All new UI follows this library.** This includes wiki tools, upload pickers,
  drag/drop and paste zones, dialogs, menus, and desktop app chrome. Use the
  File Input parts for file selection and drops; keep upload transport,
  progress, retry, and authorization in the feature. Preserve focus and input
  during asynchronous work. Hover and focus must never move a click target.
- **Desktop title bar.** Window Controls Overlay is progressive enhancement.
  Keep the standalone fallback, use the browser's `titlebar-area-*` geometry,
  and reserve its height in sticky/fixed surfaces and dialogs. Drag regions
  exclude interactive controls. Verify both overlay and normal browser layouts.
- **Wrappers own the look.** `components/ui/*` wraps UI SDK parts with Sastra's
  Tailwind classes and variants. Feature code imports `@/components/ui/*`, not
  `@ui-sdk/react/*`. When a screen needs a component that has no wrapper yet,
  add the wrapper first, then use it. `@ui-sdk/core/web.css` is not imported;
  `DESIGN.md` defines the look.
- **Check actual contrast.** Use semantic foreground/background token pairs
  for text and icons. Verify normal, hover, focus, and pending states in both
  themes; small text needs at least 4.5:1 contrast. Fix shared token problems
  at their source rather than adding per-button color overrides. Wait for the
  intended content and theme to settle before reviewing screenshots; a loading
  screen, stale stylesheet, or transition frame does not verify the change.
- **Do not hand-roll what UI SDK ships.** Check the component table in the
  skill's `references/build-interface.md` before writing a `role=` attribute, a
  key handler for arrow navigation, an outside-click listener, or a focus trap.
  Do not add `@base-ui/react`, Radix, Headless UI, cmdk, or vaul.
- **One shape.** A root and its parts. Change a part's element with `render`
  (the element or component must forward props and ref). Start with
  `defaultValue`/`defaultOpen`/`defaultChecked`; control with `value` and
  `onValueChange(value, details)` only when the app needs the value.
  `details.reason`, `details.source`, and `details.cancel()` replace DOM
  listeners for "why did this change".
- **Popups render in place in the browser's top layer.** There is no Portal or
  Positioner part and no `z-index` to manage. Placement props (`side`, `align`,
  `sideOffset`) go on the content part. Because content stays in the tree, keep
  a dialog that contains a `<form>` outside any surrounding `<form>` (or pass
  `container`), and keep popups out of clickable cards and links.
- **Style from state.** Use `data-slot` plus state attributes such as
  `data-open`, `data-checked`, `data-highlighted`, `data-disabled`, and the CSS
  variables each component page lists (`--anchor-width`, `--available-height`,
  `--transform-origin`). Enter and exit motion uses `data-starting-style` and
  `data-ending-style` with the durations in `DESIGN.md`. `@layer ui-sdk;` stays
  the first line of `app/globals.css`.
- **Name every control.** Use the label part (`FieldLabel`, `DialogTitle`,
  `SelectLabel`) or `aria-label` on icon-only controls. Screen readers and the
  agent bridge both find controls by name. Mark destructive, paying, or sending
  controls with `data-agent-confirm="<what it does>"`, consistent with the
  review-first rules above.
- **Tests.** Component tests that render UI SDK parts import
  `@/test/ui-sdk-dom` first; it fills the DOM gaps (popover, animations,
  observers) that happy-dom leaves. Test the wiring you added, not UI SDK's own
  behavior.

# Browser automation

Use browser automation only when a change has meaningful visual or interaction
risk: new or substantially reworked UI, responsive layout, theming, motion,
multi-step interactions, or a reported visual regression. Do not run it by
default for every UI-adjacent task. Small copy changes, calculation fixes,
field-value corrections, and minor extensions of an established component
pattern should use focused tests, type checking, and code inspection unless
there is a specific reason to suspect a visual problem.

When browser inspection is warranted, use `pnpm agent-browser:open` for the
authenticated local session. It opens `/api/dev/agent-login`, which is only available in
`NODE_ENV=development` and only when `AGENT_BROWSER_DEV_TOKEN`,
`AGENT_BROWSER_DEV_EMAIL`, and `AGENT_BROWSER_DEV_PASSWORD` are configured.
Use `pnpm agent-browser -- <command>` or `pnpm agent-browser <command>` to pass
through arbitrary `agent-browser` commands.

## Authenticated page geometry

The signed-in app has one canonical content canvas. `AppShell` owns a fluid
wrapper that fills the space inside the responsive main padding (no global
maximum width); pages under `app/(app)` must not create a competing outer
`mx-auto`/`max-w-*` shell.

- Use `PageShell` for page-level vertical rhythm.
- Use `ContentColumn` *inside* the page shell for deliberately narrow forms,
  correspondence threads, chat, or prose. Keep primary page headers and heroes
  on the full app canvas.
- Nested layouts such as projects, settings, and wiki inherit the same canvas.
  Loading, empty, and error states must inherit it too.
- Keep the established navigation breakpoints: mobile below `lg`, compact rail
  at `lg`, expandable sidebar at `xl`. Use content-driven breakpoints for inner
  grids instead of changing the outer page width.
- Wide screens should reveal more useful work, not larger UI. Dense data
  surfaces (tables, boards, schedules, matrices) use the full canvas;
  collections gain columns by usable container width; reading, writing, and
  forms keep readable inner widths (prose about 65–75ch, forms about
  32–48rem) and side rails stay bounded (about 22–28rem). Prefer CSS grid and
  named container queries (`@container/name`, `@[76rem]/name:`) inside nested
  layouts, because the sidebar changes the space available independent of the
  viewport. Render a stateful form once and reposition it with CSS instead of
  mounting breakpoint-specific copies. Do not put a container on `AppCanvas`
  itself, and keep containers off wrappers around fixed-position overlays
  (for example a drag overlay): some engines treat a query container as a
  containing block for fixed descendants.
- During responsive review, compare `[data-app-canvas]` against `/projects` at
  the same viewport and sidebar state. Check both collapsed and expanded sidebars
  and verify there is no document-level horizontal overflow.
- `RouteScrollManager` owns authenticated route scroll behavior. Forward
  navigation to a different pathname starts at the top of the new screen;
  browser Back/Forward keeps its restored position, and hash links keep their
  target. Do not add page-specific scroll-reset effects or opt out with
  `scroll={false}` without a documented interaction reason.

## UI/UX implementation and review workflow

Use Superdesign only when a task genuinely needs design exploration or a new
visual direction. Do not use it for minor UI changes, bug fixes, or small
extensions of an established interface pattern.

For substantial UI/UX design, polish, responsive layout, dark-mode, or visual
regression work, inspect the running app with agent-browser before calling the
work done. Skip browser automation for small changes that preserve the existing
layout and interaction model, including enabling a field, changing copy,
correcting a displayed value, or making a minor control adjustment. Code-level
checks are sufficient for those changes. Use judgment: run the browser when it
can answer a real visual or interaction question, not as a ritual.

When the browser-review threshold is met, use this flow:

1. Make sure the local app is already running on `http://localhost:3243`.
2. Open an authenticated session:
   - `pnpm agent-browser:open`
   - To start on a specific route, use `pnpm agent-browser open /dashboard` or
     another authenticated path.
3. Exercise the changed routes in both themes:
   - `pnpm agent-browser set media light`
   - `pnpm agent-browser set media dark`
4. Check at least one desktop and one mobile viewport:
   - `pnpm agent-browser set viewport 1440 1000`
   - `pnpm agent-browser set viewport 390 844`
5. Capture screenshots into `/tmp`, not the repo:
   - `pnpm agent-browser screenshot /tmp/sastra-ui-review/dashboard-light.png`
6. Review screenshots for clipped text, horizontal overflow, hidden primary
   actions, unreadable contrast, crowded touch targets, tab overflow, and
   light/dark theme mismatches.
7. For chat or planner flows, verify the real interaction surface: composer
   visible, buttons reachable, messages/empty states framed correctly, and no
   mobile content clipped off-screen.

## Agent-browser lessons learned

Avoid repeating the same failing browser command. If `pnpm agent-browser ...`
hangs and then fails with `ENOTFOUND registry.npmjs.org`, the wrapper tried to
use `npx` and the CLI was not available locally. In that case, rerun the needed
agent-browser command once with network-capable execution/approval instead of
looping on sandboxed retries. If this becomes frequent, install/cache the CLI or
set `AGENT_BROWSER_BIN` to a local binary.

Use the project wrapper for authenticated local app review. Raw
`npx agent-browser ...` does not load this repo's `.env` and may open the app
unauthenticated. Start with `pnpm agent-browser:open /chat` or
`pnpm agent-browser open /chat`, then use screenshots/snapshots against that
session. If a raw `npx` command is necessary because the wrapper cannot resolve
the package inside the sandbox, remember it will not perform the dev-login setup
for you.

The dev-login flow has two different failure modes:

- `{"error":"Unauthorized"}` means the dev token header did not reach
  `/api/dev/agent-login`. The wrapper should set headers with
  `agent-browser set headers <json>` before opening the dev-login URL. Do not
  assume `--headers` works when appended after the URL or embedded inside a
  `batch` command; the CLI can treat it as page input or split the JSON.
- `{"error":"Agent browser dev login failed."}` means the token was accepted,
  but Better Auth could not sign in with `AGENT_BROWSER_DEV_EMAIL` and
  `AGENT_BROWSER_DEV_PASSWORD`. Check that the configured email exists in the
  local DB and has a credential/password account. If the user asks to create
  the local login, create it through Better Auth signup using the configured
  `.env` password rather than hand-writing a password hash. For this invite-only
  app, seed a local pending invitation for that email first when needed.

When creating or checking the local dev login, never print the configured email,
password, token, password hash, session token, or cookie. It is fine to print
boolean diagnostics such as `userExists`, `credentialAccount`, `isActive`, and
the HTTP status/redirect location of `/api/dev/agent-login`.

Prefer one `batch --bail` command for visual review instead of many separate
agent-browser invocations. Each separate command may re-enter the `npx` path,
while a batch can set viewport, set theme, open routes, wait, and capture all
screenshots in one run.

When using `agent-browser batch`, prefer full URLs such as
`http://localhost:3243/projects` inside `open` steps. Relative
paths can be treated as hostnames by the underlying CLI in some batch contexts
and fail with `net::ERR_NAME_NOT_RESOLVED`, even after an authenticated
`pnpm agent-browser:open /route` succeeds.

Keep browser commands serialized. Do not start another agent-browser command
while a prior screenshot/batch command is still running. Poll the running command
first, then retry or simplify after it exits.

Use exact shell quoting. Wrap batch steps in quotes, and quote Next route file
paths that contain parentheses or brackets when using shell tools. Unquoted route
paths like `app/(app)/projects/[slug]/page.tsx` can fail in `zsh` before the
actual tool runs.

When a visible click fails because a sticky header or side rail covers the click
point, do not keep retrying the same `find ... click`. Use a screenshot or DOM
snapshot to confirm the element, then click with a more direct selector/DOM eval
or coordinates. Re-screenshot after the interaction so the result is verified
visually.

The in-app browser plugin can be a useful fallback, but if its bridge errors
before setup, stop spending time there and return to the project wrapper. For
this app, the reliable path is still `pnpm agent-browser:open` followed by
`pnpm agent-browser batch --bail ...`.

Always inspect the saved screenshots, not only the CLI success output. A
successful screenshot command proves capture worked; it does not prove the UI is
readable, unclipped, correctly themed, or showing the intended state.

For motion work, verify both the final state and at least one intermediate
state. Route changes can remount server-rendered pages before a client-side exit
animation is visible. If a sidebar/accordion should animate closed before
navigating away, delay the client-side `router.push` only for ordinary left-click
navigation, and preserve native behavior for modifier-clicks, middle-clicks,
and explicit new-tab targets.

Do not commit local skill-install artifacts unless the user explicitly asked for
skill installation changes. In this repo, `.agents/**` is local agent tooling and
should not be linted or deployed as app code. If it appears in `git status`, leave
it untracked unless it is directly relevant to the requested change.

Use this core route set for broad UI reviews unless the user narrows scope:

- `/dashboard`
- `/projects`
- a representative project detail route, including `/chat`, `/tasks`,
  `/rights`, `/budget`, and `/members`
- `/chat`
- `/standups`
- `/settings/profile`, `/settings/notifications`, `/settings/team`,
  `/settings/standups`, and `/settings/ai`
- `/help`

Security constraints:

- The agent-browser dev login is for local development only. Never make it
  available in production behavior.
- Do not print or commit `AGENT_BROWSER_DEV_TOKEN`,
  `AGENT_BROWSER_DEV_EMAIL`, or `AGENT_BROWSER_DEV_PASSWORD`.
- Keep verification screenshots and temporary review artifacts under `/tmp`
  unless the user explicitly asks to add them to the repo.

# Email intake / print correspondence lessons learned

Correspondence is sensitive operational data. Hide correspondence navigation and
project/thread links from members, and enforce `requireRole("manager")` on
`/correspondence` pages themselves; UI hiding alone is not access control.

Forwarded/backfilled messages need to be treated as correspondence from the
original email, not from the teammate who forwarded it. Parse forwarded
`From`/`To`/`Cc` headers from plain text and HTML bodies, include original
participant names when addresses are missing, and use those hints for project,
publisher, printer, and direction/attribution decisions.

Printer quotes often arrive as plain email text with multiple quantity tiers
rather than as one invoice PDF. Parse each tier into a suggested quote for
review, link by printer contact/domain/name plus project text, and keep a
manager-only reprocess action for captured threads when initial ingestion missed
the forwarded context. Never auto-accept extracted quote data.

When reprocessing a printer quote email, linking the correspondence card is not
enough. If the message has a linked project, concrete quote tiers/specs, and no
existing print run to attach to, create an internal print run from the parsed
email, attach the thread to that run, and save the tiers as suggested quotes for
manager review.

Do not notify anyone for messages landing in the capture mailbox. Captured email
belongs in **Correspondence**, not the bell: arrival alone raises no in-app
notification and never sends a workflow email about an email. Unlinked mailbox
noise such as provider security alerts stays in the `Other email` inbox filter.
Only the specific work an email produces — a task suggestion, a review request,
an external follow-up — may raise its own notification. The bell is reserved for
high-signal work alerts, so `email_received` is excluded from it and from the
unread count (`listBellNotifications` in `lib/notifications/queries.ts`).

Print and finance email actions must stay review-first: showing a draft is not
permission to send. Keep the recipient/CC list visible, allow per-email CC edits,
and require an explicit user confirmation immediately before sending.
