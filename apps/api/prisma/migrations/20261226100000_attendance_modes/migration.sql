-- Attendance modes (Office / Automatic / Automatic, track only at work / Field force) with branch and staff overrides,
-- when Check In opens before the shift, and overtime that needs approval. Defaults keep every company as it was.
ALTER TABLE "AttendanceSettings" ADD COLUMN "attendanceMode" TEXT NOT NULL DEFAULT 'AUTO';
ALTER TABLE "AttendanceSettings" ADD COLUMN "modeOverrides" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "AttendanceSettings" ADD COLUMN "checkInOpensMin" INTEGER;
ALTER TABLE "AttendanceSettings" ADD COLUMN "overtimeApproval" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "AttendanceSettings" ADD COLUMN "identityCheck" TEXT NOT NULL DEFAULT 'NONE';

-- v1.42 place proof (GPS / office Wi-Fi / QR), off-site Check In approval, face match.
ALTER TABLE "AttendanceSettings" ADD COLUMN "faceAction" TEXT NOT NULL DEFAULT 'FLAG';
ALTER TABLE "AttendanceSettings" ADD COLUMN "placeProof" TEXT[] DEFAULT ARRAY['GPS']::TEXT[];
ALTER TABLE "AttendanceSettings" ADD COLUMN "officeWifi" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "AttendanceSettings" ADD COLUMN "offsiteCheckIn" TEXT NOT NULL DEFAULT 'APPROVAL';
ALTER TABLE "AttendancePunch" ADD COLUMN "via" TEXT;
ALTER TABLE "AttendancePunch" ADD COLUMN "offsite" TEXT;
ALTER TABLE "AttendancePunch" ADD COLUMN "note" TEXT;
ALTER TABLE "AttendancePunch" ADD COLUMN "decidedById" UUID;
ALTER TABLE "AttendancePunch" ADD COLUMN "decidedAt" TIMESTAMPTZ(3);
ALTER TABLE "AttendancePunch" ADD COLUMN "faceScore" DOUBLE PRECISION;
ALTER TABLE "AttendancePunch" ADD COLUMN "faceOk" BOOLEAN;
ALTER TABLE "AttendancePunch" ADD COLUMN "photoKey" TEXT;
CREATE INDEX "AttendancePunch_companyId_offsite_idx" ON "AttendancePunch"("companyId", "offsite");
CREATE TABLE "FaceProfile" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "objectId" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "source" TEXT NOT NULL DEFAULT 'SELF',
    "embeddings" JSONB NOT NULL,
    "photoKey" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMPTZ(3),
    "decidedById" UUID,
    "note" TEXT,
    CONSTRAINT "FaceProfile_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "FaceProfile_companyId_status_idx" ON "FaceProfile"("companyId", "status");
CREATE INDEX "FaceProfile_objectId_status_idx" ON "FaceProfile"("objectId", "status");
ALTER TABLE "FaceProfile" ADD CONSTRAINT "FaceProfile_objectId_fkey" FOREIGN KEY ("objectId") REFERENCES "TrackedObject"("id") ON DELETE CASCADE ON UPDATE CASCADE;
