-- Expense claims: keep who approved, and record payment (method + reference).
ALTER TABLE "StaffExpense" ADD COLUMN "approvedById" UUID;
ALTER TABLE "StaffExpense" ADD COLUMN "approvedAt" TIMESTAMPTZ(3);
ALTER TABLE "StaffExpense" ADD COLUMN "paidById" UUID;
ALTER TABLE "StaffExpense" ADD COLUMN "paidAt" TIMESTAMPTZ(3);
ALTER TABLE "StaffExpense" ADD COLUMN "payMethod" TEXT;
ALTER TABLE "StaffExpense" ADD COLUMN "payRef" TEXT;

-- Existing decisions: copy the last decision into the new fields.
UPDATE "StaffExpense" SET "approvedById" = "decidedById", "approvedAt" = "decidedAt" WHERE "status" IN ('APPROVED', 'PAID');
UPDATE "StaffExpense" SET "paidById" = "decidedById", "paidAt" = "decidedAt" WHERE "status" = 'PAID';
