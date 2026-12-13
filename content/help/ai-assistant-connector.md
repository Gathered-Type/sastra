---
title: "AI assistant connector"
category: "AI & assistant"
roles: [manager, admin]
keywords: [ai assistant connector, connector, connect chatgpt, chatgpt, grok, claude, dot, duet, agent, review requests, review card, approve in chat, private message, DM, private attachments, upload project file, attach file, missing tools, refresh tools, tag teammate, channel message, project work roles, file links, meta muse, external assistant, custom connector, mcp, mcp server, custom mcp server, connector address, allowed address, allowed assistants, connect an ai assistant, approve assistant, disconnect assistant, project update email, partner update, draft a reply, payment status, outstanding payments, read only, donor records, donations, module, modules, enable connector, disable connector]
order: 115
summary: "Choose what your AI assistant can do. Review private messages, file uploads and channel posts in chat or in Sastra."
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

## What the assistant cannot read

- Donor records and donation imports. Funding received shows an amount and a
  date. It does not show who paid.
- Mailbox contents, chat history, file contents, the wiki and internal notes.
- A book's public release date or reader feedback. Sastra does not record
  these, so the assistant asks you for them.

Always check a draft before you send it. The assistant can make mistakes.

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

Open **Settings → AI connector → Your assistants**. Check the address and
connection date. Choose **Edit permissions** for that assistant, turn on the
options you need and select **Save permissions**. Changes apply on the next call. Enabling uploads or private
messages, or changing where you review requests, keeps pending requests. Other permission changes cancel pending
requests for that connection.

An assistant can list a tool before you allow it. Sastra checks access each
time the assistant uses the tool. If an assistant finds projects but cannot
draft a channel message, ask it to run **find_projects** and check the
connection date and enabled tools in the response. Match the date to the
connection in Sastra. Check that **Channel messages** is on for that connection.

If Sastra reports **propose_channel_message** as enabled but the assistant
cannot find it, refresh the Sastra tool list in the assistant’s app settings.
A workspace admin may need to approve new tools. Start a new conversation
after refreshing.

- **Channel messages** lets the assistant find channels, project teams, work
  roles and people it can tag. You approve each post. This permission excludes
  private messages, standups and notifications to the whole channel.
- **Review channel posts in your assistant** lets the connected app submit
  your decision. Enable it only for a trusted app that supports MCP Apps,
  keeps the controls private from the model and waits for your click.
  Leave it off to require approval in Sastra.
- **Private messages and attachments** lets your assistant find a teammate
  and draft a one-to-one message with an optional file. It cannot read
  conversation history. Each send needs your approval.
- **Review private messages in your assistant** lets a trusted app submit your
  choice from a private message card. Leave it off to review in Sastra.
- **Project file links** shares filenames and sign-in links for project
  attachments. It does not give recipients new access to files.
- **Project file uploads** lets your assistant store a temporary copy of a
  file for your review. The assistant cannot replace existing files.
- **Review uploads in your assistant** lets a trusted app submit your decision
  from an upload card. Leave it off to review files only in Sastra.
- **Tasks** lets the assistant find your assigned tasks, project tasks,
  teammates and project roles. Review new tasks, edits, assignments and status
  changes. **Create personal tasks automatically** is a separate choice. It
  lets the assistant create tasks for you without asking, outside any project.
- **Projects** lets you review new projects and proposed completion dates.
- **Budget lines** lets you review new costs and partner rates.
- **Email** lets you review a message from the correspondence address or
  record a past exchange. Logging an exchange sends nothing.

Try asking, “Find the final layout PDF for this book. Tag the Layout Coordinator
in the project channel and show me the message before sending.”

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
With **Project file links**, you can also send a private copy of an existing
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
with the request ID from the review link. This reopens the same draft. Cards
expire after 15 minutes. If the card is missing or expired, ask to reopen it,
follow the review link or choose **Check for requests** in Sastra.

Check the channel, audience, tagged people and full message, including any links.
Ask the assistant to tag the people you address. Look for their names under
**Notify** before approving. A plain name in the message does not alert someone.
Everyone in the channel can read the post. Select **Approve and send** to
post under your name, or **Decline**. For other changes, select **Approve and
apply** in Sastra. A typed reply does not approve a request.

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
