# Finance-ops audit (step 1)

Done 22 Dec 2026. Read-only: code on `main` (ffaf1775) and counts from the live database. No customer or vendor names are recorded here; the lists for the team to complete are given to the owner directly.

## 1. What already exists (reuse, do not duplicate)

| Area | Record / code | State |
|---|---|---|
| Customer receipts | `Payment` (linked to `Invoice`), `Installment` | The only receipt record. 186 completed in live data (105 UPI, 75 cash, 6 Razorpay). |
| Payment schedule | `PAYMENT_TERMS` in `src/lib/sales/quotation-calc.ts` | **30 / 50 / 20**: 30% at booking, 50% 15 days before, 20% 2 days before. Not the spec's 25/75/100 (owner decision 5). |
| Receipt to customer | `notifyCustomerOfPayment` (`src/lib/payments/apply-capture.ts`) | Already sends every receipt to the customer (push, WhatsApp, email). |
| Payments out | `Payout` (VENDOR_PAYMENT, OWNER_PAYOUT, COMMISSION; PENDING → APPROVED → PAID) | The single outgoing-payment record. **0 rows live.** Marking it PAID posts the ledger once (`postPayoutPaid`). |
| Vendor bills | `VendorBill` (DRAFT → APPROVED), from a quotation line or typed in | 9 live, all cancelled. |
| Vendor payment (PR #75) | `recordVendorPayment` | Creates the payout already PAID, with the same person as creator and approver. |
| Ledger | `FinJournalEntry` / `FinJournalLine`, bridges keyed on the source record | 365 entries; posting is idempotent per source record. |
| Bank | `FinBankAccount` (1), `FinBankTxn` (0 lines; re-imports de-duplicated by `dedupeHash`), `FinBankStatement` (0) | CSV import and auto-match exist at `/finance/bank`; never used. |
| Event profit | `/finance/reports/event-profitability` | Exists; checked again in step 4. |
| Cash forecast | `/finance/cash-flow` (13 weeks) | Exists; checked again in step 4. |
| Approval engine | `ApprovalRule` / `ApprovalRequest` | Exists, not used for payments. |
| Foundations | HR-ops roles (`HrOpsRoleGrant`), calendar (`src/lib/hr-ops/calendar.ts`), append-only audit (`HrOpsAuditEvent`), outbox (`HrOpsDelivery`), switches (`HrOpsFlag`) | Reused by finance-ops (DECISIONS F1–F4). |

Where the books are kept (owner decision 6): the in-app ledger receives automatic postings, and `/finance/reports/tally` exports to Tally. Whether the accountant works in Tally is **for the owner to confirm**.

## 2. Gaps against the three locks

1. **Nobody pays alone.**
   - The `FINANCE` role carries every admin permission, including `payouts:approve`, so Finance can approve today.
   - `recordVendorPayment` lets one person create and pay.
   - There is no MD role; the HR-ops `CEO` grant is the nearest.
   - Nothing cancels an approval when the amount changes, and no bank account is tied to an approval.
2. **No proof, no payment.**
   - There is no record that a vendor's work was done. Ops confirms beforehand (vendor accepted; readiness sign-off), never afterwards.
   - "Order" exists only as a quotation vendor line (quantity × unit cost) or a booking-vendor agreed rate. `WorkOrder` has no total.
   - The vendor record has **no bank account fields**, so a bank-details change cannot be detected.
3. **No receipt can be edited, deleted or back-dated.**
   - The app has no edit or delete action for receipts, but there is no database guard.
   - The payment date can be set back to the start of the current month plus 3 days (`parsePaidOn`).
   - Live data shows none back-dated by more than a day, and none edited after creation.

Other gaps:
- There is no cash limit (₹1,99,999) anywhere.
- The duplicate check is same vendor, amount and type within 7 days; it ignores the vendor's bill number.
- A refund is one step.

## 3. Bookings, values and payment schedules

The spec's step 1 asks that every confirmed future booking has a value and dated instalments.

- **`Booking` table:** 2 confirmed future bookings. Both have a value, an invoice and instalments.
- **But most events never become a `Booking`.** Of 140 invoices, 88 have no booking.
- **Won leads with an event date still to come: 21.**
  - **17** have no live invoice raised from a quotation.
  - **2** have no booking value.
  - These 17 are the list for the team to complete, given to the owner.
- **Invoices with no event date at all: 47** (no booking and no quotation link), so they cannot be chased by event date.
- **Pending instalments: 44**, all on the 30/50/20 schedule.

**So "event" for finance-ops must come from the won lead and its quotation and invoice, not from `Booking` alone.** Steps 3 and 4 depend on this (DECISIONS F6).

## 4. Roles in live data

Active users by role:
- Sales Exec 5, Super Admin 4, Event Coordinator 4, Sales Head 3, Operations 3
- Admin 2, Customer Relationship Manager 2, Client 2, Venue Owner 2
- Staff 1, Finance 1

HR-ops grants: the owner holds CEO and acts as MD.
