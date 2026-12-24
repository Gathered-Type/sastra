# Terminology glossary (one word per concept)

Authoritative list of the canonical term for each concept in Sastra. Use exactly
these words in UI copy. Do **not** introduce a synonym for a concept already
listed. Pairs with [copy-style-guide.md](./copy-style-guide.md).

If a concept is missing, add it here first, then use it — don't decide ad hoc in
a component.

## Core objects

| Concept | Use this | Don't use | Note |
| --- | --- | --- | --- |
| A book/podcast/video effort being planned | **project** | job, initiative | |
| A unit of work someone does | **task** | work item, to-do, ticket | |
| Personal task references beside the current page | **Pinned tasks** | focus queue, task tray | Pinning does not change the shared Next up order. |
| A group of related tasks in a workflow | **stage** | phase, step | "phase" appears in AI-plan data; UI copy says **stage** |
| A reusable workflow blueprint | **template** | preset, workflow (as a noun for the blueprint) | |
| A person in the workspace | **teammate** / **team member** | user | "user" is fine in code, never in UI copy |
| Workspace permission level | **workspace role** (member / manager / admin) | access level, tier | |
| Member granted management of specific projects | **project manager** | workspace manager (for this assignment) | assigned in a project's Members tab; distinct from a job label |
| Job label on a project (translator, editor…) | **project role** | job role, function | distinct from workspace role |

## People and organizations

| Concept | Use this | Don't use | Note |
| --- | --- | --- | --- |
| Rights holder / source publisher | **publisher** | rights holder (in UI), licensor | |
| Funding sponsor (MoU) | **partner** | sponsor, donor, funder | |
| Company that prints books | **printer** | print shop, vendor | |

## Money and budget

| Concept | Use this | Don't use | Note |
| --- | --- | --- | --- |
| The project's internal cost estimate the org prepares | **quotation** | quote (for this), estimate | established, distinct from a printer quote — keep the two words apart |
| A price a printer sends us | **printer quote** | bid, RFQ response | qualify with "printer" so it never reads as the budget quotation |
| Included AI usage on Sastra Cloud | **credits** (AI credits) | tokens, allowance, AI budget, dollars | hosted workspaces never see a dollar figure for AI; self-hosted installations see real provider dollars |
| How much file storage a Sastra Cloud plan allows | **file space** | storage, disk, quota, capacity | shown in GB; self-hosted installations have no limit |
| A saved copy of the whole database | **backup** | dump, snapshot (for this), export | Not a project snapshot and not file space |
| Where backup copies are stored | **backup storage** | file space, media bucket | A private bucket, separate from uploaded files |
| The address teammates CC or forward to, and that Sastra sends from | **correspondence address** | project email address, Sastra email, in address | on Sastra Cloud it is `<name>@in.sastra.cloud` until an admin connects a shared mailbox |
| The Gmail inbox Sastra reads for Correspondence | **shared mailbox** | capture mailbox, team mailbox, inbox | admins connect it in Settings ▸ Email with an app password |
| The document sent to a partner for funding | **proposal** | pitch, offer | |
| Checking real amounts against the plan | **reconciliation** | true-up, settle | domain term; explain once in a `HelpTip` |
| Money received from a partner | **funding received** | receipt, inflow | |
| What a partner decided about a proposal | **partner's answer** | status, outcome, response | Signs an MoU · Agreed without an MoU · Gives a donation · Declined · Waiting for answer |
| Money a partner promised for a set amount, with or without an MoU | **expected payment** | MoU payment, receivable, scheduled payment | label each one **MoU** or **No MoU**; Shared MoU installments keep "installment" |
| A partner's promise to give without an MoU or invoice | **donation** (answer: "Gives a donation") | gift, pledge | the money arrives through Donations |
| Author/rights payment tied to sales | **royalty** | cut, share | |
| Signed funding agreement with a partner | **MoU** | agreement (when it's specifically the MoU) | spell out once: "MoU (a funding agreement)" |
| Fee the organization keeps from a donation | **organization donation fee** | admin fee, overhead | matches Settings copy |
| Organization donation fee shown on a partner quote | **Administration Fee** | admin fee, overhead | partner-facing line item |
| Saved column layout of one kind of donation CSV | **CSV format** | template, mapping, profile | Donations → Import history → Saved CSV formats |
| Partner support priced by book and sponsored copies | **sponsorship** | book sale | separate from production MoUs |
| Received book sponsorship money held for later use | **sponsorship funds** | budget funding | has its own received, used, and available balance |
| Book projects with one fundraising goal | **book series** | campaign (for the group of books) | Campaign refers to the giving platform’s imported campaign. |
| Money given for a whole book series | **series fund** | sponsorship funds | Assign funds to a book after confirming the donation. |
| Optional workspace feature | **module** | plugin (for workspace features) | admins enable modules in Settings |

## Print

| Concept | Use this | Don't use | Note |
| --- | --- | --- | --- |
| One order to print a quantity of a title | **print run** | printing, press run, batch | |
| Printing more of a title later | **reprint** | re-run, second printing | |
| Asking printers for prices | **request quotes** | send RFQ, solicit bids | RFQ only in `HelpTip` explanation |
| Cost for each copy | **cost per copy** | unit cost, per-unit price | |

## Actions and states

| Concept | Use this | Don't use | Note |
| --- | --- | --- | --- |
| Make a new record | **Add** (inline) / **Create** (top-level) | New, Insert | "Add quote", "Create project" |
| Remove permanently | **Delete** | Remove, Destroy, Trash | confirm first |
| Save without publishing | **Save** | Persist, Store | |
| A teammate has viewed a chat message | **Seen** / **Seen by** | Read receipt (in UI) | Single check means sent; double check means seen. |
| Make visible/active to others | **Publish** / **Send** | Push, Release | |
| Not started / in progress / done | **To do** / **In progress** / **Done** | Open / WIP / Complete | match the task board |

## Guidance features (this initiative)

| Concept | Use this | Note |
| --- | --- | --- |
| The per-user coaching switch | **guidance** ("Show helpful guidance") | Profile setting |
| A step-by-step helper for a big task | **guided setup** / **guided steps** | wizards; always skippable |
| The live list of what is done and what is next | **steps** ("Budget steps", "Printing steps") | Computed from saved records; **Hide steps** / **Show steps** |
| A printer quote amount, in guidance text | **price** | "4 prices are waiting for your review." The record is still a printer quote. |
| A dismissible on-screen tip block | **tip** (coach card) | |

## Destinations

- **Home** (`/dashboard`): next onboarding action, personal queue, manager reviews, recent projects.
- **My Work** (`/tasks`): complete personal task workspace.
- **Team planning**: Overview, Schedule, and Workload, preserving their existing URLs.
- **Project roles**, **Voice dictionary**, **AI usage**: use these full Settings labels.
- **Source page count**, **Add standard budget items**, and **Request printer quotes**: publishing labels.

## Navigation groups

- **Daily work**: Home, My Work, Projects, and Assistant.
- **Team planning**: the manager area with Overview, Schedule, and Workload.
- Project sections appear as direct tabs: **Rights & MOUs**, **Budget**, and **Print**, **Episodes**, or **Videos**.
- **Suggestions to review**: personal email task suggestions awaiting a decision.
- **Other assigned work**: remaining tasks in My Work, including upcoming and undated tasks.
- **Needs review** in Correspondence: shared email reviews, unassigned due follow-ups, and replies owed with no owner, counted by thread.
- **Replies owed** (one **reply owed**): a question or request someone outside the team sent that a teammate still needs to answer. Not "commitment", "open ask", or "pending reply". A **follow-up** is the opposite direction: the team is waiting on the outside person.
- **Left for you**: a teammate gave you a reply owed in their email ("I'll let Jonah answer that"). Not "handed off" or "delegated" in UI copy.
- **Morning summary**: the assistant's message at the start of the work day listing replies owed, follow-ups due, things from chat, and tasks due. Not "check-in" (that word means a standup answer) or "digest" (the weekly digest is a separate notification).
- **From chat**: the morning summary section for unanswered questions and forgotten work found in chat and direct messages. Not "chat insights", "action items", or "commitments".
- **Still open** in a morning summary: the folded list of things the person was already told about. Not "older", "seen", or "backlog".
- **Email assistant preferences**: personal controls and approved rules in Profile.

- **From teammates**: undated tasks intentionally assigned by another teammate, including approved assistant requests.
- **Move to Later** / **Bring back**: personal planning controls for undated teammate tasks.
