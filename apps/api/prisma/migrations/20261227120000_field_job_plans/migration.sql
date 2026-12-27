-- Field jobs: recurring plans (AMC / regular visits). New table + one nullable column; nothing existing changes.
CREATE TABLE "FieldJobPlan" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "sourceJobId" UUID,
    "name" TEXT NOT NULL,
    "template" JSONB NOT NULL,
    "every" TEXT NOT NULL,
    "startDay" TEXT NOT NULL,
    "endDay" TEXT,
    "nextDay" TEXT NOT NULL,
    "jobsCreated" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "FieldJobPlan_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "FieldJobPlan_companyId_idx" ON "FieldJobPlan"("companyId");
CREATE INDEX "FieldJobPlan_isActive_nextDay_idx" ON "FieldJobPlan"("isActive", "nextDay");
ALTER TABLE "FieldJob" ADD COLUMN "planId" UUID;
