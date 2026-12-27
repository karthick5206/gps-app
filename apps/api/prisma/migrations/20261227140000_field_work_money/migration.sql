-- Field work money: staff expense claims + money collected / order taken at a job. New table + nullable columns only.
CREATE TABLE "StaffExpense" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "objectId" UUID NOT NULL,
    "day" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "note" TEXT,
    "jobId" UUID,
    "photoPath" TEXT,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "decidedById" UUID,
    "decidedAt" TIMESTAMPTZ(3),
    "decisionNote" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "StaffExpense_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "StaffExpense_companyId_day_idx" ON "StaffExpense"("companyId", "day");
CREATE INDEX "StaffExpense_objectId_day_idx" ON "StaffExpense"("objectId", "day");
CREATE INDEX "StaffExpense_companyId_status_idx" ON "StaffExpense"("companyId", "status");
ALTER TABLE "FieldJob" ADD COLUMN "collectedPaise" INTEGER;
ALTER TABLE "FieldJob" ADD COLUMN "collectMethod" TEXT;
ALTER TABLE "FieldJob" ADD COLUMN "collectRef" TEXT;
ALTER TABLE "FieldJob" ADD COLUMN "orderItems" JSONB;
