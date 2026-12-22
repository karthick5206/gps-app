-- Staff requests (leave, work from home, permission), leave balance adjustments and the company's request policy.
ALTER TABLE "AttendanceSettings" ADD COLUMN "requestPolicy" JSONB;

CREATE TABLE "AttendanceRequest" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "objectId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "leaveTypeId" TEXT,
    "fromDay" TEXT NOT NULL,
    "toDay" TEXT NOT NULL,
    "half" TEXT,
    "fromMin" INTEGER,
    "toMin" INTEGER,
    "days" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "reason" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "createdById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedById" UUID,
    "decidedAt" TIMESTAMPTZ(3),
    "decisionNote" TEXT,
    "phoneNotifiedAt" TIMESTAMPTZ(3),
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "AttendanceRequest_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AttendanceRequest_companyId_status_fromDay_idx" ON "AttendanceRequest"("companyId", "status", "fromDay");
CREATE INDEX "AttendanceRequest_objectId_fromDay_idx" ON "AttendanceRequest"("objectId", "fromDay");
ALTER TABLE "AttendanceRequest" ADD CONSTRAINT "AttendanceRequest_objectId_fkey" FOREIGN KEY ("objectId") REFERENCES "TrackedObject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "LeaveAdjustment" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "objectId" UUID NOT NULL,
    "leaveTypeId" TEXT NOT NULL,
    "yearStart" TEXT NOT NULL,
    "days" DOUBLE PRECISION NOT NULL,
    "note" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LeaveAdjustment_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "LeaveAdjustment_objectId_yearStart_idx" ON "LeaveAdjustment"("objectId", "yearStart");
CREATE INDEX "LeaveAdjustment_companyId_idx" ON "LeaveAdjustment"("companyId");
ALTER TABLE "LeaveAdjustment" ADD CONSTRAINT "LeaveAdjustment_objectId_fkey" FOREIGN KEY ("objectId") REFERENCES "TrackedObject"("id") ON DELETE CASCADE ON UPDATE CASCADE;
