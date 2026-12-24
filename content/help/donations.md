---
title: "Donation imports & project funding"
category: "Publishing"
roles: [admin]
keywords: [link received funding, match recorded donation, donations, search donations, search by amount, dollar amount, proposal match, promised donation, partner answer, link to proposal, expected payment, bulk review, confirm duplicates, mark duplicates, mark all as duplicates, undo duplicate, select donations, keep many unallocated, donation csv, import donations, monthly donations, csv format, new csv format, set up csv format, csv columns, column mapping, saved csv formats, forget format, fund manager export, donation detail, suggest with ai, donor, received funding, project funding, unallocated donation, full amount, use remaining, split donation, multiple projects, duplicate donation, import history, donation match, mou payment, apply donation to mou, link payment, amount difference, overpayment, different amount, reconcile donation, invoice match, budget match, security check, passkey, email code, retention, sensitive columns, source purge, sent invoice, sponsorship invoice, posted, saved project links, edit allocations, AI summary]
order: 62
summary: "Admins import donation CSV files, search by donor or amount, choose matching expected payments, and review saved funding links."
---

The **Donations** page is an admin-only workspace for money received through an
external giving system. Open **Management → Donations** to import a monthly CSV,
review suggested project matches, and keep a clear record of funding that has
not been assigned to a project.

Donation records and their source files are visible only to admins. Before
opening the page, Sastra asks an admin to verify with a passkey or a six-digit
email code. That browser then remains trusted for 60 days unless the admin
revokes it under **Settings → Security**.

## Search donations

Open **Management → Donations** to search across donation statuses in **All**.
Select **Needs review**, **Unallocated**, or **Posted** to narrow the list.
Search by donor, campaign, note, project, series, or exact donation amount.
For example, `3275`, `3,275`, and `$3,275.00` all find a donation of $3,275.00.
Include cents when needed, such as `3,275.68`. Use a minus sign for refunds,
such as `-25.00`. Search stays within the current tab.

## Import a monthly CSV

Select **Import CSV** and choose the export from your giving platform or fund
manager. Sastra checks the whole file before adding donation rows.

- When the file has a payment status column, only rows with a received status
  enter the donation ledger.
- When the file has no status column, such as a fund manager's donation detail
  download, every row counts as money received.
- A row with an empty donor name is recorded as **Anonymous**.
- Successful negative rows enter as refunds or reversals so received-funding
  totals stay accurate. Sastra never auto-posts these adjustments.
- Failed payment rows stay in the import totals but are not recorded as money
  received.
- Every row must use the workspace currency. Sastra stops the import and names
  the row when a gift uses another currency.
- When something in the file is wrong, the message names the row, such as
  "Row 5 has an invalid date."
- Import history records the file name, totals, uploader, and duplicate counts.
- Uploading the same file again adds nothing.
- Overlapping monthly exports are safe. Sastra checks each row against all
earlier imports and skips exact duplicates.
- Two identical rows in one file, such as two anonymous $12 gifts on the same
  day, are both kept. The second one is marked **Possible duplicate** so an
  admin can confirm it is a separate gift.

Donation CSV uploads use a private, donation-only storage path. Sastra verifies
the real stored type and size after upload and again before parsing; files may
not exceed 5 MB. Other workspace file links cannot be used to open a donation
source file. Sastra rejects exports containing card numbers, verification
codes, bank or routing numbers, Social Security numbers, or tax identifiers and
removes the rejected upload.

If the same donor gave the same amount on the same date but the rows are not
identical—whether in the current CSV or an earlier import—Sastra shows
**Possible duplicate**. This check treats "Anonymous", "Anonymous Donor", and
similar names as the same donor, and ignores "&" and "and" in names, so the
same gift in exports from two systems is still caught.

## Review possible duplicates

A repeat gift with the same donor, amount, and date is rare, so most possible
duplicates are the same gift in two files. Sastra makes confirming them fast:

- **All at once:** under **Needs review**, the possible duplicates box shows how
  many there are. Select **Show only these** to check them, then **Mark all as
  duplicates**.
- **Some of them:** tick the rows you want and select **Mark as duplicates** in
  the bar above the list. Untick any row that is a real separate gift first.
- **One at a time:** select a row. Sastra shows the new row next to the donation
  it matches, with each file name and row number. Select **Confirm duplicate**.
  Sastra opens the next row for you.

Select **Show all** any time to return to the full review queue. After you
resolve the last possible duplicate, Sastra returns to the queue automatically.

Sastra asks before marking several rows. A confirmed duplicate does not count as
money received. Select **Undo** in the message that appears right after to send
the rows back to review.

To keep a row as a separate gift, select **It is a separate gift**, write why,
and select **Keep as new gift**. The row then waits for a normal project review.

## Set up a new CSV format

The first time you import a file with columns Sastra has not seen, Sastra opens
**Set up a new CSV format** instead of importing right away.

1. Check which column holds each detail. **Gift date**, **Donor**, and
   **Amount** are required. Choose **Not in this file** for any other detail the
   file does not have.
2. If the file has a **Payment status** column, tick the statuses that mean the
   money was received. Other rows count as failed payments.
3. If dates are written with numbers only, such as 04/08/2036, choose the
   **Date order**.
4. Check the **Preview**. It shows the first rows, how many rows count as
   received, and the total. If something is wrong, the preview names the row.
5. Give the format a name and select **Save format and import**.

Sastra remembers the format. Later files with the same columns import directly,
without this step. Sastra reads dates such as "February 19, 2032", "19 Feb 2032",
and 2032-02-19, and amounts such as "$3,472.38", "USD 62", and "(28.75)" for a
refund.

### Let AI suggest the columns

When Sastra cannot find the date, donor, or amount columns by their names, and
an AI key is set up under **Settings → AI**, AI suggests the columns
automatically. You can also select **Suggest with AI** at any time. AI sees only
the column names and masked patterns such as "October 99, 9999" or "$9,999.99".
It never sees donor names, addresses, contact details, or notes. Always check
the suggestion before you import.

### Change or forget a saved format

Open **Import history** to see **Saved CSV formats**. Select **Forget** to
remove a format that was set up wrong. Imported donations do not change. The
next file with those columns opens the setup step again. Import history also
shows which saved format read each file.

## Review a suggested match

Click or tap a row to open its details. Check the donor, date, and amount at
the top of the panel. When the list fits beside the panel, Sastra highlights
the open donation. On smaller screens, choose **Back to donations** to
return to the same list and keep your search and filters.

Sastra may suggest a project or several projects using:

1. sent invoices with matching recipients, invoice numbers, currency, and unpaid balances;
2. sponsorship invoice lines, including invoices covering several books;
3. an existing Shared MoU and its reviewed project allocation;
4. several unpaid invoices or project payments that add up to the donation;
5. a proposal sent to the donor, when the partner answered that they will give
   a donation or the proposal is still waiting for an answer;
6. the donor's saved funding-partner name;
7. full project titles found in the donation note; and
8. earlier allocations confirmed for the same donor.

An exact unpaid expected payment can suggest the project even when no funding
partner name is saved. Sastra fills in the project, amount, and payment link
when only one payment matches the amount and currency. This comes before weaker
suggestions from earlier donations or unanswered proposals. A matching donor
name or full project title in the note provides stronger evidence. Sastra looks
for the title as a phrase and ignores differences in case and punctuation.
A project named in the note takes priority over an unrelated amount-only match.

When several expected payments match, Sastra uses the donor name and project
titles in the note to narrow the choices. If several expected payments still
match on one project, Sastra fills in the project and amount. Each payment
option shows its amount. Compare milestones, dates, and invoice numbers where
available. Choose an expected payment to mark it received when you confirm, or
choose **Post to project only** to record the donation without linking a
payment. If several projects still match, review the project links and enter
the amounts.
Shared MoU matches keep their reviewed project split. A payment's own saved
partner name takes priority over the project's default funding partner.

Suggestions are evidence, not approval. Sastra never posts a donation to a
project without an admin selecting **Confirm allocation**.

Invoice matches preserve the reviewed project split. One donation can settle one
invoice or several invoices. If several combinations fit, review the invoice
numbers and split. Void, received, and unsent invoices are excluded from new
sent-invoice matches.

Sponsorship matches use the unpaid book shares after earlier payments. Review
**Available sponsorship funds** after the saved organization donation fee, and
correct that amount if needed. Confirmation adds sponsorship funds, separate
from production budgets. Fully paid invoices are marked received. Partial
sponsorship payments keep the remaining invoice balance unpaid.

Remove an invoice match to choose a different allocation. All project shares for
that invoice are removed together.

## Review a posted donation

**Posted** means its project links are already saved. The table shows **Linked
projects**, and the detail panel shows **Saved project links** with their amounts.
No further confirmation is needed. Each link states whether it is production
funding, a received scheduled payment, or sponsorship funds.

Choose **Edit allocations** to make a correction. Add a reason, review the
amounts, then choose **Save allocation changes**. **Cancel editing** keeps the
saved links. A partially allocated gift shows its saved links and the remaining
unallocated amount.

Correct imported sponsorship payments from **Donations**. Their old receipts
stay in sponsorship history as reversals. Funds already used cannot be removed
until those uses are reversed or enough replacement funding remains.

## Link a scheduled payment

When an allocation has the same project, amount, and currency as exactly one
unpaid expected payment for the project, Sastra shows that exact match in the
review row. Confirming the allocation marks the expected payment received.
Choose **Keep as donation only** first when the gift belongs to the project but
does not settle that expected payment.

## Donations that answer a proposal

Some partners reply to a proposal by giving through the giving platform, with
no MoU and no invoice. A manager records this on the project as **They will
give a donation** (see **Budget & quotation → Record the partner’s answer**).

When the donor name matches the partner on a proposal, Sastra suggests that
project. The match is **Strong** when the partner promised a donation and the
amount is the same. It is **Possible** when the amount differs or the proposal
is still waiting for an answer. When one gift covers several books and the
promised donations add up to the gift, Sastra suggests the split. Otherwise it
lists the projects and you enter each amount.

After you select **Confirm allocation**, the project’s Budget shows the money
on that proposal’s row under **Received**. Sastra links the money only when
exactly one proposal on the project matches the donor. A manager can change or
remove the link under **Budget → Cash flow**. The link changes no amounts.

## Split one donation across projects

When there is no suggested project match, the first manual allocation starts
with the full donation amount. Choose its project, review the amount, and select
**Confirm allocation** to post it. Existing allocations and suggested invoice or
Shared MoU splits keep their amounts. If several projects are related but Sastra
cannot infer the split, their amounts stay blank for your review.

To split a donation, enter the first project's share, then select **Add project**.
Each new row starts with the remaining unallocated amount without changing the
other rows. You can edit a manual share or select **Use remaining** beside its
amount to fill the balance into that row. The total cannot exceed the donation.
The shortcut is shown on manual rows. Linked invoice and MoU amounts keep their
reviewed shares. Remove an invoice match before changing its split.

For a negative refund or reversal, enter negative project amounts. The combined
adjustment cannot be larger than the imported negative total.

If the project shares are less than the donation, the remaining amount stays in
the workspace ledger. This is useful when one gift covers several projects but
the complete split is not known yet.

When a donation exactly matches a reviewed Shared MoU payment, Sastra suggests
that agreement's existing project split. Changing those amounts removes the MoU
match and turns the rows into a manual allocation.

## Keep money unallocated

Select **Keep unallocated** when the donation is real but no project assignment
is known. The gift remains under **Unallocated** and still counts as money
received by the organization.

You can return later and assign all or part of it to projects.

To clear many donations at once, tick them under **Needs review** and select
**Keep unallocated** in the bar above the list. Only rows with no project links
change. Sastra asks before saving.

## Post to a book series

Search the destination field for a project or series. If the donation note
names a series, select **Use series fund** to review the match. Check the amount
after deductions, then select **Confirm allocation**. Use **Add destination**
to split a donation between projects or series.
[Book series fundraising](/help/book-series) explains how to assign funds and
review refunds.

## What appears on a project

Confirmed project shares appear under **Donations and funding received** on the
project's Budget page. They are locked there so a manager cannot accidentally
change the import record. Admins correct imported allocations from the
**Donations** page, where Sastra keeps the reason and allocation history.

A linked expected payment is also marked received. Matched invoices are marked
received when their full balance is paid.

If AI is configured, posting or correcting a project donation refreshes the
**AI summary** on the latest status update. Linking a posted donation to an
expected payment or proposal also refreshes the summary. The donation saves
first and the summary appears on the project Overview when ready.

For a posted allocation linked only to the project, an admin can choose
**Link to expected payment** beneath its receipt in **Budget → Cash flow**.
You can also open **Budget → Payments** and choose **Link received funding** on
the expected payment. Sastra highlights donations with the same amount and shows
their source, received date, and amount available after the fee. Review which
installment the donation completes, then choose **Link and mark received**.
When several donations have the same amount, choose the correct donation first.
**Mark received** opens this link review when existing donations are available.
Choose **Record a separate payment** only for additional money not recorded yet.
Choose the unpaid scheduled payment and check the expected amount, received
amount, and difference. Payments must use the same project, print run, and
currency. Shared MoUs and existing invoice matches stay in **Donations** for review.

If the amounts differ, add a reason explaining why this completes the payment.
Then choose **Confirm as received**. Leave a part payment open until it is complete.
Sastra saves your reason and the difference in donation history.

The expected payment does not need an invoice. If it has **no amount yet**,
linking saves the amount received as its amount. Donation history records this.

The existing receipt, available net amount, and original expected payment stay
unchanged. No second receipt is created. The payment schedule shows the actual
received amount when it differs, and any extra funding stays in project totals.
Correct a donation-linked payment from **Donations** instead of undoing its receipt
from the payment schedule.

## Source files and accounting history

The parsed donation ledger, allocations, duplicate decisions, and review
history are accounting records and are not removed when a source CSV is later
purged. The original CSV is a short-lived recovery copy. Sastra deletes it after
the workspace's source-file retention period, which defaults to 30 days.
Administrators can place a legal hold on an import when the source file must be
kept longer.
