-- Work before the shift: COUNT (as before) / APPROVAL / NONE, and the minutes before the start that always count.
ALTER TABLE "AttendanceSettings" ADD COLUMN "earlyWork" TEXT NOT NULL DEFAULT 'COUNT';
ALTER TABLE "AttendanceSettings" ADD COLUMN "earlyGraceMin" INTEGER NOT NULL DEFAULT 15;
