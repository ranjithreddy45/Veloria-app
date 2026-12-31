-- finance-ops step 4 — down. Removes exactly what step 4 added (docs/finance-ops/STEP4.md).
-- Run only with the owner's approval, after a backup. Turn the finance_ops switch off first.
-- Drops the corporate credits, payments due and event closes recorded since step 4,
-- and the MD's targets, warning level and trial month.
BEGIN;
DROP TABLE IF EXISTS "FinCorporateCredit", "FinDuePayment", "FinEventClose";
DELETE FROM "HrOpsSetting" WHERE key IN ('finops.targets', 'finops.warningLevel', 'finops.trialMonth');
COMMIT;
-- Afterwards remove the "// ---- finance-ops step 4 ----" block from
-- prisma/schema.prisma before the next `prisma db push`, or the push recreates the tables.
