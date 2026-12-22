-- Company holidays, Check In / Check Out presses, staff notices (v1.39.x)
CREATE TABLE "CompanyHoliday" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "branchId" UUID,
    "day" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CompanyHoliday_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CompanyHoliday_companyId_day_idx" ON "CompanyHoliday"("companyId", "day");

CREATE TABLE "AttendancePunch" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "objectId" UUID NOT NULL,
    "day" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "accM" DOUBLE PRECISION,
    "site" TEXT,
    CONSTRAINT "AttendancePunch_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AttendancePunch_objectId_day_idx" ON "AttendancePunch"("objectId", "day");
ALTER TABLE "AttendancePunch" ADD CONSTRAINT "AttendancePunch_objectId_fkey" FOREIGN KEY ("objectId") REFERENCES "TrackedObject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "StaffNotice" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "important" BOOLEAN NOT NULL DEFAULT false,
    "audience" TEXT NOT NULL DEFAULT 'ALL',
    "branchIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "objectIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3),
    "createdById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "deletedAt" TIMESTAMPTZ(3),
    CONSTRAINT "StaffNotice_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "StaffNotice_companyId_startsAt_idx" ON "StaffNotice"("companyId", "startsAt");

CREATE TABLE "StaffNoticeSeen" (
    "noticeId" UUID NOT NULL,
    "objectId" UUID NOT NULL,
    "notifiedAt" TIMESTAMPTZ(3),
    "seenAt" TIMESTAMPTZ(3),
    CONSTRAINT "StaffNoticeSeen_pkey" PRIMARY KEY ("noticeId","objectId")
);
CREATE INDEX "StaffNoticeSeen_objectId_idx" ON "StaffNoticeSeen"("objectId");
ALTER TABLE "StaffNoticeSeen" ADD CONSTRAINT "StaffNoticeSeen_noticeId_fkey" FOREIGN KEY ("noticeId") REFERENCES "StaffNotice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StaffNoticeSeen" ADD CONSTRAINT "StaffNoticeSeen_objectId_fkey" FOREIGN KEY ("objectId") REFERENCES "TrackedObject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AttendanceSettings" ADD COLUMN "checkInButtons" BOOLEAN NOT NULL DEFAULT false;
