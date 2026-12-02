-- CreateEnum
CREATE TYPE "ModelImportStatus" AS ENUM ('UPLOADED', 'VALIDATING', 'VALID', 'INVALID');

-- CreateTable
CREATE TABLE "ModelImport" (
    "id" TEXT NOT NULL,
    "modelDraftId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "objectKey" TEXT NOT NULL,
    "sizeBytes" BIGINT NOT NULL,
    "checksum" TEXT NOT NULL,
    "status" "ModelImportStatus" NOT NULL DEFAULT 'UPLOADED',
    "validation" JSONB,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ModelImport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ModelImport_modelDraftId_idx" ON "ModelImport"("modelDraftId");

-- CreateIndex
CREATE INDEX "ModelImport_createdById_idx" ON "ModelImport"("createdById");

-- AddForeignKey
ALTER TABLE "ModelImport" ADD CONSTRAINT "ModelImport_modelDraftId_fkey" FOREIGN KEY ("modelDraftId") REFERENCES "ModelDraft"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModelImport" ADD CONSTRAINT "ModelImport_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

