-- A customer who asked the WhatsApp AI agent for a person. Add-only, safe to run twice.
CREATE TABLE IF NOT EXISTS "ChatHandover" (
    "id" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "alertedAt" TIMESTAMP(3),
    "alertedToId" TEXT,
    "escalatedAt" TIMESTAMP(3),
    "answeredAt" TIMESTAMP(3),
    "answeredVia" TEXT,
    "answeredById" TEXT,

    CONSTRAINT "ChatHandover_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ChatHandover_leadId_createdAt_idx" ON "ChatHandover"("leadId", "createdAt");
CREATE INDEX IF NOT EXISTS "ChatHandover_answeredAt_createdAt_idx" ON "ChatHandover"("answeredAt", "createdAt");
