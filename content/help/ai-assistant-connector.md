---
title: "AI assistant connector"
category: "AI & assistant"
roles: [manager, admin]
keywords: [ai assistant connector, connector, connect chatgpt, chatgpt, grok, meta muse, external assistant, custom connector, mcp, mcp server, custom mcp server, connector address, allowed address, allowed assistants, connect an ai assistant, approve assistant, disconnect assistant, project update email, partner update, draft a reply, payment status, outstanding payments, read only, donor records, donations, module, modules, enable connector, disable connector]
order: 115
summary: "Let an AI assistant such as ChatGPT read project status and project payments, so it can help draft replies to partners. It cannot change anything."
---

## What the connector does

The **AI assistant connector** lets an AI assistant outside Sastra, such as
ChatGPT, read project information. You can then ask the assistant a question
like: "This partner asks about these books. Draft a reply."

The assistant only reads. It cannot change anything in Sastra.

This is different from the **assistant** inside Sastra. The connector is for an
AI assistant you use in another app.

## What the assistant can read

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
- Email, chat, files, tasks, the wiki, and internal notes.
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
