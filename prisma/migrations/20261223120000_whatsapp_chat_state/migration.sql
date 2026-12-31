-- What AiSensy says about each lead's WhatsApp chat (times and flags only, no message text).
-- Add-only, safe to run twice.
CREATE TABLE IF NOT EXISTS "WhatsAppChatState" (
    "phoneKey" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "lastCustomerAt" TIMESTAMP(3),
    "lastMessageAt" TIMESTAMP(3),
    "askedAt" TIMESTAMP(3),
    "takenOver" BOOLEAN NOT NULL DEFAULT false,
    "closed" BOOLEAN NOT NULL DEFAULT false,
    "handledAt" TIMESTAMP(3),
    "waitKind" TEXT,
    "waitingSince" TIMESTAMP(3),
    "previewedSince" TIMESTAMP(3),
    "checkedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WhatsAppChatState_pkey" PRIMARY KEY ("phoneKey")
);

CREATE INDEX IF NOT EXISTS "WhatsAppChatState_contactId_idx" ON "WhatsAppChatState"("contactId");
CREATE INDEX IF NOT EXISTS "WhatsAppChatState_lastCustomerAt_idx" ON "WhatsAppChatState"("lastCustomerAt");
CREATE INDEX IF NOT EXISTS "WhatsAppChatState_waitKind_waitingSince_idx" ON "WhatsAppChatState"("waitKind", "waitingSince");
