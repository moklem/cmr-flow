-- AlterTable
ALTER TABLE "CmrRecord" ADD COLUMN     "arrivalToken" TEXT;

-- CreateTable
CREATE TABLE "Arrival" (
    "token" TEXT NOT NULL,
    "dsvOrderId" TEXT NOT NULL,
    "terminal" TEXT NOT NULL,
    "gate" TEXT,
    "createdBy" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(3),
    "revokedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Arrival_pkey" PRIMARY KEY ("token")
);

-- CreateIndex
CREATE INDEX "Arrival_dsvOrderId_idx" ON "Arrival"("dsvOrderId");

-- CreateIndex
CREATE INDEX "Arrival_createdAt_idx" ON "Arrival"("createdAt");

-- CreateIndex
CREATE INDEX "CmrRecord_arrivalToken_idx" ON "CmrRecord"("arrivalToken");
