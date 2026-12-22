# Finance-ops data model

All additive. Existing records are reused; the new ones are prefixed `Fin`.

## Changed

`Payout` gains nullable columns (null until a run touches the payout):

| Column | Meaning |
|---|---|
| `runId` | The `FinPaymentRun` it is in. |
| `runAddedById` | Who put it in the run; never its approver. |
| `approvedAt`, `approvedAmount` | Set by the database when the MD approves; the amount is frozen. |
| `bankAccountId` | The `FinVendorBankAccount` the money goes to, fixed at approval. |
| `holdReason`, `heldAt` | Why the system holds it (`BANK_CHANGED`); null means not held. |
| `approvalCancelledAt`, `approvalCancelReason` | Set when a change after approval cancelled it. |

`HrOpsRole` gains `FINANCE` (prepares payments) and `EVENT_OPERATIONS` (confirms vendor work). The MD is the existing unscoped `CEO` grant.

`HrOpsFlag` key `finance_ops` switches it all on. A missing row means off.

## New

| Model | Holds |
|---|---|
| `FinPaymentRun` | One run per Monday/Thursday (`kind` RUN), or a payment outside a run with its reason (`OUTSIDE_RUN`). Status OPEN → SUBMITTED → DECIDED. Who prepared it, who decided. |
| `FinVendorBankAccount` | A vendor's account: holder, account number + IFSC or UPI id. PENDING → ACTIVE → RETIRED. Who added it, the vendor's phone when it was added (`phoneOnFile`, set by the database), the call to that number (who, when, number, note), the MD's approval. Never edited; a change is a new row. |
| `FinWorkConfirmation` | One per vendor bill: who from Event Operations confirmed the work, and when. Never changed or removed. |

## Database guards

`src/lib/finance-ops/db-guards.ts`, installed by `prisma/bootstrap.ts`, by `ensureFinanceOpsGuards()` on first use, and before the switch is turned on. Every trigger returns at once while `finance_ops` is off. Refusals start with `FINOPS_GUARD`. Undo: [migrations/step-2.down.sql](migrations/step-2.down.sql).

| Trigger | On | Enforces |
|---|---|---|
| `fin_payout_guard` | `Payout` insert/update | Lock 1 and lock 2 (DECISIONS F4). |
| `fin_bank_account_guard` | `FinVendorBankAccount` | A new account holds the vendor's unpaid payouts; no edits, no deletes; ACTIVE only with a call and the MD. |
| `fin_work_confirmation_guard` | `FinWorkConfirmation` | Append-only; the time is set by the database. |
| `fin_receipt_guard` | `Payment` | Lock 3: no back-dating, edits or deletes of a completed receipt; cancel or refund only with a reason. |

Every action is also written to the HR-ops audit log (`HrOpsAuditEvent`), including guard refusals.
