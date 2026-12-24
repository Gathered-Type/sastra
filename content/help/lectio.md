---
title: "Lectio translation projects"
category: "Publishing"
roles: [member, manager, admin]
keywords: [Lectio, translation, integration, workflow, connect, disconnect, sync, chapters, assignment, translated files, reopen, team, project settings, project mapping, confirm mapping and connect, disabled button, keep only in Lectio, book, article, project defaults, schedule, deadlines, start date, Sastra Cloud, paid, self-hosted, modules, shared sign-in, link account, different emails, match teammates, email suggestions, confirm match, ownership, administrator approval, connection history, create project, Sastra only, Sastra and Lectio, create in both apps]
order: 65
summary: "Choose a saved workflow mapping for a book or article, connect existing projects, link accounts, and manage shared schedules."
---

## Connect your team

The integration requires an active, paid Sastra Cloud workspace or a deployment
explicitly managed and approved by the Sastra operator. Other self-hosted instances
and trial, past-due, suspended, or cancelled Cloud subscriptions cannot connect. Lectio checks eligibility during setup and ongoing integration work. If a check
is unavailable, synchronization waits; your existing translations and Sastra records stay saved.

On self-hosted instances, **Settings → Modules** explains this requirement and
prevents enabling Lectio. **Settings → Lectio** shows the same notice instead of
connection controls. The New project form also omits connection controls while Cloud
eligibility is unavailable. If Lectio was already enabled, you can still turn it off.

Use Sastra 0.5.1 or later. Lectio verifies directly with your Sastra server that
an active administrator started the setup request. An address pasted into a URL
cannot approve a workspace. If verification fails, restart setup from Sastra Settings
and ask its administrator to update Sastra if needed.

A Sastra administrator enables **Lectio** in **Settings → Modules**, then opens
**Settings → Lectio** and selects **Choose team in Lectio**. There is no address or
team name to enter in Sastra. Sign in to Lectio and choose your team by its name;
you do not need to paste its team URL. A Lectio team administrator
checks the displayed Sastra workspace, explicitly selects the team,
and reviews its name, team ID, and owner before approving the connection.
Only teams owned or administered by the signed-in Lectio account appear in the
picker. Other teams are not listed. The Sastra and Lectio email addresses can be
different; signing into each app proves access, and an email match is not required.
Each Lectio team can connect to one Sastra workspace. A Sastra workspace can connect
several Lectio teams. Other teams and projects keep their existing workflows.

The server operator configures the Lectio platform address. If setup is unavailable,
ask your server administrator to configure it; an existing connection's address can
also be reused. This setting does not grant Cloud eligibility or team access.

The module is off by default. Disabling it pauses integration actions and hides the
integration screens; it preserves existing links and history. To make linked tasks
editable independently, disconnect their project before disabling the module.

## Link an existing project

Existing projects start **not connected**, even after their team is linked. No projects
are automatically matched or copied. Choose **Connect to Lectio** in Sastra’s **Project settings** or
**Translation** tab. In Lectio, choose **Connect to Sastra** on the project.
Choose the connected team when there is more than one.

The review dialog checks existing projects first. Compare the title, languages, and
project ID; a suggested match never connects automatically. Choose an existing project,
or explicitly choose **Create a new Lectio project** if none is right. Cancel leaves both
projects unchanged. You need permission to manage the project; checking from Lectio also
requires an admin-confirmed teammate match and management access to the Sastra project.

When you choose an existing project, Sastra suggests stages using your team’s saved
mapping and matching stage names. Check the choices and change any that need adjusting.
Several Lectio steps can share a Sastra stage. Its task finishes when all those steps finish.

If **Confirm mapping and connect** is disabled, read the message beside it.
Choose **Go to step** to reach the first step that needs a choice. Pick a Sastra
stage or **Keep only in Lectio** for each step. At least one step needs a Sastra stage.
For **Next publishing stage**, keep **Manage manually** or choose a stage after
all the stages you matched. Confirm to start syncing.

Choose **Reuse existing project units** when a document already has a Sastra unit.
A single task in each mapped phase is reused with its dates and history; Lectio then
manages its progress and assignment. Ambiguous task matches require review.
Unmatched documents receive new units and tasks. The initial import is quiet: completed historical work does
not send new handoff alerts.

Under **Settings → Lectio**, an administrator can confirm which existing account in
each app belongs to the same person. Matching does not grant project access. A local
assignee must be active and already belong to the Sastra project. Unmatched people
remain visible by name in the translation overview.

Choose **Match teammates**. Sastra suggests a pair when an email appears once
in each app and both accounts are available. If the emails differ, choose the
Sastra teammate beside the Lectio account. You can change a suggestion or
choose **Leave unmatched**.

Check both names and email addresses, then choose **Confirm match** in that row.
Only **Matched** pairs are confirmed. This lets teammates use their existing
permissions to connect projects, edit schedules, assign work and send source files.
Each person can optionally link their accounts in Profile for shared sign-in.

To correct a mistake, choose **Remove match**, then **Confirm removal** in the
same row. Sastra refreshes affected assignments and stops pending requests using
the old match. Accounts, completed work, files, and history stay saved.
Removing a match leaves shared sign-in unchanged.
Only the account owner can unlink shared sign-in in Profile. If a new match conflicts
with an existing sign-in link, check both accounts before proceeding.

## Link sign-in to your existing Lectio account

Your server administrator must first enable shared sign-in for the deployment.
A Sastra administrator can then choose **Enable shared sign-in** in **Settings →
Lectio** for the connected team. Shared sign-in is optional. You can start with
any active session from your usual Sastra login. Open **Settings → Profile → Link
Lectio**, sign in to your existing Lectio account, and review both accounts in
Sastra. The emails can be different. Select **These accounts are mine**, then
**Link these accounts**. Nothing is linked until this final confirmation.

This links two existing accounts. It does not create accounts, add members, or
match people automatically by email. Your normal Sastra login stays available.
Choose **Cancel linking** to leave both accounts unchanged. **Use another Lectio
account** cancels the review and opens Lectio. Sign out there, sign in to the
intended account, then start linking again from Sastra Profile. Reviews expire
after five minutes and work only in the Sastra session that started them.
If the connection is revoked or your Lectio team membership is removed, sessions
created through shared sign-in end. Your independent Sastra login is retained.

## Create connected projects

A Sastra administrator opens **Settings → Lectio → Manage project mappings**.
Choose a Sastra template and a Lectio workflow. Check the suggested phases and
choose an option for each step. Map at least one step to a Sastra phase. Choose
the project type, next publishing stage and file delivery preference, then **Save mapping**.

Choose **Add mapping** for another template or workflow. A book and an article
collection can share the same Lectio workflow. To change the default, edit another
mapping and select **Make this the default mapping for this team**. Existing
projects keep their own mappings and dates.

When Sastra creates a Lectio project, **Project mapping** suggests a saved pair
for the project template. You can choose another. Creating both projects uses
the selected Sastra template. Connecting an existing Sastra project keeps its
phases. Check the suggested phases when the review opens and select
**Confirm and connect**. Steps without a clear match need your review.

Projects started in Lectio use the team's default mapping. To accept them,
enable **Use this connection by default** on the default mapping and turn on
**From Lectio to Sastra** in Lectio’s team Security settings. You can leave
both off if you only create connected projects from Sastra.

Once both settings are on, anyone who can create projects for that team in Lectio
can create a new project in both apps without linking personal accounts. Only
projects your admin-matched Sastra account can manage appear in Lectio.
If a project already exists but you cannot see it there, its manager can connect
it from Sastra.

New Lectio projects created from Sastra belong to the connected team's
owner. That owner's plan and file-space limits apply consistently. Approving a
connection does not make the approving administrator the project owner. Existing
projects keep their owners. Projects created directly in Lectio keep their normal
Lectio owner, including when they create a matching Sastra project.
Only translation resources explicitly shared with that Lectio team are attached
automatically. The owner's personal resources and other teams' resources stay private.

If an approving administrator leaves, a current administrator can choose
**Review administrator approval → Approve connection as me** in Sastra. In Lectio,
use **Review connection approval** in the team's Security settings. Reapproval
preserves existing project links and records the new approval. If the Lectio team
owner changed, new-project creation is turned off until it is reviewed and enabled
again. Use **View connection history** in Sastra or **Connection history** in
Lectio to review approvals and connection state changes. Teammate-match and
account-link changes appear in Sastra's connection history.
An administrator can also **Cancel pending connection** if setup was interrupted.
This releases the team for fresh approval; an old approval cannot restore it.

The Sastra **New project** form offers **Sastra only** and **Sastra and Lectio** for
book and article projects. **Sastra only** creates an independent project, even if
Lectio is unavailable. You can connect it later from **Project settings** or **Translation**.
With **Sastra and Lectio**, choose **Review Lectio projects** to connect an existing
project or create a new project in both apps. The connection's reviewed default controls
which option starts selected. With several linked teams, choose the intended team.
In Lectio's **New project** form, turn off **Connect to Sastra** to create only a
Lectio project.

Creating a connected project checks for existing matches before creating anything.
Choose an existing counterpart or explicitly create a separate one. Selecting an existing
counterpart creates only your new native project, then opens Sastra's mapping review.
Creating a separate counterpart uses the selected mapping and queues setup in the background.
Open **Project settings** or **Translation** to check progress. If setup takes longer,
choose **Check progress** to retry or **Review mapping** to complete the connection.
A Lectio administrator must first allow creation from Sastra under the team's **Security**
settings. Existing Lectio plan limits still apply.

The project review dialog also offers **Create in Sastra only**, including while
Lectio is loading or unavailable. This does not create or connect a Lectio project.
**Create in Sastra and Lectio** stays visible when setup is missing and explains
the next step. A Sastra administrator can choose **Set up connected projects** to
review the template and workflow without leaving the form. Save the mapping to return to the review. Your draft details remain in the form.

Both administrators must approve creation from the reviewed defaults before a separate
counterpart can be created. A Lectio team administrator allows creation from Sastra
in the team's **Security** settings. Then choose **Check again** in
the review dialog. Without approval, you can still choose an authorized existing
project or create in Sastra only. Connecting an existing project to a newly created
counterpart waits for mapping review before synchronization starts. Projects created through
document import or AI planning remain separate. Use Project settings or Translation to review a connection.
The integration does not buy seats or grant memberships.

## Follow translation and publishing work

Lectio owns document progress, translation status, and translation assignees. Change these
in Lectio. Sastra owns publishing deadlines, priority, budget, rights, print work, and project
completion. Calendar deadlines sent to Lectio retain the Sastra workspace timezone.

## Set dates from Lectio

On a linked Lectio project's **Documents** tab, open **Edit schedule** under
**Translation schedule**. Set the project start date, project deadline, and deadlines
for its linked translation tasks. **Save schedule** saves the dates in Sastra and shows
the confirmed result in Lectio. Clear a date field to remove that deadline.

You need a teammate match confirmed by a Sastra admin, workflow-management
permission in Lectio and project-management permission in Sastra.
All dates use the Sastra workspace timezone. Grouped workflow steps share one task deadline.

If another person changes the dates or task mapping while your form is open, saving
stops without overwriting their changes. Your entered dates remain visible. Use
**Reload schedule**, review the latest dates, and enter your changes again. Scheduling
requires an internet connection. Deliberately set or cleared task deadlines remain
protected from automatic publishing handoffs.

## Publishing handoffs

If a next publishing stage was selected, new translation completions can assign its
coordinator, fill an empty deadline, and notify the assignee once. A manually chosen
deadline is preserved. Translation completion never closes the Sastra project or changes
an invoice or budget.

If file delivery is enabled, completed translations attach to the project and its next-stage
tasks. Files are delivered only after the document's full Lectio workflow is complete.
DOCX and ODT keep their formats; IDML sources deliver a DOCX translation. Native IDML
exports remain in Lectio. New revisions are separate files, so earlier publishing files
are not overwritten. Subtitle and video workflows are outside this integration.

## Review changes and recover

When completed translation work reopens in Lectio, Sastra asks a project manager to
**Reopen Sastra task** or **Keep completed**. Review downstream work first. Sastra does
not silently undo completed publishing work.

If the workflow adds or removes stages, use **Review workflow mapping**. Keeping a phase
reuses its tasks and dates; selecting a new phase creates new tasks and preserves the
older task history. An unavailable source leaves the last synchronized state visible.

Administrators can pause synchronization in either app. Resume it in the app where it
was paused. Deliveries retry automatically after temporary failures.

Choose **Disconnect**, then confirm the disconnection.
This preserves tasks, files, dates, and history and releases translation tasks for local editing.
To reconnect, review the original project pair; the integration reuses it and its history.
If disconnection is still being delivered, wait and retry the match review. Cancelling an
unfinished creation cannot later create a duplicate counterpart.
**Disconnect team** stops all of that team's project links and
requires fresh administrator approval before reconnecting. Disconnection takes effect
locally first and is delivered to the other app with retries if it is temporarily offline.

## Assign work from Sastra

On a connected project's **Translation** tab, choose a document, workflow step,
and matched project teammate under **Assign translation work**. Both your account
and the assignee's account must be matched in Settings → Lectio. You must also be
a project manager in Lectio; matching accounts never grants that role.

The request is saved for automatic delivery. Lectio assigns unstarted work when
the current workflow still matches the request. A changed workflow, existing
worker, started step, or split document creates an **Assignments to review** item
on the Lectio project instead. Review its normal workflow assignments there and
mark the request reviewed. Sastra updates from the resulting Lectio workflow.

## Share source documents

Ask a Sastra admin to match your accounts in **Settings → Lectio**.
Attach a DOCX, ODT, or IDML source file to the Sastra project, then choose it under
**Send a source document** on the Translation tab. **Share and import in Lectio**
authorizes that attachment revision for the connected team. Other attachments
remain private to Sastra. Files must be no larger than 50 MB.

The import checks its checksum, file format, expanded archive size, the requester's
Lectio permissions, and the project owner's plan and storage limit. It creates the
normal Lectio document and workflow, waiting for a person to start preparation;
sharing a file does not automatically spend preparation credits. Repeating an
import renews its seven-day access grant without creating another document.
Disconnecting stops new downloads; a document already imported remains in Lectio.

## Rotate connection keys

A workspace administrator can use **Rotate connection keys** in Settings → Lectio.
Both apps replace their signing keys through their delivery queues. Pending deliveries
continue to work with the previous key for up to 24 hours. Rotation preserves linked
projects and does not sign users out.
