-- HR-ops Phase 6 — down. Removes exactly what Phase 6 added (DECISIONS D136–D172).
-- Run only with the owner's approval, after a backup. Drops data in these tables
-- (report schedules, the report run history with its stored digests, recruitment
-- costs, saved dashboard views). Phase 6 added no column to an existing table,
-- so nothing else changes. Audit events written meanwhile stay (the VIEWED and
-- EXPORTED rows of reports, drill-downs and costs). Switching the "dashboards"
-- and "reports" switches off is enough to stop Phase 6 without dropping
-- anything (RUNBOOK); this file is for removing it.
BEGIN;
DROP TRIGGER IF EXISTS hr_report_schedule_guard ON "HrReportSchedule";
DROP TRIGGER IF EXISTS hr_p6_append_only ON "HrReportRun";
DROP TRIGGER IF EXISTS hr_recruitment_cost_guard ON "HrRecruitmentCost";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "HrReportSchedule";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "HrReportRun";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "HrRecruitmentCost";
-- Phase 6's own functions (hr_ops_append_only and hr_ops_no_truncate belong to Phase 1 and stay).
DROP FUNCTION IF EXISTS hr_report_schedule_guard();
DROP FUNCTION IF EXISTS hr_recruitment_cost_guard();
-- New tables (the run history first: it refers to its schedule).
DROP TABLE IF EXISTS "HrReportRun", "HrReportSchedule", "HrRecruitmentCost", "HrSavedView";
-- Report deliveries still queued would otherwise be sent (as links to a page that is gone).
UPDATE "HrOpsDelivery" SET status = 'SKIPPED', "lastError" = 'Phase 6 rolled back'
  WHERE "entityType" = 'HrReportRun' AND status IN ('QUEUED', 'HELD');
DELETE FROM "HrOpsFlag" WHERE key IN ('dashboards', 'reports');
DELETE FROM "HrOpsSetting" WHERE key IN ('dashboards.settings', 'attention.settings');
-- Make the next process reinstall the Phase 5 guards only.
UPDATE "HrOpsSetting" SET value = '7'::jsonb WHERE key = 'db.guardsVersion';
COMMIT;
-- Then remove the Phase 6 section from prisma/schema.prisma, the "reports" step
-- in server/tick.ts, the dashboards and reports keys in server/flags.ts, the
-- "reports" module in outbox.ts, the four nav entries, and set GUARDS_VERSION
-- back to 7. /hr-ops goes back to opening the task list. The Phase 6 edits to
-- shared files are read-only helpers and may stay: the loadHireOutcomes
-- extraction (server/hire-outcomes.ts), the exported docMatches, the extra
-- refLink and /hr-ops/open cases, and the two settings loaders.
