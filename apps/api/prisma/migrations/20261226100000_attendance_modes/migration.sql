-- Attendance modes (Office / Automatic / Automatic, track only at work / Field force) with branch and staff overrides,
-- when Check In opens before the shift, and overtime that needs approval. Defaults keep every company as it was.
ALTER TABLE "AttendanceSettings" ADD COLUMN "attendanceMode" TEXT NOT NULL DEFAULT 'AUTO';
ALTER TABLE "AttendanceSettings" ADD COLUMN "modeOverrides" JSONB NOT NULL DEFAULT '[]';
ALTER TABLE "AttendanceSettings" ADD COLUMN "checkInOpensMin" INTEGER;
ALTER TABLE "AttendanceSettings" ADD COLUMN "overtimeApproval" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "AttendanceSettings" ADD COLUMN "identityCheck" TEXT NOT NULL DEFAULT 'NONE';
