-- CreateEnum
CREATE TYPE "AssetStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'RETIRED');

-- AlterEnum
ALTER TYPE "MarketStatus" ADD VALUE IF NOT EXISTS 'DRAFT';
ALTER TYPE "MarketStatus" ADD VALUE IF NOT EXISTS 'RETIRED';

-- AlterEnum
ALTER TYPE "LedgerReason" ADD VALUE IF NOT EXISTS 'ADMIN_CREDIT';

-- AlterTable Asset
ALTER TABLE "Asset"
  ADD COLUMN "description" TEXT,
  ADD COLUMN "status" "AssetStatus" NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

UPDATE "Asset"
SET "status" = CASE WHEN "isActive" THEN 'ACTIVE'::"AssetStatus" ELSE 'SUSPENDED'::"AssetStatus" END;

-- AlterTable Market
ALTER TABLE "Market"
  ADD COLUMN "minQty" BIGINT,
  ADD COLUMN "maxQty" BIGINT,
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;

-- CreateTable AdminCredit
CREATE TABLE "AdminCredit" (
    "id" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "adminId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "asset" TEXT NOT NULL,
    "amount" BIGINT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'COMPLETED',
    "engineSeq" BIGINT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminCredit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AdminCredit_idempotencyKey_key" ON "AdminCredit"("idempotencyKey");
CREATE INDEX "AdminCredit_userId_createdAt_idx" ON "AdminCredit"("userId", "createdAt");
CREATE INDEX "AdminCredit_adminId_createdAt_idx" ON "AdminCredit"("adminId", "createdAt");
CREATE INDEX "AdminCredit_asset_createdAt_idx" ON "AdminCredit"("asset", "createdAt");

-- AddForeignKey
ALTER TABLE "AdminCredit" ADD CONSTRAINT "AdminCredit_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AdminCredit" ADD CONSTRAINT "AdminCredit_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AdminCredit" ADD CONSTRAINT "AdminCredit_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "Asset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
