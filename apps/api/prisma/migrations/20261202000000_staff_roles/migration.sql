-- Preserve role IDs, user assignments and customised grants when changing display names.
UPDATE "roles" AS existing
SET "name" = renamed.new_name, "updatedAt" = CURRENT_TIMESTAMP
FROM (VALUES ('admin', 'Admin', 'Administrator'), ('accountant', 'Accountant', 'Account Officer'))
  AS renamed(key, old_name, new_name)
WHERE existing."key" = renamed.key
  AND existing."isSystem"
  AND existing."name" = renamed.old_name
  AND NOT EXISTS (SELECT 1 FROM "roles" WHERE "name" = renamed.new_name);

WITH defaults(key, name, description, grants) AS (
  VALUES
    ('managing_director', 'Managing Director', 'Company-wide oversight and financial reporting.', ARRAY['dashboard.view', 'branches.read', 'branches.all_access', 'clients.read', 'registrations.read', 'stock_items.read', 'stock_items.view_cost', 'inventory.read', 'purchases.read', 'proformas.read', 'tenders.read', 'sales.read', 'waybills.read', 'acceptance.read', 'payments.read', 'expenses.read', 'reports.view', 'reports.financial', 'audit.read']),
    ('general_manager', 'General Manager', 'Operations oversight and routine expense approvals in assigned branches.', ARRAY['dashboard.view', 'branches.read', 'clients.read', 'registrations.read', 'stock_items.read', 'inventory.read', 'purchases.read', 'proformas.read', 'tenders.read', 'sales.read', 'waybills.read', 'acceptance.read', 'payments.read', 'expenses.read', 'expenses.approve', 'reports.view']),
    ('administrative_assistant', 'Administrative Assistant', 'Client records, registrations and acceptance letters in assigned branches.', ARRAY['clients.read', 'clients.create', 'clients.update', 'registrations.read', 'registrations.manage', 'tenders.read', 'acceptance.read', 'acceptance.manage']),
    ('sales_executive', 'Sales Executive', 'Clients, quotes, website enquiries and sales in assigned branches where applicable.', ARRAY['clients.read', 'clients.create', 'clients.update', 'stock_items.read', 'inventory.read', 'proformas.read', 'proformas.manage', 'sales.read', 'sales.manage', 'waybills.read']),
    ('front_desk_personnel', 'Front Desk Personnel', 'Client intake and registration lookup in assigned branches.', ARRAY['clients.read', 'clients.create', 'registrations.read'])
), inserted AS (
  INSERT INTO "roles" ("id", "key", "name", "description", "isSystem", "updatedAt")
  SELECT gen_random_uuid(), defaults.key, defaults.name, defaults.description, TRUE, CURRENT_TIMESTAMP
  FROM defaults
  -- An unseeded database gets these roles from the regular seed after migrations.
  WHERE NOT EXISTS (
    SELECT 1 FROM unnest(defaults.grants) AS grant_key(key)
    WHERE NOT EXISTS (SELECT 1 FROM "permissions" WHERE "key" = grant_key.key)
  )
  ON CONFLICT DO NOTHING
  RETURNING "id", "key"
)
INSERT INTO "role_permissions" ("roleId", "permissionKey")
SELECT inserted."id", grant_key.key
FROM inserted
JOIN defaults ON defaults.key = inserted."key"
CROSS JOIN LATERAL unnest(defaults.grants) AS grant_key(key);
