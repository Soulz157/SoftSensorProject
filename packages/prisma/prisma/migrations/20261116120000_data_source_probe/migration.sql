-- CreateEnum
CREATE TYPE "DataSourceProbeStatus" AS ENUM ('CONNECTED', 'FAILED');

-- AlterTable
ALTER TABLE "DataSource" ADD COLUMN     "probeCheckedAt" TIMESTAMP(3),
ADD COLUMN     "probeOkAt" TIMESTAMP(3),
ADD COLUMN     "probeStatus" "DataSourceProbeStatus";

