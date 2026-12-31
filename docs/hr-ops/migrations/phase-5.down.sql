-- HR-ops Phase 5 — down. Removes exactly what Phase 5 added (DECISIONS D80–D115).
-- Run only with the owner's approval, after a backup. Drops data in these tables
-- (scorecard versions and snapshots, disputes, integrity flags, new-employee
-- reviews and feedback, hire links, probation, exit types, statutory filings and
-- notices, payroll corrections, grievances). Phase 5 added no column to an
-- existing table, so nothing else changes. Audit events written meanwhile stay
-- (including the VIEWED rows of D129). The review-fix columns (D121:
-- needsConfirmation, confirmedById, confirmedAt on HrGrievance,
-- HrStatutoryFiling and HrExitDetail) are on Phase 5's own tables and go with
-- them; to undo only the review fixes instead, see the end of this file.
BEGIN;
DROP TRIGGER IF EXISTS hr_p5_append_only ON "HrScorecardVersion";
DROP TRIGGER IF EXISTS hr_p5_append_only ON "HrScorecardSnapshot";
DROP TRIGGER IF EXISTS hr_p5_append_only ON "HrHireReviewAppendix";
DROP TRIGGER IF EXISTS hr_p5_append_only ON "HrStatutoryNotice";
DROP TRIGGER IF EXISTS hr_p5_append_only ON "HrPayrollCorrection";
DROP TRIGGER IF EXISTS hr_p5_append_only ON "HrNewHireFeedback";
DROP TRIGGER IF EXISTS hr_p5_append_only ON "HrHireLink";
DROP TRIGGER IF EXISTS hr_score_dispute_guard ON "HrScoreDispute";
DROP TRIGGER IF EXISTS hr_integrity_flag_guard ON "HrIntegrityFlag";
DROP TRIGGER IF EXISTS hr_hire_review_guard ON "HrHireReview";
DROP TRIGGER IF EXISTS hr_probation_guard ON "HrEmployeeProbation";
DROP TRIGGER IF EXISTS hr_exit_detail_guard ON "HrExitDetail";
DROP TRIGGER IF EXISTS hr_statutory_filing_guard ON "HrStatutoryFiling";
DROP TRIGGER IF EXISTS hr_grievance_guard ON "HrGrievance";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "HrScorecardVersion";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "HrScorecardSnapshot";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "HrScoreDispute";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "HrIntegrityFlag";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "HrHireReview";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "HrHireReviewAppendix";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "HrNewHireFeedback";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "HrHireLink";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "HrEmployeeProbation";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "HrExitDetail";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "HrStatutoryFiling";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "HrStatutoryNotice";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "HrPayrollCorrection";
DROP TRIGGER IF EXISTS hr_ops_no_truncate ON "HrGrievance";
-- Phase 5's own functions (hr_ops_append_only and hr_ops_no_truncate belong to Phase 1 and stay).
DROP FUNCTION IF EXISTS hr_score_dispute_guard();
DROP FUNCTION IF EXISTS hr_integrity_flag_guard();
DROP FUNCTION IF EXISTS hr_hire_review_guard();
DROP FUNCTION IF EXISTS hr_probation_guard();
DROP FUNCTION IF EXISTS hr_exit_detail_guard();
DROP FUNCTION IF EXISTS hr_statutory_filing_guard();
DROP FUNCTION IF EXISTS hr_grievance_guard();
-- New tables (children first; their own keys and indexes go with them).
DROP TABLE IF EXISTS "HrScoreDispute", "HrScorecardSnapshot", "HrScorecardVersion",
  "HrHireReviewAppendix", "HrHireReview", "HrNewHireFeedback", "HrHireLink",
  "HrEmployeeProbation", "HrExitDetail", "HrStatutoryNotice", "HrStatutoryFiling",
  "HrPayrollCorrection", "HrGrievance", "HrIntegrityFlag";
DROP TYPE IF EXISTS "HrScoreDisputeStatus", "HrIntegrityFlagStatus", "HrGrievanceType";
-- Phase 5 messages still queued would otherwise be sent after the rollback.
UPDATE "HrOpsDelivery" SET status = 'SKIPPED', "lastError" = 'Phase 5 rolled back'
  WHERE "entityType" IN ('HrHireReview', 'HrIntegrityFlag', 'HrScoreDispute', 'HrScorecardSnapshot', 'HrNewHireFeedbackAsk')
    AND status IN ('QUEUED', 'HELD');
DELETE FROM "HrOpsFlag" WHERE key IN ('hire_reviews', 'scorecard', 'integrity');
DELETE FROM "HrOpsSetting" WHERE key IN (
  'scorecard.firstLivePeriod', 'scorecard.snapshotDay', 'scorecard.indicators', 'integrity.thresholds',
  'qoh.minSample', 'qoh.feedbackMilestones', 'reviews.startedAt', 'integrity.dailyScannedDay');
-- Make the next process reinstall the Phase 4 guards only.
UPDATE "HrOpsSetting" SET value = '5'::jsonb WHERE key = 'db.guardsVersion';
COMMIT;
-- Then remove the Phase 5 section from prisma/schema.prisma, the hire-reviews,
-- scorecard and integrity steps in server/tick.ts, hookEmployeeFromCandidate
-- (and its call in recruit-hire.actions.ts), the Phase 5 stale check in
-- engine-runner.ts, the four nav entries, and set GUARDS_VERSION back to 5.
--
-- Undo only the Phase 5 review fixes (D116–D135), keeping Phase 5 — run with
-- the owner's approval, after a backup, then deploy the code from before the
-- fixes (GUARDS_VERSION 6; the next process reinstalls the v6 guards):
--   BEGIN;
--   ALTER TABLE "HrGrievance"       DROP COLUMN IF EXISTS "needsConfirmation", DROP COLUMN IF EXISTS "confirmedById", DROP COLUMN IF EXISTS "confirmedAt";
--   ALTER TABLE "HrStatutoryFiling" DROP COLUMN IF EXISTS "needsConfirmation", DROP COLUMN IF EXISTS "confirmedById", DROP COLUMN IF EXISTS "confirmedAt";
--   ALTER TABLE "HrExitDetail"      DROP COLUMN IF EXISTS "needsConfirmation", DROP COLUMN IF EXISTS "confirmedById", DROP COLUMN IF EXISTS "confirmedAt";
--   UPDATE "HrOpsSetting" SET value = '6'::jsonb WHERE key = 'db.guardsVersion';
--   COMMIT;
-- (The v7 guard functions reference these columns: deploy the v6 code in the
-- same window so the next HR-ops action or tick replaces them.)
--
-- Undo only the S-1 grievance close guard (GUARDS_VERSION 10, DECISIONS D190),
-- keeping everything else. It added no table, column or data: only the two
-- reporting-line checks inside hr_grievance_guard(). Deploy the code from before
-- the fix (GUARDS_VERSION 9) and, in the same window, run:
--   UPDATE "HrOpsSetting" SET value = '9'::jsonb WHERE key = 'db.guardsVersion';
-- The next HR-ops action or tick then reinstalls the v9 hr_grievance_guard()
-- (CREATE OR REPLACE), which drops the checks. Setting the version alone does
-- nothing while the v10 code runs: it reinstalls v10. Grievances closed meanwhile
-- keep their closedById; nothing to revert.
