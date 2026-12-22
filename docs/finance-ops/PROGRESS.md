# Finance-ops: where it stands

Spec: [SPEC.md](SPEC.md) · decisions: [DECISIONS.md](DECISIONS.md) · audit: [AUDIT.md](AUDIT.md) · data: [DATA_MODEL.md](DATA_MODEL.md)

## Status (22 Dec 2026)

Branch `finance-ops/step1-2`. Not merged, not deployed. The `finance_ops` switch is off by default, and while it is off nothing behaves differently.

| Step | State |
|---|---|
| 1. Audit | Done: [AUDIT.md](AUDIT.md). The owner was given the list of won leads with a future event that have no invoice or no value; names are not committed. |
| 2. Three locks, payment runs, screen 3 | Built and reviewed; review fixes in (DECISIONS F14–F16). Tests 1–4, the receipt lock and the review fixes pass on a local `_test` database (19 tests in `src/actions/finance-ops.integration.test.ts`). |
| 3. Reminders, bank matching, screens 1–2 | Not started. |
| 4. Forecast, event profit, five numbers, screen 4 | Not started. |

## What step 2 added

- **Lock 1, nobody pays alone:** only the MD (an unscoped HR-ops CEO grant) approves, never the person who prepared the payment, and only inside a payment run (`/finance/approve-payments`, screen 3). The old Payouts approve button and the one-step "record vendor payment" are refused while the switch is on. A change to an approved amount, vendor or bank account cancels the approval. A payment is paid only from approved, unheld, at the approved amount, and is final once paid.
- **Lock 2, no proof, no payment:** a vendor payment enters a run only with an approved order (quotation line or agreed rate), an approved bill, and Event Operations' confirmation, all agreeing on vendor and amount. The confirmer cannot be the preparer or the bill's author.
- **Changed bank details:** a new vendor bank account holds every unpaid payment to that vendor, approved ones included, until Finance records a call on the number already on file and the MD approves the account. Payments already approved then go back to the MD.
- **Lock 3, receipts:** with the switch on, a receipt cannot be back-dated, edited or deleted, and can only be cancelled or refunded with a reason.
- Every lock is enforced in the server actions and again by database triggers (`src/lib/finance-ops/db-guards.ts`), so a forgotten check or a direct API call cannot get round it.
- Pages: `/finance/payment-runs` (Finance prepares runs, bank accounts; Event Operations confirms work) and `/finance/approve-payments` (MD). Both are in the menu under Payables & Assets.
- Roles: HR-ops roles `FINANCE` and `EVENT_OPERATIONS` (granted in HR-ops settings). The CRM Finance role also counts as Finance (Finance can never approve). Event Operations needs the grant. While the switch is on, only the CEO can switch it off or grant these roles.

## Before switching it on (owner)

1. Approve the PR, then a deploy (backup first). The schema change is additive: 8 nullable `Payout` columns, 3 new tables, 2 new enum values.
2. Rehearse the up and down SQL on a copy of the production database (done locally on a copy of the branch schema; the down file is [migrations/step-2.down.sql](migrations/step-2.down.sql)).
3. In HR-ops settings: give the owner the CEO grant (already held), and grant FINANCE and EVENT_OPERATIONS to the right people.
4. Add each active vendor's bank account (Finance adds it, records the call, the MD approves it). Until a vendor has an approved account, its payments show as held.
5. Turn on "Finance controls". Turning it on installs the database guards first.

## Owner decisions

Answered 22 Dec 2026: schedule stays 30/50/20; cash after closing may take the previous working day; cash warning ₹5L; when the MD is away the run waits and the MD is reminded daily until it is decided. Step 3: WhatsApp payment reminders approved (off until the template is approved), vendor bills get a due date, a deposit slip is enough proof for cash (F18). Still open: where the books are kept (owner not sure; the Tally export stays). Vendor advances are paid outside a run with a reason and the MD's approval (F20).

## Known gaps

- Taxes, utilities and rent in runs: step 4 (F9). Today only vendor, owner and commission payouts go through runs.
- The bank balance on screen 3 comes from the latest imported statement. None has been imported yet, so the screen says so (F10).
- Event Operations users need the `payouts:read` permission to see the menu link; otherwise share `/finance/payment-runs` directly.
- Older bug found in review (a bad Razorpay signature could mark a completed payment FAILED without a login): fixed separately in PR #140, live 22 Dec 2026.
- 13 integration test files could not load locally because `nodemailer` is not installed in this worktree; CI runs them.
