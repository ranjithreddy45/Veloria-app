-- finance-ops step 5 (fixes before switch-on) — down. Removes exactly what it added:
-- one nullable column, the day a known payment left the bank.
-- Run only with the owner's approval, after a backup.
BEGIN;
ALTER TABLE IF EXISTS "FinDuePayment" DROP COLUMN IF EXISTS "bankPaidOn";
COMMIT;
-- Afterwards remove "bankPaidOn" from FinDuePayment in prisma/schema.prisma
-- before the next `prisma db push`, or the push adds it again.
