-- DropIndex
DROP INDEX "Trade_engineSeq_createdAt_key";

-- CreateIndex
CREATE INDEX "Trade_engineSeq_idx" ON "Trade"("engineSeq");
