-- HR-ops Phase 1 — down. Removes exactly what Phase 1 added (DECISIONS D10).
-- Run only with the owner's approval, after a backup. Drops data in these tables.
BEGIN;
DROP TRIGGER IF EXISTS hr_task_event_append_only ON "HrTaskEvent";
DROP TRIGGER IF EXISTS hr_audit_append_only ON "HrOpsAuditEvent";
DROP TRIGGER IF EXISTS hr_task_guard ON "HrTask";
DROP TRIGGER IF EXISTS hr_task_extension_guard ON "HrTaskExtension";
DROP TRIGGER IF EXISTS hr_task_attachment_guard ON "HrTaskAttachment";
DROP TRIGGER IF EXISTS hr_task_exclusion_guard ON "HrTaskExclusion";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "HrTaskEvent";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "HrOpsAuditEvent";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "HrTask";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "HrTaskExtension";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "HrTaskAttachment";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "HrTaskExclusion";
DROP FUNCTION IF EXISTS hr_ops_append_only();
DROP FUNCTION IF EXISTS hr_ops_no_truncate();
DROP FUNCTION IF EXISTS hr_ops_stamp(timestamp, timestamp, text, text, boolean);
DROP FUNCTION IF EXISTS hr_task_guard();
DROP FUNCTION IF EXISTS hr_task_extension_guard();
DROP FUNCTION IF EXISTS hr_ops_immutable_row();
DROP FUNCTION IF EXISTS hr_task_exclusion_guard();
DROP SEQUENCE IF EXISTS hr_task_code_seq;
DROP TABLE IF EXISTS "HrTaskExclusion", "HrTaskExtension", "HrTaskAttachment", "HrTaskEvent", "HrTask",
  "HrTaskCategory", "HrOpsAuditEvent", "HrWorkCalendarMember", "HrWorkCalendar", "HrOpsRoleGrant",
  "HrRetentionPolicy", "HrOpsSetting", "HrOpsFlag";
DROP TYPE IF EXISTS "HrExtensionStatus", "HrVerificationStatus", "HrTaskPriority", "HrTaskStatus", "HrOpsSource", "HrOpsRole";
COMMIT;
-- Afterwards remove the HR-ops section and back-relations from prisma/schema.prisma
-- before the next `prisma db push`, or the push recreates the tables.
