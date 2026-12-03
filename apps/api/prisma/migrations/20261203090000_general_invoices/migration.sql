-- General (free-form) invoices share the licence invoice table and series; they have no licence order.
ALTER TABLE "Invoice" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'LICENCE';
ALTER TABLE "Invoice" ALTER COLUMN "orderId" DROP NOT NULL;
-- A general invoice may be issued before payment ("payment due"); the payment is recorded on it later.
ALTER TABLE "Invoice" ALTER COLUMN "paidAt" DROP NOT NULL;
ALTER TABLE "Invoice" ADD COLUMN "dueAt" TIMESTAMPTZ(3);
-- Recurring general invoices (monthly / yearly schedules issued by the API's hourly job).
CREATE TABLE "RecurringInvoice" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "companyId" UUID,
    "template" JSONB NOT NULL,
    "frequency" TEXT NOT NULL,
    "startOn" TEXT NOT NULL,
    "endOn" TEXT NOT NULL,
    "nextOn" TEXT,
    "dueDays" INTEGER NOT NULL DEFAULT 7,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "issuedCount" INTEGER NOT NULL DEFAULT 0,
    "lastInvoiceId" UUID,
    "lastError" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "RecurringInvoice_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "RecurringInvoice_status_nextOn_idx" ON "RecurringInvoice"("status", "nextOn");
-- Cancel (number kept, zero in the GST summary) and correct general invoices.
ALTER TABLE "Invoice" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'ISSUED';
ALTER TABLE "Invoice" ADD COLUMN "cancelledAt" TIMESTAMPTZ(3);
ALTER TABLE "Invoice" ADD COLUMN "cancelReason" TEXT;
ALTER TABLE "Invoice" ADD COLUMN "editedAt" TIMESTAMPTZ(3);
