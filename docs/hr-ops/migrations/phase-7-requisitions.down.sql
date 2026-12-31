-- HR-ops go-live fixes: hiring requests — down. Removes exactly what this change
-- added to the database: one nullable column on an HR-ops table.
--
--   Up (applied by `prisma db push`):
--     ALTER TABLE "RecRequisition" ADD COLUMN "departmentId" TEXT;
--
-- No index, no foreign key, no guard change, no data change. Requisitions
-- raised meanwhile keep their ATS opening (made for the request, filed under the
-- department's name), so after this the department is matched from the
-- opening's text again, as before. Run only with the owner's approval, after a
-- backup.
BEGIN;
ALTER TABLE "RecRequisition" DROP COLUMN IF EXISTS "departmentId";
COMMIT;
-- Then remove `departmentId` from model RecRequisition in prisma/schema.prisma
-- and run `prisma generate`. The code reads it as "chosen department, else the
-- opening's text", so the code must go back with it (src/actions/
-- hr-ops-recruitment.actions.ts, src/lib/hr-ops/server/recruitment.ts).
