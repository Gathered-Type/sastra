---
title: "Settings"
category: "Settings"
roles: [member, manager, admin]
keywords: [older teammate requests, weekly review, assistant reads chat, chat and direct messages, from chat, chat privacy, morning summary setting, reply reminder interval, reply owed reminder, ai assistant connector, connect chatgpt, external assistant, document colors, invoice colors, table header color, quotation colors, default project team, default people, project membership, add to existing projects, google drive, reconnect google drive, drive permission, project manager, assigned project management, modules, sponsorships, sponsorship funds, enable module, disable module, without AI, missing AI key, self-hosted AI, search settings, find a setting, email assistant preferences, active email preferences, personal, publishing, AI usage, document learning, pause learning, reviewed examples, voice dictionary, project roles, IANA, pending invitations, file space, storage, storage full, out of space, upload limit, your plan, manage plan, people limit, billing address, partner address, invoice description, settings, setup, profile, timezone, languages, currency, shipping rate, freight rate, handling fee, shipping defaults, invoice issuer, payment instructions, invoice numbering, organization donation fee, organization fee, admin fee, donation deduction, net available, templates, avatar, team, invite, roles, super admin, publishers, printers, email, default cc, cc recipients, outbound email defaults, dictionary, voice, ai, model, model routing, fallback models, Haiku, Sonnet, GPT, Gemini, DeepSeek, budget, costs, usage, cloudflare, r2, openrouter, ai key, api key, openrouter key, credits, ai credits, credits used up, buy credits, branding, logo, workspace, organization identity, aliases, internal domains, mobile settings, planning capacity, projects at once, project duration, completion date planner, work path, work paths, creative path, project type capacity, books at once, articles podcasts and video, guidance, show helpful guidance, guided setup, tips, hide tips, expert mode, security, passkey, fingerprint, trusted browser, two factor, dependency audit, security updates, check again, run security check, GitHub Actions, fast AI pre-checks, pre-check, typesafe, jev, skip AI calls, backup, backups, database backup, backup storage]
order: 140
summary: "Search personal and shared settings, reconnect Google Drive, manage Profile email preferences, the default project team, workspace defaults, publishing, AI availability, and model routing."
---

**Settings** holds your personal preferences and the workspace's shared
configuration. It opens a searchable **Find a setting** directory, grouped as
**Personal**, **Workspace**, **Publishing**, and **AI & email**. Search labels or
descriptions, such as printer, timezone, or notifications. Select **×** in the
search field to show all settings you can access. Existing section links still work.

Managers can review and disable document intake examples under **Document
learning**. Admins can also pause workspace learning and, on Sastra Cloud,
submit a previewed generalized lesson for Cloud review.

On a phone or tablet, tap the current section name below the Settings heading
to open the touch-friendly settings navigator, then choose another section.
From anywhere in the app, open the account menu from your avatar and name in the
top bar to reach Profile or Notification settings, change your presence status,
or sign out. On a phone or tablet, tap the avatar to open the same account menu.

Your name, timezone, morning summary, email, and push preferences save
automatically. Select an option, or finish typing and leave the field. Wait for
**Saved** in that section before leaving the page. If a profile or push change
fails, your edits stay on screen. Correct any highlighted field or choose
**Retry**. A failed toggle that returns to its previous position can be tried again.

A button such as **Save workspace settings** or **Save limits** applies only to
the form it belongs to. Review those changes before saving. Logo changes apply
immediately. Device setup, photo changes, invitations, and sign-in have their
own actions.

A super admin can open **Backups** to save a copy of the whole database and
choose how often to keep copies. Workspace admins do not see that setting.
The button waits until the backup is stored. See **Database backups** in Help.

## Shipping and handling defaults

Workspace admins can open **Settings → Workspace → Publishing, budget, and
print defaults** and find **Shipping and handling estimates**. Enter the
**Shipping rate per cubic meter** and the **Default office handling fee** in the workspace
currency, then choose **Save workspace settings**.

Enter your freight rate before creating shipping estimates. A zero rate leaves
freight at zero. The optional handling fee applies once for office costs such
as truck rental. In a printer quote,
**Shipping details** lets a manager override the office fee for one quantity.
Saved amounts update when a manager reviews and saves the estimate again.

## Default project team

Under **Settings → Team**, workspace admins can select the people added to every
new project. Choose **Save default team** after reviewing the selection. This
gives project membership and chat access without assigning work roles. Adding
someone to the workspace does not automatically select them for future projects.

Use **Preview adding to existing projects** to review the saved people and
project count, then confirm. This includes completed projects, skips duplicates,
and keeps existing people, work roles, and management grants. It never removes someone excluded from
the default team. Manage removals under **Project → People**.

## Everyone

- **Profile** — your **name**, **timezone** (drives standup timing and due
  dates), **avatar**, the **Show helpful guidance** toggle, the **Morning
  summary** settings for the assistant's start-of-day message (on or off, the
  workspace timezone or your own, the time, optional older teammate requests
  and a weekly review), and the
  **auto-start time-tracking** toggle. When Drive is set up for the workspace,
  **Google Drive** lets you connect or reconnect your own Google account.
  Reconnect if Drive shows an access error, choose the correct Google account,
  and approve Drive access. Save unfinished work before leaving the page.
  Expand **Email assistant preferences**
  for task suggestions, learning, and active personal email rules. Guidance turns the guided setup steps and
  on-screen tips on or off; leave it on while you are learning the app and turn
  it off once you know it well. You can also hide any single tip with its close
  button. Cropped profile photos are stored with the user account rather than
  workspace file storage, so they remain available if external attachment
  storage is interrupted.
- **Notifications** — email opt-ins, and turning on **web-push** on this device
  with a guided per-device setup (including iPhone Home Screen install), a test
  button, a list of your push devices, and scheduling. See *Notifications* and
  *Install the app & turn on notifications*.
- **Voice / Dictionary** — a shared terminology dictionary that shapes the AI's
  tone and how it spells names and terms. If dictation repeatedly returns the
  wrong spelling for a dictionary entry, edit that entry and add the incorrect
  spelling as a **heard-as alias**. Exact whole-word matches are corrected to the
  dictionary spelling after transcription; ambiguous aliases are not guessed.

## Managers

- **Team** — invite teammates, manage members (on Sastra Cloud, up to the number
  of people your plan includes), set each person's weekly hours,
  and set **Role capacity** — how many projects each person can carry at once in
  each role, **per work path** (Books, Creative media, …). Someone can staff
  one path, both, or neither, at different capacities. That per-path staffing
  drives each path's Team capacity / bottleneck view on the Schedule and makes
  due-date estimates account for who's available on that path.
  Search members by name or email. Press **Enter** or leave a number field
  to save. A check shows that Sastra saved the change. Press **Esc** while
  editing to cancel. Enter **0** for no weekly hours. Clearing a role capacity
  removes that person’s capacity for that role and work path.
- **Roles** — the **project role labels** (job-function labels with colors like
  translator or editor) used when assigning members to a project. These describe
  *who does what work*, not who may edit — that's the workspace role. Each role
  also has a **typical stage duration** (days) that drives the task-date cascade.
- **Publishers** — reusable rights holders and contacts; edit details, merge
  shorthand duplicates without losing project links, and export a Rights & MOUs report
  (`.xlsx`). See *Publishers directory*.
- **Partners** — a reusable directory of funding partners / MoU sponsors, each
  with multiple contacts; pick them on a project's quotation. See *Partners
  directory*.
- **Printers** — printer performance history: price per copy by quantity band,
  page-estimate accuracy, and quote and payment turnaround.
- **Email** — see the workspace's correspondence address (the one to CC or
  forward email to), how incoming email reaches Sastra (**Receiving email
  through**: Sastra Cloud, Gmail, Resend, a webhook, or Off), whether Sastra can send as it,
  which email provider sends notifications, and the current outbound-email CC
  default. Admins get a
  shortcut from here to edit the default. On Sastra Cloud the address is
  ready from the start, and admins can connect a shared Gmail mailbox instead.
- **Standups** — create and edit standups. See *Standups*.

## Admins

- **Security** — add or remove passkeys and revoke every browser trusted for
  protected admin access. A passkey can use a fingerprint, face scan, device
  PIN, password manager, or hardware security key; Sastra never receives the
  biometric data. Email codes remain available as a fallback. A successful
  check lasts 60 days on that browser.
- **Workspace** — organization identity, aliases, internal domains, logo,
  languages, timezone, currency, ministry context, work schedule, publishing
  rates, print defaults, the business-day interval for external email follow-ups,
  the business-day interval before a **reply owed** reminder,
  the **default CC recipients for outbound email** prefilled on proposals,
  invoices, printer quote requests, finance requests, correspondence replies, and
  assistant email drafts,
  the **default organization donation fee** copied into new project and reprint
  budget scopes,
  **planning capacity** (the **work paths** — groups of
  project types that run in parallel, each with its own "how many at once" — plus
  typical duration per project type, used by the Schedule roadmap and the proposal
  completion-date planner), finance contacts, invoice issuer details, payment
  instructions, and invoice numbering. New projects inherit these defaults;
  existing project overrides are not rewritten. Correspondence and document AI
  also use active teammates and these settings to distinguish your organization
  from external partners, rights holders, and printers.
  On Sastra Cloud, admins also see a **Your plan** card here. It shows how many
  people your plan includes and how much **file space** you use. Pending
  invitations count as people; people you remove do not. File space counts
  attachments, imports, and wiki images and videos. When the space is full, new
  uploads stop with a message, and everything else keeps working. Delete files
  you no longer need, or use **Manage your plan** to get more space. Email that
  Sastra captures for you is always saved, even when the space is full.
- **Templates** — choose the workspace default and edit each reusable workflow's
  name, description, phases, durations, colors, tasks, default project roles,
  offsets, and per-unit fan-out. Templates can also be activated or retired;
  existing projects are unaffected. New workspaces include starting workflows
  for book translation, article collections, article audio/video, and podcast
  production; admins can adapt or retire any of them.
- **Costs** — review AI activity, estimated provider spend, workspace and
  per-user limits, and R2 storage and operation estimates. OpenRouter usage is
  marked as provider-reported; R2 and Workers AI costs are calculated from the
  app's records and current pricing. R2 storage includes ready workspace files
  plus private Wiki images and videos. On Sastra Cloud this page shows **AI
  credits** instead of dollars: how many of this month's credits are used, by
  which task and model, and per teammate. Credits refill on the 1st. The page
  warns when about 80% are used; when they are used up, AI features pause
  until the 1st or until you buy a credit pack from your account page. The
  workspace AI limit comes from your plan and cannot be edited here.
- **AI** — review what the assistant has learned and choose which model (a
  `provider/model` slug) powers each AI task. The **AI key** card holds the
  OpenRouter key Sastra sends AI work with. Paste a key that starts with
  `sk-or-` and choose **Save key**; it is stored encrypted, only its last four
  characters are shown afterwards, and it is used instead of any key set on the
  server. **Remove key** goes back to the server key, or turns AI off when there
  is none. On Sastra Cloud this card is not shown: AI runs on the plan's
  credits. The **Chat and direct messages** card lets the assistant read chat
  each morning and list unanswered questions and forgotten work under **From
  chat** in each person's morning summary. It is off until you turn it on. It
  includes direct messages, and their text is sent to outside AI services, so
  tell your team first. Nobody, including admins, gets to see someone else's
  direct messages this way. People with nothing else due may start getting a
  morning summary. Turning it off hides these lines at once.
  Model routing stays in the collapsed **Advanced** section because it
  rarely needs changing. Cost reports and usage limits are in
  **Settings → Costs**.

The model picker includes Claude Haiku, Sonnet, and Opus 5.5, GPT-5.4 Mini,
GPT-5.6 Sol, GPT-6 Luna, Gemini 3.5 Flash Lite and 3.8 Flash, Gemini 3.1 Pro (Preview), and
DeepSeek V4.1 Flash. Claude Sonnet 5 remains available as an intentional
email-drafting fallback. Model updates refresh shipped defaults; task models
and fallback lists saved by an admin are kept. Prices are estimates and can
vary by provider and prompt length. Haiku 5.5's displayed rates apply to prompts
up to 100,000 tokens, and GPT-5.6 Sol's apply up to 272,000 input tokens;
longer prompts have higher rates.

On a self-hosted installation with no AI key, manual planning and tracking
still work. The assistant, AI plan generation, AI document extraction,
AI drafting, and AI summaries need a configured OpenRouter key. An admin
can add one in **Settings → AI**, or the deployment operator can set
`OPENROUTER_API_KEY` on the server.

## Super admins

A super admin has every admin permission and is the only role allowed to assign
or manage another super admin. **Settings → AI** shows super admins one extra
card, **Fast AI pre-checks**. When it is on, a small, fast AI model first checks
incoming email and assistant questions and decides whether the main AI needs to
run at all. Email that plainly needs no review, such as a newsletter or a
security alert from a software company, is skipped, which lowers cost. It also
skips emailed files that are plainly not a printer quote, such as a whole book,
and removes lines the assistant misread in chat before they reach a morning
summary. The pre-check never accepts a suggestion on its own: everything a manager reviews
today is still reviewed. Turn the card off to go back to the standard behavior.
Its spending appears in **Settings → Costs** with the other AI providers. Ordinary admins cannot change or deactivate
admins or super admins. Sastra's
daily production-dependency audit also appears on **Security** for super
admins. The result for the version you run is published by the Sastra project
and read automatically; nothing needs to be configured. **Check again** fetches
the latest published result. When the deployment also has a narrowly scoped
GitHub Actions token, the same button starts the signed audit itself and the
card shows **Checking** until GitHub reports the real result. This action
cannot edit dependencies or push source code: security updates still require a
reviewed commit that passes CI. A newly failing audit
or a report overdue by more than 36 hours sends an
in-app notification, push notification when enabled, and direct operational
email only to active super admins. The same daily security monitor verifies
that Sastra's production PostgreSQL connection is using TLS and alerts active
super admins the first time it detects an unencrypted connection.

## First-run setup

After the first admin account is created, Sastra requires a short workspace
setup before opening Home. Enter the organization name, primary source and target languages, timezone, territory, and currency. Optional organization details and publishing context can be expanded. Advanced print, finance, invoice, and rate
defaults can then be completed in **Settings → Workspace**.

Self-hosted administrators configure email, file storage, correspondence, Google, push, and scheduling credentials in the deployment environment. The OpenRouter AI key can be stored encrypted in Settings → AI, or provided by the server environment. Hosted teams contact Sastra Cloud support for connection setup.

## Workspace roles and project management

Don't confuse the two: your **workspace role** (member / manager / admin / super
admin) controls
**permissions**; a **project role label** (translator, editor, …) is just a job
label with no authority attached.

A workspace manager can separately assign a member as a **Project manager**
from that project's **Members** tab. This grants management of the assigned
project's details, schedule, stages, tasks, and members. It does not change their
workspace role or grant finance, publishing, Correspondence, or Settings access.
Only workspace managers can change these assignments. See **Projects & stages**.

## Optional modules

Admins can use the **Sponsorships** toggle switch in **Settings → Modules** to
enable or disable it. It adds
manager-only book sponsorship invoices and separate balances for funds received,
used, and available. Disabling it keeps the records. See **Sponsorships** for the
invoice, partial-payment, and partial-use workflow.

The **AI assistant connector** module lets an AI assistant outside Sastra, such
as ChatGPT, read project status and project payments. It cannot change anything.
It is off until an admin enables it. See **AI assistant connector**.

## Invoice payment details

In **Workspace → Invoice issuer**, set an optional **Invoice issuer name** separate
from workspace branding. When blank, invoices use the legal organization name,
then the organization name. The chosen name is preserved on each issued invoice.
Store your public issuer address, contact details, and payment instructions.
Set an optional PNG or JPEG **Document logo** for new invoices and Excel
quotations. When blank, both use the workspace logo.
Set a payment request heading and enter payee and bank details as one
**label: value** per line. Account and routing numbers remain text, including
leading zeros. Save settings to apply the reviewed details to new invoices.

New PDFs use a letterhead, invoice number and date, Bill To block, and a
description/unit price/total table. Payment details appear on a separate payment
request page. Each issued invoice retains its reviewed issuer snapshot and PDF;
changing settings does not alter earlier invoices until an eligible unsent invoice
is refreshed. Sent and imported invoices retain their original PDFs.

**Invoice & quotation colors** lets you choose a color for **Headings & rules**
and another for the **Table & invoice header**. Use the color picker or enter a
six-digit hex color. The live preview shows the result, and header text switches
between black and white for contrast. Save workspace settings to apply the colors
to new or refreshed invoice PDFs, quotation PDFs, and quotation spreadsheets.
Workspace branding stays separate.

Funding partners have a reusable **Billing address** in their edit form. New
invoices can use that address, with per-invoice overrides. Changing a partner
address is used on new invoices and when an unsent generated invoice is refreshed.
Saving a different default funding partner refreshes that project's unsent invoices
automatically. Sent, imported, shared-agreement, and separately reviewed budget-line
invoices keep their recorded recipient; use their own review workflow.

## Settings groups and shared defaults

Settings has four groups: **Personal**, **Workspace**, **Publishing**, and **AI & email**. Profile and Notifications affect only you. Project roles, Voice dictionary, templates, publishing directories, workspace defaults, AI behavior, and email setup are shared settings.

Setup starts with organization and publishing defaults. Legal details, aliases, internal domains, and AI context are optional and expandable. Existing projects retain their overrides when workspace defaults change.

In **Settings → Workspace**, the floating **Save workspace settings** button saves
identity, branding, languages, schedules, publishing defaults, invoice details,
and any invoice-numbering edits together. Saving does not repeat first-run setup.
Required names and languages cannot be cleared; a validation error appears beside
the field to correct, and your edits stay in the form. If invoice numbering needs
correction, none of the edited settings are saved until it is fixed. Workspace
logo uploads and removal apply immediately and show their own progress.

Timezone fields in setup, Profile, Workspace, and Standups share a searchable list. Any valid IANA timezone is accepted; existing aliases remain unchanged. Invalid zones are rejected before saving.

On Sastra Cloud, **AI usage** and team assistant limits use credits. Team settings shows active people plus pending invitations before you invite someone. Use **Manage account** when available to change your plan. AI and email setup issues on hosted workspaces go to Sastra Cloud support.

Self-hosted administrators see provider-dollar reporting and can configure an AI provider key in **Settings → AI**. Email server setup instructions remain in **Settings → Email** for self-hosted teams.

## On wide screens

Settings pages use the width of your screen. Forms stay at a readable width, and
independent sections sit side by side when there is room, for example the two
halves of **Security** or **Notifications**. Tables such as role capacity and the
AI usage report use the full width. The **Settings** home lists its groups in two
or three columns.
