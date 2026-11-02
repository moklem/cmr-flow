-- CreateEnum
CREATE TYPE "Origin" AS ENUM ('PAPER', 'DIGITAL');

-- CreateEnum
CREATE TYPE "CaptureMoment" AS ENUM ('DELIVERY_POD', 'PICKUP', 'TERMINAL_ARRIVAL');

-- CreateEnum
CREATE TYPE "Stage" AS ENUM ('CAPTURED', 'DRAFT', 'ISSUED', 'DELIVERED', 'CLOSED');

-- CreateEnum
CREATE TYPE "ReviewStatus" AS ENUM ('NONE', 'PROCESSING', 'NEEDS_REVIEW', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "MatchStatus" AS ENUM ('MATCHED', 'SUGGESTED', 'UNMATCHED');

-- CreateEnum
CREATE TYPE "PipelineState" AS ENUM ('RECEIVED', 'READING', 'CHECKING', 'DONE', 'FAILED');

-- CreateEnum
CREATE TYPE "FileKind" AS ENUM ('ORIGINAL_PAGE', 'DERIVED_PAGE', 'SIGNATURE_SENDER', 'SIGNATURE_CARRIER', 'SIGNATURE_CONSIGNEE', 'DAMAGE_PHOTO', 'PDF');

-- CreateEnum
CREATE TYPE "ShareScope" AS ENUM ('VIEW', 'DRIVER_EDIT', 'SIGN_SENDER', 'SIGN_CONSIGNEE');

-- CreateEnum
CREATE TYPE "OfficeRole" AS ENUM ('clerk', 'admin');

-- CreateEnum
CREATE TYPE "DecidedBy" AS ENUM ('system', 'office');

-- CreateEnum
CREATE TYPE "PodStatus" AS ENUM ('NONE', 'CAPTURED', 'APPROVED');

-- CreateTable
CREATE TABLE "Order" (
    "id" TEXT NOT NULL,
    "dsvOrderId" TEXT NOT NULL,
    "customerRef" TEXT,
    "sender" JSONB NOT NULL,
    "consignee" JSONB NOT NULL,
    "carrier" JSONB NOT NULL,
    "takingOverPlace" JSONB NOT NULL,
    "deliveryPlace" JSONB NOT NULL,
    "plannedPickupDate" TIMESTAMPTZ(3) NOT NULL,
    "goods" JSONB NOT NULL,
    "tractorPlate" TEXT,
    "trailerPlate" TEXT,
    "dangerousGoods" BOOLEAN NOT NULL DEFAULT false,
    "consigneeAcceptsDigital" BOOLEAN NOT NULL DEFAULT true,
    "agreements" TEXT,
    "payments" JSONB,
    "cod" JSONB,
    "podStatus" "PodStatus" NOT NULL DEFAULT 'NONE',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CmrRecord" (
    "id" TEXT NOT NULL,
    "publicId" TEXT NOT NULL,
    "statusToken" TEXT NOT NULL,
    "captureKey" TEXT,
    "captureLinkToken" TEXT,
    "origin" "Origin" NOT NULL,
    "captureMoment" "CaptureMoment",
    "stage" "Stage" NOT NULL,
    "reviewStatus" "ReviewStatus" NOT NULL,
    "pipelineState" "PipelineState" NOT NULL DEFAULT 'RECEIVED',
    "orderId" TEXT,
    "matchStatus" "MatchStatus" NOT NULL DEFAULT 'UNMATCHED',
    "matchScore" DOUBLE PRECISION,
    "matchCandidates" JSONB,
    "currentVersion" INTEGER NOT NULL DEFAULT 0,
    "flags" JSONB NOT NULL DEFAULT '[]',
    "flagCodes" TEXT[],
    "consigneeName" TEXT,
    "deliveryCity" TEXT,
    "orderRef" TEXT,
    "capturedAt" TIMESTAMPTZ(3) NOT NULL,
    "decidedAt" TIMESTAMPTZ(3),
    "decidedBy" "DecidedBy",
    "rejectReason" TEXT,
    "extraction" JSONB,
    "routeCheck" JSONB,
    "draft" JSONB,
    "headSeq" INTEGER NOT NULL DEFAULT 0,
    "headHash" TEXT NOT NULL DEFAULT 'GENESIS',
    "meta" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CmrRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CmrVersion" (
    "id" TEXT NOT NULL,
    "cmrId" TEXT NOT NULL,
    "versionNo" INTEGER NOT NULL,
    "data" JSONB NOT NULL,
    "canonical" TEXT NOT NULL,
    "dataHash" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "actorRef" TEXT NOT NULL,
    "actorKind" TEXT NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CmrVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FileRef" (
    "id" TEXT NOT NULL,
    "cmrId" TEXT NOT NULL,
    "kind" "FileKind" NOT NULL,
    "page" INTEGER,
    "mime" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "blobId" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "derivedFromId" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FileRef_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Blob" (
    "id" TEXT NOT NULL,
    "data" BYTEA NOT NULL,

    CONSTRAINT "Blob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditEvent" (
    "id" TEXT NOT NULL,
    "cmrId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "actor" JSONB NOT NULL,
    "payload" JSONB NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL,
    "prevHash" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "canonical" TEXT NOT NULL,
    "eventKey" TEXT,

    CONSTRAINT "AuditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActorProfile" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "identityKey" TEXT NOT NULL,
    "label" TEXT,
    "deviceId" TEXT,
    "locale" TEXT,
    "ip" TEXT,
    "redactedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ActorProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShareLink" (
    "token" TEXT NOT NULL,
    "cmrId" TEXT NOT NULL,
    "scope" "ShareScope" NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShareLink_pkey" PRIMARY KEY ("token")
);

-- CreateTable
CREATE TABLE "CaptureLink" (
    "token" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "orderHint" TEXT,
    "expiresAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CaptureLink_pkey" PRIMARY KEY ("token")
);

-- CreateTable
CREATE TABLE "ApiKey" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMPTZ(3),

    CONSTRAINT "ApiKey_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OfficeUser" (
    "id" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "OfficeRole" NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OfficeUser_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebhookSubscription" (
    "id" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "events" TEXT[],
    "secret" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "WebhookSubscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebhookDelivery" (
    "id" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "cmrId" TEXT,
    "payload" JSONB NOT NULL,
    "body" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastStatus" INTEGER,
    "nextAttemptAt" TIMESTAMPTZ(3),
    "deliveredAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WebhookDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Order_dsvOrderId_key" ON "Order"("dsvOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "CmrRecord_publicId_key" ON "CmrRecord"("publicId");

-- CreateIndex
CREATE UNIQUE INDEX "CmrRecord_statusToken_key" ON "CmrRecord"("statusToken");

-- CreateIndex
CREATE UNIQUE INDEX "CmrRecord_captureKey_key" ON "CmrRecord"("captureKey");

-- CreateIndex
CREATE INDEX "CmrRecord_reviewStatus_createdAt_idx" ON "CmrRecord"("reviewStatus", "createdAt");

-- CreateIndex
CREATE INDEX "CmrRecord_orderRef_idx" ON "CmrRecord"("orderRef");

-- CreateIndex
CREATE INDEX "CmrRecord_captureMoment_idx" ON "CmrRecord"("captureMoment");

-- CreateIndex
CREATE UNIQUE INDEX "CmrVersion_cmrId_versionNo_key" ON "CmrVersion"("cmrId", "versionNo");

-- CreateIndex
CREATE UNIQUE INDEX "FileRef_blobId_key" ON "FileRef"("blobId");

-- CreateIndex
CREATE INDEX "FileRef_sha256_idx" ON "FileRef"("sha256");

-- CreateIndex
CREATE INDEX "FileRef_cmrId_idx" ON "FileRef"("cmrId");

-- CreateIndex
CREATE UNIQUE INDEX "AuditEvent_eventKey_key" ON "AuditEvent"("eventKey");

-- CreateIndex
CREATE UNIQUE INDEX "AuditEvent_cmrId_seq_key" ON "AuditEvent"("cmrId", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "ActorProfile_identityKey_key" ON "ActorProfile"("identityKey");

-- CreateIndex
CREATE INDEX "ShareLink_cmrId_idx" ON "ShareLink"("cmrId");

-- CreateIndex
CREATE UNIQUE INDEX "ApiKey_hash_key" ON "ApiKey"("hash");

-- CreateIndex
CREATE UNIQUE INDEX "OfficeUser_username_key" ON "OfficeUser"("username");

-- CreateIndex
CREATE INDEX "WebhookDelivery_subscriptionId_idx" ON "WebhookDelivery"("subscriptionId");

-- AddForeignKey
ALTER TABLE "CmrRecord" ADD CONSTRAINT "CmrRecord_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CmrVersion" ADD CONSTRAINT "CmrVersion_cmrId_fkey" FOREIGN KEY ("cmrId") REFERENCES "CmrRecord"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FileRef" ADD CONSTRAINT "FileRef_cmrId_fkey" FOREIGN KEY ("cmrId") REFERENCES "CmrRecord"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FileRef" ADD CONSTRAINT "FileRef_blobId_fkey" FOREIGN KEY ("blobId") REFERENCES "Blob"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditEvent" ADD CONSTRAINT "AuditEvent_cmrId_fkey" FOREIGN KEY ("cmrId") REFERENCES "CmrRecord"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ShareLink" ADD CONSTRAINT "ShareLink_cmrId_fkey" FOREIGN KEY ("cmrId") REFERENCES "CmrRecord"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebhookDelivery" ADD CONSTRAINT "WebhookDelivery_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "WebhookSubscription"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
