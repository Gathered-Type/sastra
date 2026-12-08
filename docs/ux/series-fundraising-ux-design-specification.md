---
status: proposed
date: 2026-11-17
inputDocuments:
  - DESIGN.md
  - docs/copy-style-guide.md
  - docs/ux/funding-path-ux-design-specification.md
  - content/help/budget.md
  - content/help/donations.md
  - content/help/shared-mous.md
---

# Series fundraising

A book series has one fundraising goal and a shared balance. Each book remains a project with its own budget. When a donor gives to the series, an admin can post the donation as soon as it arrives. The series shows progress immediately. A book sees its share in Budget when an admin assigns funds to it.

Managers need to answer “What are we raising for?” and “Which books still need money?” Admins need to answer “Where did this donation go?” and “How much is safe to assign?” The series page answers both sets of questions, with donor records protected in Donations.

## Where it lives

| Surface | What people do there |
| --- | --- |
| **Projects → Book series** | Create a series, find existing series, and see which have funding left to raise or assign. Put the link beside **Shared MoUs** in Projects. |
| **Series page** | Review the goal and remaining need, add existing books, set each book’s scope, and see assigned funds by book. Admins can assign funds and follow an **Open in Donations** link filtered to the series. |
| **Book → Budget** | Use **Add to series** on the funding summary. Choose an existing series or use **Create series** with this book preselected. After adding, use the series name to open its page. See the book’s series goal, funds assigned to this book, and its remaining share. |
| **Donations → Needs review** | Choose **Series fund** or **Book project** as the destination. Use the existing review and confirmation flow. Posted gifts show their saved destinations and the amount kept in each. |

Reuse Sastra’s page title, summary cards, searchable project picker, and review sheet. Give the series one headline figure, **Still to raise**, with a short breakdown of **Assigned to books**, **Ready to assign**, and the remaining amount. Show gross donations and deductions together in **Funding received** below the summary. Put **Assign funds** beside **Ready to assign**, where its effect is clear.

## Set up a series and its goal

1. From **Projects → Book series → Create series**, enter the series name and choose existing book projects. Proposed books can be included. From a book’s Budget, start with that book already selected.
2. For each book, choose the budget lines the series will cover, such as Translation, Editing, or Print. Show the selected cost and any other funding the manager explicitly applies to those lines. Prefill the amount to raise from the difference and let the manager review the series share. If the book has no quotation yet, allow a working estimate with a short scope description, or leave its goal open.
3. Review the total and save. Show the sum of recorded book goals and how many books still need a goal. If any are missing, label the headline **Still to raise for books with goals**. When every goal is missing, show **Set a book goal** in place of a progress bar.
4. When a quotation or funding source changes, show **Review goal** with the saved amount and the new amount side by side. Saving a revision updates the total and records the previous amount. A change to a book’s format, budget, or project status never moves money on its own.

The goal is the **net amount needed for the selected work**. Label the goal **after deductions** so fundraisers can tell how much needs to reach the budget. A book can seek translation funds from the series and cover printing from another source. If direct funding arrives for the same work, the manager can apply it during goal review and reduce the amount still requested from the series. Base that comparison on documented coverage of the selected work, since a book’s total receipts can include money for other costs. Outstanding promises stay visible in the book’s funding summary. Count other funding against the series goal only when received and explicitly applied to the same costs.

For the first version, use one ongoing fund per series and one active fundraising series per book. Use the workspace donation currency and call out a currency mismatch before setting a goal or assigning money. First-edition printing can be in scope through the main project budget. Reprint and sponsorship funding retain their existing destinations. A shared cost can be recorded on the book project responsible for paying it, with its purpose in the line description. Include that line once in the series goal.

### Series page

| Book | Work covered | Series goal | Assigned from series | Still needs an assignment |
| --- | --- | ---: | ---: | ---: |
| Wind Map Almanac | Translation and editing | $7,350 | $3,820 | $3,530 |
| Tidal Meadow Atlas | Translation and editing | $4,125 | $0 | $4,125 |
| Stonebridge Tree Survey | Translation, editing, and print | $6,880 | $0 | $6,880 |

Use **Still needs an assignment** for the per-book figure because available series money may already cover part of it. **Still to raise** answers the series-wide question after accounting for money ready to assign. Link each title directly to its Budget.

## Review a donation

- An admin can save an exact giving-platform campaign mapping after verifying its destination. Use the platform’s campaign ID when present. An exact imported campaign or fund label can be mapped within a known source when an ID is unavailable. In the review, show the evidence as **Matched campaign** with the imported value. Ambiguous names and note text remain suggestions for review.
- If the donor designated a book, surface that instruction prominently and use **Book project** for that share. If campaign, designation, or a saved invoice or payment match conflict, show the evidence and ask the admin to choose. Gifts without a clear destination can stay **Unallocated** in Donations. A verified series gift belongs to the series even when its split is undecided.
- Show the donation amount, any verified deduction, and **Net to series** before the admin selects **Confirm allocation**. Use the recorded actual net when available and let the admin confirm or correct it from the giving statement. The fee used to plan the ask can differ from the actual deduction. Keep the original row and its audit trail. A single donation can have explicitly reviewed shares for both destinations. Their gross amounts plus the remainder reconcile to the original donation.
- Eligible unposted gifts from past imports can be posted to the series through the same review. Correct an already posted destination through **Edit allocations** with a reason and any linked payment consequences visible before confirmation. Adding a book to a series makes its original budget and history accessible as context. Historical gifts enter the series balance through a separate admin review.

## Assign funds to a book

1. An admin opens **Assign funds** on the series page, chooses a book, and enters a net amount. List books with remaining goals and show each book’s funding gap beside the series balance. Default to an empty amount and offer **Use available up to the book’s goal**. Assignment order stays with the team.
2. The review shows the selected scope, the new balance ready to assign, and the book’s new funding gap. The maximum is the lower of the available series balance and the book’s remaining goal. A book with a missing goal links to **Set goal**. Changing a goal below its assigned funding requires a correction first.
3. **Confirm assignment** posts a single internal movement. Show a pending state during validation and refresh the series and book totals together after success. If another admin used the balance first or the goal changed, keep the entered amount visible, show the current limit, and require a fresh review.
4. The book’s **Budget → Cash flow** shows **From Field Atlas Series** with the net amount and a link back to the series. Add it to funds available for this book alongside other net receipts. The assignment has a source label distinct from a new donation and carries the reviewed cost scope. If a book displays gross funds received, show **From series** alongside that figure and include it in the net amount available.

For example, Wind Map Almanac has $8,770 in selected costs and $1,420 covered by direct funding. Its series goal is $7,350. The series assigns $3,820, leaving $3,530 of its goal unassigned. With $685 spent and these as its only costs and receipts, it has $4,555 available to spend. The book’s funding gap and available funds answer different questions.

## Reconcile the numbers

| Measure | Rule | Example |
| --- | --- | ---: |
| Series goal | Sum of saved net goals for the included book scopes. | $18,355 |
| Gross donations | Confirmed series shares of donations, less recorded gross refunds. | $6,880 |
| Net raised | Gross donations less verified deductions. | $6,400 |
| Assigned to books | Net assignments less reversals. | $3,820 |
| Ready to assign | Net raised minus net assignments. | $2,580 |
| Still to raise | Sum of remaining book goals less funds ready to assign, with a minimum of zero. | $11,955 |

A new $1,780 donation with a verified $135 deduction raises **Ready to assign** to $4,225 and lowers **Still to raise** to $10,310. Assigning $3,530 to Wind Map Almanac then leaves $695 ready to assign. **Still to raise** remains $10,310, and the series goal for Wind Map Almanac is fully assigned.

Record external income once at the series, with a source reference to the original donation. Draw on the oldest eligible contributions first, with a stable order for contributions posted on the same date. Assignments carry links back to the funds that supplied them and are internal movements in workspace reporting and exports. Show both legs with one shared assignment ID for reconciliation. Apply the deduction once at posting. Use integer minor units and validate the available balance, member scope, and source donation in the same transaction. Use a stable confirmation key so retrying creates one ledger movement. Every displayed total uses confirmed ledger entries.

## Changes after posting

| Situation | What the team sees and can do |
| --- | --- |
| The campaign raises more than planned. | Show **Goal reached** and the remaining amount **Ready to assign**. An admin can hold it for another eligible book or follow the original designation when recording an approved correction. |
| A book is dropped or replaced. | If the book has assignments, show their balance and provide **Review assignments**. Return unused funds to the same series with a dated reversal and reason. Allow removal once its assignments are fully reversed. If funds were spent, keep the book and the funded scope in the series history. Let the manager close the remaining ask and retain the funded amount in both the goal and assigned totals. |
| A real donation is refunded. | Link the refund to its source and show the verified net effect. Use that contribution’s remaining balance first, then review affected book assignments. Post linked reductions with the refund. If the book already used the funds, surface the resulting shortfall in its budget and in the review result. A refund awaiting source confirmation remains in Donations review. |
| Fundraising stops. | **Close fundraising** ends the active ask and keeps balance, assignments, and corrections accessible. Review any late donation against the original designation. Archive the series after its balance and outstanding reviews are resolved. |

Keep campaign identifiers stable when a series is renamed. Log goal changes, membership changes, assignments, destination corrections, and refunds with the actor, timestamp, amount where relevant, and reason for corrections. The original designation stays visible to the authorized reviewer.

## Access, feedback, and layout

- Workspace managers can create series, edit goals, and see totals. Admins with the existing Donations security check can confirm donations, assign funds, and correct posted amounts. A delegated project manager can use the book’s existing permissions and request help from a workspace manager where broader access is required. Keep donor names, notes, and files inside the protected Donations data and views. Enforce the same roles on server reads, writes, search, and exports.
- Use immediate updates for ordinary reversible membership and goal edits, with canonical refresh and rollback on error. Financial actions show the changed figures in review, then update balances after confirmation succeeds. Prevent repeat submissions and retain draft values on failure. Cancel returns focus to the initiating control.
- On narrow screens show each book as a row with labeled amounts below its title. Use Sastra’s canvas, typography, and existing review sheet. Keep the currency beside entered amounts and totals, and make validation available to screen readers. Use written labels alongside the progress bar, and support keyboard navigation and 44px touch targets.

## First release checks

1. From Projects or a book’s Budget, a manager can add a book to an existing or new series and see it in both places. A draft series with incomplete goals shows the known scope and an obvious route to finish it.
2. An admin can post a pooled donation using either an imported campaign match or manual selection, with the whole net amount available to assign. An explicit book designation preserves the direct allocation. Existing invoice, Shared MoU, and sponsorship paths still reconcile.
3. Partial assignments update the series and book together. The original gross donation appears once in the organization’s received-funding totals. A failed, duplicate, or concurrent assignment leaves a consistent balance.
4. A later direct donation for the same costs prompts scope review. Moving a book, editing a goal, refunding a donation, and reversing an unused assignment each preserve source history and keep balances explainable.
5. A manager without donation access can understand how the series is doing using safe totals. Desktop and mobile users can confirm the destination and amount with the same labels.

Ship membership, the scoped goal, the series destination in Donations, and the assignment flow together so a pooled gift has a complete path to a book budget. Keep partner proposals, invoices, and public giving pages on their existing paths in the first release.
