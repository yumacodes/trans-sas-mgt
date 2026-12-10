-- Payroll: employees, the rates PAYE and SSNIT are worked out with, monthly runs that post
-- the salaries journal, staff loans and advances, and payments of what each run owes.

ALTER TYPE "JournalSource" ADD VALUE 'payroll';

-- ── Accounts ─────────────────────────────────────────────────────────────────
INSERT INTO "ledger_accounts" ("id", "code", "name", "type", "group", "isPosting", "systemKey", "description", "cashFlowClass", "updatedAt") VALUES
  (gen_random_uuid(), '1160', 'Staff loans & advances', 'asset', 'current_asset', true, 'staff_loans', 'Loans and salary advances to staff, repaid from their pay.', 'operating', now()),
  (gen_random_uuid(), '2165', 'Tier 2 pension payable', 'liability', 'current_liability', true, 'tier2_payable', 'Tier 2 pension owed to the trustees.', 'operating', now()),
  (gen_random_uuid(), '2180', 'Other payroll deductions', 'liability', 'current_liability', true, 'payroll_deductions', 'Deductions from pay owed on to someone else.', 'operating', now())
ON CONFLICT ("code") DO NOTHING;

UPDATE "ledger_accounts" SET "systemKey" = 'salaries_expense' WHERE "code" = '6080' AND "systemKey" IS NULL;
UPDATE "ledger_accounts" SET "systemKey" = 'ssnit_employer' WHERE "code" = '6180' AND "systemKey" IS NULL;
UPDATE "ledger_accounts" SET "systemKey" = 'salaries_payable' WHERE "code" = '2130' AND "systemKey" IS NULL;
UPDATE "ledger_accounts" SET "systemKey" = 'paye_payable' WHERE "code" = '2150' AND "systemKey" IS NULL;
UPDATE "ledger_accounts" SET "systemKey" = 'ssnit_payable' WHERE "code" = '2160' AND "systemKey" IS NULL;

-- ── Employees ────────────────────────────────────────────────────────────────
CREATE TABLE "employees" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "branchId" UUID,
    "jobTitle" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "startDate" DATE NOT NULL,
    "endDate" DATE,
    "ghanaCard" TEXT,
    "ssnitNumber" TEXT,
    "tier2Trustee" TEXT,
    "payMethod" TEXT NOT NULL DEFAULT 'bank',
    "bankName" TEXT,
    "bankBranch" TEXT,
    "accountName" TEXT,
    "accountNumber" TEXT,
    "basicSalary" DECIMAL(18,2) NOT NULL,
    "resident" BOOLEAN NOT NULL DEFAULT true,
    "ssnitExempt" BOOLEAN NOT NULL DEFAULT false,
    "juniorStaff" BOOLEAN NOT NULL DEFAULT false,
    "userId" UUID,
    "notes" TEXT,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "employees_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "employees_basic_check" CHECK ("basicSalary" >= 0),
    CONSTRAINT "employees_pay_method_check" CHECK ("payMethod" IN ('bank', 'mobile_money', 'cash')),
    CONSTRAINT "employees_dates_check" CHECK ("endDate" IS NULL OR "endDate" >= "startDate")
);
CREATE UNIQUE INDEX "employees_number_key" ON "employees"("number");
CREATE UNIQUE INDEX "employees_userId_key" ON "employees"("userId");
CREATE INDEX "employees_branchId_idx" ON "employees"("branchId");
ALTER TABLE "employees" ADD CONSTRAINT "employees_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "employees" ADD CONSTRAINT "employees_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "employee_allowances" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "taxable" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    CONSTRAINT "employee_allowances_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "employee_allowances_amount_check" CHECK ("amount" >= 0)
);
CREATE INDEX "employee_allowances_employeeId_idx" ON "employee_allowances"("employeeId");
ALTER TABLE "employee_allowances" ADD CONSTRAINT "employee_allowances_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── Rates, each from the date it applies ─────────────────────────────────────
CREATE TABLE "payroll_rates" (
    "id" UUID NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "rates" JSONB NOT NULL,
    "note" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "payroll_rates_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "payroll_rates_effectiveFrom_key" ON "payroll_rates"("effectiveFrom");

INSERT INTO "payroll_rates" ("id", "effectiveFrom", "rates", "note") VALUES (
  gen_random_uuid(),
  '2026-09-01',
  '{
    "payeBands": [
      {"width": "588", "rate": "0"},
      {"width": "80", "rate": "5"},
      {"width": "100", "rate": "10"},
      {"width": "2900", "rate": "17.5"},
      {"width": "16000", "rate": "25"},
      {"width": "30332", "rate": "30"},
      {"width": null, "rate": "35"}
    ],
    "ssnitEmployeeRate": "5.5",
    "ssnitEmployerRate": "13",
    "tier2Rate": "5",
    "ssnitFloor": "587.79",
    "ssnitCeiling": "69000",
    "ssnitOnAllowances": false,
    "bonusCapPercent": "15",
    "bonusRate": "5",
    "overtimeThresholdPercent": "50",
    "overtimeLowRate": "5",
    "overtimeHighRate": "10",
    "nonResidentRate": "25"
  }',
  'GRA monthly PAYE bands from 1 September 2026; SSNIT 2026 floor and ceiling. Confirm with the tax adviser before the first live run.'
);

-- ── Loans and advances ──────────────────────────────────────────────────────
CREATE TABLE "employee_loans" (
    "id" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'loan',
    "date" DATE NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "monthlyRepayment" DECIMAL(18,2) NOT NULL,
    "firstMonth" DATE NOT NULL,
    "paidFromAccountId" UUID NOT NULL,
    "entryId" UUID,
    "note" TEXT,
    "cancelledAt" TIMESTAMPTZ(6),
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "employee_loans_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "employee_loans_kind_check" CHECK ("kind" IN ('loan', 'advance')),
    CONSTRAINT "employee_loans_amount_check" CHECK ("amount" > 0 AND "monthlyRepayment" > 0)
);
CREATE INDEX "employee_loans_employeeId_idx" ON "employee_loans"("employeeId");
ALTER TABLE "employee_loans" ADD CONSTRAINT "employee_loans_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "employee_loans" ADD CONSTRAINT "employee_loans_paidFromAccountId_fkey" FOREIGN KEY ("paidFromAccountId") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── Runs ─────────────────────────────────────────────────────────────────────
CREATE TABLE "payroll_runs" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "payDate" DATE NOT NULL,
    "workingDays" INTEGER NOT NULL DEFAULT 22,
    "ratesId" UUID NOT NULL,
    "postingId" UUID,
    "entryId" UUID,
    "approvedById" UUID,
    "approvedAt" TIMESTAMPTZ(6),
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "payroll_runs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "payroll_runs_status_check" CHECK ("status" IN ('draft', 'approved', 'paid')),
    CONSTRAINT "payroll_runs_working_days_check" CHECK ("workingDays" BETWEEN 1 AND 31),
    CONSTRAINT "payroll_runs_month_check" CHECK (EXTRACT(DAY FROM "month") = 1)
);
CREATE UNIQUE INDEX "payroll_runs_number_key" ON "payroll_runs"("number");
CREATE UNIQUE INDEX "payroll_runs_month_key" ON "payroll_runs"("month");
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_ratesId_fkey" FOREIGN KEY ("ratesId") REFERENCES "payroll_rates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "payroll_lines" (
    "id" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "branchId" UUID,
    "basicSalary" DECIMAL(18,2) NOT NULL,
    "unpaidDays" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "allowances" JSONB NOT NULL DEFAULT '[]',
    "employee" JSONB NOT NULL,
    "calc" JSONB NOT NULL,
    "gross" DECIMAL(18,2) NOT NULL,
    "employeeSsnit" DECIMAL(18,2) NOT NULL,
    "employerSsnit" DECIMAL(18,2) NOT NULL,
    "tier1" DECIMAL(18,2) NOT NULL,
    "tier2" DECIMAL(18,2) NOT NULL,
    "paye" DECIMAL(18,2) NOT NULL,
    "loanRepayments" DECIMAL(18,2) NOT NULL,
    "deductions" DECIMAL(18,2) NOT NULL,
    "net" DECIMAL(18,2) NOT NULL,
    "emailedAt" TIMESTAMPTZ(6),
    CONSTRAINT "payroll_lines_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "payroll_lines_unpaid_check" CHECK ("unpaidDays" >= 0)
);
CREATE UNIQUE INDEX "payroll_lines_runId_employeeId_key" ON "payroll_lines"("runId", "employeeId");
CREATE INDEX "payroll_lines_employeeId_idx" ON "payroll_lines"("employeeId");
ALTER TABLE "payroll_lines" ADD CONSTRAINT "payroll_lines_runId_fkey" FOREIGN KEY ("runId") REFERENCES "payroll_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "payroll_lines" ADD CONSTRAINT "payroll_lines_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payroll_lines" ADD CONSTRAINT "payroll_lines_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "payroll_line_items" (
    "id" UUID NOT NULL,
    "lineId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "taxable" BOOLEAN NOT NULL DEFAULT true,
    "loanId" UUID,
    CONSTRAINT "payroll_line_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "payroll_line_items_kind_check" CHECK ("kind" IN ('earning', 'overtime', 'bonus', 'deduction', 'loan')),
    CONSTRAINT "payroll_line_items_amount_check" CHECK ("amount" >= 0),
    CONSTRAINT "payroll_line_items_loan_check" CHECK (("kind" = 'loan') = ("loanId" IS NOT NULL))
);
CREATE INDEX "payroll_line_items_lineId_idx" ON "payroll_line_items"("lineId");
CREATE INDEX "payroll_line_items_loanId_idx" ON "payroll_line_items"("loanId");
ALTER TABLE "payroll_line_items" ADD CONSTRAINT "payroll_line_items_lineId_fkey" FOREIGN KEY ("lineId") REFERENCES "payroll_lines"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "payroll_line_items" ADD CONSTRAINT "payroll_line_items_loanId_fkey" FOREIGN KEY ("loanId") REFERENCES "employee_loans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "payroll_payments" (
    "id" UUID NOT NULL,
    "runId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "accountId" UUID NOT NULL,
    "reference" TEXT,
    "entryId" UUID,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "payroll_payments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "payroll_payments_kind_check" CHECK ("kind" IN ('net', 'paye', 'tier1', 'tier2', 'deductions')),
    CONSTRAINT "payroll_payments_amount_check" CHECK ("amount" > 0)
);
CREATE INDEX "payroll_payments_runId_idx" ON "payroll_payments"("runId");
ALTER TABLE "payroll_payments" ADD CONSTRAINT "payroll_payments_runId_fkey" FOREIGN KEY ("runId") REFERENCES "payroll_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "payroll_payments" ADD CONSTRAINT "payroll_payments_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── Guards: an approved run's figures never change ───────────────────────────
CREATE OR REPLACE FUNCTION payroll_line_guard() RETURNS trigger AS $$
DECLARE
  run_status TEXT;
  run_id UUID;
BEGIN
  IF TG_TABLE_NAME = 'payroll_lines' THEN
    IF TG_OP = 'DELETE' THEN run_id := OLD."runId"; ELSE run_id := NEW."runId"; END IF;
  ELSIF TG_OP = 'DELETE' THEN
    SELECT "runId" INTO run_id FROM "payroll_lines" WHERE "id" = OLD."lineId";
  ELSE
    SELECT "runId" INTO run_id FROM "payroll_lines" WHERE "id" = NEW."lineId";
  END IF;
  SELECT "status" INTO run_status FROM "payroll_runs" WHERE "id" = run_id;
  -- Missing run: the run itself is being deleted (only drafts can be).
  IF run_status IS NOT NULL AND run_status <> 'draft' THEN
    -- Recording that a payslip was emailed is the one change allowed.
    IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'payroll_lines'
       AND (to_jsonb(NEW) - 'emailedAt') = (to_jsonb(OLD) - 'emailedAt') THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'An approved payroll run can''t be changed. Reopen it first.';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER payroll_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON "payroll_lines"
  FOR EACH ROW EXECUTE FUNCTION payroll_line_guard();
CREATE TRIGGER payroll_line_items_guard BEFORE INSERT OR UPDATE OR DELETE ON "payroll_line_items"
  FOR EACH ROW EXECUTE FUNCTION payroll_line_guard();

CREATE OR REPLACE FUNCTION payroll_run_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" <> 'draft' THEN
      RAISE EXCEPTION 'Only a draft payroll run can be deleted.';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD."status" = 'draft' AND NEW."status" <> 'draft' THEN
    IF EXISTS (SELECT 1 FROM "payroll_lines" WHERE "runId" = NEW."id" AND "net" < 0) THEN
      RAISE EXCEPTION 'A payroll run with negative net pay can''t be approved.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER payroll_runs_guard BEFORE UPDATE OR DELETE ON "payroll_runs"
  FOR EACH ROW EXECUTE FUNCTION payroll_run_guard();
