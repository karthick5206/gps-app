-- Field jobs: distance from the job place at Arrived / Completed (place check). Two nullable columns; nothing else changes.
ALTER TABLE "FieldJob" ADD COLUMN "arrivedDistM" INTEGER;
ALTER TABLE "FieldJob" ADD COLUMN "completedDistM" INTEGER;
