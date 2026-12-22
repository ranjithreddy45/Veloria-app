# Finance-ops step 3: chasing, bank matching, screens 1 and 2

Spec: [SPEC.md](SPEC.md) §5, §7, §8 step 3. Branch `finance-ops/step3`, built on `finance-ops/step1-2`. Not merged, not deployed.

Everything is behind the existing `finance_ops` switch. While it is off, nothing changes: the tick skips finance, the pages say the controls are off, the actions refuse, and `recordPayment` has no cash limit.

Tests 5 to 8 pass (`src/actions/finance-ops-step3.integration.test.ts`, 8 tests). Pure rules have unit tests (`src/lib/finance-ops/chase.test.ts`, `matching.test.ts`).

## What was built

### Chasing (spec §5)

- **One item per slip.** The tick (`src/lib/finance-ops/server/chase-runner.ts`) works out what has slipped and keeps one `FinChaseItem` for each slip. An item resolves by itself when it stops being true: "Paid", "Moved on" (the next step took over) or "Cleared".
- **Rules built:**

  | What slipped | Finance | MD |
  |---|---|---|
  | 15-day instalment unpaid, 15 days before | Call the same day | After 3 working days |
  | Balance unpaid 3 days before | Call the same day; Sales Head after 2 calls | 2 days before, at once: pay by a date, or allow |
  | Event over, money still due | Call the next working day | After 3 working days |
  | Corporate credit date passed | Call the next working day | After 3 working days |
  | Receipt not matched to the bank | Explain in the next working day's close | 18:30 the working day after |
  | Bank line with no receipt | Explain in that day's close | 18:30 the next working day |
  | Cash not deposited | Deposit the next banking day | The morning after that, at once |
  | Daily close not sent | Reminded at 18:30 | 10:30 the next working day |
  | Vendor payment without its order, bill or proof | Ask the person responsible | 2 days before the bill is due; after 3 working days if the bill has no due date |
  | Vendor bill due within 3 days, not in a payment run | Add it to a run | 1 day before it is due |
  | Possible duplicate bill | Check it ("Not a duplicate" closes it) | No |

- **Times** use Finance's calendar: 10:00 to 19:00, Sunday off, plus company-wide holidays from the HR holiday list. All times go through the shared HR-ops calendar service.
- **One action per item:**
  - **Do it.** Record the call, explain the item in the Daily close, or close the warning.
  - **Ask the person responsible.** That person gets an HR-ops task (`HrTask`) due by the end of the next working day, plus a message. The item shows who it is waiting for.
  - **Give a date.** The item waits until then, and the MD's escalation moves to the end of that day. A date can be moved once.
- **Messages.** All go through the HR-ops outbox: keyed so a double run cannot send twice, email sandboxed outside production, and skipped if the item resolved before sending. The finance module was added to `deliveryModule`, and resolved items, decided runs and checked bank accounts are now stale.
  - **Finance:** one list at 10:00 on working days; the close reminder at 18:30.
  - **MD summary:** one at 11:00 on working days, counting items that reached the MD and payment runs waiting.
  - **Payment runs:** a reminder for each submitted, undecided run every working day at 11:00 until it is decided (owner decision, 22 Dec).
  - **MD, at once:** an unpaid event 2 days away, cash not deposited on time, and a vendor's bank details changed. The fourth, a forecast below the warning level, comes in step 4.
- **MD decision.** When an event is unpaid 2 days out, the MD picks "Set a pay-by date" or "Allow unpaid". An allowed event still counts as not paid on time (step 4).
- **Customer reminders, 15, 7 and 3 days before the event.** Each has the amount and the payment link (`/pay/<invoice>`), with one row per invoice and stage (`FinCustomerReminder`). They stop once the invoice is paid, and are not sent before an approved credit date. They go by WhatsApp through the existing `sendWhatsApp()`, but **this ships log-only** (S2): nothing is sent until the template is approved and switched on.
- **Corporate credit (`FinCorporateCredit`, the step-4 table; joined with step 4 on 23 Dec).** Finance enters the purchase order and credit date from an item's menu, and the MD approves it on Today or on Money at a glance. The MD cannot approve a purchase order they entered. Only an approved credit that has not been removed counts: until the credit date nothing is chased or reminded, and number 1 uses the credit date. A pending or removed credit counts nowhere. One record drives both.

### Bank matching (spec §7)

- Import is by file, inside the Daily close. It reuses `importBankCsv` (`FinBankTxn`, unique on account + line).
  - Re-importing the same statement creates nothing. Test 7 proves it through the action, and also by a direct insert the database refuses.
  - A `Balance` column, when present, is now stored as the running balance. Screen 3's "bank after paying all" can then show a number (F10).
- Matching (`src/lib/finance-ops/matching.ts`):
  - It tries the reference number first (UTR, transaction id or receipt number), then amount and date.
  - **Automatic only when certain:** the reference appears in exactly one bank line with the same amount; or exactly one line has the same amount within a day, and no other receipt could be it.
  - Anything else is a **suggestion** that Finance confirms with "Yes, match it".
  - A Razorpay receipt with its `pay_…` id counts as matched to the gateway.
- `FinReceiptMatch` is unique per receipt, so a receipt is never matched twice. The bank line is set to `MATCHED` (linked to the receipt's ledger entry), so `/finance/bank` agrees. **No payment record is ever created.**

### Screens

- **Finance: Today (`/finance/today`, screen 1).**
  - Money to collect for events in the next 7 days, with collected of total.
  - "Act now", most urgent first: already with the MD, then the earliest deadline, then the soonest event.
  - The unmatched-receipts banner linking to the Daily close, then "Waiting" (asked or dated), then "Due next" (instalments).
  - For the MD: "Needs the MD" and "Corporate credit waiting for you".
  - Red appears only with words ("Late", "With the MD"). "Nothing needs action right now" when empty. One column, usable on a phone.
- **Daily close (`/finance/daily-close`, screen 2).**
  - Import the statement, then see "X of Y receipts matched to the bank".
  - Each thing that did not match has the screen's two answers:

    | Row | Answers |
    |---|---|
    | In the bank, no receipt | "Yes, match it" (when there is a suggestion) / "Ask Sales"; also "Not a new customer payment" with a note |
    | Cash not in the bank | "Deposited, add slip" / "Bank it tomorrow" |
    | Receipt, but no money | "Ask who made it" / "Bank is delayed" |

  - "Close the day" stays off while anything is unexplained ("N left to explain"), and the server refuses too (test 8).
- Both pages are in the menu next to the step-2 links (Payables & Assets). Finance and the MD only.

### Also from §7

- **Cash limit.** In `recordPayment`, while the switch is on, a cash receipt is refused if it would take one customer's event above ₹1,99,999 in cash. "Event" means this invoice plus any invoice on the same booking or quotation.
- **Duplicate check.** The same vendor with the same amount within 30 days raises a warning item.

## Schema (additive, reversible)

Five new tables in one block headed `// ---- finance-ops step 3 ----`:
- `FinChaseItem`
- `FinCustomerReminder`
- `FinReceiptMatch`
- `FinReceiptExplanation`
- `FinDailyClose`

Corporate credit uses step 4's `FinCorporateCredit` (the step-3 `FinCreditTerm` table was dropped when the steps were joined, before either reached production).

One nullable column on an existing table: `VendorBill.dueDate` (`@db.Date`, the IST calendar day the vendor must be paid). Existing bills stay null. No other existing table or column changed, and no `@unique` was added to an existing table.

There are two new `HrOpsSetting` keys:
- `finops.chaseSince`: the day chasing started.
- `finops.reminderTemplate`: the WhatsApp template name. It is empty by default.

Down: [migrations/step-3.down.sql](migrations/step-3.down.sql). Rehearsed down then up on a copy of the local test database.

## Files outside step 3's own that were touched (small, and why)

- `src/actions/payment.actions.ts`: the cash limit, only while the switch is on.
- `src/lib/finance/reconcile.ts`, `src/actions/finance-bank.actions.ts`: read the statement's Balance column into the existing `runningBalance`.
- `src/lib/hr-ops/outbox.ts`: `Fin…` entity types belong to the `finance_ops` module.
- `src/lib/hr-ops/server/engine-runner.ts`: finance messages whose subject is no longer live are skipped.
- `src/lib/hr-ops/server/tick.ts`: run the finance tick when `finance_ops` is on, even if every HR switch is off.
- `src/config/navigation.ts`, `src/lib/nav/app-routes.ts` (generated): the two pages.
- `src/lib/hr-ops/server/engine-runner.ts`: `outboundLive()` exported, so customer reminders use the same sandbox rule as the outbox.
- `src/lib/customer-notify.ts`: `customerLogins()` exported, so reminders honour the same WhatsApp switch-off as every other customer message.
- `src/actions/vendor-bill.actions.ts` and the Vendor Bills page (`/payouts/bills`): the due date. It is entered on a new bill and set or cleared on an existing one, which an approved bill keeps its approval through. It is shown and kept only while `finance_ops` is on.

No step-2 lock behaviour changed.

## Decisions made (default picked)

- **S1. A slip is a stored item, not a computed list.** Calls, asks, dates and the MD's decision need somewhere to live. An item resolved automatically comes back if the slip returns (a payment cancelled). An item Finance closed by hand does not.
- **S2. Customer reminders go by WhatsApp, log-only until switched on** (owner decided 22 Dec: template wording approved, channel WhatsApp; not yet submitted to WhatsApp).
  - **When a reminder is sent.** A reminder is sent only if all of these hold when it is written:
    - `finance_ops` is on;
    - outbound is live: production, `HR_OPS_OUTBOUND_LIVE=1`, and the HR-ops `outbound` switch (the outbox's sandbox rule);
    - a template name is saved in `HrOpsSetting` `finops.reminderTemplate` (empty by default).

    Otherwise the reminder is `LOGGED` and never goes out later. Turning sending on does not release a backlog: only reminders written from then on are `QUEUED`.
  - **At most once.** A worker claims the row (`QUEUED` to `SENDING`) with a conditional update before it sends. Four workers at once send one message (tested). A claimed row is never retried.
  - **The result** is recorded as `SENT`, `FAILED` or `SKIPPED`, with the reason. A copy goes into the contact's WhatsApp history.
  - **Re-checked just before sending.** The reminder is skipped, not sent, if:
    - the invoice is no longer open, or nothing is owed;
    - the booking is cancelled;
    - the customer has no phone number;
    - the customer switched WhatsApp payment messages off (Settings, Notifications, `payment_due`, the same check every other customer message uses);
    - it is more than a day old.

    It never asks for more than is still owed.
  - **The template values are positional, in this order:** amount, due date, event date, link (`{{1}}` to `{{4}}`). A test pins the order.
- **S3. Only the latest reminder stage reached is sent.** A booking made 5 days before gets the 7-day reminder at most, never three at once. A reminder goes from 10:00 on its day.
- **S4. Reminder amount.** At 15 and 7 days it is whatever is still unpaid of the part payment (everything due by 15 days before). At 3 days it is the whole balance. Without instalments it uses the shared 30/50/20 terms (F11, owner confirmed 22 Dec).
- **S5. "Less than 75% paid 15 days before" means the 15-day instalment is unpaid** (F11).
- **S6. Vendor bills have a due date** (owner decided 22 Dec), on `VendorBill.dueDate`.
  - **A bill with no due date is due 7 days after approval** (owner confirmed, F19). `VendorBill.dueDate` is the only place a bill's due date is kept; the forecast, the chasing and the Vendor Bills page all read it through `billDueDay()` (`src/lib/finance-ops/bill-due.ts`). The page shows the default date with "7 days after approval".
  - **Bill without order or proof:** reaches the MD at 10:00, 2 days before the bill is due, or on the working day before that when it falls on a Sunday. It goes at once if that moment has passed. A draft bill with no due date keeps the 3-working-day rule.
  - **Undated bills and "due within 3 days":** only bills approved since chasing started are chased on the 7-day default, so switching on does not raise an item for every old approved bill.
  - **Vendor bill due within 3 days:** a new item when what is still owed (less netted advances and anything already in a pending or approved run) is above zero. Finance sees it from 10:00, 3 days before. It reaches the MD at 10:00 the day before, through the 11:00 summary. It stays, marked late, until it is paid, put in a run or cancelled.
  - **Days are calendar days:** stored as `@db.Date` and read as the YYYY-MM-DD day.
- **S7. Not built in step 3:**
  - "Owner payout or tax due within 3 days": owner payouts and tax carry no due date (F9). Vendor bills are covered (S6).
  - "Extras recorded but not billed" and "Event not closed 7 days after": these need event closing, built in step 4.
- **S8. Matching certainty** is as described above. A bank line may sit from a day before to 3 days after the receipt. Two or more possible matches, or 2–3 days apart, become a suggestion.
  - **The first statement after switching on** covers days before chasing started. Matching looks at receipts from 7 days before that day, so those lines match their receipts instead of showing as "In the bank, no receipt". The older receipts are used only to match; they are never chased or counted. Bank lines imported before chasing started are left to the bank module.
- **S9. Cash is deposited, not matched** (owner confirmed 22 Dec: the deposit slip in the Daily close is enough). Finance records the deposit slip in the Daily close. The bank's cash-deposit line is then answered "Not a new customer payment: cash deposit".
- **S10. A receipt made today needs no explanation until the next working day** (the bank lags). Cash received today does.
- **S11. Timing of the MD message for an unmatched receipt.** It goes at 18:30 the working day after the close it should have been explained in. This follows the screen's wording ("still unmatched tomorrow at 18:30 goes to the MD") rather than 19:00.
- **S12. The MD's 11:00 summary is sent only when something needs the MD.**
- **S13. Older records are not chased.** Receipts, bank lines and closes are chased only from the day step 3 first runs (`finops.chaseSince`), so switching on does not flood Finance with old receipts. Money owed for events is chased for every open invoice.
- **S14. Asking someone with no employee record** sends only a message; the item still shows who it waits for. The message links to the HR task only when HR tasks are switched on, and HR task reminders only run with that switch on.
- **S15. Only Finance closes the day**, once per day, for today only. The MD cannot close for Finance.
- **S16. Sales Head after 2 calls** means the head of the lead's sales team, else every active Sales Head.
- **S17. Pages refresh on load.** Finance: Today runs the tick before showing, and the Daily close matches before showing. Both are keyed, so running them again is harmless.
- **S18. Duplicate bills compare vendor and amount only.** The CRM's bill number is generated by the system, and the vendor's own bill number is not stored. The same-reference check is ready for when it is.

## Owner decisions

All confirmed on 22 Dec.

1. **Customer reminders.** Template wording approved, channel WhatsApp (S2). Built, and still off. To switch on:
   1. Submit the template to WhatsApp (below) and wait for approval.
   2. Save its exact name in `HrOpsSetting` `finops.reminderTemplate`.
   3. Production must have outbound live and `finance_ops` on.

   Template to submit:
   - Name: `vg_payment_due_reminder`
   - Category: **Utility**
   - Language: **English (en)**
   - Body, on two lines (WhatsApp rejects a body that ends with a variable, so "Thank you." follows the link on its own line, with no full stop after the link):
     ```
     Veloria Grand: a payment of {{1}} is due by {{2}} for your event on {{3}}. Pay here: {{4}}
     Thank you.
     ```
   - Sample values: `₹80,000`, `Fri, 5 Mar`, `Sat, 20 Mar`, `https://app.theveloriagrand.com/pay/abc123`
2. **Bills carry a due date** (S6). Built.
3. **Cash:** the deposit slip in the Daily close is enough (S9). No change.
4. **Payment schedule** 30/50/20.
5. **Cash warning level** ₹5L, used in step 4.
6. **When the MD is away,** nobody else approves. The run waits, and the MD is reminded every working day at 11:00 until it is decided. Built.

## Known gaps

- No bank or gateway feed: statements are imported by file. Razorpay settlements (paid out net of fees) are not matched to bank lines; Razorpay receipts count as matched to the gateway.
- `FinReceiptMatch`, `FinReceiptExplanation` and `FinDailyClose` are append-only in the app (no edit or delete actions) but have no database trigger yet.
- **Still off:** customer reminders send nothing until the template is approved, its name is saved, and production outbound is live.
- **Owner payouts and tax** have no due date, so "owner payout or tax due within 3 days" is not built.
- **Due dates on bills raised automatically from a quotation** start empty, so they are due 7 days after approval unless Finance sets a date on the Vendor Bills page.
- **"Bill due soon" and runs.** The item counts money already in a run as handled. A payment taken out of a run before it is paid brings the item back on the next tick.
- The cash limit is checked by the app only. Two cash receipts recorded at the same moment could pass together.
- The existing bank import treats two identical lines in one file (same day, description, amount and reference) as one. This was already the case before step 3.
- The bank balance for screen 3 is the running balance on the latest line (step 2's `latestBankBalance`). Lines from one file share a date and an insert time, so with several lines on the last day the pick among them is not guaranteed to be the last line of the file. Step 4 should read it per account, by file order.
- Integration suites that count CEO or Management holders fail on a test database left with grants from earlier runs; on a fresh `_test` database all 31 files pass (320 tests, 23 Dec, steps 2–4 joined) (several HR-ops suites leave active grants, so a second run on the same database fails). The step-3 suite revokes its own grants afterwards.
- Property leads seeing money due on their own events, the five numbers, "My numbers" and the forecast warning are step 4.
- The two pages were type-checked and covered by tests, not looked at in a browser.
