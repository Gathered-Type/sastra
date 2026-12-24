---
title: "Getting started & roles"
category: "Getting started"
roles: [member, manager, admin]
keywords: [start here, plan my day, project guide, scrolling, sidebar, short window, daily work, ask the assistant, assistant tip, team planning, publishing, home, your next tasks, onboarding outcomes, next step, hidden tips, invite, invitation, seven days, sign in, login, magic link, 5 minutes, one-time link, password, password reset, one hour, roles, member, manager, admin, super admin, timezone, profile, account, save, saving, sync, retry, page error, page not found, spinner, mobile menu, navigation, today, work, management, workspace, pull to refresh, refresh, loads slowly, appears later, couldn't load, try again, review list, guidance, guided setup, tips, dismiss tip, coaching, checklist, across browsers, show helpful guidance, learn the app, passkey, fingerprint, two factor, security code]
order: 10
summary: "Use Start here on Home to plan your day, find projects, complete setup and restore personal guidance."
---

Sastra is an **invite-only** workspace for planning publishing and translation
projects. You can't sign yourself up — a manager or admin invites you, and then you set up
your account from the invite email.

For self-hosted installations, the first-administrator setup path is disabled during normal operation. It can
only be enabled temporarily by the deployment operator for a completely empty
workspace and is protected by a configured email and one-time setup token.

## Signing in for the first time

1. A manager or admin invites you from **Settings ▸ Team**. You receive an email naming
   the workspace, inviter, and role. The invitation expires after seven days.
   On Sastra Cloud, a plan includes a set number of people; when every place is
   taken, the invite screen says so and shows where to manage the plan.
2. Open the link and either set a **password** or request a **magic link**. A
   magic link can be used once and expires after 5 minutes.
3. Once you're in, open **Settings ▸ Profile** and set your **name** and
   **timezone**. New accounts start with the workspace timezone. If workspace
   settings do not exist yet, Sastra uses UTC. Check your timezone so reminders and local
   dates match where you work.

If you forget your password, select **Forgot password?** on the sign-in page.
Enter your email, then open the reset link in the email. The link can be used
once and expires after one hour. Choose a new password with at least eight
characters. After the reset, sign in again on each device.

You can also select **Email me a sign-in link** to sign in without your password.
If a sign-in link is expired, already used, or no longer valid after an update,
request a new link from the sign-in page.
Unexpected invitations, magic links, and password resets can be ignored. They
do not change your account unless you open and complete them.

Admins can add a passkey under **Settings → Security** and then sign in with a
fingerprint, face scan, device PIN, password manager, or security key. Before
opening private donation data, an admin confirms with a passkey or a six-digit
email code. The browser stays trusted for 60 days, so this is not a daily
prompt.

## Your first steps

On a computer, the main sidebar stays on screen while you scroll the page.
In a short window, scroll inside the sidebar to reach the rest of its links.
On a phone or narrow tablet, use the menu button at the top to open navigation.

Home shows the next relevant step, with **Show all steps** to reveal the checklist.
Administrators confirm workspace defaults, create a project, invite a teammate,
and assign work. Saving workspace defaults confirms that step; existing project
overrides stay unchanged.

Home opens in parts, so you can start work sooner. Your tasks appear first.
Project updates come before manager reviews, and the setup checklist follows
your work area. Reviews and setup steps can appear a moment later. Menu counts
and tips also appear after the page opens, and a tip you hid never flashes back.
If the setup checklist or review list cannot load, that section shows
**Try again**, and your tasks stay ready to use. Unavailable menu counts and
tips stay hidden; menu counts retry in the background.

Members start with My Work and this guide. A task-completion step appears when
work is assigned, and a check-in step appears when they belong to an active
standup. Managers also get a direct link to an existing project's budget and
the schedule. If you have no assigned work, ask a manager for your first task.

Page visits only complete visit steps. Task completion, check-in participation,
and administrator setup steps are checked against saved outcomes. The checklist
disappears when complete; its close button intentionally hides it. Restore hidden
tips under **Settings → Profile → Show hidden tips again**, or turn off guidance
with **Show helpful guidance**. These preferences affect only your account.

## The four roles

Every person has one workspace role. Roles are hierarchical — a manager can do
everything a member can, an admin can do everything a manager can, and a super
admin can do everything an admin can.

- **Member** — work on your own tasks, chat, answer standups, upload files, and
  use the Assistant, Agenda, and Home.
- **Manager** — everything a member can, plus **Team planning** and its **Workload**
  pages, editing **Rights & MOUs**, **Budget**, and **Print**, running the **AI
  planner** and **document import**, reading **Correspondence**, and configuring
  the team, roles, publishers, printers, email, and standups.
- **Admin** — everything a manager can, plus monthly donation imports and
  project funding allocation under **Management ▸ Donations**, **Settings ▸
  AI** (choosing the model behind each AI task), and per-user assistant budgets.
- **Super admin** — everything an admin can, plus assigning or managing other
  admin-level accounts and receiving operational dependency-security alerts.
  Only a super admin can create or manage another super admin.

If you try to do something your role doesn't allow, Sastra tells you and points
you to ask a manager or admin. Many pages (like Rights & MOUs and Budget) are visible to
everyone but only editable by managers.

## How changes save

Sastra applies ordinary changes immediately while it saves them in the
background. Moving or completing a task, changing a setting, marking an item
paid, or editing a record should update on screen without waiting for the
server. If saving fails, Sastra restores the last confirmed value and shows an
error; form text is kept so you can correct it or retry.

Work whose outcome cannot be assumed—uploads, document parsing, AI generation,
invoice creation, email, and other external actions—shows a named progress state
such as **Uploading…**, **Generating…**, or **Sending…**. Completion is only
shown after the service confirms it. Destructive actions still ask for
confirmation before disappearing.

## Finding your way around

The left sidebar is grouped by the kind of work you are doing:

- **Daily work** — Home, My Work, Projects, and Assistant.
- **Team** — Chat and Standups.
- **Management** — Team planning and Correspondence for managers, plus Donations for admins.
- **Workspace** — Wiki, Settings, and Help.

**Team planning** opens Overview; its **Schedule** and **Workload** views remain one
click away. Home shows every task **Due today**, then previews three other tasks
under **Your next tasks**, up to three manager attention items, and three active
projects. **View all** opens each complete list. On wide screens, personal tasks
stay in the main column; manager reviews and project updates share one side
column. Empty task groups are omitted, with a short note when nothing is due.
The setup card shows only the next step and a
completion count; **Show all steps** reveals the rest.

At compact desktop widths the sidebar becomes an icon rail; pause over an icon
to see its label. Look for the small **?** icons around the app for tips on
individual fields. On **Help**, search stays available while you read. Use the
persistent topic list on desktop or the **Topics** button on mobile to move
between guides without scrolling back to the top.

## Guidance and guided setup

On **Home**, choose **Start here**. **Plan my day** takes you through deadlines,
your next task and work that needs a follow-up. **Find my way around a project**
helps you find the project, your assignments and team instructions in the Wiki.
Managers and admins can also start a project or proposal and clear email reviews.
Choose **Ask what to do next** to open a question you can edit before sending.

While you are learning, Sastra shows extra help: short **tips** on a screen and
**guided setup** steps that walk you through big tasks like starting a project,
a budget, a proposal, or a print run. Guided setup fills in what Sastra already
knows, such as the printer, the partner, and the book size. The Budget and Print
tabs also show **steps**: a short list of what is done and what to do next, with
one button for the next step. Guided setup always has a **Skip** link, and every tip
has a close button, so they never get in your way. On desktop, a tip above the round sparkle button introduces the assistant. On phones, the sparkle button is in the top bar, and the account menu includes the appearance toggle. When you know the app well,
turn all of it off in one place: **Settings ▸ Profile ▸ Show helpful guidance**.

If a page cannot load, **Try again** retries it without making you hunt for the
route. The recovery screen also links to Home and Help. A missing or stale
link offers the same safe destinations.

On a phone, tap the menu button to open the same grouped navigation with full
labels and touch-sized rows. Opening a different screen starts at the top of its
content; using your browser's Back or Forward button returns you to your prior
reading position. In-page links still move directly to the named section.

When you are at the top of a page, pull downward and release after **Release to
refresh** appears to reload the latest app and workspace data. This works on
ordinary mobile pages such as Home and Projects, including the installed app.
In chat, pull down from the conversation title to refresh messages without
losing your unsent draft. You can also start a new pull at the very top of the
message list. Scrolling through history does not reload the page.
The Assistant keeps its own controls.
Dialogs, menus, forms, and other scrollable panels also keep their own scrolling.

When a page takes time to open, a line at the top shows that Sastra
received your click. The sidebar icon also changes to a loading circle.
On a phone, the menu closes and the line stays visible until the next page
or its loading screen appears. You can choose another page while you wait.

Sastra can start loading a section when you hover over, focus, or touch its link.
Switching back to a recent screen can reuse it for up to 30 seconds.
These temporary copies stay in the open app's memory. You still need an
internet connection. Private pages are not saved for offline use. Pull to refresh
or reload the page to see the latest changes from a teammate right away.

## Where the code comes from

Sastra is open-source software. The **Source** link at the bottom of the sidebar
(and on the sign-in screen) opens the exact code this installation runs, with
its version. Self-hosters can point it at their own copy.

## Your next step on Home

Home shows your next onboarding step. Choose **Show all steps** to see the checklist. Opening a page only completes a visit step. Finishing a task, answering a check-in, creating a project, inviting a teammate, and assigning work are checked against saved data.

Administrators start with workspace defaults, a project, a teammate, and assigned work. Members see check-in participation only when they belong to an active check-in. When no tasks are assigned, ask a manager to assign your first task.

In **Settings → Profile**, choose **Show hidden tips again** to restore your dismissed guidance and checklist. This affects only your account; saved work and visited steps are preserved.

Password sign-in and email-link requests show separate progress. After requesting a link, **Check your email** stays visible on the sign-in page.

## Screen size

Sastra uses the width of your screen. On a wide screen you see more at once, such
as your work next to project updates on Home. Text and buttons stay the same
size. On a phone, sections stack in one column.
