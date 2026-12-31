-- HR-ops Phase 3 — down. Removes exactly what Phase 3 added (DECISIONS D10).
-- Run only with the owner's approval, after a backup. Drops data in these tables.
BEGIN;
DROP TRIGGER IF EXISTS hr_checklist_instance_guard ON "HrChecklistInstance";
DROP TRIGGER IF EXISTS hr_checklist_attachment_guard ON "HrChecklistAttachment";
DROP TRIGGER IF EXISTS hr_missed_day_reason_append_only ON "HrMissedDayReason";
DROP TRIGGER IF EXISTS hr_eod_report_guard ON "HrEodReport";
DROP TRIGGER IF EXISTS hr_eod_appendix_append_only ON "HrEodAppendix";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "HrChecklistInstance";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "HrChecklistAttachment";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "HrMissedDayReason";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "HrEodReport";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "HrEodAppendix";
DROP FUNCTION IF EXISTS hr_checklist_instance_guard();
DROP FUNCTION IF EXISTS hr_eod_report_guard();
-- Tasks made by a recurrence stay; dropping the column only removes their link to it.
ALTER TABLE "HrTask" DROP CONSTRAINT IF EXISTS "HrTask_recurrenceId_fkey";
DROP INDEX IF EXISTS "HrTask_recurrenceId_idx";
ALTER TABLE "HrTask" DROP COLUMN IF EXISTS "recurrenceId";
DROP TABLE IF EXISTS "HrEodAppendix", "HrEodReport", "HrMissedDayReason", "HrChecklistAttachment",
  "HrChecklistInstance", "HrChecklistTemplateItem", "HrChecklistTemplate", "HrTaskRecurrenceRun", "HrTaskRecurrence";
DROP TYPE IF EXISTS "HrChecklistStatus", "HrChecklistVerification", "HrChecklistFrequency";
-- End-of-day messages still queued would otherwise be sent after the rollback.
UPDATE "HrOpsDelivery" SET status = 'SKIPPED', "lastError" = 'Phase 3 rolled back'
  WHERE "entityType" IN ('HrEodDue', 'HrEodSummary') AND status IN ('QUEUED', 'HELD');
DELETE FROM "HrOpsFlag" WHERE key IN ('checklists', 'eod');
DELETE FROM "HrOpsSetting" WHERE key IN ('eod.times', 'eod.roles', 'checklist.pendingLimitHours');
-- Make the next process reinstall the Phase 2 guards only.
UPDATE "HrOpsSetting" SET value = '3'::jsonb WHERE key = 'db.guardsVersion';
COMMIT;
-- Then remove the Phase 3 section from prisma/schema.prisma (and HrTask's
-- recurrenceId/recurrenceRun), the checklist/EOD steps in server/tick.ts, and set
-- GUARDS_VERSION back to 3.
