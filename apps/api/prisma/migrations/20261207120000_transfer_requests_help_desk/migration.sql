-- Only the help desk (Front Desk Personnel and Support) requests transfers. Administrators
-- keep every permission, but the API lets approvers only review: approve or reject.
DELETE FROM "role_permissions"
WHERE "permissionKey" = 'transfers.request'
  AND "roleId" IN (SELECT "id" FROM "roles" WHERE "key" IN ('general_manager', 'sales_executive', 'logistics_technical'));

UPDATE "permissions"
SET "description" = 'Request stock to be transferred between branches (help desk)'
WHERE "key" = 'transfers.request';
UPDATE "permissions"
SET "description" = 'Approve or reject transfer requests. Approvers only review: they never request, dispatch or receive'
WHERE "key" = 'transfers.approve';
