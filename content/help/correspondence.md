---
title: "Correspondence (email intake)"
category: "Communication"
roles: [manager, admin]
keywords: [email task source, To and Cc, sent to me, sender, copied, email search, replies owed, reply owed, reply due, who owes the reply, unanswered question, outside question, they asked us, waiting on us, left for you, handed to me, I'll let you respond, choose who replies, mark reply done, not a question for us, printer email in replies owed, printer questions, copied on email, cc only, asked of someone else, not for our team, reply with no owner, proposal reply, partner replied to proposal, ask the assistant, finish email review, review complete, dismiss quote suggestion, dismiss funding review, clear badge, correspondence badge, needs review, shared reviews, unassigned follow ups, correspondence address, in.sastra.cloud, sastra cloud address, copy address, forward address, cc address, connect gmail, app password, shared mailbox, connect mailbox, disconnect mailbox, 2-step verification, google workspace, search, semantic search, Khmer, email evidence, pagination, next page, filters, subject, correspondence, email, inbox, gmail, webhook, resend, receiving email, original email file, thread, email history, newest email first, quoted history, forwarded history, recent correspondence, project email, project filter, expand message, reprocess message, reprocess thread, review as document, missed attachment, manual rights review, uncertain classification, project status suggestion, email project update, post project update, publisher, rights, partner, printer, reply, triage, mailbox, waiting, external follow up, follow-up reminder, snooze, draft follow-up, multiple projects, review projects, link projects, many projects from one email, multi-project mou, shared agreement pdf, attach mou to several projects, video series, original video, translated video, production mode, grant reminder, funder deadline, grant report due date, reminder from email, grant obligation, final report due, recurring report, duplicate project, funder already funds, existing grant, link to existing grant, not a new project, dismiss reason, intake learning, learns from dismissals, negative rules, stop re-suggesting, approve lesson, forwarded email task, proof review task, reply to printer, meeting task, secretary, assistant, signed license, payment receipt, license fee, print proof, proof attachment, restore proof, reprocess proof, shared mou funding, invoice owner, delivery evidence, signing invoice, final invoice]
order: 100
summary: "The correspondence address (name@in.sastra.cloud on Sastra Cloud, or a connected Gmail mailbox), how email arrives, and how to finish shared email reviews and clear the badge, search by meaning or exact reference, triage, and reply to project email."
---

**Correspondence** captures email from a shared mailbox so publisher, printer, and
finance conversations live next to the projects they belong to. It's sensitive
operational data, so it's **manager-only** — members don't see it.

Files attached only to correspondence also require manager access, including
when opened from a saved download link. If a manager shares the same file on a
project or another accessible workspace surface, teammates can open that shared
file without gaining access to the email conversation.

Triage status, project links, and assignees update immediately and roll back if
saving fails. Reprocessing and sending replies show progress; replies require a
final recipient confirmation and only show **sent** after the mailbox accepts
them.

## Finish an email review

Open **Needs review**, then open a thread. **Finish email review** lists every
shared review keeping that thread in the badge. Each thread counts once, even
when it has several suggestions. Work through every listed item:

- **Project suggestions:** create or link the projects, or dismiss the suggestions.
- **Project updates:** post the suggested update or dismiss it.
- **Rights documents:** approve the document or dismiss the suggestion.
- **Printer quotes:** use **Review in Print** to open the exact price. Accept the
  price you will use, or choose **Dismiss suggestion** for an unused or outdated
  price. Dismissing rejects only that suggestion; accepted quotes and payments
  stay unchanged. Unreviewed prices remain visible in Print after another price
  is accepted. Rejected prices remain in Print under the other quotes toggle.
- **Funding documents:** open **Review MoU funding** to approve the funding, or
  choose **Dismiss review** when it is not needed. Dismissing keeps the source
  file and does not change approved funding.
- **Unassigned follow-up:** choose an owner in the thread controls, snooze it, or
  resolve it. Assigned follow-ups move to their owner's **My Work**.
- **Reply with no owner:** in **Replies owed**, use **Choose who replies**, or
  mark the reply done. Replies with an owner move to that person's **My Work**.

When the last shared item is resolved, the section shows **Review complete**.
The thread leaves **Needs review** and its badge count drops automatically.
Choose **Back to Needs review** to continue. Dismissals update immediately and
restore the item if saving fails.

The thread's **Open**, **Waiting**, or **Done** status is separate from its
reviews. Choosing **Done** does not dismiss pending suggestions or approve
financial records. Personal task suggestions and owned follow-ups stay in
**My Work**. New review items can bring a thread back into **Needs review**.

For a PDF or image attachment that automatic screening missed, choose a
workflow beside the attachment and select **Review as document**. A project
document opens the regular import review; a signed rights agreement or license
fee receipt opens a manual rights review after the thread is linked to a
project. A print quote opens a suggested quote when the linked project has one
print run; otherwise choose the intended run on its Print page. Uncertain rights
classifications stay available for manual selection. These actions do not
approve rights, record a payment, or accept a quote on their own.

## Needs review and the menu badge

**Needs review** shows shared email work: pending project suggestions and updates,
rights and funding documents ready to review or needing a retry, suggested printer
quotes, and unassigned follow-ups that are due. Each email thread counts once,
even when several reviews are waiting inside it. The menu badge opens this filter.
The list names the reviews waiting in each thread.

This is a shared manager queue, not an unread-email count. Reading a thread or
clearing the bell does not resolve its pending reviews. Accept, dismiss, or finish
the source review to clear it. Assign an unowned follow-up to a manager using the thread's assignee control.
It then belongs to that manager's personal work.

Email work owned by you stays in **My Work**: your personal email task suggestions
and your due external follow-ups. Accepted tasks also stay with their assignee.
Routine captured email and other mailbox noise do not increase either badge.

## How email arrives

Every workspace has one **correspondence address**, shown in **Settings ▸ Email**
with a **Copy** button. CC or forward partner and printer email to it. Sastra
also sends quote requests, invoices, and replies from it.

On **Sastra Cloud**, the address is ready when the workspace starts. It is your
workspace's name at in.sastra.cloud, for example example-workspace@in.sastra.cloud. There is
nothing to set up. New email usually shows in Correspondence within a minute or
two. If the workspace is paused, email to the address is kept and arrives when
the workspace starts again. If your team prefers, an admin can connect your own
Gmail mailbox instead (see below). Then that mailbox becomes the correspondence
address, and email to the in.sastra.cloud address still arrives.

On a self-hosted server, connect a shared **Gmail** mailbox, which Sastra checks
automatically. Or the server administrator connects an email provider that
delivers each message to Sastra as it arrives (a **webhook**). **Settings ▸
Email** shows which one is in use under **Receiving email through**. Either way, Gmail's conversation ID is used when
available, with standard email reply headers as a fallback, so replies from the
same conversation stay in one **thread**. Sastra keeps the original email file
so attachments can be restored later without contacting the mailbox again. Threads are filtered into
**Project-related**, **Other**, and **All**,
and auto-linked to a project and rights holder or printer where possible. Threads
that couldn't be linked are flagged.

### Connect the shared mailbox

An admin connects the **shared mailbox** in **Settings ▸ Email**. On Sastra
Cloud this is optional: choose **Connect a shared mailbox** under **Use a shared
mailbox instead**. It must be a Gmail or Google Workspace mailbox. Use a mailbox just for Sastra, such as
publishing@example.org, because Sastra reads every new email in its inbox.

1. Sign in to that Google account and turn on **2-Step Verification**.
2. Create an **app password** named Sastra at myaccount.google.com/apppasswords.
   It is 16 letters.
3. In **Settings ▸ Email**, enter the email address and the app password, then
   choose **Test and connect**.

Sastra signs in to Gmail first and saves the mailbox only if that works. It
reads email that arrives from then on; older email stays in Gmail. It checks
the inbox every few minutes during work hours and every hour at other times.
To stop, choose **Disconnect**. Email already in Correspondence stays. On Sastra
Cloud, Sastra then sends from the in.sastra.cloud address again. If
Gmail stops accepting the app password, for example after a password change,
connect the mailbox again with a new app password. On a self-hosted server the
administrator can also set the mailbox in the server settings; then the form
shows it as connected by the server.

Managers can also choose **View all** from a project's **Recent
correspondence** section. This opens Correspondence filtered to that project;
choose **Clear project filter** to return to all project-related email.

## Automatic email review and costs

Gmail capture uses a saved inbox position and downloads up to 50 new messages
per check. An empty inbox check uses no AI for new mail. A duplicate Message-ID
doesn't start another review. Scheduled checks for earlier work can still run.

Sastra skips simple replies such as “Thank you!” when looking for new work.
“Thanks, please send the agreement” still goes through review. A clearly
automated delivery failure or login code can also skip project discovery.
A forwarded message or an attachment still gets its usual checks. Skipping
automatic review leaves the email in Correspondence. Managers can choose
**Reprocess this email** to request another review, which can use AI.

**Settings ▸ Costs** shows spending by task and operation. The workspace
OpenRouter budget includes automatic task suggestions from forwarded mail.
When that budget runs out, capture continues. Checks for replies owed can
resume while the messages are still within the 45-day review window.
Other suggestions missed during a pause may need manual reprocessing.

## Find an email and create a task

Managers can ask the Assistant to search captured mail by sender, recipient,
project, date range or mailbox. Dates use UTC. Try “Which proof requests went directly to me?” or “Show
messages where I was copied.” These checks use the addresses on each message.
The in-app Assistant reads up to five search results or thread messages at
a time. It can look up an older message directly or read further back.
A thread may include later replies from other people. An owner or a shared
mailbox address alone cannot show who received a personal request.

Use an exact reference number if you have one. You can also search for
separate words or ask a question in English or Khmer. The Assistant can look
for messages with a similar meaning when a text search falls short. For
example, ask “Which printer requested a deposit?” and name the project.

Sastra indexes new text separately from older replies in the background.
A match can come from a quote, a forwarded message or a similar topic.
Check who wrote the request. The person forwarding it may have added a
different request above it.

Search by meaning uses OpenRouter and counts toward the workspace AI budget.
It covers recent messages on active projects and email linked to open tasks.
Text search remains available while indexing catches up or AI is paused.

Open the matching message and check the latest reply. Ask the Assistant to
make a task from the message. Review its source, project, assignee, title and
notes before approval. Managers can open **View source email** on the task.
A task does not send a reply or close the thread.

Gmail capture checks new inbox mail. Mail that only exists in another folder,
a personal inbox or older history may be absent. A missing search result cannot
confirm that an email was never sent.

## Triaging a thread

Open a thread to read the message history. The newest message appears first and
is expanded; older messages follow beneath it and can be opened individually.
Repeated text copied from an earlier reply
is kept under **Show quoted history**, while a newly submitted forwarded chain is
kept under **Show forwarded history**. Attachments stay with the actual message
that carried them. Managers can set the thread's **status** (open / waiting /
done), link it to one or more **projects** and an **assignee**, and — when
sending is set up — **reply inline** from the correspondence address.

When an active teammate forwards a message with the capture address in **To**,
Sastra checks their note and the first original message for a specific next step.
For a request inferred from the original, the teammate needs to be a direct
recipient or the sender making a commitment. Being copied or sharing a mailbox
doesn't assign responsibility. Sastra skips unclear forwards and older quoted
replies. Only a manager or admin can name another teammate in the forwarding
note to delegate a task. An explicit “create a task” or “remind me” note may
create a self-owned task, while an inferred action always appears
as an editable review card on the thread and in that teammate's **My Work**.
Managers can adjust its project and assignee. Useful booking or document links
are preserved exactly, and no due date is invented when the email has none.

## Replies owed

When someone outside the team asks the team a question or asks for something,
Sastra lists it under **Replies owed** on the thread. For example: "What is the
timeline?", "How should I mark my gift?", or "Please send me the PDF". Each
reply owed shows:

- what to do next, written as a short instruction;
- the sender's exact words and the date they asked;
- who replies, and whether a teammate left it for them.

Sastra reads only new email in conversations the team is part of: email linked
to a project, email sent to a teammate, or a thread where a teammate already
wrote. It reads only the newest text, not the quoted history. It skips machine
mail and email from your own organization's domains (**Settings ▸ Workspace ▸
Internal domains**). It only lists a question when it can quote it word for
word from the email.

**Printer email.** Email from a printer contact (saved under **Print defaults
and printer contacts** on a project's **Print** tab) is not listed here.
The Print tab tracks quotes, invoices, deposits, payments, and proofs, so the
same work does not show twice. A contact matches by its email address, or by
its domain when the contact has one. A teammate's reply to a printer does not
create a reply owed either. Replies owed from a printer that are still open
close by themselves and show **Closed · Printer email, tracked in Print**.

**Asks for someone else.** Sastra lists only asks meant for your team. It knows
who is on the team from teammates' names and email addresses and from your
internal domains. When people outside the team write to each other, only copy
you, and never name a teammate or your organization, Sastra skips the email.
For other email, it checks whom the sender greets and whom each ask is for. In
"Hi Sam, please ask the publisher for written permission", the ask is for Sam,
so Sastra does not list it. Replies owed listed before this check are checked
once. Any meant for someone else close by themselves and show **Closed · Asked
of someone outside the team**. If Sastra still lists one by mistake, use
**More ▸ Not a question for us**.

**Who replies.** Sastra chooses, in this order: the teammate the sender
addressed (for example "Hello Jonah"), the thread's assignee, the teammate who
sent the email being answered, and then the thread owner. Only managers and
admins can own a reply, because correspondence is manager-only. When nobody
fits, the reply shows in **Needs review** as **Reply with no owner**.

**When a teammate replies.** Sastra checks the reply against every open reply
owed on the thread, and against the same person's open questions on other
threads. Answered questions close by themselves and move to **Answered and
closed**. If the reply gives a question to another teammate, for example "I'll
let @Jonah respond about the donation", the question moves to that teammate,
shows **Ines left this for you**, and Jonah gets a notification right away.
Saying that someone else will answer does not count as an answer.

**Waiting.** While the team still owes a reply on a thread, the thread stays
**Open** and Sastra does not start an external follow-up for it. When every
question is answered and the reply asks the other person nothing, there is
nothing to wait for, so the thread is marked **Done**.

**Reminders.** Each reply owed has one reminder for its owner after the
workspace's reply reminder interval (**Settings ▸ Workspace**, 2 business days
by default). If the sender asks the same thing again, the reply is due again
and gets one more reminder. If the sender says it can wait ("when you are
able"), the reply shows **Can wait** and gets no reminder. Replies owed also
appear in the owner's **My Work** and in the assistant's **morning summary**.

**What you can do.** On each reply owed:

- **Reply** jumps to the reply box on the thread. Sending your answer from
  Sastra closes the reply owed by itself.
- **Ask the assistant** opens the assistant with the question filled in, so it
  can help you draft the answer. It asks you for facts it does not have, and it
  never sends without your approval.
- **Snooze** hides the reminder for 1, 3, or 5 business days.
- **Mark done** closes it when you answered another way, such as by phone.
- **More ▸ Choose who replies** gives it to another manager; the reminder starts
  again for them.
- **More ▸ Not a question for us** closes an item Sastra should not have listed.

These changes show at once and come back if saving fails.

**Replies to a funding proposal.** When the partner replies on the email of a
proposal you sent from Sastra, Sastra also suggests a project update, for
example "Mara replied to the funding proposal: she chose 1,500 copies and asked
about the delivery date." It appears under **Project updates** for review. The
person who sent the proposal gets a notification. Nothing is posted until a
manager chooses **Post update**.

When this feature was added, Sastra also read email from the 45 days before.
Email that is more than a day and a half old when Sastra reads it sends no
notifications; its replies owed appear in **My Work** and in the morning summary.
Mark done any reply that was already answered another way.

## Waiting on an external response

When a project-linked message is sent to someone outside the organization,
Sastra changes the thread to **Waiting** and records a concise external
follow-up on every linked project's overview. If the team still owes that
person a reply on the thread, the thread stays **Open** instead (see **Replies
owed**). The summary uses only the newest
message above quoted history. If AI cannot summarize it, the email subject is
used instead. Internal forwards into the capture mailbox do not create a wait.

The responsible manager is the thread assignee, the manager who sent the latest
message, or the existing thread owner, in that order. If no reply arrives by the
workspace's follow-up interval, the owner sees the item in **My Work** and gets
one in-app/push reminder. Another outbound follow-up resets the timer; an inbound
reply reopens the thread and resolves the wait automatically.

Managers can **Draft follow-up** into the existing reply box, **Snooze** for one,
three, or five business days, or **Resolve** the wait. Drafting never sends;
recipient confirmation is still required. **Share as project update** opens an
editable summary that must be posted explicitly. These waits do not change the
project lifecycle, create tasks, or count as blockers.

Use **Save draft** in the reply box to keep unfinished wording on the thread.
The saved reply returns after a refresh or later sign-in and is personal to the
teammate who saved it. **Discard draft** clears it after confirmation. A
successful reply removes the saved draft automatically; a failed send keeps it.

New replies prefill the workspace default CC list, which remains editable before
sending. The reply card shows **Sending…** immediately and keeps a **Sent**
confirmation after the mail server succeeds; a failed send preserves the reply
text and CC list.

A thread can be linked to **several projects** — one email often concerns more
than one. The **Projects** field lists each linked project as a chip. Use **Link
a project** to search and attach an existing project, remove a chip to unlink,
or choose **Create new project** to make one and link it (its title is prefilled
from the email subject and the type defaults to **Article**).

When AI reads an unlinked email as starting new work, it can propose **several**
new projects from a single email — a funding email covering two booklets becomes
two suggestions. Managers and admins get one notification per email; opening it,
or the **Review projects** banner on the thread, opens a dedicated **review
screen** listing every detected project with an editable title, inferred type
(Book, Article, Podcast, Video series, or Other), and goal / description. Video
series also show an editable **Original** or **Translation** mode. Check the ones to
create, edit anything that needs correcting, then **Create projects** — each is
created and linked to the thread at once. Remove a single suggestion with its
✕, or **Dismiss all** when the email should not become a project. Suggestions
are review-only — nothing is created automatically — and opening the
notification no longer hides them; they stay on the review screen until you
create or dismiss them.

When you dismiss suggestions, you can add a short note on **why** it isn't a new
project (for example, "belongs to an existing grant"). The intake AI **learns**
from these dismissals: a review pass distills repeated dismissals into negative
rules so it stops re-suggesting the same kind of thing. This is human-gated —
nothing is applied automatically. An admin approves each rule under **Settings ▸
AI ▸ Email intake learning** before it takes effect, and can retire a rule later.

If the email is from a **funder who already funds existing projects** (a known
grant), the review screen warns you at the top — a grant-award or update email
usually concerns that grant's existing work, not new projects. Use **Link the
email to N projects** to attach the thread to those projects (and dismiss the
duplicate suggestions) in one click, rather than creating a fifth project. You
can still create a project anyway if it is genuinely new.

The same review can identify a likely **rights holder / publisher**, **funding
partner**, or **printer** from the sender and email content. Known contacts are
matched to the existing directory automatically when their email or domain is
unambiguous. Funding-partner suggestions show the organization and person
separately, labeling each as **Existing** or **New**, and explain exactly what
approval will do. Approving can link an existing partner and existing contact,
add a new contact to an existing partner and link both, or create a new partner
with its first contact and link it. If the automatic match is wrong or misses a
partner whose saved name is different, choose the correct organization from the
**Use existing partner** selector before approving. The saved contact email and
normalized organization name are rechecked when the card opens and again on
approval, so an older pending suggestion reflects the current directory.
Dismissing a suggestion makes no directory changes.

## Grant reminders and reporting obligations

When a funder's email says, "Upload the seed library inventory and two photos
by October 19, 2034," AI proposes a **grant reminder** on the thread. A specific
deadline becomes a one-off **dated task**. A repeating reporting requirement
becomes a recurring **grant obligation** on the project's Rights & MOUs tab.
Grant reminders require a known or high-confidence funding-partner context. A
printer or other vendor promising to send a proof, file, quote, or delivery does
not qualify, and a one-off reminder is not proposed unless the email gives an
explicit valid calendar date.

The reminder is aimed at **the grant's projects**: the projects already linked to
the thread, or — for a funding partner — the projects funded by that partner
(matched from the saved partner/contact relationship, with a name fallback for
older records). On the thread, the review card lists each detected
deliverable, an **editable due date**, and a **checkbox per project** (all checked
by default). This is review-first: nothing is created until a manager clicks
**Approve**, which adds the task or recurring obligation to each selected project
and assigns it to that project's owner. Use **Dismiss** to discard it with no
changes. Reprocessing a thread re-checks for grant reminders too.

Saved funding-partner and contact links are used before AI to identify the
project. When one contact funds several existing projects, AI may select only
from that verified set and only with high-confidence evidence copied from the
current message; otherwise the thread stays available for manual linking.

For normal replies, correspondence AI reads the new text above quoted history;
it does not repeatedly send the copied conversation underneath every reply. A
deliberate forward is different: the forwarded chain may be new to Sastra, so AI
reads the complete forwarded message on its first review. Correspondence AI also
reads the organization name, aliases, and internal domains
from **Settings ▸ Team**, plus the names and email addresses of active workspace
users. Those identities are treated as internal, including when a teammate
forwards an external message, and are never suggested as external
counterparties. Managers can update the shared identity settings when the
organization adds another operating name or email domain.

Use **Reprocess thread** for correspondence captured before these checks existed
or when forwarded context was initially missed. Use **Reprocess this email** on
an expanded message to rerun only that message without rescanning its siblings.
Afterward, the message keeps a short result beneath the button and the toast says
where anything new was placed. Project, counterparty, grant, task, and rights
document suggestions appear in the thread's review area above the messages;
print quote or invoice suggestions (including suggestions read from attached
PDFs) and restored proofs appear on the linked project's
**Print** tab. A print correspondence match by itself does not create a review
item, and the result says so explicitly.

If a printer listed a price that is missing from **Finish email review**, use
**Reprocess this email** on the message with the prices. Even after a successful
extraction, Sastra checks the text for missing copy counts and restores their
prices as suggestions. It keeps prices from other threads separate and leaves
reviewed or dismissed options alone.

If you linked a printer email to the wrong project, correct the link and
choose **Reprocess this email** on the message with the prices. When only the
project you selected remains linked, Sastra moves pending printer quotes from
that message to its **Print** tab. The result says how many moved. Reviewed
prices, invoices, and quotes with payments or files stay on the original
project. If the thread needs to stay linked to several projects, review the
prices in **Print** instead.

Reprocessing reruns project, publisher/rights, funding-partner, printer, and
quote matching, then reruns the AI project and counterparty review for the
selected scope. Quoted copies inside ordinary replies are removed first;
deliberate forwarded histories remain available because they may be the only
captured copy. On a whole-thread reprocess, only still-pending suggestions are
replaced after a successful fresh review; reprocessing one email preserves
pending suggestions from its siblings. Projects you already created and
suggestions you dismissed are left alone, so a reprocess never re-suggests or
duplicates them. It also checks older forwarded messages and direct
proof-approval emails for task suggestions.
On print-linked messages, it can also restore an attached PDF proof that an older
capture skipped; the proof then appears as a private download on the project
Print tab. Reprocessing is deliberately review-only: even an explicit old note
cannot create a task without a manager reviewing it.

When a linked printer email contains a proof attachment and asks for approval,
the print run advances to **Proofing** and the thread shows an editable
**Suggested project status update**. The suggestion summarizes that the proof is
ready for review. A manager must choose **Post update** before it appears on the
project overview, or dismiss it with no project update. This never changes the
project lifecycle status automatically. If exactly one active teammate is in
the message's **To** field, Sastra also suggests an undated, medium-priority task
for that teammate to review the proof and reply to the printer. **Cc** recipients
do not imply assignment. The teammate reviews the task from the notification
bell or the top of **My Work**; nothing is added to their task board until they
approve it.

## Signed agreements and license-fee receipts

When a project-linked email has a PDF that looks like a signed MoU, signed
license, or license-fee payment receipt, Sastra checks that one attachment and
adds a review card to the thread. Ordinary email and unrelated attachments do
not trigger document extraction. The suggested agreement step, holder, signed
date, territory, formats, or payment can be corrected before approval.

This workflow is always review-first. A detected agreement does not mark Rights & MOUs
complete, and a receipt does not mark a fee paid, until a manager selects
**Approve rights update** or **Approve payment**. Approval attaches the original
PDF to the rights step or payment, completes the matching open task when there
is one, and refreshes project blockers. Dismiss removes only the suggestion.

When one signed agreement covers several projects, link the email to every
project first. The agreement review shows those projects as checked boxes.
Uncheck any project the agreement does not cover, then select **Approve rights
update** once. Sastra updates the selected Rights records and attaches the same
PDF to each one. The projects must stay linked to the email until approval.
For an older email where one linked project already has the approved agreement,
use **Reprocess thread**. Sastra reuses that reviewed agreement for the other
linked projects and shows the project checklist again.

Known publisher/contact relationships and the project title in the current
message are used to link a thread automatically. When several projects share a
publisher, Sastra only chooses among that verified set and only when the message
uniquely identifies one. If a manager links the project manually, the same
document check runs after linking; reprocessing can also run it for older
captured threads. A payment receipt needs an unpaid license-fee entry on the
project's Rights & MOUs page so the manager can choose which fee it settles. If the
project has no fee record yet, the manager can verify the receipt amount and
currency and create the initial paid fee record during approval.

When a thread is linked, each linked project appears above the email subject as a
direct link to that project's overview, and the thread shows under **every**
linked project's correspondence. Adding or removing links in the Projects field
updates both.

Only project-linked inbound email raises an in-app notification; unlinked mailbox
noise (like provider security alerts) stays in the **Other** filter and doesn't
notify anyone.

Connect the mailbox in **Settings ▸ Email**. Replies, quote requests, and
invoices are sent from the correspondence address, through the Gmail mailbox or
through the workspace's email provider.

### Shared funding review

Project-linked agreement PDFs also use the document importer to detect incoming
funding. **Review MoU funding** opens one review per source document. Map the works
to existing projects, verify allocations and installments, and choose an eligible
invoice owner. Previously approved rights can still receive a missing funding
review when reprocessed. Funding approval does not alter project budgets or rights.
See **Shared MoU funding** for delivery confirmation and reviewed invoice sending.

Search for words in the email subject and linked project titles. Every word
must match, in any order. You can skip dashes and use part of a word. For
example, `workbook field` finds **Field Notes — Workbook**.
To keep the other filters, select **×** in the search field and then **Search email**.

Pages show up to 50 emails. Changing categories keeps your search, project,
and status filters. Use **Clear project filter** to remove only the project,
or **Clear filters** to reset the search and status too.

## On wide screens

On an email thread, the suggestions, follow-ups, and **Thread controls** sit in a
column beside the messages and the reply box on a wide screen. On a narrow screen
they appear first, above the messages. The recipient list and the **Send** button
stay in the reply box.

On **Review new projects**, the source email appears beside the suggestions so
you can check each field against the original text. Nothing is created until you
choose to create it.
