-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "WorkspaceAction" ADD VALUE 'MODEL_IMPORT_UPLOADED';
ALTER TYPE "WorkspaceAction" ADD VALUE 'MODEL_IMPORT_APPROVED';
ALTER TYPE "WorkspaceAction" ADD VALUE 'MODEL_IMPORT_REVOKED';

-- AlterTable
ALTER TABLE "ModelImport" ADD COLUMN     "approvedAt" TIMESTAMP(3),
ADD COLUMN     "approvedById" TEXT;

-- CreateIndex
CREATE INDEX "ModelImport_approvedById_idx" ON "ModelImport"("approvedById");

-- AddForeignKey
ALTER TABLE "ModelImport" ADD CONSTRAINT "ModelImport_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

