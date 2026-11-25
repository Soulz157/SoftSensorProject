-- AlterTable
ALTER TABLE "ModelDraft" ADD COLUMN     "targetModelId" TEXT;

-- CreateIndex
CREATE INDEX "ModelDraft_targetModelId_idx" ON "ModelDraft"("targetModelId");

