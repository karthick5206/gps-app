-- New / cancelled job notifications on the Tracker's own upload channel: status already told to the phone.
ALTER TABLE "FieldJob" ADD COLUMN "phoneToldStatus" TEXT;
