-- AlterTable
ALTER TABLE "ActivityEvent" ADD COLUMN     "hiddenFrom" TEXT[] DEFAULT ARRAY[]::TEXT[];

