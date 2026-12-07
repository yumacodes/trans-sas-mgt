-- CreateEnum
CREATE TYPE "TransferStatus" AS ENUM ('requested', 'approved', 'in_transit', 'received', 'rejected', 'cancelled');

-- CreateEnum
CREATE TYPE "TransferPriority" AS ENUM ('normal', 'urgent');

-- CreateTable
CREATE TABLE "stock_transfers" (
    "id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "fromBranchId" UUID NOT NULL,
    "toBranchId" UUID NOT NULL,
    "status" "TransferStatus" NOT NULL DEFAULT 'requested',
    "priority" "TransferPriority" NOT NULL DEFAULT 'normal',
    "neededBy" DATE,
    "reason" TEXT NOT NULL,
    "requestedById" UUID NOT NULL,
    "decidedById" UUID,
    "decidedAt" TIMESTAMPTZ(6),
    "decisionNote" TEXT,
    "dispatchedById" UUID,
    "dispatchedAt" TIMESTAMPTZ(6),
    "carrier" TEXT,
    "vehicleNumber" TEXT,
    "driverName" TEXT,
    "driverPhone" TEXT,
    "expectedArrival" DATE,
    "dispatchNote" TEXT,
    "receivedById" UUID,
    "receivedAt" TIMESTAMPTZ(6),
    "receiptNote" TEXT,
    "hasDiscrepancy" BOOLEAN NOT NULL DEFAULT false,
    "cancelledById" UUID,
    "cancelledAt" TIMESTAMPTZ(6),
    "cancelReason" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "stock_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_transfer_items" (
    "id" UUID NOT NULL,
    "transferId" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "stockItemId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "requestedQuantity" DECIMAL(18,3) NOT NULL,
    "approvedQuantity" DECIMAL(18,3),
    "dispatchedQuantity" DECIMAL(18,3),
    "receivedQuantity" DECIMAL(18,3),

    CONSTRAINT "stock_transfer_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "stock_transfers_number_key" ON "stock_transfers"("number");

-- CreateIndex
CREATE INDEX "stock_transfers_fromBranchId_status_idx" ON "stock_transfers"("fromBranchId", "status");

-- CreateIndex
CREATE INDEX "stock_transfers_toBranchId_status_idx" ON "stock_transfers"("toBranchId", "status");

-- CreateIndex
CREATE INDEX "stock_transfers_status_createdAt_idx" ON "stock_transfers"("status", "createdAt");

-- CreateIndex
CREATE INDEX "stock_transfers_requestedById_idx" ON "stock_transfers"("requestedById");

-- CreateIndex
CREATE INDEX "stock_transfer_items_transferId_position_idx" ON "stock_transfer_items"("transferId", "position");

-- CreateIndex
CREATE INDEX "stock_transfer_items_stockItemId_idx" ON "stock_transfer_items"("stockItemId");

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_fromBranchId_fkey" FOREIGN KEY ("fromBranchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_toBranchId_fkey" FOREIGN KEY ("toBranchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "user_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "user_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_dispatchedById_fkey" FOREIGN KEY ("dispatchedById") REFERENCES "user_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_receivedById_fkey" FOREIGN KEY ("receivedById") REFERENCES "user_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_cancelledById_fkey" FOREIGN KEY ("cancelledById") REFERENCES "user_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfer_items" ADD CONSTRAINT "stock_transfer_items_transferId_fkey" FOREIGN KEY ("transferId") REFERENCES "stock_transfers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfer_items" ADD CONSTRAINT "stock_transfer_items_stockItemId_fkey" FOREIGN KEY ("stockItemId") REFERENCES "stock_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Guard rails the API also enforces.
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_branches_differ" CHECK ("fromBranchId" <> "toBranchId");
ALTER TABLE "stock_transfer_items" ADD CONSTRAINT "stock_transfer_items_quantities" CHECK (
  "requestedQuantity" > 0
  AND ("approvedQuantity" IS NULL OR ("approvedQuantity" >= 0 AND "approvedQuantity" <= "requestedQuantity"))
  AND ("dispatchedQuantity" IS NULL OR ("dispatchedQuantity" >= 0 AND "dispatchedQuantity" <= "approvedQuantity"))
  AND ("receivedQuantity" IS NULL OR ("receivedQuantity" >= 0 AND "receivedQuantity" <= "dispatchedQuantity"))
);

-- Transfer permissions. Grants go to the existing roles too, since role presets only apply
-- when a role is first created; administrators can change them on the Roles screen.
INSERT INTO "permissions" ("key", "group", "description") VALUES
  ('transfers.read', 'transfers', 'View stock transfers of their branches'),
  ('transfers.request', 'transfers', 'Request stock to be transferred between branches'),
  ('transfers.approve', 'transfers', 'Approve or reject transfer requests'),
  ('transfers.dispatch', 'transfers', 'Dispatch approved transfers from their branch (logistics)'),
  ('transfers.receive', 'transfers', 'Confirm what arrived on a transfer to their branch')
ON CONFLICT ("key") DO NOTHING;
UPDATE "permissions"
SET "description" = 'Move stock between branches directly, without the transfer approval workflow'
WHERE "key" = 'inventory.transfer';

WITH grants(role_key, permission_key) AS (
  VALUES
    ('admin', 'transfers.read'), ('admin', 'transfers.request'), ('admin', 'transfers.approve'),
    ('admin', 'transfers.dispatch'), ('admin', 'transfers.receive'),
    ('accountant', 'transfers.read'),
    ('managing_director', 'transfers.read'),
    ('general_manager', 'transfers.read'), ('general_manager', 'transfers.request'), ('general_manager', 'transfers.receive'),
    ('sales_executive', 'transfers.read'), ('sales_executive', 'transfers.request'),
    ('front_desk_personnel', 'transfers.read'), ('front_desk_personnel', 'transfers.request'), ('front_desk_personnel', 'transfers.receive'),
    ('support', 'transfers.read'), ('support', 'transfers.request'), ('support', 'transfers.receive'),
    ('logistics_technical', 'transfers.read'), ('logistics_technical', 'transfers.request'),
    ('logistics_technical', 'transfers.dispatch'), ('logistics_technical', 'transfers.receive')
)
INSERT INTO "role_permissions" ("roleId", "permissionKey")
SELECT r."id", g.permission_key
FROM grants g
JOIN "roles" r ON r."key" = g.role_key
ON CONFLICT DO NOTHING;

-- Moving stock now goes through approval: logistics no longer moves it directly.
DELETE FROM "role_permissions"
WHERE "permissionKey" = 'inventory.transfer'
  AND "roleId" IN (SELECT "id" FROM "roles" WHERE "key" = 'logistics_technical');
