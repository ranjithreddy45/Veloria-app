-- CreateTable
CREATE TABLE "RemovedQuotation" (
    "id" TEXT NOT NULL,
    "quotationId" TEXT NOT NULL,
    "quoteNumber" TEXT NOT NULL,
    "leadId" TEXT,
    "clientName" TEXT,
    "grandTotal" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "note" TEXT,
    "cancelledInvoice" TEXT,
    "snapshot" JSONB NOT NULL,
    "removedById" TEXT NOT NULL,
    "removedByName" TEXT,
    "removedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "restoredById" TEXT,
    "restoredByName" TEXT,
    "restoredAt" TIMESTAMP(3),

    CONSTRAINT "RemovedQuotation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RemovedQuotation_quotationId_idx" ON "RemovedQuotation"("quotationId");

-- CreateIndex
CREATE INDEX "RemovedQuotation_quoteNumber_idx" ON "RemovedQuotation"("quoteNumber");

-- CreateIndex
CREATE INDEX "RemovedQuotation_restoredAt_removedAt_idx" ON "RemovedQuotation"("restoredAt", "removedAt");

