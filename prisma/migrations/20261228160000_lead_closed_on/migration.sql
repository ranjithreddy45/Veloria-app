-- The day a Won lead really closed, when a person entered it. Add-only, safe to run twice.
ALTER TABLE "Lead" ADD COLUMN IF NOT EXISTS "closedOn" TIMESTAMP(3);
