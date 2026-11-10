-- AlterTable
ALTER TABLE "ApiKey" ADD COLUMN     "lastUsedAt" TIMESTAMPTZ(3),
ADD COLUMN     "prefix" TEXT;

-- AlterTable
ALTER TABLE "CaptureLink" ADD COLUMN     "revokedAt" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "CmrRecord" ADD COLUMN     "routeVerdict" TEXT;

-- AlterTable
ALTER TABLE "WebhookDelivery" ADD COLUMN     "failedAt" TIMESTAMPTZ(3),
ADD COLUMN     "lastAttemptAt" TIMESTAMPTZ(3),
ADD COLUMN     "lastError" TEXT;

-- AlterTable
ALTER TABLE "WebhookSubscription" ADD COLUMN     "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "deletedAt" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "WebhookAttempt" (
    "id" TEXT NOT NULL,
    "deliveryId" TEXT NOT NULL,
    "attemptNo" INTEGER NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL,
    "durationMs" INTEGER NOT NULL,
    "status" INTEGER,
    "error" TEXT,

    CONSTRAINT "WebhookAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GeoCache" (
    "key" TEXT NOT NULL,
    "found" BOOLEAN NOT NULL,
    "lat" DOUBLE PRECISION,
    "lon" DOUBLE PRECISION,
    "confidence" DOUBLE PRECISION,
    "layer" TEXT,
    "quality" TEXT,
    "label" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "GeoCache_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "RouteCache" (
    "key" TEXT NOT NULL,
    "distanceKm" DOUBLE PRECISION NOT NULL,
    "durationH" DOUBLE PRECISION NOT NULL,
    "ferry" BOOLEAN NOT NULL,
    "ferryKm" DOUBLE PRECISION NOT NULL,
    "geometry" JSONB NOT NULL,
    "provider" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "RouteCache_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "WebhookAttempt_deliveryId_attemptNo_key" ON "WebhookAttempt"("deliveryId", "attemptNo");

-- CreateIndex
CREATE INDEX "CmrRecord_updatedAt_id_idx" ON "CmrRecord"("updatedAt", "id");

-- CreateIndex
CREATE INDEX "WebhookDelivery_deliveredAt_failedAt_nextAttemptAt_idx" ON "WebhookDelivery"("deliveredAt", "failedAt", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "WebhookDelivery_cmrId_idx" ON "WebhookDelivery"("cmrId");

-- AddForeignKey
ALTER TABLE "WebhookAttempt" ADD CONSTRAINT "WebhookAttempt_deliveryId_fkey" FOREIGN KEY ("deliveryId") REFERENCES "WebhookDelivery"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
