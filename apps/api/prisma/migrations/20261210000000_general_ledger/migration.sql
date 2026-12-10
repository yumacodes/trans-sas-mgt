-- CreateEnum
CREATE TYPE "LedgerAccountType" AS ENUM ('asset', 'liability', 'equity', 'income', 'cost_of_sales', 'expense');

-- CreateEnum
CREATE TYPE "JournalSource" AS ENUM ('manual', 'opening_balance', 'sale', 'payment', 'expense', 'stock', 'reversal');

-- CreateEnum
CREATE TYPE "JournalStatus" AS ENUM ('draft', 'held', 'posted');

-- CreateEnum
CREATE TYPE "JournalHeldReason" AS ENUM ('missing_rate', 'missing_cost');

-- CreateTable
CREATE TABLE "ledger_accounts" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "LedgerAccountType" NOT NULL,
    "group" TEXT NOT NULL,
    "isPosting" BOOLEAN NOT NULL DEFAULT true,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "systemKey" TEXT,
    "description" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ledger_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journal_entries" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "memo" TEXT NOT NULL,
    "reference" TEXT,
    "source" "JournalSource" NOT NULL,
    "sourceType" TEXT,
    "sourceId" UUID,
    "status" "JournalStatus" NOT NULL,
    "heldReason" "JournalHeldReason",
    "currency" CHAR(3) NOT NULL,
    "exchangeRate" DECIMAL(18,6) NOT NULL DEFAULT 1,
    "reversesId" UUID,
    "createdById" UUID,
    "postedById" UUID,
    "postedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "journal_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journal_lines" (
    "id" UUID NOT NULL,
    "entryId" UUID NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "accountId" UUID NOT NULL,
    "debit" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "credit" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "txnDebit" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "txnCredit" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "quantity" DECIMAL(18,3),
    "description" TEXT,
    "branchId" UUID,
    "clientId" UUID,
    "supplierId" UUID,

    CONSTRAINT "journal_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fx_rates" (
    "id" UUID NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "date" DATE NOT NULL,
    "rate" DECIMAL(18,6) NOT NULL,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fx_rates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "booksStartDate" DATE NOT NULL,
    "methodAccounts" JSONB NOT NULL,
    "expenseCategoryAccounts" JSONB NOT NULL DEFAULT '{}',
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ledger_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ledger_accounts_code_key" ON "ledger_accounts"("code");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_accounts_systemKey_key" ON "ledger_accounts"("systemKey");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_number_key" ON "journal_entries"("number");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_reversesId_key" ON "journal_entries"("reversesId");

-- CreateIndex
CREATE INDEX "journal_entries_status_date_idx" ON "journal_entries"("status", "date");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_source_sourceType_sourceId_key" ON "journal_entries"("source", "sourceType", "sourceId");

-- CreateIndex
CREATE INDEX "journal_lines_accountId_idx" ON "journal_lines"("accountId");

-- CreateIndex
CREATE INDEX "journal_lines_clientId_idx" ON "journal_lines"("clientId");

-- CreateIndex
CREATE INDEX "journal_lines_supplierId_idx" ON "journal_lines"("supplierId");

-- CreateIndex
CREATE UNIQUE INDEX "journal_lines_entryId_lineNo_key" ON "journal_lines"("entryId", "lineNo");

-- CreateIndex
CREATE UNIQUE INDEX "fx_rates_currency_date_key" ON "fx_rates"("currency", "date");

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_reversesId_fkey" FOREIGN KEY ("reversesId") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "user_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_postedById_fkey" FOREIGN KEY ("postedById") REFERENCES "user_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "journal_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fx_rates" ADD CONSTRAINT "fx_rates_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "user_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ── Guard rails the API also enforces ─────────────────────────────────────────
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_amounts" CHECK (
  "debit" >= 0 AND "credit" >= 0 AND "txnDebit" >= 0 AND "txnCredit" >= 0
  AND NOT ("debit" > 0 AND "credit" > 0)
  AND NOT ("txnDebit" > 0 AND "txnCredit" > 0)
);
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_held_reason" CHECK (("status" = 'held') = ("heldReason" IS NOT NULL));
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_rate_positive" CHECK ("exchangeRate" > 0);
ALTER TABLE "fx_rates" ADD CONSTRAINT "fx_rates_rate_positive" CHECK ("rate" > 0);
ALTER TABLE "ledger_settings" ADD CONSTRAINT "ledger_settings_single_row" CHECK ("id" = 1);
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_code_format" CHECK ("code" ~ '^[1-6][0-9]{3}$');

-- A posted entry must balance: checked when the transaction commits, so an entry and its
-- lines can be written in any order within it.
CREATE FUNCTION ledger_check_balanced(entry uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  entry_status "JournalStatus";
  line_count integer;
  total_debit numeric;
  total_credit numeric;
BEGIN
  SELECT "status" INTO entry_status FROM "journal_entries" WHERE "id" = entry;
  IF entry_status IS DISTINCT FROM 'posted' THEN RETURN; END IF;
  SELECT count(*), COALESCE(sum("debit"), 0), COALESCE(sum("credit"), 0)
    INTO line_count, total_debit, total_credit
    FROM "journal_lines" WHERE "entryId" = entry;
  IF line_count < 2 OR total_debit <> total_credit OR total_debit = 0 THEN
    RAISE EXCEPTION 'Journal entry % does not balance (debits %, credits %).', entry, total_debit, total_credit
      USING ERRCODE = '23514';
  END IF;
END $$;

CREATE FUNCTION ledger_entries_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM ledger_check_balanced(NEW."id");
  RETURN NULL;
END $$;

CREATE FUNCTION ledger_lines_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM ledger_check_balanced(CASE WHEN TG_OP = 'DELETE' THEN OLD."entryId" ELSE NEW."entryId" END);
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER "journal_entries_balanced" AFTER INSERT OR UPDATE ON "journal_entries"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger_entries_balanced();
CREATE CONSTRAINT TRIGGER "journal_lines_balanced" AFTER INSERT OR UPDATE OR DELETE ON "journal_lines"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger_lines_balanced();

-- Posted entries are permanent: a mistake is corrected with a reversing entry.
CREATE FUNCTION ledger_entry_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" = 'posted' THEN
    RAISE EXCEPTION 'Posted journal entry % cannot be changed or deleted; reverse it instead.', OLD."number"
      USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION ledger_line_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  parent "JournalStatus";
BEGIN
  SELECT "status" INTO parent FROM "journal_entries"
    WHERE "id" = CASE WHEN TG_OP = 'INSERT' THEN NEW."entryId" ELSE OLD."entryId" END;
  IF parent = 'posted' THEN
    RAISE EXCEPTION 'Lines of a posted journal entry cannot be added, changed or deleted.' USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "journal_entries_immutable" BEFORE UPDATE OR DELETE ON "journal_entries"
  FOR EACH ROW EXECUTE FUNCTION ledger_entry_immutable();
CREATE TRIGGER "journal_lines_immutable" BEFORE INSERT OR UPDATE OR DELETE ON "journal_lines"
  FOR EACH ROW EXECUTE FUNCTION ledger_line_immutable();

-- ── The Account Officer's permission ──────────────────────────────────────────
-- Only the Account Officer role holds it: not the Administrator role, not any other.
INSERT INTO "permissions" ("key", "group", "description") VALUES
  ('ledger.use', 'accounting', 'Keep the company''s books: chart of accounts, journals, general ledger and trial balance. Only the Account Officer role can hold this, administrators included')
ON CONFLICT ("key") DO NOTHING;
INSERT INTO "role_permissions" ("roleId", "permissionKey")
SELECT r."id", 'ledger.use' FROM "roles" r WHERE r."key" = 'accountant'
ON CONFLICT DO NOTHING;
DELETE FROM "role_permissions"
WHERE "permissionKey" = 'ledger.use'
  AND "roleId" NOT IN (SELECT "id" FROM "roles" WHERE "key" = 'accountant');

-- ── Starting chart of accounts (from the company's workbook, cleaned up) ───────
INSERT INTO "ledger_accounts" ("id", "code", "name", "type", "group", "isPosting", "systemKey", "description", "updatedAt") VALUES
  (gen_random_uuid(), '1000', 'Non-current assets', 'asset', 'non_current_asset', false, NULL, NULL, now()),
  (gen_random_uuid(), '1010', 'Office equipment', 'asset', 'non_current_asset', true, NULL, NULL, now()),
  (gen_random_uuid(), '1020', 'Computers', 'asset', 'non_current_asset', true, NULL, NULL, now()),
  (gen_random_uuid(), '1030', 'Furniture & fittings', 'asset', 'non_current_asset', true, NULL, NULL, now()),
  (gen_random_uuid(), '1040', 'Motor vehicles', 'asset', 'non_current_asset', true, NULL, NULL, now()),
  (gen_random_uuid(), '1050', 'Computer software', 'asset', 'non_current_asset', true, NULL, NULL, now()),
  (gen_random_uuid(), '1090', 'Accumulated depreciation', 'asset', 'non_current_asset', true, NULL, 'Shown as a negative against the assets above.', now()),
  (gen_random_uuid(), '1100', 'Current assets', 'asset', 'current_asset', false, NULL, NULL, now()),
  (gen_random_uuid(), '1110', 'Inventory', 'asset', 'current_asset', true, 'inventory', 'Stock on hand at cost. Moves with every stock receipt, sale, adjustment and transfer.', now()),
  (gen_random_uuid(), '1115', 'Stock in transit', 'asset', 'current_asset', true, 'stock_in_transit', 'Stock dispatched on a transfer and not yet received.', now()),
  (gen_random_uuid(), '1120', 'Receivables', 'asset', 'current_asset', true, 'receivables', 'What clients owe. Each line carries the client.', now()),
  (gen_random_uuid(), '1130', 'Prepaid expenses', 'asset', 'current_asset', true, NULL, NULL, now()),
  (gen_random_uuid(), '1140', 'Input tax recoverable', 'asset', 'current_asset', true, 'input_tax', 'Tax charged on purchases.', now()),
  (gen_random_uuid(), '1200', 'Cash & cash equivalents', 'asset', 'bank_cash', false, NULL, NULL, now()),
  (gen_random_uuid(), '1210', 'GCB Bank', 'asset', 'bank_cash', true, NULL, NULL, now()),
  (gen_random_uuid(), '1220', 'Access Bank', 'asset', 'bank_cash', true, NULL, NULL, now()),
  (gen_random_uuid(), '1230', 'Petty cash', 'asset', 'bank_cash', true, NULL, NULL, now()),
  (gen_random_uuid(), '1240', 'Mobile money', 'asset', 'bank_cash', true, NULL, NULL, now()),
  (gen_random_uuid(), '2000', 'Non-current liabilities', 'liability', 'non_current_liability', false, NULL, NULL, now()),
  (gen_random_uuid(), '2010', 'Long-term loan', 'liability', 'non_current_liability', true, NULL, NULL, now()),
  (gen_random_uuid(), '2100', 'Current liabilities', 'liability', 'current_liability', false, NULL, NULL, now()),
  (gen_random_uuid(), '2110', 'Payables', 'liability', 'current_liability', true, 'payables', 'What is owed to suppliers. Each line carries the supplier.', now()),
  (gen_random_uuid(), '2120', 'Accrued expenses', 'liability', 'current_liability', true, NULL, NULL, now()),
  (gen_random_uuid(), '2130', 'Salaries payable', 'liability', 'current_liability', true, NULL, NULL, now()),
  (gen_random_uuid(), '2140', 'Corporate tax payable', 'liability', 'current_liability', true, NULL, NULL, now()),
  (gen_random_uuid(), '2150', 'PAYE payable', 'liability', 'current_liability', true, NULL, NULL, now()),
  (gen_random_uuid(), '2160', 'SSNIT payable', 'liability', 'current_liability', true, NULL, NULL, now()),
  (gen_random_uuid(), '2170', 'VAT & levies payable', 'liability', 'current_liability', true, 'tax_payable', 'Tax charged on sales.', now()),
  (gen_random_uuid(), '3000', 'Equity', 'equity', 'equity', false, NULL, NULL, now()),
  (gen_random_uuid(), '3010', 'Stated capital', 'equity', 'equity', true, NULL, NULL, now()),
  (gen_random_uuid(), '3020', 'Additional capital', 'equity', 'equity', true, NULL, NULL, now()),
  (gen_random_uuid(), '3030', 'Retained earnings', 'equity', 'equity', true, 'retained_earnings', NULL, now()),
  (gen_random_uuid(), '3040', 'Director''s current account', 'equity', 'equity', true, NULL, NULL, now()),
  (gen_random_uuid(), '3090', 'Opening balance equity', 'equity', 'equity', true, 'opening_balance_equity', 'Takes the difference when opening balances are entered. Should end at zero.', now()),
  (gen_random_uuid(), '4000', 'Income', 'income', 'income', false, NULL, NULL, now()),
  (gen_random_uuid(), '4010', 'Sales', 'income', 'income', true, 'sales', 'Confirmed sales, excluding tax.', now()),
  (gen_random_uuid(), '4020', 'Other income', 'income', 'income', true, NULL, NULL, now()),
  (gen_random_uuid(), '4030', 'Sales returns & refunds', 'income', 'income', true, NULL, NULL, now()),
  (gen_random_uuid(), '5000', 'Cost of sales', 'cost_of_sales', 'cost_of_sales', false, NULL, NULL, now()),
  (gen_random_uuid(), '5010', 'Cost of goods sold', 'cost_of_sales', 'cost_of_sales', true, 'cost_of_sales', 'Stock issued on sales and waybills, at cost.', now()),
  (gen_random_uuid(), '5020', 'Stock adjustments', 'cost_of_sales', 'cost_of_sales', true, 'stock_adjustments', 'Stock counted up or written off.', now()),
  (gen_random_uuid(), '6000', 'Expenses', 'expense', 'expense', false, NULL, NULL, now()),
  (gen_random_uuid(), '6010', 'Fuel', 'expense', 'expense', true, NULL, NULL, now()),
  (gen_random_uuid(), '6020', 'Electricity', 'expense', 'expense', true, NULL, NULL, now()),
  (gen_random_uuid(), '6030', 'Office repairs & maintenance', 'expense', 'expense', true, NULL, NULL, now()),
  (gen_random_uuid(), '6040', 'Registration & licence fees', 'expense', 'expense', true, NULL, NULL, now()),
  (gen_random_uuid(), '6050', 'Computer expenses', 'expense', 'expense', true, NULL, NULL, now()),
  (gen_random_uuid(), '6060', 'Insurance', 'expense', 'expense', true, NULL, NULL, now()),
  (gen_random_uuid(), '6070', 'Rent', 'expense', 'expense', true, NULL, NULL, now()),
  (gen_random_uuid(), '6080', 'Salaries', 'expense', 'expense', true, NULL, NULL, now()),
  (gen_random_uuid(), '6090', 'Security', 'expense', 'expense', true, NULL, NULL, now()),
  (gen_random_uuid(), '6100', 'Water', 'expense', 'expense', true, NULL, NULL, now()),
  (gen_random_uuid(), '6110', 'Bank charges', 'expense', 'expense', true, NULL, NULL, now()),
  (gen_random_uuid(), '6120', 'Transport & travel', 'expense', 'expense', true, NULL, NULL, now()),
  (gen_random_uuid(), '6130', 'Vehicle repairs & maintenance', 'expense', 'expense', true, NULL, NULL, now()),
  (gen_random_uuid(), '6140', 'Stationery, postage & printing', 'expense', 'expense', true, NULL, NULL, now()),
  (gen_random_uuid(), '6150', 'Welfare & miscellaneous', 'expense', 'expense', true, NULL, NULL, now()),
  (gen_random_uuid(), '6160', 'Communication', 'expense', 'expense', true, NULL, 'Data, airtime and SMS packages.', now()),
  (gen_random_uuid(), '6170', 'Vehicle insurance', 'expense', 'expense', true, NULL, NULL, now()),
  (gen_random_uuid(), '6180', 'SSNIT employer contribution', 'expense', 'expense', true, NULL, NULL, now()),
  (gen_random_uuid(), '6190', 'Medical insurance', 'expense', 'expense', true, NULL, NULL, now()),
  (gen_random_uuid(), '6200', 'Penalties (SSNIT/GRA)', 'expense', 'expense', true, NULL, NULL, now()),
  (gen_random_uuid(), '6210', 'Depreciation', 'expense', 'expense', true, NULL, NULL, now()),
  (gen_random_uuid(), '6220', 'Amortisation', 'expense', 'expense', true, NULL, NULL, now()),
  (gen_random_uuid(), '6230', 'Income tax expense', 'expense', 'expense', true, NULL, NULL, now()),
  (gen_random_uuid(), '6990', 'Unallocated expenses', 'expense', 'expense', true, 'unallocated_expense', 'Approved expenses whose category has no account yet. Reclassify them from Exceptions.', now());

INSERT INTO "ledger_settings" ("id", "booksStartDate", "methodAccounts", "updatedAt")
SELECT 1, DATE '2026-01-01', jsonb_build_object(
  'cash',          (SELECT "id" FROM "ledger_accounts" WHERE "code" = '1230'),
  'bank_transfer', (SELECT "id" FROM "ledger_accounts" WHERE "code" = '1210'),
  'cheque',        (SELECT "id" FROM "ledger_accounts" WHERE "code" = '1210'),
  'card',          (SELECT "id" FROM "ledger_accounts" WHERE "code" = '1210'),
  'mobile_money',  (SELECT "id" FROM "ledger_accounts" WHERE "code" = '1240'),
  'other',         (SELECT "id" FROM "ledger_accounts" WHERE "code" = '1210')
), now();
