-- One-off: correct regularization times saved 5h30m late.
--
-- Until Dec 2026 the Regularize form glued the typed India time onto the date
-- as UTC ("09:30" -> 09:30Z), so every regularized punch displayed 5h30m late
-- (09:30 -> 3:00 PM) and the late/early report counted it late. This moves
-- those times back by 330 minutes:
--   1. every Regularization's requestedCheckIn / requestedCheckOut
--      (pending ones too, so approving them after the fix applies the right time);
--   2. the AttendanceRecord fields that still hold a value copied from an
--      APPROVED regularization, recomputing worked minutes from the corrected
--      pair. Statuses are left as they are.
-- Run ONCE, after the new code is live. Backups go to *_bak_20261207 tables.
-- Idempotency: guarded by the backup table — a second run aborts.

\set ON_ERROR_STOP on
BEGIN;

CREATE TABLE "Regularization_bak_20261207" AS
  SELECT * FROM "Regularization"
  WHERE "requestedCheckIn" IS NOT NULL OR "requestedCheckOut" IS NOT NULL;

CREATE TABLE "AttendanceRecord_bak_20261207" AS
  SELECT DISTINCT a.* FROM "AttendanceRecord" a
  JOIN "Regularization" r ON r."employeeId" = a."employeeId" AND r.date = a.date
  WHERE r.status = 'APPROVED' AND a."isRegularized"
    AND (a."checkInAt" = r."requestedCheckIn" OR a."checkOutAt" = r."requestedCheckOut");

-- 2. Attendance rows first (they match on the OLD regularization values).
UPDATE "AttendanceRecord" a SET
  "checkInAt"  = CASE WHEN b."checkInAt"  = r."requestedCheckIn"  THEN b."checkInAt"  - interval '330 minutes' ELSE b."checkInAt"  END,
  "checkOutAt" = CASE WHEN b."checkOutAt" = r."requestedCheckOut" THEN b."checkOutAt" - interval '330 minutes' ELSE b."checkOutAt" END,
  "updatedAt"  = (now() AT TIME ZONE 'UTC')
FROM "AttendanceRecord_bak_20261207" b
JOIN "Regularization" r ON r."employeeId" = b."employeeId" AND r.date = b.date AND r.status = 'APPROVED'
  AND (b."checkInAt" = r."requestedCheckIn" OR b."checkOutAt" = r."requestedCheckOut")
WHERE a.id = b.id;

UPDATE "AttendanceRecord" a SET
  "workedMinutes" = round(extract(epoch FROM (a."checkOutAt" - a."checkInAt")) / 60)::int
FROM "AttendanceRecord_bak_20261207" b
WHERE a.id = b.id AND a."checkInAt" IS NOT NULL AND a."checkOutAt" IS NOT NULL
  AND a."checkOutAt" > a."checkInAt";

-- 1. Then the regularizations themselves.
UPDATE "Regularization" SET
  "requestedCheckIn"  = "requestedCheckIn"  - interval '330 minutes',
  "requestedCheckOut" = "requestedCheckOut" - interval '330 minutes'
WHERE id IN (SELECT id FROM "Regularization_bak_20261207");

SELECT
  (SELECT count(*) FROM "Regularization_bak_20261207") AS regularizations_fixed,
  (SELECT count(*) FROM "AttendanceRecord_bak_20261207") AS attendance_rows_fixed;

COMMIT;
