-- finance-ops step 3 — down. Removes exactly what step 3 added (docs/finance-ops/STEP3.md).
-- Run only with the owner's approval, after a backup. Turn the finance_ops switch off first.
-- Drops the six new tables and their data. No existing table or column is touched,
-- because step 3 changed none. Bank lines imported through the Daily close stay in
-- "FinBankTxn" (that table belongs to the bank module); lines step 3 marked MATCHED
-- or IGNORED keep that status, as they would after using /finance/bank.
-- HR tasks created by "Ask" and the HR-ops outbox rows (entityType 'Fin…') stay:
-- they are history, and the outbox skips them while the switch is off.
BEGIN;
DROP TABLE IF EXISTS "FinChaseItem", "FinCustomerReminder", "FinReceiptMatch", "FinReceiptExplanation", "FinDailyClose", "FinCreditTerm";
DELETE FROM "HrOpsSetting" WHERE key = 'finops.chaseSince';
COMMIT;
-- Afterwards remove the "---- finance-ops step 3 ----" block from prisma/schema.prisma
-- before the next `prisma db push`, or the push recreates the tables.
