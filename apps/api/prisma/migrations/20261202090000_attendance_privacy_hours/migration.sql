-- Privacy hours: staff phones send their location only during their shift plus a margin (off by default).
ALTER TABLE "AttendanceSettings" ADD COLUMN "trackWorkHoursOnly" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "AttendanceSettings" ADD COLUMN "workHoursMarginMin" INTEGER NOT NULL DEFAULT 60;
