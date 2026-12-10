-- Finance phase 2: financial statements, lock date, journal templates.

-- ── Cash flow class per account ──────────────────────────────────────────────
ALTER TABLE "ledger_accounts" ADD COLUMN "cashFlowClass" TEXT NOT NULL DEFAULT 'operating';
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_cash_flow_class"
  CHECK ("cashFlowClass" IN ('operating', 'investing', 'financing'));
-- Equipment, vehicles and software are investing; loans and capital are financing.
-- Accumulated depreciation stays operating: depreciation is a non-cash operating cost.
UPDATE "ledger_accounts" SET "cashFlowClass" = 'investing'
  WHERE "group" = 'non_current_asset' AND "code" <> '1090';
UPDATE "ledger_accounts" SET "cashFlowClass" = 'financing'
  WHERE "group" = 'non_current_liability' OR "code" IN ('3000', '3010', '3020', '3030', '3040');

-- Accounts the statements and templates need to find whatever they are renamed to.
UPDATE "ledger_accounts" SET "systemKey" = 'income_tax' WHERE "code" = '6230' AND "systemKey" IS NULL;
UPDATE "ledger_accounts" SET "systemKey" = 'corporate_tax_payable' WHERE "code" = '2140' AND "systemKey" IS NULL;

-- ── Settings ─────────────────────────────────────────────────────────────────
ALTER TABLE "ledger_settings"
  ADD COLUMN "lockedUntil" DATE,
  ADD COLUMN "corporateTaxRate" DECIMAL(5,2) NOT NULL DEFAULT 25,
  ADD COLUMN "financialYearStartMonth" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "ledger_settings" ADD CONSTRAINT "ledger_settings_tax_rate"
  CHECK ("corporateTaxRate" >= 0 AND "corporateTaxRate" <= 100);
ALTER TABLE "ledger_settings" ADD CONSTRAINT "ledger_settings_year_start"
  CHECK ("financialYearStartMonth" BETWEEN 1 AND 12);

-- ── Lock date: nothing is posted on or before it ─────────────────────────────
CREATE FUNCTION ledger_check_lock() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  locked date;
BEGIN
  IF NEW."status" <> 'posted' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD."status" = 'posted' THEN RETURN NEW; END IF;
  SELECT "lockedUntil" INTO locked FROM "ledger_settings" WHERE "id" = 1;
  IF locked IS NOT NULL AND NEW."date" <= locked THEN
    RAISE EXCEPTION 'The books are locked up to %, so journal entry % dated % cannot be posted.', locked, NEW."number", NEW."date"
      USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "journal_entries_lock" BEFORE INSERT OR UPDATE ON "journal_entries"
  FOR EACH ROW EXECUTE FUNCTION ledger_check_lock();

-- ── Journal templates ────────────────────────────────────────────────────────
CREATE TABLE "journal_templates" (
    "id" UUID NOT NULL,
    "key" TEXT,
    "name" TEXT NOT NULL,
    "memo" TEXT NOT NULL,
    "lines" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "journal_templates_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "journal_templates_key_key" ON "journal_templates"("key");
CREATE UNIQUE INDEX "journal_templates_name_key" ON "journal_templates"("name");

INSERT INTO "journal_templates" ("id", "key", "name", "memo", "lines", "updatedAt") VALUES
  (gen_random_uuid(), 'salaries', 'Monthly salaries', 'Salaries for the month',
    jsonb_build_array(jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '6080'), 'side', 'debit', 'description', 'Gross salaries'::text), jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '6180'), 'side', 'debit', 'description', 'Employer SSNIT (13%)'::text),
      jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '2130'), 'side', 'credit', 'description', 'Net pay'::text), jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '2150'), 'side', 'credit', 'description', 'PAYE deducted'::text),
      jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '2160'), 'side', 'credit', 'description', 'SSNIT, employee and employer'::text)), now()),
  (gen_random_uuid(), NULL, 'Pay salaries', 'Salaries paid',
    jsonb_build_array(jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '2130'), 'side', 'debit', 'description', NULL::text), jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '1210'), 'side', 'credit', 'description', NULL::text)), now()),
  (gen_random_uuid(), NULL, 'Pay PAYE to GRA', 'PAYE paid to GRA',
    jsonb_build_array(jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '2150'), 'side', 'debit', 'description', NULL::text), jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '1210'), 'side', 'credit', 'description', NULL::text)), now()),
  (gen_random_uuid(), NULL, 'Pay SSNIT', 'SSNIT contributions paid',
    jsonb_build_array(jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '2160'), 'side', 'debit', 'description', NULL::text), jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '1210'), 'side', 'credit', 'description', NULL::text)), now()),
  (gen_random_uuid(), NULL, 'Pay VAT and levies', 'VAT and levies paid to GRA',
    jsonb_build_array(jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '2170'), 'side', 'debit', 'description', NULL::text), jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '1210'), 'side', 'credit', 'description', NULL::text)), now()),
  (gen_random_uuid(), NULL, 'Pay a supplier', 'Payment to supplier',
    jsonb_build_array(jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '2110'), 'side', 'debit', 'description', 'Choose the supplier'::text), jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '1210'), 'side', 'credit', 'description', NULL::text)), now()),
  (gen_random_uuid(), NULL, 'Bank to petty cash', 'Cash withdrawn for petty cash',
    jsonb_build_array(jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '1230'), 'side', 'debit', 'description', NULL::text), jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '1210'), 'side', 'credit', 'description', NULL::text)), now()),
  (gen_random_uuid(), NULL, 'Bank to bank', 'Transfer between bank accounts',
    jsonb_build_array(jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '1220'), 'side', 'debit', 'description', NULL::text), jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '1210'), 'side', 'credit', 'description', NULL::text)), now()),
  (gen_random_uuid(), NULL, 'Capital introduced', 'Capital introduced by the owners',
    jsonb_build_array(jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '1210'), 'side', 'debit', 'description', NULL::text), jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '3010'), 'side', 'credit', 'description', NULL::text)), now()),
  (gen_random_uuid(), NULL, 'Loan received', 'Loan received',
    jsonb_build_array(jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '1210'), 'side', 'debit', 'description', NULL::text), jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '2010'), 'side', 'credit', 'description', NULL::text)), now()),
  (gen_random_uuid(), NULL, 'Loan repayment', 'Loan repayment',
    jsonb_build_array(jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '2010'), 'side', 'debit', 'description', NULL::text), jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '1210'), 'side', 'credit', 'description', NULL::text)), now()),
  (gen_random_uuid(), NULL, 'Director''s drawings', 'Money taken by the director',
    jsonb_build_array(jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '3040'), 'side', 'debit', 'description', NULL::text), jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '1210'), 'side', 'credit', 'description', NULL::text)), now()),
  (gen_random_uuid(), NULL, 'Rent paid in advance', 'Rent paid in advance',
    jsonb_build_array(jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '1130'), 'side', 'debit', 'description', NULL::text), jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '1210'), 'side', 'credit', 'description', NULL::text)), now()),
  (gen_random_uuid(), NULL, 'Monthly rent release', 'Rent for the month, from prepaid rent',
    jsonb_build_array(jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '6070'), 'side', 'debit', 'description', NULL::text), jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '1130'), 'side', 'credit', 'description', NULL::text)), now()),
  (gen_random_uuid(), 'depreciation', 'Monthly depreciation', 'Depreciation for the month',
    jsonb_build_array(jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '6210'), 'side', 'debit', 'description', NULL::text), jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '1090'), 'side', 'credit', 'description', NULL::text)), now()),
  (gen_random_uuid(), NULL, 'Amortisation of software', 'Amortisation of computer software',
    jsonb_build_array(jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '6220'), 'side', 'debit', 'description', NULL::text), jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '1090'), 'side', 'credit', 'description', NULL::text)), now()),
  (gen_random_uuid(), 'tax_provision', 'Corporate tax provision', 'Corporate tax for the period',
    jsonb_build_array(jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '6230'), 'side', 'debit', 'description', NULL::text), jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '2140'), 'side', 'credit', 'description', NULL::text)), now()),
  (gen_random_uuid(), NULL, 'Pay corporate tax', 'Corporate tax paid to GRA',
    jsonb_build_array(jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '2140'), 'side', 'debit', 'description', NULL::text), jsonb_build_object('accountId', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '1210'), 'side', 'credit', 'description', NULL::text)), now());

-- ── Files on journals ────────────────────────────────────────────────────────
UPDATE "permissions"
SET "description" = 'Keep the company''s books: chart of accounts, journals, general ledger, trial balance and financial statements. Only the Account Officer role can hold this, administrators included'
WHERE "key" = 'ledger.use';
