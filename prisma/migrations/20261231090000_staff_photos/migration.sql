-- One profile photo per login. The picture stays here; User.image and
-- Employee.photoUrl only hold its short address. Add-only, safe to run twice.
CREATE TABLE IF NOT EXISTS "StaffPhoto" (
    "userId" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "mimeType" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "StaffPhoto_pkey" PRIMARY KEY ("userId")
);
DO $$ BEGIN
  ALTER TABLE "StaffPhoto" ADD CONSTRAINT "StaffPhoto_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
