-- HR-ops Phase 2 — down. Removes exactly what Phase 2 added (DECISIONS D10).
-- Run only with the owner's approval, after a backup. Drops data in these tables.
BEGIN;
DROP TRIGGER IF EXISTS hr_delay_explanation_append_only ON "HrDelayExplanation";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "HrDelayExplanation";
DROP TABLE IF EXISTS "HrDelayExplanation", "HrNotificationPref", "HrOpsDelivery", "HrOpsReminderRule";
-- Make the next process reinstall the Phase 1 guards only.
UPDATE "HrOpsSetting" SET value = '2'::jsonb WHERE key = 'db.guardsVersion';
COMMIT;
-- Then remove the Phase 2 section from prisma/schema.prisma, the hr-ops step
-- in src/app/api/cron/fast/route.ts, and set GUARDS_VERSION back to 2.
