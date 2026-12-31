# Finance Accountability: Build Spec

Save as `docs/finance-ops/SPEC.md` in the CRM repo (`ranjithreddy45/Veloria-app`).

Follow the working rules, safety rules and stop points in `docs/hr-ops/SPEC.md` sections 0.2 and 0.3. Reuse the shared foundations in its section 2: roles, business calendar, audit log, notifications.

## 1. The idea

Finance answers for three things: **money comes in before the event, money goes out only with proof, and the Managing Director (MD) always knows the true position.**

Keep it this small:

- **Five numbers**, calculated from records. Nobody types them.
- **One daily input**, the Daily close, about 5 minutes.
- **One action list** for what has slipped.
- **Two payment runs a week**, approved by the MD on a phone.

This is a control layer, not accounting software. Do not build a ledger, GST returns or payroll here. A larger Finance module was specified earlier. Check whether any of it exists, extend what does, and never create a second record of the same payment. If the books are kept in other software, link to it; do not copy it.

Scope: Veloria Grand (BillionEvents Hospitality) only.

## 2. Three locks

These matter more than any screen. The server enforces them, for every role.

1. **Nobody pays alone.** Finance prepares, the MD approves. Finance cannot approve, and an approved amount or bank account cannot be changed without fresh approval. The CRM approval moves no money, so the owner should also set the bank account so that Finance creates a transfer and the MD releases it.
2. **No proof, no payment.** A vendor payment enters a run only with an approved order, a bill, and confirmation from Event Operations that the work was done. The three must agree on vendor and amount. The person who confirms the work cannot be the person who prepares the payment.
3. **No receipt can be edited, deleted or back-dated.** Corrections are new entries with a reason. The customer automatically receives every receipt on the registered number, so a wrong amount gets noticed.

**Changed bank details:** hold every payment to that vendor until someone calls the vendor on the number already on file, records the call, and the MD approves the new account.

## 3. Who owns what

| Money | Owner |
|---|---|
| Advance at booking | Sales |
| Everything due after the advance, extras included | Finance |
| Recording extras on the event day | Event Operations |
| Confirming that a vendor's work was done | Event Operations |
| Discounts, unpaid events, refunds outside policy, all vendor payments | MD |

This replaces the "Event within 3 days, balance unpaid" row in `docs/sales-ops/SPEC.md` section 4: Finance owns the balance. The Sales Head is asked to help once Finance has called twice.

**Fairness:** time lost waiting for the MD, Sales or Event Operations is not counted against Finance. It is shown against the person it waited for.

## 4. The five numbers

Points for each = actual ÷ target × points, never more than the full points, except number 5. Total is 100. Only the MD edits targets.

| # | Number | Formula | Target | Points |
|---|---|---|---|---|
| 1 | Events fully paid 3 days before | Events held this month that were fully paid 3 days before the event ÷ events held this month | 100% | 30 |
| 2 | Receipts matched to bank next day | Receipts matched to a bank or gateway entry by the end of the next working day ÷ all receipts due for matching | 100% | 20 |
| 3 | Bills, owners and taxes paid on time | Payments made by the due date ÷ payments due | 95% | 20 |
| 4 | Event profit ready in 7 days | Events closed with final cost within 7 days ÷ events whose 7 days ended this month | 90% | 15 |
| 5 | Last month closed by the 5th | On time: full points. Up to 2 days late: half. Later: none | 5th | 15 |

- Corporate customers with a purchase order and approved credit are due on their credit date, not 3 days before the event.
- Bookings made less than 3 days before the event must be fully paid at booking.
- An event the MD allowed to run unpaid still counts as not paid on time.
- A bill sent back because of missing proof is not late for Finance while it waits on someone else.
- Leave out any number with no records in the period and spread its points across the rest.
- **Finance is not scored on profit.** Finance reports it; pricing and event cost belong to others.
- Finance and the MD see the same numbers. Every number opens the records behind it.
- Scores support decisions. They never trigger pay changes or disciplinary action automatically.

## 5. What the system chases

The customer is reminded automatically 15, 7 and 3 days before the event, with the amount and a payment link.

| What slipped | Finance | MD |
|---|---|---|
| Less than 75% paid 15 days before the event | Call the same day | After 3 working days |
| Balance unpaid 3 days before the event | Call the same day; Sales Head after 2 calls | 2 days before: pay by a date, or allow |
| Event over, money still due | Call the next working day | After 3 working days |
| Extras recorded but not billed | Bill the same day | After 2 working days |
| Receipt not matched to the bank | Explain in the Daily close | At the end of the next working day |
| Cash received, not deposited | Deposit the next banking day | One day after that |
| Bill without order or proof | Ask the person responsible | 2 days before the bill is due |
| Payment, owner payout or tax due within 3 days | Put it in the next run | One day before it is due |
| Event not closed 7 days after | Close it | After 10 days |
| Daily close not sent by 18:30 | Reminded at 18:30 | At 10:30 the next working day |

- Working hours for Finance: 10:00 to 19:00, Sunday off.
- Every item needs one action: do it, ask the person responsible, or give a date. A date can be moved once.
- When Finance asks someone, that person gets a task with a deadline, and the item shows who it is waiting for.
- The MD gets **one summary a day at 11:00**. Immediate messages only for: an unpaid event 2 days away, changed vendor bank details, cash not deposited on time, and a forecast below the warning level.

## 6. Screens

The four designed screens are in `docs/finance-ops/screens/` as HTML source (sample data; written for a design tool, so read them, do not run or copy the code). Match their layout, wording and order using the CRM's own components and design system.

1. **Finance: Today.** What is still to collect for events in the next 7 days, "Act now" list with the most urgent on top, what is due next.
2. **Finance: Daily close.** Receipts are matched automatically. Finance explains only the ones that did not match, then closes the day.
3. **MD: Approve payments.** Payments that passed every check, ready to approve together, with the bank balance left afterwards. Payments the system held are listed with the reason and cannot be ticked.
4. **MD: Money at a glance.** One plain sentence, cash today and to the end of the month, the five numbers, items needing the MD, and events held by property with money due and profit.

Rules:
- One main button per item. Buttons say exactly what happens.
- Red is only for something late, missing or below target, and never appears without words.
- The headline comes from fixed rules: money overdue first, then whether cash falls below the warning level.
- Usable on a phone. When nothing needs action, say so.

## 7. Details that decide whether it works

- **Bank data.** Import the bank and payment-gateway statement daily: by feed if one is available, otherwise by file upload inside the Daily close. Match on reference number first, then amount and date. Suggest uncertain matches; never match them silently.
- **Cash forecast.** Bank balance + dated balances from confirmed bookings − approved and known payments, salaries, rent, taxes and owner payouts. Leave out bookings without an advance, and money already overdue. Show the lowest day, and warn below the level the MD sets.
- **Event profit.** Billed amount − vendor, food, staff and other direct cost, by event. A vendor cost of 0 on a hall-only booking is correct, not missing. Show the owner's share and overheads separately; label this figure "before owner share and overheads" where it opens.
- **Payment runs.** Monday and Thursday. Statutory dues and emergencies can go outside a run, still with MD approval and a reason.
- **Owner payouts.** Statement by the 5th and payout by the 10th, unless the venue's agreement says otherwise. The agreement wins.
- **Cash limit.** Block cash receipts that take one customer's event above ₹1,99,999 in total. The company's CA confirms this limit and all tax dates.
- **Duplicate check.** Warn on the same vendor with the same bill number, or the same amount within 30 days.
- **Access.** Bank balance, forecast and payments: MD and Finance only. Property leads see money due on their own events.

## 8. Build order

| Step | Build | Done when |
|---|---|---|
| 1 | Audit bookings, receipts, invoices, vendors, bills and roles. List bookings with no value or no payment schedule for the team to complete | Every confirmed future booking has a value and dated instalments |
| 2 | The three locks, payment runs, screen 3 | Tests 1 to 4 pass |
| 3 | Reminders and chasing, bank matching, screens 1 and 2 | Tests 5 to 8 pass |
| 4 | Forecast, event profit, five numbers, screen 4 | Tests 9 to 12 pass |

Run the first month in trial mode: numbers visible, not used for ratings.

**Tests** (simulate time; use synthetic data; send nothing real):

1. Finance cannot approve a payment through a page, a link or the API.
2. A vendor payment missing the order, bill or proof cannot enter a run.
3. Changing a vendor's bank account holds its payments, including approved ones not yet paid.
4. Changing an approved amount cancels the approval.
5. An unpaid balance is chased at 15, 7 and 3 days, reaches the MD 2 days before, and stops once paid.
6. A receipt cannot be edited, deleted or back-dated. A correction keeps the original.
7. Importing the same bank statement twice creates no duplicates.
8. Unexplained receipts block the Daily close, and a missing close reaches the MD.
9. A corporate credit booking is not marked late before its credit date.
10. The five numbers can be recalculated by hand and match. Worked example: 12 of 14 events paid in time, 57 of 60 receipts, 28 of 32 payments, 3 of 6 events closed, month closed one day late. Points: 25.7, 19.0, 18.4, 8.3, 7.5. Total 79.
11. The forecast matches its records: ₹11.6L + ₹18.4L − ₹21.0L = ₹9.0L.
12. A sales user cannot open bank balance, forecast or payments. Existing booking and receipt features still work.

## 9. Owner decisions

Use the default and keep going. List these for the owner.

| # | Decision | Default |
|---|---|---|
| 1 | Cash warning level | ₹5L |
| 2 | Payments needing MD approval | All of them |
| 3 | Who approves when the MD is away | Nobody: the run waits |
| 4 | Finance working hours | 10:00 to 19:00, Sunday off |
| 5 | Payment schedule for customers | 25% at booking, 75% by 15 days before, 100% by 3 days before (SOP handbook draft) |
| 6 | Where the books are kept today | Unknown: find out in step 1 |
