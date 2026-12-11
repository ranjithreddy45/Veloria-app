-- One-off: correct regularization times saved 5h30m late.
--
-- Until Dec 2026 the Regularize form glued the typed India time onto the date
-- as UTC ("09:30" -> 09:30Z), so every regularized punch displayed 5h30m late
-- (09:30 -> 3:00 PM) and the late/early report counted it late. This moves
-- those times back by 330 minutes:
--   1. every Regularization created by the OLD code (createdAt < cutoff) that
--      has a requestedCheckIn / requestedCheckOut — pending ones too, so
--      approving them later applies the right time;
--   2. AttendanceRecord check-in / check-out values that were copied from one of
--      those APPROVED regularizations (each column decided on its own), then
--      worked minutes recomputed from the corrected pair. Statuses untouched.
--
-- Usage (run right after the new build is serving; cutoff = the UTC moment the
-- new code went live, as a UTC wall-clock literal, because createdAt is a
-- timestamp WITHOUT time zone holding UTC and the session TZ is New York):
--   psql "$DATABASE_URL_UNPOOLED" -v cutoff="'2026-12-10 08:15:00'" -f this.sql
--
-- Safety: backups go to *_bak_20261207 tables (a second run fails on CREATE
-- TABLE and rolls back). If anything has been DECIDED since the cutoff (new code
-- applied a not-yet-corrected time) the script stops without changing anything.

\set ON_ERROR_STOP on
BEGIN;

SELECT count(*) > 0 AS decided_since_cutoff
FROM "Regularization" WHERE "decidedAt" >= :cutoff::timestamp \gset
\if :decided_since_cutoff
  \echo 'ABORT: a regularization was decided after the cutoff. Fix those by hand first; nothing was changed.'
  ROLLBACK;
  \quit
\endif

CREATE TABLE "Regularization_bak_20261207" AS
  SELECT * FROM "Regularization"
  WHERE ("requestedCheckIn" IS NOT NULL OR "requestedCheckOut" IS NOT NULL)
    AND "createdAt" < :cutoff::timestamp;

CREATE TABLE "AttendanceRecord_bak_20261207" AS
  SELECT DISTINCT a.* FROM "AttendanceRecord" a
  JOIN "Regularization" r ON r."employeeId" = a."employeeId" AND r.date = a.date
  WHERE r.status = 'APPROVED' AND a."isRegularized" AND r."createdAt" < :cutoff::timestamp
    AND (a."checkInAt" = r."requestedCheckIn" OR a."checkOutAt" = r."requestedCheckOut");

-- 2. Attendance rows first (compared against the OLD regularization values).
--    One row per record (DISTINCT backup), each column decided independently,
--    so a day with two approved regularizations gets both of its copied times fixed.
UPDATE "AttendanceRecord" a SET
  "checkInAt" = CASE WHEN EXISTS (
      SELECT 1 FROM "Regularization" r
      WHERE r."employeeId" = b."employeeId" AND r.date = b.date AND r.status = 'APPROVED'
        AND r."createdAt" < :cutoff::timestamp AND r."requestedCheckIn" = b."checkInAt")
    THEN b."checkInAt" - interval '330 minutes' ELSE b."checkInAt" END,
  "checkOutAt" = CASE WHEN EXISTS (
      SELECT 1 FROM "Regularization" r
      WHERE r."employeeId" = b."employeeId" AND r.date = b.date AND r.status = 'APPROVED'
        AND r."createdAt" < :cutoff::timestamp AND r."requestedCheckOut" = b."checkOutAt")
    THEN b."checkOutAt" - interval '330 minutes' ELSE b."checkOutAt" END,
  "updatedAt" = (now() AT TIME ZONE 'UTC')
FROM "AttendanceRecord_bak_20261207" b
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
