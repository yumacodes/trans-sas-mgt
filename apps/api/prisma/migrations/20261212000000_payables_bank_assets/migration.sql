-- Finance phase 3: supplier bills and payments, bank reconciliation, fixed assets.

-- CreateEnum
CREATE TYPE "SupplierBillStatus" AS ENUM ('draft', 'approved', 'part_paid', 'paid', 'void');

-- CreateEnum
CREATE TYPE "SupplierPaymentStatus" AS ENUM ('posted', 'void');

-- AlterEnum


ALTER TYPE "JournalSource" ADD VALUE 'bill';
ALTER TYPE "JournalSource" ADD VALUE 'supplier_payment';
ALTER TYPE "JournalSource" ADD VALUE 'bank';
ALTER TYPE "JournalSource" ADD VALUE 'depreciation';
ALTER TYPE "JournalSource" ADD VALUE 'asset_disposal';

-- AlterTable
ALTER TABLE "clients" ADD COLUMN     "paymentTermsDays" INTEGER NOT NULL DEFAULT 30;

-- AlterTable
ALTER TABLE "suppliers" ADD COLUMN     "paymentTermsDays" INTEGER NOT NULL DEFAULT 30;

-- CreateTable
CREATE TABLE "supplier_bills" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "supplierId" UUID NOT NULL,
    "supplierInvoiceNo" TEXT NOT NULL,
    "purchaseId" UUID,
    "branchId" UUID,
    "billDate" DATE NOT NULL,
    "dueDate" DATE NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "taxRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "subtotal" DECIMAL(18,2) NOT NULL,
    "taxAmount" DECIMAL(18,2) NOT NULL,
    "total" DECIMAL(18,2) NOT NULL,
    "baseTotal" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "amountPaid" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "status" "SupplierBillStatus" NOT NULL DEFAULT 'draft',
    "notes" TEXT,
    "createdById" UUID NOT NULL,
    "approvedById" UUID,
    "approvedAt" TIMESTAMPTZ(6),
    "voidedAt" TIMESTAMPTZ(6),
    "voidReason" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "supplier_bills_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_bill_lines" (
    "id" UUID NOT NULL,
    "billId" UUID NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "purchaseItemId" UUID,
    "accountId" UUID,
    "description" TEXT NOT NULL,
    "quantity" DECIMAL(18,3) NOT NULL,
    "unitPrice" DECIMAL(18,4) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,

    CONSTRAINT "supplier_bill_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_payments" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "supplierId" UUID NOT NULL,
    "paymentDate" DATE NOT NULL,
    "accountId" UUID NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "reference" TEXT,
    "notes" TEXT,
    "status" "SupplierPaymentStatus" NOT NULL DEFAULT 'posted',
    "voidedAt" TIMESTAMPTZ(6),
    "voidReason" TEXT,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "supplier_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_payment_allocations" (
    "id" UUID NOT NULL,
    "paymentId" UUID,
    "billId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "baseAmount" DECIMAL(18,2) NOT NULL,
    "voidedAt" TIMESTAMPTZ(6),
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "supplier_payment_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_statements" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "fileName" TEXT NOT NULL,
    "lineCount" INTEGER NOT NULL,
    "importedById" UUID NOT NULL,
    "importedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bank_statements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_statement_lines" (
    "id" UUID NOT NULL,
    "statementId" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "description" TEXT NOT NULL,
    "reference" TEXT,
    "amount" DECIMAL(18,2) NOT NULL,
    "balance" DECIMAL(18,2),
    "fingerprint" TEXT NOT NULL,
    "matchId" UUID,

    CONSTRAINT "bank_statement_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_matches" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bank_matches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_match_journal_lines" (
    "journalLineId" UUID NOT NULL,
    "matchId" UUID NOT NULL,

    CONSTRAINT "bank_match_journal_lines_pkey" PRIMARY KEY ("journalLineId")
);

-- CreateTable
CREATE TABLE "bank_reconciliations" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "statementBalance" DECIMAL(18,2) NOT NULL,
    "bookBalance" DECIMAL(18,2) NOT NULL,
    "unpresented" DECIMAL(18,2) NOT NULL,
    "uncleared" DECIMAL(18,2) NOT NULL,
    "doneById" UUID NOT NULL,
    "doneAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reopenedById" UUID,
    "reopenedAt" TIMESTAMPTZ(6),
    "reopenReason" TEXT,

    CONSTRAINT "bank_reconciliations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_import_layouts" (
    "accountId" UUID NOT NULL,
    "layout" JSONB NOT NULL,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "bank_import_layouts_pkey" PRIMARY KEY ("accountId")
);

-- CreateTable
CREATE TABLE "asset_categories" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "accountId" UUID NOT NULL,
    "expenseAccountId" UUID NOT NULL,
    "lifeMonths" INTEGER NOT NULL,
    "method" TEXT NOT NULL DEFAULT 'straight_line',
    "ratePercent" DECIMAL(5,2),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "asset_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fixed_assets" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "tag" TEXT,
    "categoryId" UUID NOT NULL,
    "branchId" UUID,
    "supplierId" UUID,
    "purchaseDate" DATE NOT NULL,
    "cost" DECIMAL(18,2) NOT NULL,
    "residualValue" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "lifeMonths" INTEGER NOT NULL,
    "method" TEXT NOT NULL DEFAULT 'straight_line',
    "ratePercent" DECIMAL(5,2),
    "openingAccumulated" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "sourceLineId" UUID,
    "status" TEXT NOT NULL DEFAULT 'active',
    "disposedOn" DATE,
    "proceeds" DECIMAL(18,2),
    "proceedsAccountId" UUID,
    "disposalEntryId" UUID,
    "disposalNote" TEXT,
    "notes" TEXT,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "fixed_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "depreciation_runs" (
    "id" UUID NOT NULL,
    "month" DATE NOT NULL,
    "entryId" UUID,
    "total" DECIMAL(18,2) NOT NULL,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "depreciation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_depreciation" (
    "id" UUID NOT NULL,
    "assetId" UUID NOT NULL,
    "month" DATE NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "runId" UUID,

    CONSTRAINT "asset_depreciation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_ignored_lines" (
    "journalLineId" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "createdById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "asset_ignored_lines_pkey" PRIMARY KEY ("journalLineId")
);

-- CreateIndex
CREATE UNIQUE INDEX "supplier_bills_number_key" ON "supplier_bills"("number");

-- CreateIndex
CREATE INDEX "supplier_bills_status_idx" ON "supplier_bills"("status");

-- CreateIndex
CREATE INDEX "supplier_bills_dueDate_idx" ON "supplier_bills"("dueDate");

-- CreateIndex
CREATE INDEX "supplier_bills_purchaseId_idx" ON "supplier_bills"("purchaseId");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_bills_supplierId_supplierInvoiceNo_key" ON "supplier_bills"("supplierId", "supplierInvoiceNo");

-- CreateIndex
CREATE INDEX "supplier_bill_lines_purchaseItemId_idx" ON "supplier_bill_lines"("purchaseItemId");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_bill_lines_billId_lineNo_key" ON "supplier_bill_lines"("billId", "lineNo");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_payments_number_key" ON "supplier_payments"("number");

-- CreateIndex
CREATE INDEX "supplier_payments_supplierId_idx" ON "supplier_payments"("supplierId");

-- CreateIndex
CREATE INDEX "supplier_payments_paymentDate_idx" ON "supplier_payments"("paymentDate");

-- CreateIndex
CREATE INDEX "supplier_payment_allocations_paymentId_idx" ON "supplier_payment_allocations"("paymentId");

-- CreateIndex
CREATE INDEX "supplier_payment_allocations_billId_idx" ON "supplier_payment_allocations"("billId");

-- CreateIndex
CREATE INDEX "bank_statements_accountId_idx" ON "bank_statements"("accountId");

-- CreateIndex
CREATE INDEX "bank_statement_lines_accountId_date_idx" ON "bank_statement_lines"("accountId", "date");

-- CreateIndex
CREATE INDEX "bank_statement_lines_matchId_idx" ON "bank_statement_lines"("matchId");

-- CreateIndex
CREATE UNIQUE INDEX "bank_statement_lines_accountId_fingerprint_key" ON "bank_statement_lines"("accountId", "fingerprint");

-- CreateIndex
CREATE INDEX "bank_matches_accountId_idx" ON "bank_matches"("accountId");

-- CreateIndex
CREATE INDEX "bank_match_journal_lines_matchId_idx" ON "bank_match_journal_lines"("matchId");

-- CreateIndex
CREATE INDEX "bank_reconciliations_accountId_date_idx" ON "bank_reconciliations"("accountId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "asset_categories_name_key" ON "asset_categories"("name");

-- CreateIndex
CREATE UNIQUE INDEX "fixed_assets_number_key" ON "fixed_assets"("number");

-- CreateIndex
CREATE INDEX "fixed_assets_categoryId_idx" ON "fixed_assets"("categoryId");

-- CreateIndex
CREATE INDEX "fixed_assets_status_idx" ON "fixed_assets"("status");

-- CreateIndex
CREATE INDEX "fixed_assets_sourceLineId_idx" ON "fixed_assets"("sourceLineId");

-- CreateIndex
CREATE UNIQUE INDEX "depreciation_runs_month_key" ON "depreciation_runs"("month");

-- CreateIndex
CREATE INDEX "asset_depreciation_runId_idx" ON "asset_depreciation"("runId");

-- CreateIndex
CREATE UNIQUE INDEX "asset_depreciation_assetId_month_key" ON "asset_depreciation"("assetId", "month");

-- AddForeignKey
ALTER TABLE "supplier_bills" ADD CONSTRAINT "supplier_bills_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_bills" ADD CONSTRAINT "supplier_bills_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "purchases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_bills" ADD CONSTRAINT "supplier_bills_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_bill_lines" ADD CONSTRAINT "supplier_bill_lines_billId_fkey" FOREIGN KEY ("billId") REFERENCES "supplier_bills"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_bill_lines" ADD CONSTRAINT "supplier_bill_lines_purchaseItemId_fkey" FOREIGN KEY ("purchaseItemId") REFERENCES "purchase_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_bill_lines" ADD CONSTRAINT "supplier_bill_lines_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_payment_allocations" ADD CONSTRAINT "supplier_payment_allocations_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "supplier_payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_payment_allocations" ADD CONSTRAINT "supplier_payment_allocations_billId_fkey" FOREIGN KEY ("billId") REFERENCES "supplier_bills"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_statements" ADD CONSTRAINT "bank_statements_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_statementId_fkey" FOREIGN KEY ("statementId") REFERENCES "bank_statements"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "bank_matches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_matches" ADD CONSTRAINT "bank_matches_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_match_journal_lines" ADD CONSTRAINT "bank_match_journal_lines_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "bank_matches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_match_journal_lines" ADD CONSTRAINT "bank_match_journal_lines_journalLineId_fkey" FOREIGN KEY ("journalLineId") REFERENCES "journal_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_reconciliations" ADD CONSTRAINT "bank_reconciliations_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_import_layouts" ADD CONSTRAINT "bank_import_layouts_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "ledger_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_categories" ADD CONSTRAINT "asset_categories_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_categories" ADD CONSTRAINT "asset_categories_expenseAccountId_fkey" FOREIGN KEY ("expenseAccountId") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "asset_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_sourceLineId_fkey" FOREIGN KEY ("sourceLineId") REFERENCES "journal_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_proceedsAccountId_fkey" FOREIGN KEY ("proceedsAccountId") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_depreciation" ADD CONSTRAINT "asset_depreciation_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "fixed_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_depreciation" ADD CONSTRAINT "asset_depreciation_runId_fkey" FOREIGN KEY ("runId") REFERENCES "depreciation_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_ignored_lines" ADD CONSTRAINT "asset_ignored_lines_journalLineId_fkey" FOREIGN KEY ("journalLineId") REFERENCES "journal_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ── Rules the database keeps ───────────────────────────────────────────────
ALTER TABLE "supplier_bill_lines" ADD CONSTRAINT "supplier_bill_lines_kind"
  CHECK (("kind" = 'goods' AND "purchaseItemId" IS NOT NULL) OR ("kind" = 'other' AND "accountId" IS NOT NULL));
ALTER TABLE "supplier_bill_lines" ADD CONSTRAINT "supplier_bill_lines_quantity" CHECK ("quantity" > 0 AND "unitPrice" >= 0);
ALTER TABLE "supplier_bills" ADD CONSTRAINT "supplier_bills_amounts"
  CHECK ("total" >= 0 AND "amountPaid" >= 0 AND "amountPaid" <= "total" AND "dueDate" >= "billDate");
ALTER TABLE "supplier_payments" ADD CONSTRAINT "supplier_payments_amount" CHECK ("amount" > 0);
ALTER TABLE "supplier_payment_allocations" ADD CONSTRAINT "supplier_payment_allocations_amount" CHECK ("amount" > 0);
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_payment_terms" CHECK ("paymentTermsDays" BETWEEN 0 AND 365);
ALTER TABLE "clients" ADD CONSTRAINT "clients_payment_terms" CHECK ("paymentTermsDays" BETWEEN 0 AND 365);
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_amount" CHECK ("amount" <> 0);
ALTER TABLE "asset_categories" ADD CONSTRAINT "asset_categories_method"
  CHECK ("method" IN ('straight_line', 'reducing_balance') AND "lifeMonths" BETWEEN 1 AND 600);
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_values"
  CHECK ("method" IN ('straight_line', 'reducing_balance') AND "status" IN ('active', 'disposed')
    AND "cost" > 0 AND "residualValue" >= 0 AND "residualValue" < "cost" AND "lifeMonths" BETWEEN 1 AND 600
    AND "openingAccumulated" >= 0 AND "openingAccumulated" <= "cost" - "residualValue");
ALTER TABLE "asset_depreciation" ADD CONSTRAINT "asset_depreciation_amount" CHECK ("amount" >= 0);

-- ── New accounts ─────────────────────────────────────────────────────────
INSERT INTO "ledger_accounts" ("id", "code", "name", "type", "group", "isPosting", "systemKey", "description", "cashFlowClass", "updatedAt") VALUES
  (gen_random_uuid(), '4040', 'Gain on disposal of assets', 'income', 'income', true, 'disposal_gain', 'Proceeds above book value when an asset is sold.', 'operating', now()),
  (gen_random_uuid(), '5030', 'Purchase price differences', 'cost_of_sales', 'cost_of_sales', true, 'price_differences', 'A supplier bill for more or less than the goods were received at.', 'operating', now()),
  (gen_random_uuid(), '6240', 'Exchange differences', 'expense', 'expense', true, 'fx_differences', 'Gains (credits) and losses (debits) when foreign-currency bills are paid at a different rate.', 'operating', now()),
  (gen_random_uuid(), '6250', 'Cash differences', 'expense', 'expense', true, 'cash_differences', 'Petty cash counted short (debit) or over (credit).', 'operating', now()),
  (gen_random_uuid(), '6260', 'Loss on disposal of assets', 'expense', 'expense', true, 'disposal_loss', 'Book value above the proceeds when an asset is sold or scrapped.', 'operating', now())
ON CONFLICT ("code") DO NOTHING;

UPDATE "ledger_accounts" SET "systemKey" = 'accumulated_depreciation' WHERE "code" = '1090' AND "systemKey" IS NULL;
UPDATE "ledger_accounts" SET "systemKey" = 'bank_charges' WHERE "code" = '6110' AND "systemKey" IS NULL;

-- ── Asset categories ──────────────────────────────────────────────────────
INSERT INTO "asset_categories" ("id", "name", "accountId", "expenseAccountId", "lifeMonths", "method", "updatedAt")
SELECT gen_random_uuid(), c.name, a."id", x."id", c.life, 'straight_line', now()
FROM (VALUES
  ('Office equipment', '1010', '6210', 60),
  ('Computers', '1020', '6210', 36),
  ('Furniture & fittings', '1030', '6210', 60),
  ('Motor vehicles', '1040', '6210', 60),
  ('Computer software', '1050', '6220', 36)
) AS c(name, account, expense, life)
JOIN "ledger_accounts" a ON a."code" = c.account
JOIN "ledger_accounts" x ON x."code" = c.expense;

-- ── Templates: point "Pay a supplier" at Supplier payments ──────────────────
UPDATE "journal_templates" SET "memo" = 'Payment to supplier (for bills, use Books › Supplier payments instead)'
  WHERE "name" = 'Pay a supplier';
