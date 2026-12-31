# Finance-ops decisions

Each entry gives the decision, why, and the date. Newest entries are last. "MD" means the owner, who holds the HR-ops `CEO` grant. Items marked **Owner to confirm** are built with the stated default.

### F1. Roles reuse HR-ops grants (22 Dec 2026)
- **MD** is whoever holds an unscoped `CEO` grant.
- Two roles are added to the `HrOpsRole` enum:
  - `FINANCE` prepares payments.
  - `EVENT_OPERATIONS` confirms that a vendor's work was done.
- No second permission layer. The CRM `UserRole` (`FINANCE`, `ADMIN`, `SUPER_ADMIN`) still decides who can open finance pages. Who may approve is decided only by the grant. A Super Admin without the CEO grant cannot approve.
- Adding enum values cannot be undone by a down script while rows use them. The down script revokes the grants first and leaves the two unused values in place. This is harmless.

### F2. One switch, `finance_ops`, off by default (22 Dec 2026)
- This is a new key in the existing `HrOpsFlag` table.
- **While it is off, nothing changes:** existing payout, bill and receipt behaviour is exactly as today, and the database guards do nothing.
- **When it is on:**
  - every payout goes through a payment run;
  - only the MD approves;
  - receipts are locked.

### F3. Payment runs move existing `Payout` rows (22 Dec 2026)
- `Payout` is the only record of money going out (AUDIT §1). A run is a list of payouts.
- The MD's approval sets the payout to `APPROVED`. Finance then marks it `PAID` after the bank transfer, through the existing path that posts the ledger once.
- No new payment record. No new journal entries.

### F4. Locks are enforced twice: server actions and database triggers (22 Dec 2026)
The actions refuse with a clear message. The triggers (`src/lib/finance-ops/db-guards.ts`, installed by `prisma/bootstrap.ts`) refuse even if a future action forgets, and only while `finance_ops` is on:

- **Approval:**
  - A payout can only become `APPROVED` with an approver who holds an active unscoped CEO grant and is not its creator.
  - The amount and bank account are snapshotted at approval.
- **Proof (lock 2):** a vendor payment enters a run, and is approved, only with an approved bill from the same vendor that covers it, and a work confirmation by someone other than the preparer and the bill's author. Advances cannot enter a run. The order match (quotation line or agreed rate) is checked by the app, which the database cannot see cheaply.
- **Changes after approval:** a change to amount, vendor or bank account on an approved payout cancels the approval. It goes back to `PENDING` with the reason recorded (test 4).
- **Paying:**
  - A payout can only become `PAID` from `APPROVED`, and only while not held.
  - A payout cannot be inserted already `APPROVED` or `PAID`. This blocks PR #75's one-step "record vendor payment" while the switch is on.
- **Receipts:**
  - A completed `Payment` cannot be deleted.
  - Its amount, method, invoice, receipt number, transaction id and payment date cannot change.
  - Status may only move to `CANCELLED` or `REFUNDED`, with a reason (a correction keeps the original). A cancelled or refunded receipt is never reopened.
  - A receipt entered by hand (not Razorpay) is never dated before today, India time.
- **Bank accounts and work confirmations:** account details are never edited (a change is a new row); an account becomes `ACTIVE` only with a recorded call and the MD's approval; a work confirmation is never changed or removed.
- Every guard checks the switch first and does nothing while it is off (test: "everything is as before while the switch is off"). Turning the switch on installs the guards first (`setHrOpsFlag`).

### F5. Receipt date is the day it is recorded (22 Dec 2026)
- Spec lock 3 says no back-dating. While `finance_ops` is on, `recordPayment` refuses any "Date paid" other than today, and the database refuses a hand-entered receipt dated before today (IST).
- **Owner, 22 Dec 2026:** cash counted after closing time may take the previous working day (Sunday off). Only cash; everything else is today. Enforced in `receiptDateAllowed` and in the database.
- The real date money reached the bank comes from bank matching (step 3).

### F6. "Event" comes from the won lead, not only `Booking` (22 Dec 2026)
- Only 2 future events are bookings; most live as a won lead with a quotation and invoice (AUDIT §3).
- From step 3 on, the event date is the booking date, or else the quotation's or lead's event date. The same rule is used by the calendars (memory: one hall rule).

### F7. What counts as "order", "bill" and "work done" (22 Dec 2026)
- **Order:** the approved quotation's vendor line (quantity × unit cost), or the booking-vendor agreed rate. A bill typed in by hand with neither has **no order**, and its payment cannot enter a run until one exists.
- **Bill:** an `APPROVED` `VendorBill`.
- **Work done:** a new `FinWorkConfirmation` for the bill, by a person holding the `EVENT_OPERATIONS` grant. No CRM-role fallback: Finance can create logins and give CRM roles, so a fallback would let one person confirm and prepare (review, 22 Dec). The database checks the grant too.
  - The confirmer may not be the person who prepared the payment.
  - The confirmer may not be the person who created the bill.
- **Agreement:**
  - The bill's vendor must equal the order's vendor and the payment's vendor.
  - The bill amount must not exceed the order.
  - Payments against the bill must not exceed the bill.

### F8. Vendor bank accounts (22 Dec 2026)
- New `FinVendorBankAccount`: account holder, account number, IFSC or UPI. Status is `PENDING`, then `ACTIVE`, then `RETIRED`.
- Adding or changing one holds every unpaid payout to that vendor, approved ones included (test 3).
- The new account becomes `ACTIVE` only when two things are recorded:
  - a call to the vendor on the phone number **already on file**, with who called and when;
  - the MD's approval.
- The account number is shown masked everywhere except the payment run, and only to MD and Finance.

### F9. Taxes, utilities and rent in runs: later (22 Dec 2026)
- Screen 3's sample includes GST and electricity. `Payout` types are vendor, owner payout and commission, and the ledger bridge would post anything else to creditors.
- Step 2 runs carry vendor and owner payouts. Statutory and other known payments are added with the forecast in step 4, with their own ledger accounts.

### F10. Bank balance on screen 3 (22 Dec 2026)
- "Bank after paying all" uses the latest imported bank statement balance. The ledger's bank account is not real: no expenses are recorded, so it shows ₹79.9 L.
- With no statement imported, the screen says so. It shows no number until the Daily close (step 3) imports one.

### F11. Payment schedule (22 Dec 2026, confirmed by the owner)
- The live schedule is 30 / 50 / 20, the shared `PAYMENT_TERMS`, against the spec default of 25 / 75 / 100.
- Chasing in step 3 follows the live schedule.
- The spec's "75% paid 15 days before" check becomes "the 15-day instalment is paid". **Owner to confirm** which schedule is right.

### F12. Spec test 2 read literally: no proof, no run (22 Dec 2026)
- Spec §2.2: "A vendor payment enters a run only with an approved order, a bill, and confirmation". So `addToRun` refuses a payment with missing proof, and the database refuses setting `runId` on one.
- Screen 3's "Held by the system" therefore lists payments that entered with full proof and were held afterwards (the vendor's bank account changed). Payments still missing proof stay on Finance's list with the reason.

### F13. Who may approve a new bank account (22 Dec 2026)
- Only the MD, after the call is recorded. The MD may not approve an account the MD added: someone else (Finance) adds it, the MD checks it.
- Approving the new account retires the old one. Payments already approved go back to the MD, because their bank account changed (the guard cancels the approval). Pending ones are simply released from the hold.

### F14. Only the CEO can loosen the locks while they are on (22 Dec 2026, review)
- While `finance_ops` is on, only an unscoped CEO grant may switch it off, or grant or revoke `CEO`, `FINANCE` or `EVENT_OPERATIONS`. Otherwise any Management member could disarm the locks or create a second approver.

### F15. Approvals made before the switch (22 Dec 2026, review)
- Turning the switch on moves every `APPROVED`, unpaid payout back to `PENDING` with the reason recorded: it has no MD approval on record and must go through a run. (Production has none today.)

### F16. Review hardening (22 Dec 2026)
- A payout with a vendor must be a `VENDOR_PAYMENT` to enter a run or be approved, so lock 2 cannot be skipped by filing it as an owner payout or commission. Bank-change holds apply to any payout with a vendor.
- `Payout.runAddedById` records who put each payout in a run; that person, the creator and the run's preparer can never approve it.
- The approval fields (`approvedById`, `approvedAt`, `approvedAmount`) are written only by the approval; paying compares against the stored approved amount; leaving approval clears them; approval needs a run.
- A payout created while the vendor has a bank account waiting is held from the start.
- `FinVendorBankAccount.phoneOnFile` is taken from the vendor record by the database when the account is added. The call must be to that number, and is refused if the vendor's phone changed since. Whoever added an account cannot approve it.
- Bill cover subtracts vendor advances already netted against the bill.

### F17. Owner answers (22 Dec 2026)
- Payment schedule: 30/50/20 stays.
- Cash after closing may take the previous working day (F5).
- Where the books are kept: not sure. The Tally export stays; nothing is copied or linked yet.
- Cash warning level: ₹5L.
- MD away: nobody else approves; the run waits and the MD is reminded every working day until it is decided (built in step 3).

### F18. Owner answers on step 3 (22 Dec 2026)
- Customer payment reminders: yes, by WhatsApp, with the wording in STEP3.md (S2). Nothing is sent until WhatsApp has approved the template, its name is saved in settings and the owner says to start; until then reminders are logged.
- Vendor bills carry a due date (optional; older bills stay without one).
- Cash: the deposit slip recorded in the Daily close is enough proof.

### F19. Owner answers on step 4 (22 Dec 2026)
- A vendor bill with no due date counts as due 7 days after it is approved. A bill that has a due date uses it (F18).
- With the switch on, only the MD and Finance open the cash-flow page and the forecast behind it; Admin and Auditor logins cannot.
- "Property lead" (spec §7) means the Customer Relationship Manager role: they see money due on their own events only.

### F20. Vendor advances (owner, 23 Dec 2026)
An advance has no bill or confirmed work yet, so it never goes into a normal run. Finance sends it outside a run with a written reason and the MD approves it. The MD's screen labels it "Advance: no bill or confirmed work yet" and does not tick it in advance. The other locks still apply: maker and approver differ, the vendor's bank account is approved, a changed amount cancels the approval. The database checks all of this too. When the bill arrives, the existing netting takes the advance off what is owed.

### F21. Review of steps 3 and 4 (23 Dec 2026)
- Reminders are written and sent only from 10:00 to 19:00 IST. Turning sending on never releases a backlog: only events reaching a stage after that moment are messaged, one per event and stage.
- Every off-to-on of the switch restarts the chasing from that day.
- Cancelled bookings are not chased, reminded or counted as to collect.
- Cancelling or refunding a matched receipt frees its bank line. A line matched on the bank page counts as matched in the Daily close.
- Approved corporate credit moves the unpaid steps to the credit date everywhere.
- Event vendor cost is the larger of the agreed rate, and bills plus un-netted advances, per vendor. Commission is the larger of entries and payouts.
- The bank figure is the last statement plus receipts and minus payments dated after it.
- With the switch on, bank import and matching, payment proofs, statement files and what a vendor was paid are for the MD and Finance only. The ledger reports are not gated yet: the owner decides whether the Auditor keeps them.
- With the switch off the finance pages are not in the menu, and bank import, cancel and refund behave exactly as before.

### F22. Four fixes before the switch goes on (23 Dec 2026)
- **Bank figure.** A receipt whose money is already in the statement is not added again: it is matched to a line up to the statement date, or an open line has its amount. Receipts and cash deposits dated up to the statement take their own lines first. The line of a cancelled receipt is open again for this, also when it was confirmed by hand. Refunds made after the statement are taken off. When Finance marks a known payment paid, it also gives the day the money left the bank (`FinDuePayment.bankPaidOn`, up to 60 days back). Only the bank figure uses that day; the on-time number still uses the day it was marked.
- **Owner payments.** A payment links only to an owner payout of exactly the same amount, and not to one paid before the payment was recorded.
- **Event vendor cost.** A bill raised from an agreed line is compared with that line only. When a vendor has an unbilled agreed rate and also a bill that names no line, the estimate counts the larger. Finance must say "same service" or "separate services" before the event closes, and separate ones are added together. The answer is in the audit record.
- **Bank lines.** When the switch goes on, receipts cancelled or refunded while it was off give their bank lines back. Lines reconciled by hand stay as they are.

### Open
- Does the Auditor login keep the trial balance, balance sheet and investor pack while the switch is on?
- Where the books are kept (owner not sure). Nothing waits on it.

### F23. An older invoice is found through its quotation (23 Dec 2026)

- Newer invoices name their quotation (`Invoice.salesQuotationId`). On older ones only the quotation names the invoice (`SalesQuotation.invoiceId`).
- Chasing, Finance: Today, the cash limit and receipt labels read only the first link, so older invoices had no event day and were never chased. Money at a glance and Money due on events already read both.
- All of them now use `src/lib/finance-ops/server/invoice-quote.ts`. The invoice's own link wins.

### F24. Finance accountability page (owner, 23 Dec 2026)

The owner asked for one place where everything Finance does can be seen. `/finance/accountability` is for the MD and Finance only. It reads what is already recorded: nobody types anything extra and there is no schema change.

- **Judged on acting, not on being paid.** An item is on time when someone called, asked, gave a date, explained or closed it before its deadline. A cancelled booking is left out. An item that first appears after its own deadline (an older invoice, or anything from before the controls began) gets one working day from when it was shown; the MD's clock also never starts before that. A missed Daily close gets no extra day: it is only raised once 18:30 has passed.
- **Waiting counts against whoever caused it.** Time runs in working hours from the ask until that person finishes the task, is replaced by another ask, or the item is settled. The MD's time runs from a submitted run, a called bank account, a credit request, or an unpaid event reaching them, until they decide.
- **An answered ask returns to Finance.** The item used to say "Waiting" for good, because nothing cleared it when the task was finished. The reminder run now does. The ask keeps its task id in the audit row (`task:<id>`).
- **Blocked attempts are kept.** Refusals by the page's own checks are saved as `FIN_REFUSED` with the person and the record: a back-dated receipt, cash over the limit, the old approve button, a held payment, the one-step vendor payment, and anyone but the MD approving. The database locks still write `GUARD_REFUSED`. Being stopped is not counted as something done.
- The history joins the audit log and the activity log, a month at a time, up to 5,000 records of each.

### F25. Finance controls get their own menu group (owner, 27 Dec 2026)

The owner could not find Accountability: it was the ninth of 14 rows in the closed "Payables & Assets" group, and search did not know it. The seven finance-ops screens now sit in "Finance controls", first in the Finance section and open by default, with Accountability first. Search finds each of them, for people whose role has the page's menu permission. With the switch off the whole group leaves the menu. Page access is unchanged.

### F26. Finance's tasks, day by day, on Accountability (owner, 27 Dec 2026)

The owner wanted to see everything Finance does each day, how much is done and pending, how important each task is and what it depends on. Accountability now opens with that day's list; nobody types anything extra.

- **Where tasks come from:** the daily routine (bank statement, Daily close), the chasing items, payment runs, vendor bills, approved payments, known payments, vendor bank accounts, event closes, staff claims, cancellations and payment proofs, tasks given to Finance people, and records on their fix list.
- **Every task is in exactly one place:** done, Finance to do, or waiting on others (the MD, Event Operations, a colleague or the customer). Late counts against whoever holds it, never the customer.
- **Importance:** urgent = tax, salaries, a payment due by tomorrow, or an event about to start unpaid. Important = money or an event is held up. The rest is normal. The list says why.
- **Dependency:** "Needs" is what the task waits for; "Holds up" is what waits for it.
- **An earlier day shows how it stood that night.** It is rebuilt from the recorded dates, so a task done later does not change it. A Daily close never sent stays not done.
- A bill waiting for approval has no deadline of its own, so it shows its age, not "late", unless it has a due date.
- Sundays and holidays have no routine tasks; open items carry over.
- "Holding now" left the By person table: the day's list counts more, and two different numbers on one page would mislead.
- **History gaps closed:** invoice amounts changed by hand (from what to what, and the reason), invoices raised, vendor bills approved and staff claims paid are now in the history. Changing amounts by hand is still allowed; it is only shown.
- No database change. Code: `src/lib/finance-ops/day-tasks.ts` (rules), `src/lib/finance-ops/server/day-tasks.ts` (loader).
