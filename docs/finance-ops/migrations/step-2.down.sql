-- finance-ops step 2 — down. Removes exactly what step 2 added (DECISIONS F3, F4, F8).
-- Run only with the owner's approval, after a backup. Turn the finance_ops switch off first.
-- Drops data in the three new tables and the run/approval columns on "Payout".
BEGIN;
DROP TRIGGER IF EXISTS fin_payout_guard ON "Payout";
DROP TRIGGER IF EXISTS fin_bank_account_guard ON "FinVendorBankAccount";
DROP TRIGGER IF EXISTS fin_work_confirmation_guard ON "FinWorkConfirmation";
DROP TRIGGER IF EXISTS fin_receipt_guard ON "Payment";
DROP FUNCTION IF EXISTS fin_payout_guard();
DROP FUNCTION IF EXISTS fin_bank_account_guard();
DROP FUNCTION IF EXISTS fin_work_confirmation_guard();
DROP FUNCTION IF EXISTS fin_receipt_guard();
DROP FUNCTION IF EXISTS fin_ops_on();
DROP TABLE IF EXISTS "FinWorkConfirmation", "FinVendorBankAccount", "FinPaymentRun";
DROP INDEX IF EXISTS "Payout_runId_idx";
ALTER TABLE "Payout"
  DROP COLUMN IF EXISTS "runId",
  DROP COLUMN IF EXISTS "runAddedById",
  DROP COLUMN IF EXISTS "approvedAt",
  DROP COLUMN IF EXISTS "approvedAmount",
  DROP COLUMN IF EXISTS "bankAccountId",
  DROP COLUMN IF EXISTS "holdReason",
  DROP COLUMN IF EXISTS "heldAt",
  DROP COLUMN IF EXISTS "approvalCancelledAt",
  DROP COLUMN IF EXISTS "approvalCancelReason";
-- HrOpsRole keeps FINANCE and EVENT_OPERATIONS: Postgres cannot drop an enum
-- value. Revoke the grants instead; the values then do nothing.
UPDATE "HrOpsRoleGrant" SET "revokedAt" = now() AT TIME ZONE 'UTC' WHERE role IN ('FINANCE', 'EVENT_OPERATIONS') AND "revokedAt" IS NULL;
DELETE FROM "HrOpsFlag" WHERE key = 'finance_ops';
DELETE FROM "HrOpsSetting" WHERE key = 'finops.guardsVersion';
COMMIT;
-- Afterwards remove the finance-ops fields/models from prisma/schema.prisma
-- before the next `prisma db push`, or the push recreates them.
