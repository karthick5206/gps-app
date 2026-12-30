-- Round 3: office route order, company UPI QR, cash handover.
ALTER TABLE "FieldJob" ADD COLUMN "routeSeq" INTEGER;
ALTER TABLE "FieldJobSettings" ADD COLUMN "upiId" TEXT;
ALTER TABLE "FieldJobSettings" ADD COLUMN "upiName" TEXT;
ALTER TABLE "FieldJobSettings" ADD COLUMN "cashHandover" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "FieldCashHandover" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "objectId" UUID NOT NULL,
    "day" TEXT NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "note" TEXT,
    "receivedById" UUID,
    "receivedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FieldCashHandover_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "FieldCashHandover_companyId_objectId_day_key" ON "FieldCashHandover"("companyId", "objectId", "day");
CREATE INDEX "FieldCashHandover_companyId_day_idx" ON "FieldCashHandover"("companyId", "day");
