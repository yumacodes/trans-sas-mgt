-- Accepted / Rejected: the other party's answer to a document.
ALTER TYPE "TenderStatus" ADD VALUE IF NOT EXISTS 'accepted' AFTER 'submitted';
ALTER TYPE "TenderStatus" ADD VALUE IF NOT EXISTS 'rejected' AFTER 'accepted';
ALTER TYPE "AcceptanceStatus" ADD VALUE IF NOT EXISTS 'accepted' AFTER 'issued';
ALTER TYPE "AcceptanceStatus" ADD VALUE IF NOT EXISTS 'rejected' AFTER 'accepted';
ALTER TYPE "SaleStatus" ADD VALUE IF NOT EXISTS 'accepted' AFTER 'confirmed';
ALTER TYPE "SaleStatus" ADD VALUE IF NOT EXISTS 'rejected' AFTER 'accepted';
ALTER TYPE "WaybillStatus" ADD VALUE IF NOT EXISTS 'accepted' AFTER 'delivered';
ALTER TYPE "WaybillStatus" ADD VALUE IF NOT EXISTS 'rejected' AFTER 'accepted';
ALTER TYPE "PurchaseStatus" ADD VALUE IF NOT EXISTS 'accepted' AFTER 'ordered';
ALTER TYPE "PurchaseStatus" ADD VALUE IF NOT EXISTS 'rejected' AFTER 'accepted';

-- Leave requests.
CREATE TYPE "LeaveType" AS ENUM ('annual', 'sick', 'maternity', 'paternity', 'compassionate', 'study', 'unpaid', 'other');
CREATE TYPE "LeaveStatus" AS ENUM ('pending', 'approved', 'rejected', 'cancelled');

CREATE TABLE "leave_requests" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "type" "LeaveType" NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "LeaveStatus" NOT NULL DEFAULT 'pending',
    "decidedById" UUID,
    "decidedAt" TIMESTAMPTZ(6),
    "decisionNote" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "leave_requests_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "leave_requests_userId_startDate_idx" ON "leave_requests"("userId", "startDate");
CREATE INDEX "leave_requests_status_startDate_idx" ON "leave_requests"("status", "startDate");
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "user_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Approving leave is an administrator permission; the Administrator role holds every permission.
INSERT INTO "permissions" ("key", "group", "description")
VALUES ('leave.approve', 'leave', 'See every leave request and approve or reject them (staff can always request their own)')
ON CONFLICT ("key") DO NOTHING;
INSERT INTO "role_permissions" ("roleId", "permissionKey")
SELECT "id", 'leave.approve' FROM "roles" WHERE "key" = 'admin'
ON CONFLICT DO NOTHING;

-- Logistics & Technical role preset.
WITH defaults(key, name, description, grants) AS (
  VALUES ('logistics_technical', 'Logistics & Technical', 'Deliveries, waybills, stock movements and goods receiving in assigned branches.',
    ARRAY['dashboard.view', 'branches.read', 'clients.read', 'stock_items.read', 'inventory.read', 'inventory.adjust', 'inventory.transfer', 'purchases.read', 'purchases.receive', 'sales.read', 'waybills.read', 'waybills.manage', 'acceptance.read'])
), inserted AS (
  INSERT INTO "roles" ("id", "key", "name", "description", "isSystem", "updatedAt")
  SELECT gen_random_uuid(), defaults.key, defaults.name, defaults.description, TRUE, CURRENT_TIMESTAMP
  FROM defaults
  WHERE EXISTS (SELECT 1 FROM "permissions")
  ON CONFLICT DO NOTHING
  RETURNING "id", "key"
)
INSERT INTO "role_permissions" ("roleId", "permissionKey")
SELECT inserted."id", grant_key.key
FROM inserted
JOIN defaults ON defaults.key = inserted."key"
CROSS JOIN LATERAL unnest(defaults.grants) AS grant_key(key)
WHERE EXISTS (SELECT 1 FROM "permissions" WHERE "key" = grant_key.key);
