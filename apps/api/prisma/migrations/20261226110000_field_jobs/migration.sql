-- Field jobs add-on (packages/shared field-jobs.ts): settings, customers, job types, jobs, status history, proof photos.
-- New tables only; nothing existing changes. The "jobs" menu is granted when the Super Admin switches the add-on on.
-- CreateTable
CREATE TABLE "FieldJobSettings" (
    "companyId" UUID NOT NULL,
    "staffCanCreate" BOOLEAN NOT NULL DEFAULT true,
    "staffCanReject" BOOLEAN NOT NULL DEFAULT true,
    "autoArrive" BOOLEAN NOT NULL DEFAULT true,
    "numberPrefix" TEXT NOT NULL DEFAULT 'JOB',
    "lastNumber" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "FieldJobSettings_pkey" PRIMARY KEY ("companyId")
);

-- CreateTable
CREATE TABLE "FieldCustomer" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "branchId" UUID,
    "name" TEXT NOT NULL,
    "contactName" TEXT,
    "mobile" TEXT,
    "email" TEXT,
    "address" TEXT,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "radiusM" INTEGER NOT NULL DEFAULT 150,
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "FieldCustomer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FieldJobType" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT NOT NULL DEFAULT '#0f766e',
    "durationMin" INTEGER NOT NULL DEFAULT 30,
    "proof" JSONB NOT NULL DEFAULT '{}',
    "fields" JSONB NOT NULL DEFAULT '[]',
    "notify" JSONB NOT NULL DEFAULT '{}',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "FieldJobType_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FieldJob" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "branchId" UUID,
    "number" INTEGER NOT NULL,
    "typeId" UUID NOT NULL,
    "customerId" UUID,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ASSIGNED',
    "priority" TEXT NOT NULL DEFAULT 'NORMAL',
    "contactName" TEXT,
    "contactMobile" TEXT,
    "contactEmail" TEXT,
    "address" TEXT,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "radiusM" INTEGER NOT NULL DEFAULT 150,
    "day" TEXT NOT NULL,
    "windowFrom" INTEGER,
    "windowTo" INTEGER,
    "assigneeId" UUID,
    "createdById" UUID,
    "createdByObjectId" UUID,
    "acceptedAt" TIMESTAMPTZ(3),
    "startedAt" TIMESTAMPTZ(3),
    "arrivedAt" TIMESTAMPTZ(3),
    "workStartedAt" TIMESTAMPTZ(3),
    "completedAt" TIMESTAMPTZ(3),
    "closeReason" TEXT,
    "note" TEXT,
    "answers" JSONB NOT NULL DEFAULT '{}',
    "otpHash" TEXT,
    "otpExpiresAt" TIMESTAMPTZ(3),
    "otpTries" INTEGER NOT NULL DEFAULT 0,
    "otpVerifiedAt" TIMESTAMPTZ(3),
    "travelKm" DOUBLE PRECISION,
    "shareToken" TEXT,
    "rating" INTEGER,
    "ratingNote" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "FieldJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FieldJobEvent" (
    "id" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL,
    "byUserId" UUID,
    "byObjectId" UUID,
    "auto" BOOLEAN NOT NULL DEFAULT false,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "note" TEXT,

    CONSTRAINT "FieldJobEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FieldJobPhoto" (
    "id" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'PHOTO',
    "path" TEXT NOT NULL,
    "thumbPath" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "takenAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FieldJobPhoto_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FieldCustomer_companyId_name_idx" ON "FieldCustomer"("companyId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "FieldJobType_companyId_name_key" ON "FieldJobType"("companyId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "FieldJob_shareToken_key" ON "FieldJob"("shareToken");

-- CreateIndex
CREATE INDEX "FieldJob_companyId_day_idx" ON "FieldJob"("companyId", "day");

-- CreateIndex
CREATE INDEX "FieldJob_companyId_status_idx" ON "FieldJob"("companyId", "status");

-- CreateIndex
CREATE INDEX "FieldJob_assigneeId_day_idx" ON "FieldJob"("assigneeId", "day");

-- CreateIndex
CREATE INDEX "FieldJob_customerId_idx" ON "FieldJob"("customerId");

-- CreateIndex
CREATE UNIQUE INDEX "FieldJob_companyId_number_key" ON "FieldJob"("companyId", "number");

-- CreateIndex
CREATE INDEX "FieldJobEvent_jobId_at_idx" ON "FieldJobEvent"("jobId", "at");

-- CreateIndex
CREATE INDEX "FieldJobPhoto_jobId_idx" ON "FieldJobPhoto"("jobId");

-- AddForeignKey
ALTER TABLE "FieldJob" ADD CONSTRAINT "FieldJob_typeId_fkey" FOREIGN KEY ("typeId") REFERENCES "FieldJobType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FieldJob" ADD CONSTRAINT "FieldJob_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "FieldCustomer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FieldJobEvent" ADD CONSTRAINT "FieldJobEvent_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "FieldJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FieldJobPhoto" ADD CONSTRAINT "FieldJobPhoto_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "FieldJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;


