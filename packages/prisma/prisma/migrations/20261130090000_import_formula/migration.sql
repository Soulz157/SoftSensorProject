-- MODEL-IMPORT-019. Saved calculated inputs ("Tag Cal") for uploaded models.
CREATE TABLE "ImportFormula" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "expr" TEXT NOT NULL,
    "tags" TEXT[],
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ImportFormula_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ImportFormula_workspaceId_idx" ON "ImportFormula"("workspaceId");

CREATE UNIQUE INDEX "ImportFormula_workspaceId_name_key" ON "ImportFormula"("workspaceId", "name");

ALTER TABLE "ImportFormula" ADD CONSTRAINT "ImportFormula_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ImportFormula" ADD CONSTRAINT "ImportFormula_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
