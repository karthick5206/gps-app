-- Round 2: ready-made not-done reasons, assign-many switch, follow-up of not-done jobs.
ALTER TABLE "FieldJobSettings" ADD COLUMN "failReasons" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "FieldJobSettings" ADD COLUMN "assignMany" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "FieldJob" ADD COLUMN "retryDay" TEXT;
ALTER TABLE "FieldJob" ADD COLUMN "followedUpAt" TIMESTAMPTZ(3);

-- Must-read notices: "I have read this" on the phone.
ALTER TABLE "StaffNotice" ADD COLUMN "mustRead" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "StaffNoticeSeen" ADD COLUMN "ackAt" TIMESTAMPTZ(3);
