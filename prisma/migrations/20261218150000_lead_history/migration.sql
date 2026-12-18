-- Lead history: who changed a lead's status or owner, from what, to what, when.
-- Add-only and safe to run twice. Existing leads keep "assignedAt" NULL: when
-- their owner got them was never recorded, and is not guessed here.

ALTER TABLE "Lead" ADD COLUMN IF NOT EXISTS "assignedAt" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "LeadHistory" (
    "id" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "fromValue" TEXT,
    "toValue" TEXT,
    "fromLabel" TEXT,
    "toLabel" TEXT,
    "actorId" TEXT,
    "actorName" TEXT,
    "via" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeadHistory_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "LeadHistory_leadId_createdAt_idx" ON "LeadHistory"("leadId", "createdAt");
CREATE INDEX IF NOT EXISTS "LeadHistory_field_createdAt_idx" ON "LeadHistory"("field", "createdAt");
