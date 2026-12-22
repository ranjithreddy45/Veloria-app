-- finance-ops step 3 — down. Removes exactly what step 3 added (docs/finance-ops/STEP3.md).
-- Run only with the owner's approval, after a backup. Turn the finance_ops switch off first.
--
-- Drops the five new tables and their data, and the one new column on an existing
-- table ("VendorBill"."dueDate", nullable; bills keep everything else).
-- Bank lines imported through the Daily close stay in "FinBankTxn" (that table
-- belongs to the bank module); lines step 3 marked MATCHED or IGNORED keep that
-- status, as they would after using /finance/bank.
-- HR tasks created by "Ask", the HR-ops outbox rows (entityType 'Fin…') and any
-- "WhatsAppMessage" history rows stay: they are history, and the outbox skips
-- them while the switch is off.
-- Corporate credit is "FinCorporateCredit", removed by step-4.down.sql (run that first).
BEGIN;
DROP TABLE IF EXISTS "FinChaseItem", "FinCustomerReminder", "FinReceiptMatch", "FinReceiptExplanation", "FinDailyClose";
ALTER TABLE "VendorBill" DROP COLUMN IF EXISTS "dueDate";
DELETE FROM "HrOpsSetting" WHERE key IN ('finops.chaseSince', 'finops.reminderTemplate');
COMMIT;
-- Afterwards remove the "---- finance-ops step 3 ----" block and the VendorBill
-- "dueDate" line from prisma/schema.prisma before the next `prisma db push`, or
-- the push recreates them.
