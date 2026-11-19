-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "WorkspaceAction" ADD VALUE 'MEMBER_INVITED';
ALTER TYPE "WorkspaceAction" ADD VALUE 'MEMBER_ROLE_CHANGED';
ALTER TYPE "WorkspaceAction" ADD VALUE 'MEMBER_REMOVED';
ALTER TYPE "WorkspaceAction" ADD VALUE 'MEMBER_LEFT';
ALTER TYPE "WorkspaceAction" ADD VALUE 'MEMBER_MOVED';
ALTER TYPE "WorkspaceAction" ADD VALUE 'PLANT_CREATED';
ALTER TYPE "WorkspaceAction" ADD VALUE 'PLANT_UPDATED';
ALTER TYPE "WorkspaceAction" ADD VALUE 'PLANT_DELETED';
ALTER TYPE "WorkspaceAction" ADD VALUE 'DATASET_CREATED';
ALTER TYPE "WorkspaceAction" ADD VALUE 'DATASET_UPDATED';
ALTER TYPE "WorkspaceAction" ADD VALUE 'DATASET_DELETED';
ALTER TYPE "WorkspaceAction" ADD VALUE 'DATA_SOURCE_SHARED';
ALTER TYPE "WorkspaceAction" ADD VALUE 'DATA_SOURCE_UNSHARED';
ALTER TYPE "WorkspaceAction" ADD VALUE 'MODEL_STARTED';
ALTER TYPE "WorkspaceAction" ADD VALUE 'MODEL_STOPPED';
ALTER TYPE "WorkspaceAction" ADD VALUE 'VERSION_PROMOTED';
ALTER TYPE "WorkspaceAction" ADD VALUE 'VERSION_ROLLED_BACK';
ALTER TYPE "WorkspaceAction" ADD VALUE 'VERSION_RENAMED';
ALTER TYPE "WorkspaceAction" ADD VALUE 'VERSION_REMOVED';
ALTER TYPE "WorkspaceAction" ADD VALUE 'RETRAIN_TRIGGERED';
ALTER TYPE "WorkspaceAction" ADD VALUE 'RETRAIN_CANCELLED';
ALTER TYPE "WorkspaceAction" ADD VALUE 'BACKFILL_RUN';
ALTER TYPE "WorkspaceAction" ADD VALUE 'ALERT_ACKNOWLEDGED';
ALTER TYPE "WorkspaceAction" ADD VALUE 'ALERT_SHELVED';
ALTER TYPE "WorkspaceAction" ADD VALUE 'ALERT_UNSHELVED';
ALTER TYPE "WorkspaceAction" ADD VALUE 'ALERT_NOTE_ADDED';
ALTER TYPE "WorkspaceAction" ADD VALUE 'CHANNEL_CREATED';
ALTER TYPE "WorkspaceAction" ADD VALUE 'CHANNEL_UPDATED';
ALTER TYPE "WorkspaceAction" ADD VALUE 'CHANNEL_DELETED';

-- CreateIndex
CREATE INDEX "WorkspaceLog_workspaceId_createdAt_idx" ON "WorkspaceLog"("workspaceId", "createdAt");

