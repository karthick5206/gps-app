-- Visit log: the employee's outcome / note for a stop (Tracker app, visitLog add-on).
CREATE TABLE "VisitNote" (
    "objectId" UUID NOT NULL,
    "startTime" TIMESTAMPTZ(3) NOT NULL,
    "companyId" UUID NOT NULL,
    "outcome" TEXT NOT NULL,
    "note" TEXT,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "VisitNote_pkey" PRIMARY KEY ("objectId","startTime")
);
CREATE INDEX "VisitNote_companyId_startTime_idx" ON "VisitNote"("companyId", "startTime");
