# Finance-ops: where it stands

Spec: [SPEC.md](SPEC.md) · decisions: [DECISIONS.md](DECISIONS.md) · audit: [AUDIT.md](AUDIT.md) · data: [DATA_MODEL.md](DATA_MODEL.md)

## Status (23 Dec 2026)

All four steps are built, joined and reviewed. PRs: #138 (steps 1-2), #142 (step 3), #143 (step 4 and every review fix). The `finance_ops` switch is off by default, and while it is off nothing behaves differently. Live since 23 Dec 2026. The owner had the switch turned on on 23 Dec 2026 at 10:37 IST. The four fixes made before that are in F22; the one found just after is in F23.

| Step | State |
|---|---|
| 1. Audit | Done: [AUDIT.md](AUDIT.md). The team was asked about won leads with a future event and no invoice; names are not committed. |
| 2. Three locks, payment runs, screen 3 | Built and reviewed (F14-F16), advances outside a run (F20). |
| 3. Reminders, bank matching, screens 1-2 | Built and reviewed: [STEP3.md](STEP3.md). |
| 4. Forecast, event profit, five numbers, screen 4 | Built and reviewed: [STEP4.md](STEP4.md). |
| Accountability page (`/finance/accountability`) | Live since 23 Dec 2026 (F24). |
| Finance's tasks day by day, on Accountability | Built 27 Dec 2026 (F26), not live yet. No database change. |

The up and down SQL (step-2, step-3, step-4 down files) was rehearsed on a copy of the production schema on 23 Dec: 11 new tables, 10 nullable columns, 2 enum values; nothing removed. The enum values stay after the down. F22 adds one more nullable column (`FinDuePayment.bankPaidOn`; down file step-5).

## What step 2 added

- **Lock 1, nobody pays alone:** only the MD (an unscoped HR-ops CEO grant) approves, never the person who prepared the payment, and only inside a payment run (`/finance/approve-payments`, screen 3). The old Payouts approve button and the one-step "record vendor payment" are refused while the switch is on. A change to an approved amount, vendor or bank account cancels the approval. A payment is paid only from approved, unheld, at the approved amount, and is final once paid.
- **Lock 2, no proof, no payment:** a vendor payment enters a run only with an approved order (quotation line or agreed rate), an approved bill, and Event Operations' confirmation, all agreeing on vendor and amount. The confirmer cannot be the preparer or the bill's author.
- **Changed bank details:** a new vendor bank account holds every unpaid payment to that vendor, approved ones included, until Finance records a call on the number already on file and the MD approves the account. Payments already approved then go back to the MD.
- **Lock 3, receipts:** with the switch on, a receipt cannot be back-dated, edited or deleted, and can only be cancelled or refunded with a reason.
- Every lock is enforced in the server actions and again by database triggers (`src/lib/finance-ops/db-guards.ts`), so a forgotten check or a direct API call cannot get round it.
- Pages: `/finance/payment-runs` (Finance prepares runs, bank accounts; Event Operations confirms work) and `/finance/approve-payments` (MD). Both are in the menu under Finance controls, with the other finance-ops screens (F25).
- Roles: HR-ops roles `FINANCE` and `EVENT_OPERATIONS` (granted in HR-ops settings). The CRM Finance role also counts as Finance (Finance can never approve). Event Operations needs the grant. While the switch is on, only the CEO can switch it off or grant these roles.

## Before switching it on (owner)

1. Deploy with the switch off (backup first).
2. Give every vendor a phone number on file: the bank account call must go to it.
3. In HR-ops settings: give the owner the CEO grant (already held), and grant FINANCE and EVENT_OPERATIONS to the right people.
4. Add each active vendor's bank account (Finance adds it, records the call, the MD approves it). Until a vendor has an approved account, its payments show as held.
5. Turn on "Finance controls". Turning it on installs the database guards first and starts the chasing from that day.
6. Customer WhatsApp reminders are separate: they start only when the template `vg_payment_due_reminder` is approved, its name is saved in `finops.reminderTemplate` and the owner says start.

## Owner decisions

Answered 22 Dec 2026: schedule stays 30/50/20; cash after closing may take the previous working day; cash warning ₹5L; when the MD is away the run waits and the MD is reminded daily until it is decided. Step 3: WhatsApp payment reminders approved (off until the template is approved), vendor bills get a due date, a deposit slip is enough proof for cash (F18). Still open: where the books are kept (owner not sure; the Tally export stays), and whether the Auditor login keeps the ledger reports, which show the bank balance (F21). Vendor advances are paid outside a run with a reason and the MD's approval (F20).

## Known gaps

- Taxes, utilities and rent are recorded as known payments (step 4); only vendor, owner and commission payouts go through runs.
- An owner payment recorded as due and its payout count twice in the forecast until Finance links them on Payments due.
- Razorpay receipts are added to the bank figure in full, though the gateway pays out later and less its fees.
- A receipt with no matching bank line of its exact amount in the statement counts as new money.
- A refund that left the bank by the statement date but is recorded after it is taken off twice until the next statement.
- An owner payment and its payout are paired by amount only: with two owners owed the same amount, Finance must pick the right one.
- The bank balance is one account only.
- The bank balance on screen 3 comes from the latest imported statement. None has been imported yet, so the screen says so (F10).
- Event Operations users need the `payouts:read` permission to see the menu link; otherwise share `/finance/payment-runs` directly.
- Older bug found in review (a bad Razorpay signature could mark a completed payment FAILED without a login): fixed separately in PR #140, live 22 Dec 2026.
- Preparing a payout still shows any login with `payouts:read` what is left to pay on a bill.
