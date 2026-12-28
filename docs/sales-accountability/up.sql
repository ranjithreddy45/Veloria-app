-- CreateTable
CREATE TABLE "SalesLeaderItem" (
    "id" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "followUpAt" TIMESTAMP(3) NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "ownerId" TEXT,
    "raisedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastActedAt" TIMESTAMP(3),
    "clearedAt" TIMESTAMP(3),
    "clearedHow" TEXT,

    CONSTRAINT "SalesLeaderItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalesLeaderAction" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "note" TEXT,
    "byId" TEXT NOT NULL,
    "byName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SalesLeaderAction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeadDeletion" (
    "id" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "reason" TEXT,
    "note" TEXT,
    "deletedById" TEXT,
    "deletedByName" TEXT,
    "deletedAt" TIMESTAMP(3) NOT NULL,
    "decision" TEXT,
    "decidedById" TEXT,
    "decidedByName" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeadDeletion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeadWonUnpaid" (
    "leadId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "note" TEXT,
    "expectedAt" TIMESTAMP(3),
    "byId" TEXT,
    "byName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeadWonUnpaid_pkey" PRIMARY KEY ("leadId")
);

-- CreateIndex
CREATE INDEX "SalesLeaderItem_clearedAt_raisedAt_idx" ON "SalesLeaderItem"("clearedAt", "raisedAt");

-- CreateIndex
CREATE UNIQUE INDEX "SalesLeaderItem_leadId_followUpAt_key" ON "SalesLeaderItem"("leadId", "followUpAt");

-- CreateIndex
CREATE INDEX "SalesLeaderAction_itemId_idx" ON "SalesLeaderAction"("itemId");

-- CreateIndex
CREATE INDEX "SalesLeaderAction_createdAt_idx" ON "SalesLeaderAction"("createdAt");

-- CreateIndex
CREATE INDEX "LeadDeletion_leadId_deletedAt_idx" ON "LeadDeletion"("leadId", "deletedAt");

-- CreateIndex
CREATE INDEX "LeadDeletion_decision_decidedAt_idx" ON "LeadDeletion"("decision", "decidedAt");

-- AddForeignKey
ALTER TABLE "SalesLeaderAction" ADD CONSTRAINT "SalesLeaderAction_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "SalesLeaderItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

