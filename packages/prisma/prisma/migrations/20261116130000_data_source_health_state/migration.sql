-- CreateTable
CREATE TABLE "DataSourceHealthState" (
    "sourceId" TEXT NOT NULL,
    "failStreak" INTEGER NOT NULL DEFAULT 0,
    "firstFailedAt" TIMESTAMP(3),
    "notifiedDown" BOOLEAN NOT NULL DEFAULT false,
    "notifiedDownAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DataSourceHealthState_pkey" PRIMARY KEY ("sourceId")
);

-- AddForeignKey
ALTER TABLE "DataSourceHealthState" ADD CONSTRAINT "DataSourceHealthState_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "DataSource"("id") ON DELETE CASCADE ON UPDATE CASCADE;

