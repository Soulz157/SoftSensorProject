-- CreateTable
CREATE TABLE "ModelHealthAck" (
    "id" TEXT NOT NULL,
    "modelId" TEXT NOT NULL,
    "episodeEventId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "severity" "NotificationSeverity" NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),

    CONSTRAINT "ModelHealthAck_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ModelHealthNote" (
    "id" TEXT NOT NULL,
    "modelId" TEXT NOT NULL,
    "episodeEventId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ModelHealthNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ModelHealthShelve" (
    "id" TEXT NOT NULL,
    "modelId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "category" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "endReason" TEXT,

    CONSTRAINT "ModelHealthShelve_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlantMaintenanceWindow" (
    "id" TEXT NOT NULL,
    "plantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlantMaintenanceWindow_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ModelHealthAck_episodeEventId_key" ON "ModelHealthAck"("episodeEventId");

-- CreateIndex
CREATE INDEX "ModelHealthAck_modelId_closedAt_idx" ON "ModelHealthAck"("modelId", "closedAt");

-- CreateIndex
CREATE INDEX "ModelHealthNote_modelId_createdAt_idx" ON "ModelHealthNote"("modelId", "createdAt");

-- CreateIndex
CREATE INDEX "ModelHealthNote_episodeEventId_idx" ON "ModelHealthNote"("episodeEventId");

-- CreateIndex
CREATE INDEX "ModelHealthShelve_modelId_endedAt_idx" ON "ModelHealthShelve"("modelId", "endedAt");

-- CreateIndex
CREATE INDEX "ModelHealthShelve_endsAt_idx" ON "ModelHealthShelve"("endsAt");

-- CreateIndex
CREATE INDEX "PlantMaintenanceWindow_plantId_endsAt_idx" ON "PlantMaintenanceWindow"("plantId", "endsAt");

-- CreateIndex
CREATE INDEX "PlantMaintenanceWindow_endsAt_idx" ON "PlantMaintenanceWindow"("endsAt");

-- AddForeignKey
ALTER TABLE "ModelHealthAck" ADD CONSTRAINT "ModelHealthAck_modelId_fkey" FOREIGN KEY ("modelId") REFERENCES "Model"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModelHealthAck" ADD CONSTRAINT "ModelHealthAck_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModelHealthNote" ADD CONSTRAINT "ModelHealthNote_modelId_fkey" FOREIGN KEY ("modelId") REFERENCES "Model"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModelHealthNote" ADD CONSTRAINT "ModelHealthNote_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModelHealthShelve" ADD CONSTRAINT "ModelHealthShelve_modelId_fkey" FOREIGN KEY ("modelId") REFERENCES "Model"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModelHealthShelve" ADD CONSTRAINT "ModelHealthShelve_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlantMaintenanceWindow" ADD CONSTRAINT "PlantMaintenanceWindow_plantId_fkey" FOREIGN KEY ("plantId") REFERENCES "WorkspacePlant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlantMaintenanceWindow" ADD CONSTRAINT "PlantMaintenanceWindow_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

