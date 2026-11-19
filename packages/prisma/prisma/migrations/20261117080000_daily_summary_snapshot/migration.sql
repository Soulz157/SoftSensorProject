-- CreateTable
CREATE TABLE "DailySummarySnapshot" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "localDate" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DailySummarySnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DailySummarySnapshot_createdAt_idx" ON "DailySummarySnapshot"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "DailySummarySnapshot_workspaceId_localDate_key" ON "DailySummarySnapshot"("workspaceId", "localDate");

-- AddForeignKey
ALTER TABLE "DailySummarySnapshot" ADD CONSTRAINT "DailySummarySnapshot_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

