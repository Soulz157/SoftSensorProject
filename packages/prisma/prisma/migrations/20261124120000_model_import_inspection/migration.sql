-- CreateEnum
CREATE TYPE "ModelImportInspectStatus" AS ENUM ('PENDING', 'RUNNING', 'DONE', 'FAILED');

-- AlterTable
ALTER TABLE "ModelImport" ADD COLUMN     "inspectContainerId" TEXT,
ADD COLUMN     "inspectError" TEXT,
ADD COLUMN     "inspectInputCount" INTEGER,
ADD COLUMN     "inspectInputNames" JSONB,
ADD COLUMN     "inspectStartedAt" TIMESTAMP(3),
ADD COLUMN     "inspectStatus" "ModelImportInspectStatus",
ADD COLUMN     "inspectTokenExpiresAt" TIMESTAMP(3),
ADD COLUMN     "inspectTokenHash" TEXT,
ADD COLUMN     "inspectedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "ModelImport_inspectStatus_idx" ON "ModelImport"("inspectStatus");

