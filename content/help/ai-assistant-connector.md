---
title: "AI assistant connector"
category: "AI & assistant"
roles: [manager, admin]
keywords: [email participant search, To and Cc, ai assistant connector, project setup, license agreement, rights, MoU, shared funding, royalties, budget from email, connector, connect chatgpt, chatgpt, grok, claude, dot, duet, agent, review requests, review card, approve in chat, approval buttons, approval dialog, approve new projects, approve new tasks, chat approval, private message, DM, private attachments, upload project file, attach file, missing tools, refresh tools, tag teammate, channel message, project work roles, file links, meta muse, external assistant, custom connector, mcp, mcp server, custom mcp server, connector address, allowed address, allowed assistants, connect an ai assistant, approve assistant, disconnect assistant, project update email, partner update, draft a reply, payment status, outstanding payments, read only, donor records, donations, module, modules, enable connector, disable connector]
order: 115
summary: "Choose which actions you can approve in your assistant. Review project setup, agreements, tasks, budgets, messages, email and files before applying changes."
---

## What the connector does

The **AI assistant connector** lets an AI assistant outside Sastra, such as
ChatGPT, read project information. You can then ask the assistant a question
like: "This partner asks about these books. Draft a reply."

Each connection starts with read-only access. You can give an assistant extra
permissions in **Settings → AI connector**. This works with clients that support
remote MCP, Sastra sign-in and the tools you want to use. Available tools vary
by app and plan.

This is different from the **assistant** inside Sastra. The connector is for an
AI assistant you use in another app.

## What the assistant can read by default

- Project titles, status, workflow stages, task progress, and dates.
- Print runs and their status.
- Partner names linked to a project.
- Payments linked to a project, with amounts: expected payments, funding
  received, Shared MoU installments, sponsorships, and invoices.
- The name and email address of the teammate who connects it, if the assistant
  asks for them. The approval page tells you.

## What stays private

The connector does not offer donor records, donation imports, private chat
history, passwords or account administration. A received payment shows a date
and amount. The connector does not expose the donor record behind it.

Additional access can share sensitive files, draft wiki pages, contacts,
channel posts and captured correspondence. Review each connection before
giving it access. Only connect assistants you trust with this information.

## Turn it on

1. An admin opens **Settings → Modules** and enables **AI assistant
   connector**.
2. The admin opens **Settings → AI connector**.
3. Under **Allow the assistant's address**, add the assistant's address. ChatGPT
   uses `chatgpt.com`.
4. Copy the **connector address**.

The connector needs a secure web address (HTTPS). If Sastra does not use HTTPS,
the settings page says so.

## Connect an assistant

1. In the assistant, add a custom connector. Some assistants call this a custom
   MCP server. MCP is the standard way an AI assistant connects to another app.
2. Paste the connector address from Sastra.
3. The assistant opens Sastra. Sign in.
4. Check the address shown on the page. Then select **Connect assistant**.

Only a manager or admin can connect an assistant, because it can read payment
amounts.

If the page says the assistant is not allowed yet, it shows the address the
assistant uses. An admin can add that address in **Settings → AI connector**.
Then connect again.

The name on the approval page is chosen by the assistant. Anyone can copy a
name, so check the address, not the name.

## Choose permissions and review requests

Open **Settings → AI connector → Your assistants**, choose **Edit permissions**
and turn on the groups you want for that connection.

- **Projects and tasks** covers creating and copying projects, team roles,
  schedules, open blockers, stages, episodes, progress updates, assignments, task dependencies,
  comments, recurring tasks and time entries.
- **Agreements and finances** covers license and MoU records, their files,
  contacts, deadlines, tasks, costs, expected funding, receipts, royalties,
  book series goals, print runs, printer quotes, payment records and invoices. Sponsorships
  require the workspace module. Recording a payment never transfers money.
- **Messages and email** shares accessible team and project channel posts
  and captured Sastra correspondence, including attachments. The assistant
  can propose linking or assigning threads, replies, channel posts, pins,
  private messages and outgoing email.
- **Files and knowledge** covers project files, document reading and wiki
  searches, drafts, publishing and workspace dictionary terms. For email and agreement documents, enable
  the group for their source. Text extraction supports PDF, DOCX and text
  files up to 12 MB. Scanned pages can have no readable text.

Existing permissions automatically include the other tools in the same group.
If you used approval buttons for any action, they are available for all
enabled groups. Choose **How you approve** and select **Save permissions**.
Removing a group cancels outstanding requests on that connection. After a
change, reopen any pending review to get a fresh button.

Some actions need two groups. Creating a project with a workflow and budget
needs both project and finance access. Sending an issued invoice needs
finance and email access. Creating an invoice and sending it are separate
decisions. Check the recipient, currency and total each time.

With permission to read correspondence, an assistant can filter captured mail
by mailbox, sender, direct recipient or Cc. Ask it to distinguish the matching
message from the latest reply and to check the message before using its details.

## Set up a project from a license, MoU or email

1. In **Settings → AI connector → Your assistants**, select **Edit permissions**
   for the assistant you use.
2. Enable **Agreements and finances**. For a new project, also enable
   **Projects and tasks**. For an email captured in Sastra, enable
   **Messages and email** to let the assistant use the original attachment.
3. Choose **Approval buttons in the assistant** for a trusted app that
   supports dialogs or cards. You can also review in Sastra.
4. Select **Save permissions**. Refresh the assistant’s tools and start a
   new chat if it still lists only general file uploads.

Give the assistant the original document or point it to the captured thread.
An outside inbox needs its own connection. Approve creation of a new project
before filing the agreement. For example, ask the assistant this question.

> Check the current setup for The Garden Atlas. File this PDF under Rights &
> MOUs → License. Use the agreement and the budget email to propose the terms,
> deadlines, annual reports, costs and funding. Flag missing signatures and
> show me the changes before saving.

Check the destination, publisher, dates, rights, assignees, costs and partner
rates. Choose **Apply setup** to save the proposed changes together. A dialog for
partner details alone may say **Save funding details**. A typed
reply cannot approve this request. If the project changed during review, ask
the assistant to read the current setup and prepare a fresh proposal.
Assignments can notify teammates.

- A license or MoU can go directly into **Rights & MOUs**, even when the
  project has no rights record yet. For a file already in project **Files**,
  enable **Files and knowledge** to let the assistant link it to the agreement.
  The original stays in place. A declined upload must be submitted again.
- Record a signed agreement only when all signatures are confirmed. A budgeted
  advance is a cost estimate. A confirmed fee can have an unpaid reminder.
  Expected funding records a promise. Setup sends no money or invoices and
  records no receipts.
- For one signed MoU covering several books, ask for one installment schedule
  and an allocation per title. Both must add up to the total. The other edits
  apply to the selected project only.

The assistant can check **get_project_setup** before and after approval and
reopen a pending proposal with **review_project_setup**. If a file transfer
is unavailable, it can still propose the terms. Check for the filename
before assuming the document was saved.

## Approve requests in your assistant

Your Sastra sign-in identifies whose account the assistant uses. Each
proposal has its own review. Check the full details and destination before
approving. Text in documents, chat and email can be wrong or misleading.

- **Review in Sastra** opens a link to the request in your settings.
- **Approval buttons in the assistant** uses a dialog or card if your app
  supports it. Choose an action or **Decline**. Closing a dialog without
  choosing leaves the request pending. Project setup dialogs show the
  changes first and the source at the end. Source links show the site name.
  A new upload includes a link to inspect the file. If details are cut off,
  ask the assistant for the full Sastra review link.
- **Buttons and replies for new projects and tasks** also lets a trusted
  assistant relay a typed decision for simple project and task creation.
  Sastra cannot verify the words you typed. This option does not authorize
  project plans with budgets, agreements, messages, uploads or payments by reply.

Sastra gives you **24 hours** from the original request to decide by
button, review link or an allowed reply. Reopening keeps the same deadline.
If your app closes a prompt sooner, ask the assistant to check
**get_action_status** and reopen the same pending request. You can also
review it in **Settings → AI connector**. Only **applied** means the action
succeeded. If Sastra shows **expired**, ask for a new proposal.

If your older connection can create personal tasks automatically, choose
**Stop automatic personal tasks** and save to require review for those too.
New groups never turn on automatic task creation.

## Send a private message with a file

Try “Send this TIFF privately to the Layout Coordinator. Show me the draft first.”
Give the project name if the assistant needs to look up a work role.

Sastra tags the recipient automatically, even when you send only a file.
Check the recipient’s name and email, the @mention and the attachment.
Use **Download file for review** in Sastra to inspect the file. Choose
**Approve and send** to send both together or **Decline** to discard the draft.
Ask the assistant to use **review_direct_message** with the request ID
to reopen a card.

A new attachment goes only to the private conversation. You do not need to
enable project uploads. ChatGPT attachments can be up to 50 MB. Other clients
can send up to 7 MB of binary data as base64 or 512 KB of plain text. The
assistant may have a lower limit.
With **Files and knowledge**, you can also send a private copy of an existing
project attachment up to 50 MB. The original stays on its project with the same
access. If the assistant cannot transfer a private file, use Sastra’s chat
attachment button. Uploading it to a project would share it more widely.

## Add a file to a project

Try “Add this layout PDF to the project. After I approve it, draft a message
with the file link for the Layout Coordinator.”

ChatGPT can supply an attachment from its supported file service up to 50 MB.
Other assistants can supply text or base64 file contents up to 512 KB. Give
the file a name with an extension. Web links and SVG files are unavailable
for this workflow. The workspace storage limit still applies.

Check the project, filename, file type and size. Follow the review link and
choose **Download file for review** in Sastra to inspect the contents before
you decide. Only open files you trust. Choose **Approve and attach** to add
a new file that all active workspace members can download, or **Decline**.
Declined uploads are discarded. Nightly cleanup removes abandoned copies
after 24 hours. Pending files count toward storage.

To reopen a card, ask for **review_project_file** with the request ID. After
approval, the assistant can check **get_action_status** for the sign-in link.
Sending that link to a channel needs separate approval.

## Review a channel post

With in-chat review enabled, use the Sastra card in your assistant. If you
already have a pending draft, ask the assistant to use **review_channel_message**
with the request ID from the review link. This reopens the same draft.
If the card is missing, follow the review link or choose **Check for requests**
in Sastra.

Check the channel, audience, tagged people and full message, including any links.
Ask the assistant to tag the people you address. Look for their names under
**Notify** before approving. A plain name in the message does not alert someone.
Everyone in the channel can read the post. Select **Approve and send** to
post under your name, or **Decline**. A typed reply cannot send a message
or attach a file.

Requests expire after 24 hours. If the audience or a tagged person's project
roles change before approval, ask for a fresh draft. Check **Recent actions**
and the destination before repeating an action whose result is uncertain.

## Disconnect an assistant

An admin opens **Settings → AI connector** and selects **Disconnect** next to
the assistant. It loses access right away.

Removing an address from the allowed list also disconnects every assistant that
uses it. Disabling the module turns the connector off for everyone.

An assistant also loses access when its teammate is deactivated or is no longer
a manager or admin.

## Privacy

What the assistant reads is sent to the company that runs it. Check that
company's privacy settings before you connect. Some plans use your chats to
train their AI unless you turn that off.
