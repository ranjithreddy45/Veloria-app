# Finance-ops step 4: forecast, event profit, five numbers, screen 4

Spec: [SPEC.md](SPEC.md) §4, §6, §7, §8 step 4. Branch `finance-ops/step4`, built on `finance-ops/step1-2`. Not merged, not deployed. Everything sits behind the existing `finance_ops` switch. While it is off, no existing page changes.

## What was built

**The five numbers (spec §4).** The scoring is a pure function, `scoreFive` in `src/lib/finance-ops/five-numbers.ts`, with unit tests.
- Points = actual ÷ target × points, capped at the full points.
- Number 5 is scored differently: on time gets full points, up to 2 days late gets half, later gets none.
- A number with no records is left out, and its points are spread over the rest in proportion.
- Test 10's worked example gives 25.7, 19.0, 18.4, 8.3 and 7.5, total 79.

How each number is counted:
1. **Events fully paid 3 days before.** Counts events held this month, up to today.
   - The deadline is 3 days before the event.
   - An event booked less than 3 days before must be paid in full at booking.
   - An MD-approved corporate credit moves the deadline to the credit date. Before that date the event is never late (test 9).
   - An event the MD let run unpaid still counts as late, because only the day the money came in matters.
2. **Receipts matched next day.** Counts receipts recorded this month, matched by the end of the next working day. Finance's calendar is used: Sunday off.
   - Today's matching state is read like this: a Razorpay receipt is its own gateway entry. Any other receipt counts as matched when a `FinBankTxn` (MATCHED or RECONCILED) points at its RECEIVABLE ledger posting.
   - The match time is the bank line's import time, because the table has no match time. Step 3 can supply a better one through `receiptFacts` in `server/money.ts`.
3. **Bills, owners and taxes paid on time.** Counts payments due this month: recorded payments due, plus approved vendor bills.
   - A bill still waiting on Event Operations' confirmation is "waiting", not late.
   - If the work was confirmed after the due date, Finance is judged against the next Monday or Thursday run after the confirmation.
   - If a payment went into a run before its due date but the MD approved it late, Finance is judged from the next run after the approval.
4. **Event profit ready in 7 days.** Counts events whose 7 days ended this month. Done means a `FinEventClose` dated within the 7 days.
5. **Last month closed by the 5th.** Read from `FinPeriod` (Indian financial year, April = 1). The closed date is `closedAt`.
   - While the month is still open and within the 2 grace days, the number is left out.

Every number opens its records at `/finance/money/{paid|matched|on-time|profit|close}`.

**The first month is trial mode.** The month the screen is first opened is saved as `finops.trialMonth`. That month shows the label "Trial month: numbers shown, not used for ratings". Scores never trigger pay or discipline.

**Cash forecast (spec §7, test 11).** The arithmetic is in `cashForecast` in `src/lib/finance-ops/forecast.ts` (pure, tested). The records are loaded by `forecastLines`.
- **Bank balance:** the latest imported statement (`latestBankBalance`). With none imported, it says "not known" (F10).
- **Coming in:** unpaid instalments (30/50/20 `PAYMENT_TERMS`, through the collections `paymentSteps`) that are due between today and month end, on events that have already paid something.
  - Bookings without an advance are left out.
  - Money already overdue is left out.
- **Going out:**
  - approved unpaid payouts, on their run day;
  - payouts waiting for the MD in an open run;
  - the unpaid rest of approved vendor bills, on their due date;
  - recorded payments due (tax, rent, salaries, utilities, owner payouts).
  - Outgoing payments that are already overdue are counted today.
- The screen shows the lowest day and a warning below the MD's level (default ₹5L).
- `/finance/cash-flow` gains a link to this forecast. With the switch on, that page is limited to the MD and Finance.

**Event profit (spec §7).** Profit = billed before GST − (vendor + food + staff + other direct cost). It is labelled "before owner share and overheads".
- **Events:** booking, else the won lead behind the quotation, else the invoice (F6).
- **Vendor and food cost:** approved vendor bills linked by booking or quotation. A bill counts as food when its category or description says food, catering, kitchen, menu or meal.
- **Agreed but not yet billed:** booking-vendor agreed rates. These are estimates until the event is closed.
- **Unbilled vendor payouts:** paid or approved vendor payouts with no bill.
- **Staff:** rostered hours × hourly rate (reuses `estimateStaffCost`).
- **Other:** commissions.
- **Owner's share:** shown apart, with the overheads due this month. A vendor cost of 0 is never flagged as missing.
- **Closing:** Finance closes an event with "Close with final cost". The figures are frozen in `FinEventClose`, which is never edited.
- `/finance/reports/event-profitability` links to the new view. Its own report is unchanged.

**Screen 4: Money at a glance**, at `/finance/money`.
- **Headline:** follows fixed rules. Overdue money comes first: money still due from finished events, then any other overdue money. Then cash: unknown, below the warning level on a given day, or "safe to month end".
- **Cash card:** today, coming in, going out, left at month end, and the lowest day.
- **Five numbers:** a table, or stacked blocks on a phone.
- **"Needs you":**
  - payment runs ready (links to `/finance/approve-payments`);
  - vendor bank accounts waiting for approval;
  - corporate credit to approve (an approve button on the screen);
  - events in the next 2 days with money unpaid;
  - cash below the warning level.
- **Events held, by property:** with money still due and profit.
- **Red:** used only with words ("below target", "unpaid", "Late").
- **Previous months:** available through `?month=`.

**Other pages:**
- `/finance/money/forecast`: every forecast line and the balance day by day.
- `/finance/money/events`: profit for each event, filterable by property.
- `/finance/money/known-payments`: Finance and the MD add payments due. Finance marks them "paid today". The paid date cannot be typed, so it cannot be back-dated.
- `/finance/money/settings`: the MD's targets and warning level.
- `/collections/events`: money due on events, for property leads.

**Access (spec §7, test 12).**
- `canSeeMoney` = the MD (unscoped CEO grant) or Finance (FINANCE grant or the CRM Finance role). Every money page and action checks it on the server. Admin and Auditor roles without these grants do not see the bank balance or the forecast once the switch is on.
- Property leads (the venue-scoped Customer Relationship Manager role) see only events at their allocated venues on `/collections/events`, with no bank balance, forecast or payments. Sales users are refused.
- Only the MD edits targets and the warning level, and only the MD approves corporate credit. Credit that Finance records waits for the MD; credit the MD records is approved at once.

## Schema (additive)

One block in `prisma/schema.prisma` headed `// ---- finance-ops step 4 ----`. There are three new tables with plain id references:
- `FinCorporateCredit`
- `FinDuePayment`
- `FinEventClose` (unique `eventKey` on this new table only)

No existing table changed. Targets, warning level and trial month are `HrOpsSetting` rows (`finops.targets`, `finops.warningLevel`, `finops.trialMonth`).

Down: [migrations/step-4.down.sql](migrations/step-4.down.sql). It was rehearsed on a copy of the test database: down removed the 3 tables, `prisma db push` put them back, and `prisma migrate diff` then showed no drift.

## Tests

- **Unit:** `src/lib/finance-ops/five-numbers.test.ts` (14 tests, including test 10 and the test 9 rule) and `forecast.test.ts` (11 tests).
- **Integration:** `src/actions/finance-ops-money.integration.test.ts` (6 tests):
  - test 11: ₹11.6L + ₹18.4L − ₹21.0L = ₹9.0L, with the advance, no-advance and overdue rules;
  - test 9, through the actions and the MD's approval;
  - closing an event and the MD-only settings;
  - test 12: sales refused; Finance and the MD allowed; a property lead sees own venues only; and with the switch on, `getBookings` and `recordPayment` still work.
- Time is passed in. The records sit in a far-future month, so other files' data stays outside the forecast window.
- At the end, the file revokes its CEO and Finance grants, because the grievance tests count CEOs.

## Decisions taken (default in use)

| # | Decision | Default |
|---|---|---|
| S4-1 | Vendor bill due date when none is recorded | 7 days after approval (`VENDOR_BILL_DUE_DAYS`). Finance can set one per bill as a "payment due". |
| S4-2 | Food vs vendor cost | By the bill's category or description (food, catering, kitchen, menu, meal). |
| S4-3 | Billed amount for profit | Issued invoices, before GST. |
| S4-4 | Forecast horizon | Today to the end of this month, as on the screen. |
| S4-5 | Receipt match time | The bank line's import time (no match timestamp exists yet). Razorpay counts as matched on receipt. |
| S4-6 | "Property lead" | The venue-scoped Customer Relationship Manager role and its venue allocation. |
| S4-7 | Trial month | The first month the screen is opened while the switch is on. |
| S4-8 | Number 5 while the month is still open | Left out until 2 days after the target day, then 0. |
| S4-9 | Who may give corporate credit | Finance records it; it counts only after the MD approves. |
| S4-10 | Overdue outgoing payments in the forecast | Counted today. |

## Owner decisions to confirm

1. Vendor bill payment terms (S4-1): 7 days after approval, or per vendor?
2. Should Admin and Auditor keep seeing `/finance/cash-flow` once the switch is on? Spec §7 says the MD and Finance only, and that is how it is built.
3. Is the Customer Relationship Manager the "property lead"? Property Managers have no venue allocation today.
4. Owner payout dates: recorded by hand as payments due (statement by the 5th, payout by the 10th, unless the agreement says otherwise). Nothing reads agreements yet.

## Known gaps

- Taxes, rent and salaries are tracked as payments due for the forecast and number 3, but they still do not go through payment runs (F9).
- Number 2's match time is approximate until step 3 adds bank matching with a timestamp. `receiptFacts` is the one place to change.
- Unpaid events 2 days out show on the MD's list with "Open invoice". The "pay by a date or allow" decision belongs to step 3's chasing.
- The menu links ("Money at a glance", "Payments due" under Payables & Assets; "Money due on events" under Billing) are permission-based. Users who are not allowed see a plain "not for your role" page.
- Merge note for step 3: event loading lives in `loadFinEvents` (`src/lib/finance-ops/server/money.ts`). If step 3 builds its own event list, merge them into one.
