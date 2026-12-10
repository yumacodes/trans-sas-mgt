-- Expense categories: a fixed list, preloaded from the finance workbook, each tied to the
-- account it posts to and asking for the details that kind of spending needs.

-- ── Accounts the workbook's income statement has and the chart did not ─────────
INSERT INTO "ledger_accounts" ("id", "code", "name", "type", "group", "isPosting", "systemKey", "description", "cashFlowClass", "updatedAt") VALUES
  (gen_random_uuid(), '1170', 'Tender security deposits', 'asset', 'current_asset', true, NULL, 'Bid securities paid to tender bodies, until they are refunded.', 'operating', now()),
  (gen_random_uuid(), '6270', 'Advertising & signage', 'expense', 'expense', true, NULL, 'Adverts, signage and stickers.', 'operating', now()),
  (gen_random_uuid(), '6280', 'Repairs & maintenance - medical equipment', 'expense', 'expense', true, NULL, 'Repairs, servicing and installation of medical equipment.', 'operating', now()),
  (gen_random_uuid(), '6290', 'Repairs & maintenance - generator', 'expense', 'expense', true, NULL, 'Generator servicing and repairs.', 'operating', now()),
  (gen_random_uuid(), '6300', 'Outsourced lab services', 'expense', 'expense', true, NULL, 'Laboratory work done by others.', 'operating', now()),
  (gen_random_uuid(), '6310', 'Temporary staff allowances', 'expense', 'expense', true, NULL, 'Allowances paid to casual and temporary staff.', 'operating', now()),
  (gen_random_uuid(), '6320', 'Cleaning services', 'expense', 'expense', true, NULL, NULL, 'operating', now()),
  (gen_random_uuid(), '6330', 'Toiletries', 'expense', 'expense', true, NULL, NULL, 'operating', now()),
  (gen_random_uuid(), '6340', 'Tender expenses', 'expense', 'expense', true, NULL, 'Tender documents, fees and other costs of bidding.', 'operating', now())
ON CONFLICT ("code") DO NOTHING;

UPDATE "ledger_accounts" SET "systemKey" = 'prepaid_expenses' WHERE "code" = '1130' AND "systemKey" IS NULL;

-- ── Categories ─────────────────────────────────────────────────────────────
CREATE TABLE "expense_categories" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kinds" "ExpenseKind"[] NOT NULL,
    "accountId" UUID NOT NULL,
    "fields" JSONB NOT NULL DEFAULT '[]',
    "monthly" BOOLEAN NOT NULL DEFAULT false,
    "prepaid" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "expense_categories_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "expense_categories_kinds_check" CHECK (cardinality("kinds") > 0)
);
CREATE UNIQUE INDEX "expense_categories_name_key" ON "expense_categories"("name");
CREATE INDEX "expense_categories_accountId_idx" ON "expense_categories"("accountId");
ALTER TABLE "expense_categories" ADD CONSTRAINT "expense_categories_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── Expenses: the category chosen, its details, and the period paid for ──────
ALTER TABLE "expenses" ADD COLUMN "categoryId" UUID,
  ADD COLUMN "details" JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN "periodFrom" DATE,
  ADD COLUMN "periodTo" DATE,
  ADD CONSTRAINT "expenses_period_check" CHECK ("periodFrom" IS NULL OR "periodTo" IS NULL OR "periodTo" >= "periodFrom");
CREATE INDEX "expenses_categoryId_idx" ON "expenses"("categoryId");
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "expense_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── Prepaid expenses charged month by month by the month-end run ─────────────
CREATE TABLE "prepayment_releases" (
    "id" UUID NOT NULL,
    "expenseId" UUID NOT NULL,
    "month" DATE NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "runId" UUID NOT NULL,
    CONSTRAINT "prepayment_releases_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "prepayment_releases_amount_check" CHECK ("amount" >= 0)
);
CREATE UNIQUE INDEX "prepayment_releases_expenseId_month_key" ON "prepayment_releases"("expenseId", "month");
CREATE INDEX "prepayment_releases_runId_idx" ON "prepayment_releases"("runId");
ALTER TABLE "prepayment_releases" ADD CONSTRAINT "prepayment_releases_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "expenses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "prepayment_releases" ADD CONSTRAINT "prepayment_releases_runId_fkey" FOREIGN KEY ("runId") REFERENCES "depreciation_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── The starting list ──────────────────────────────────────────────────────
-- fields: what the form asks for besides amount and date. type is text, number, date or month.
INSERT INTO "expense_categories" ("id", "name", "kinds", "accountId", "fields", "monthly", "prepaid", "sortOrder", "updatedAt")
SELECT gen_random_uuid(), c.name, c.kinds::"ExpenseKind"[], a.id, c.fields::jsonb, c.monthly, c.prepaid, c.ord, now()
FROM (VALUES
  ('Fuel', '{general}', '6010', '[{"key":"vehicle","label":"Vehicle or generator","type":"text","required":true},{"key":"litres","label":"Litres","type":"number","required":false},{"key":"odometer","label":"Odometer (km)","type":"number","required":false}]', true, false, 10),
  ('Electricity', '{general}', '6020', '[{"key":"meter","label":"Meter number","type":"text","required":false},{"key":"month","label":"Bill month","type":"month","required":true}]', true, false, 20),
  ('Water, plumbing & sanitation', '{general}', '6100', '[{"key":"meter","label":"Meter number","type":"text","required":false},{"key":"month","label":"Bill month","type":"month","required":false}]', true, false, 30),
  ('Communication (data, airtime, SMS)', '{general}', '6160', '[{"key":"line","label":"Line or package","type":"text","required":false},{"key":"month","label":"For month","type":"month","required":false}]', true, false, 40),
  ('Rent', '{general}', '6070', '[{"key":"premises","label":"Premises","type":"text","required":true}]', false, true, 50),
  ('Security services', '{general}', '6090', '[{"key":"month","label":"For month","type":"month","required":true}]', true, false, 60),
  ('Cleaning services', '{general}', '6320', '[{"key":"month","label":"For month","type":"month","required":true}]', true, false, 70),
  ('Stationery, postage & printing', '{general}', '6140', '[]', false, false, 80),
  ('Toiletries', '{general}', '6330', '[]', false, false, 90),
  ('Transport & travel', '{general}', '6120', '[{"key":"journey","label":"Journey","type":"text","required":true},{"key":"traveller","label":"Traveller","type":"text","required":false}]', false, false, 100),
  ('Vehicle repairs & maintenance', '{general}', '6130', '[{"key":"vehicle","label":"Vehicle","type":"text","required":true},{"key":"odometer","label":"Odometer (km)","type":"number","required":false},{"key":"work","label":"Work done","type":"text","required":false}]', false, false, 110),
  ('Office repairs & maintenance', '{general}', '6030', '[{"key":"work","label":"Work done","type":"text","required":true}]', false, false, 120),
  ('Repairs & maintenance - medical equipment', '{general}', '6280', '[{"key":"equipment","label":"Equipment","type":"text","required":true},{"key":"site","label":"Client or site","type":"text","required":false}]', false, false, 130),
  ('Repairs & maintenance - generator', '{general}', '6290', '[{"key":"generator","label":"Generator","type":"text","required":false},{"key":"hours","label":"Hours reading","type":"number","required":false}]', false, false, 140),
  ('Outsourced lab services', '{general}', '6300', '[{"key":"lab","label":"Lab","type":"text","required":true},{"key":"job","label":"Job or client","type":"text","required":false}]', false, false, 150),
  ('Temporary staff allowances', '{general}', '6310', '[{"key":"staff","label":"Staff name","type":"text","required":true},{"key":"days","label":"Days worked","type":"number","required":false}]', false, false, 160),
  ('Advertising & signage', '{general}', '6270', '[]', false, false, 170),
  ('Computer expenses', '{general}', '6050', '[]', false, false, 180),
  ('Bank charges', '{general}', '6110', '[]', false, false, 190),
  ('Registration & licence fees', '{general}', '6040', '[{"key":"licence","label":"Licence or registration","type":"text","required":true}]', false, true, 200),
  ('Insurance', '{general}', '6060', '[{"key":"policy","label":"Policy number","type":"text","required":false}]', false, true, 210),
  ('Vehicle insurance', '{general}', '6170', '[{"key":"vehicle","label":"Vehicle","type":"text","required":true},{"key":"policy","label":"Policy number","type":"text","required":false}]', false, true, 220),
  ('Medical insurance', '{general}', '6190', '[{"key":"scheme","label":"Scheme or policy","type":"text","required":false}]', false, true, 230),
  ('Penalties (SSNIT/GRA)', '{general}', '6200', '[{"key":"authority","label":"Charged by","type":"text","required":true}]', false, false, 240),
  ('Welfare & miscellaneous', '{general}', '6150', '[]', false, false, 250),
  ('Tender documents & fees', '{tender_out}', '6340', '[]', false, false, 300),
  ('Bid security', '{tender_out}', '1170', '[]', false, false, 310),
  ('Bid security refund', '{tender_in}', '1170', '[]', false, false, 320),
  ('Other tender receipts', '{tender_in}', '4020', '[]', false, false, 330)
) AS c(name, kinds, code, fields, monthly, prepaid, ord)
JOIN "ledger_accounts" a ON a."code" = c.code
ON CONFLICT ("name") DO NOTHING;
