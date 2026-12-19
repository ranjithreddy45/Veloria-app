-- Leads page: the reason kept with a status change, the stale and "Good fit"
-- rules, and monthly targets per salesperson.
-- Add-only and safe to run twice. No existing row is changed.

ALTER TABLE "LeadHistory" ADD COLUMN IF NOT EXISTS "note" TEXT;

CREATE TABLE IF NOT EXISTS "LeadRules" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "staleNewHours" INTEGER NOT NULL DEFAULT 24,
    "staleOpenDays" INTEGER NOT NULL DEFAULT 7,
    "minGuests" INTEGER NOT NULL DEFAULT 50,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeadRules_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "LeadPropertyRule" (
    "venueId" TEXT NOT NULL,
    "minGuests" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeadPropertyRule_pkey" PRIMARY KEY ("venueId")
);

CREATE TABLE IF NOT EXISTS "SalesTarget" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "bookings" INTEGER NOT NULL DEFAULT 0,
    "bookingValue" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "setById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SalesTarget_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "SalesTarget_userId_year_month_key" ON "SalesTarget"("userId", "year", "month");
CREATE INDEX IF NOT EXISTS "SalesTarget_year_month_idx" ON "SalesTarget"("year", "month");

-- This month's achieved amount, when a manager types it instead of counting Won leads.
ALTER TABLE "SalesTarget" ADD COLUMN IF NOT EXISTS "achieved" DECIMAL(14,2);
ALTER TABLE "SalesTarget" ADD COLUMN IF NOT EXISTS "achievedAt" TIMESTAMP(3);
