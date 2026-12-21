-- HR-ops Phase 4 — down. Removes exactly what Phase 4 added (DECISIONS D10, D48–D63).
-- Run only with the owner's approval, after a backup. Drops data in these tables
-- (requisitions, stage history, declarations, conflicts, scorecards, approvals, bench).
-- The ATS's own rows (openings, candidates, applications, interviews, offers) stay;
-- only the four Phase 4 columns on them are dropped.
BEGIN;
-- The guard on the ATS's own application table, first: it must not outlive its history table.
DROP TRIGGER IF EXISTS rec_application_stage_guard ON "RecApplication";
DROP TRIGGER IF EXISTS rec_append_only ON "RecStageEvent";
DROP TRIGGER IF EXISTS rec_append_only ON "RecRequisitionEvent";
DROP TRIGGER IF EXISTS rec_append_only ON "RecDeclaration";
DROP TRIGGER IF EXISTS rec_append_only ON "RecScorecard";
DROP TRIGGER IF EXISTS rec_requisition_guard ON "RecRequisition";
DROP TRIGGER IF EXISTS rec_clock_guard ON "RecManagementClock";
DROP TRIGGER IF EXISTS rec_delay_flag_guard ON "RecDelayFlag";
DROP TRIGGER IF EXISTS rec_conflict_guard ON "RecConflict";
DROP TRIGGER IF EXISTS rec_approval_guard ON "RecApproval";
DROP TRIGGER IF EXISTS rec_evaluator_guard ON "RecEvaluatorAssignment";
DROP TRIGGER IF EXISTS rec_bench_entry_guard ON "RecBenchEntry";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "RecStageEvent";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "RecRequisitionEvent";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "RecDeclaration";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "RecScorecard";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "RecRequisition";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "RecManagementClock";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "RecDelayFlag";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "RecConflict";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "RecApproval";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "RecEvaluatorAssignment";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "RecBenchEntry";
DROP FUNCTION IF EXISTS rec_application_stage_guard();
DROP FUNCTION IF EXISTS rec_requisition_guard();
DROP FUNCTION IF EXISTS rec_clock_guard();
DROP FUNCTION IF EXISTS rec_delay_flag_guard();
DROP FUNCTION IF EXISTS rec_conflict_guard();
DROP FUNCTION IF EXISTS rec_approval_guard();
DROP FUNCTION IF EXISTS rec_evaluator_guard();
DROP FUNCTION IF EXISTS rec_bench_entry_guard();
-- New tables (children first; their own keys and indexes go with them).
DROP TABLE IF EXISTS "RecBenchEntry", "RecApproval", "RecScorecard", "RecEvaluatorAssignment", "RecConflict",
  "RecDeclaration", "RecDelayFlag", "RecManagementClock", "RecStageEvent", "RecRequisitionEvent",
  "RecRequisition", "RecBenchRole", "RecBandPolicy";
DROP TYPE IF EXISTS "RecRelationship", "RecDeclarationContext", "RecDelayKind", "RecApprovalStatus", "RecApprovalKind",
  "RecConflictStatus", "RecConflictSource", "RecClockKind", "RecRequisitionStatus", "RecComplexity", "RecUrgency", "RecBand";
-- The nullable columns Phase 4 added to the ATS's tables.
ALTER TABLE "RecCandidate" DROP COLUMN IF EXISTS "referralName";
ALTER TABLE "RecCandidate" DROP COLUMN IF EXISTS "referredByEmployeeId";
ALTER TABLE "RecApplication" DROP COLUMN IF EXISTS "hrStage";
ALTER TABLE "RecOffer" DROP COLUMN IF EXISTS "selectionReason";
-- Recruitment messages still queued would otherwise be sent after the rollback.
UPDATE "HrOpsDelivery" SET status = 'SKIPPED', "lastError" = 'Phase 4 rolled back'
  WHERE "entityType" LIKE 'Rec%' AND status IN ('QUEUED', 'HELD');
DELETE FROM "HrOpsFlag" WHERE key = 'recruitment';
DELETE FROM "HrOpsSetting" WHERE key IN ('recruitment.inactivityDays', 'recruitment.clockHours');
-- Make the next process reinstall the Phase 3 guards only.
UPDATE "HrOpsSetting" SET value = '4'::jsonb WHERE key = 'db.guardsVersion';
COMMIT;
-- Then remove the Phase 4 section from prisma/schema.prisma (and the four
-- columns, plus the LegalEntity / RecJobOpening back-relations), the recruitment
-- step in server/tick.ts, the hooks in the recruit*.actions.ts files, and set
-- GUARDS_VERSION back to 4. End-of-day reports saved meanwhile keep their
-- optional "candidates contacted" figure; the screen shows it only when present.
