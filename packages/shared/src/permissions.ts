/**
 * Permission catalogue. This is the single source of truth for permission keys:
 * the API seeds them into the database and checks them on every route, and the
 * web app uses them to decide which navigation items and actions to show.
 *
 * Adding a key here and re-running the seed makes it available to administrators.
 * Existing role assignments are never overwritten by the seed.
 */
export const PERMISSION_GROUPS = {
  dashboard: { label: 'Dashboard' },
  clients: { label: 'Clients' },
  registrations: { label: 'Registered Clients' },
  stock: { label: 'Stock & Inventory' },
  transfers: { label: 'Stock Transfers' },
  purchases: { label: 'Purchases' },
  sales: { label: 'Sales & Documents' },
  finance: { label: 'Finance' },
  accounting: { label: 'Accounting (Account Officer only)' },
  reports: { label: 'Reports' },
  communication: { label: 'Communication' },
  social: { label: 'Social Media' },
  leave: { label: 'Leave' },
  admin: { label: 'Administration' },
} as const;

export type PermissionGroup = keyof typeof PERMISSION_GROUPS;

interface PermissionDef {
  group: PermissionGroup;
  description: string;
}

export const PERMISSION_DEFINITIONS = {
  'dashboard.view': { group: 'dashboard', description: 'View the business dashboard' },

  'clients.read': { group: 'clients', description: 'View clients' },
  'clients.create': { group: 'clients', description: 'Create clients' },
  'clients.update': { group: 'clients', description: 'Edit clients' },
  'clients.archive': { group: 'clients', description: 'Archive and restore clients' },

  'registrations.read': { group: 'registrations', description: 'View client registrations' },
  'registrations.manage': {
    group: 'registrations',
    description: 'Create and update client registrations',
  },

  'stock_items.read': { group: 'stock', description: 'View the stock item catalogue' },
  'stock_items.create': { group: 'stock', description: 'Create stock items and categories' },
  'stock_items.update': { group: 'stock', description: 'Edit stock items and categories' },
  'stock_items.view_cost': { group: 'stock', description: 'View purchase costs of stock items' },
  'stock_items.approve': { group: 'stock', description: 'Approve or reject new stock items' },
  'inventory.read': { group: 'stock', description: 'View stock balances and movements' },
  'inventory.adjust': { group: 'stock', description: 'Record stock adjustments' },
  'inventory.transfer': {
    group: 'stock',
    description: 'Move stock between branches directly, without the transfer approval workflow',
  },

  'transfers.read': { group: 'transfers', description: 'View stock transfers of their branches' },
  'transfers.request': { group: 'transfers', description: 'Request stock to be transferred between branches (help desk)' },
  'transfers.approve': {
    group: 'transfers',
    description: 'Approve or reject transfer requests. Approvers only review: they never request, dispatch or receive',
  },
  'transfers.dispatch': { group: 'transfers', description: 'Dispatch approved transfers from their branch (logistics)' },
  'transfers.receive': { group: 'transfers', description: 'Confirm what arrived on a transfer to their branch' },

  'purchases.read': { group: 'purchases', description: 'View purchases and suppliers' },
  'purchases.manage': { group: 'purchases', description: 'Create and edit purchases and suppliers' },
  'purchases.receive': { group: 'purchases', description: 'Receive purchased goods into stock' },

  'proformas.read': { group: 'sales', description: 'View proforma documents' },
  'proformas.manage': { group: 'sales', description: 'Create and edit proforma documents' },
  'tenders.read': { group: 'sales', description: 'View tenders and price schedules' },
  'tenders.manage': { group: 'sales', description: 'Create and edit tenders and price schedules' },
  'sales.read': { group: 'sales', description: 'View sales' },
  'sales.manage': { group: 'sales', description: 'Create and edit sales' },
  'sales.cancel': { group: 'sales', description: 'Cancel or correct issued sales' },
  'waybills.read': { group: 'sales', description: 'View waybills' },
  'waybills.manage': { group: 'sales', description: 'Create and update waybills' },
  'acceptance.read': { group: 'sales', description: 'View acceptance letters' },
  'acceptance.manage': { group: 'sales', description: 'Create and update acceptance letters' },

  'payments.read': { group: 'finance', description: 'View payments' },
  'payments.record': { group: 'finance', description: 'Record payments' },
  'payments.reverse': { group: 'finance', description: 'Reverse or correct payments' },
  'expenses.read': { group: 'finance', description: 'View expenses and tender transactions' },
  'expenses.manage': { group: 'finance', description: 'Record expenses and tender transactions' },
  'expenses.approve': { group: 'finance', description: 'Approve expenses' },
  'expenses.approve_large': { group: 'finance', description: 'Approve expenses above the approval limit' },

  'messages.read': { group: 'communication', description: 'View messages sent to clients and staff' },
  'messages.send': { group: 'communication', description: 'Send messages to clients and staff' },

  'social.read': { group: 'social', description: 'View social media accounts, posts and figures' },
  'social.manage': {
    group: 'social',
    description: 'Add social media accounts and posts, record figures and pull them from the platforms',
  },

  'leave.approve': {
    group: 'leave',
    description: 'See every leave request and approve or reject them (staff can always request their own)',
  },

  'reports.view': { group: 'reports', description: 'View operational reports' },
  'reports.financial': { group: 'reports', description: 'View financial reports' },

  'company.manage': { group: 'admin', description: 'Manage the company profile and settings' },
  'branches.read': { group: 'admin', description: 'View branches' },
  'branches.manage': { group: 'admin', description: 'Create and edit branches' },
  'branches.all_access': {
    group: 'admin',
    description: 'Access records of every branch (otherwise limited to assigned branches)',
  },
  'users.manage': { group: 'admin', description: 'Manage user accounts' },
  'roles.manage': { group: 'admin', description: 'Manage roles and their permissions' },
  'audit.read': { group: 'admin', description: 'View the audit log' },

  'ledger.use': {
    group: 'accounting',
    description:
      "Keep the company's books: chart of accounts, journals, general ledger and trial balance. Only the Account Officer role can hold this, administrators included",
  },
} as const satisfies Record<string, PermissionDef>;

export type Permission = keyof typeof PERMISSION_DEFINITIONS;

export const ALL_PERMISSIONS = Object.keys(PERMISSION_DEFINITIONS) as Permission[];

/**
 * Permissions only the Account Officer role may hold. The Administrator role does not get
 * them, the Roles screen refuses to add them to any other role, and anyone with
 * administrator powers is refused at run time even if they also hold the Account Officer
 * role (see canUseLedger).
 */
export const ACCOUNT_OFFICER_ONLY_PERMISSIONS: readonly Permission[] = ['ledger.use'];

/** What the Administrator role always holds: everything except the Account Officer's books. */
export const ADMIN_ROLE_PERMISSIONS = ALL_PERMISSIONS.filter((p) => !ACCOUNT_OFFICER_ONLY_PERMISSIONS.includes(p));

/** The accounting screens: the Account Officer, and never someone with administrator powers. */
export function canUseLedger(permissions: { has(key: string): boolean }) {
  return permissions.has('ledger.use') && !permissions.has('users.manage');
}

export function isPermission(value: string): value is Permission {
  return value in PERMISSION_DEFINITIONS;
}

export const SYSTEM_ROLES = {
  admin: 'admin',
  accountant: 'accountant',
  managingDirector: 'managing_director',
  generalManager: 'general_manager',
  administrativeAssistant: 'administrative_assistant',
  salesExecutive: 'sales_executive',
  frontDeskPersonnel: 'front_desk_personnel',
  support: 'support',
  socialMedia: 'social_media',
  logisticsTechnical: 'logistics_technical',
} as const;

export type SystemRole = (typeof SYSTEM_ROLES)[keyof typeof SYSTEM_ROLES];

/**
 * Conservative starting permissions. These are applied only when a role is first
 * created; administrators can change them afterwards from the Roles screen.
 */
export const DEFAULT_ROLE_PERMISSIONS: Record<
  SystemRole,
  { name: string; description: string; permissions: Permission[] }
> = {
  admin: {
    name: 'Administrator',
    description: 'Full access to company-wide functions, users, roles and settings.',
    permissions: ADMIN_ROLE_PERMISSIONS,
  },
  accountant: {
    name: 'Account Officer',
    description: 'Financial records, payments, expenses and financial reporting.',
    permissions: [
      'dashboard.view',
      'clients.read',
      'registrations.read',
      'stock_items.read',
      'stock_items.view_cost',
      'inventory.read',
      'purchases.read',
      'transfers.read',
      'proformas.read',
      'tenders.read',
      'sales.read',
      'waybills.read',
      'acceptance.read',
      'payments.read',
      'payments.record',
      'expenses.read',
      'expenses.manage',
      'reports.view',
      'reports.financial',
      'branches.read',
      'ledger.use',
    ],
  },
  managing_director: {
    name: 'Managing Director',
    description: 'Company-wide oversight and financial reporting.',
    permissions: [
      'dashboard.view', 'branches.read', 'branches.all_access', 'clients.read',
      'registrations.read', 'stock_items.read', 'stock_items.view_cost', 'inventory.read',
      'purchases.read', 'proformas.read', 'tenders.read', 'sales.read', 'waybills.read',
      'acceptance.read', 'payments.read', 'expenses.read', 'reports.view', 'reports.financial',
      'audit.read', 'transfers.read',
    ],
  },
  general_manager: {
    name: 'General Manager',
    description: 'Operations oversight and routine expense approvals in assigned branches.',
    permissions: [
      'dashboard.view', 'branches.read', 'clients.read', 'registrations.read',
      'stock_items.read', 'inventory.read', 'purchases.read', 'proformas.read', 'tenders.read',
      'sales.read', 'waybills.read', 'acceptance.read', 'payments.read', 'expenses.read',
      'expenses.approve', 'reports.view', 'transfers.read', 'transfers.receive',
    ],
  },
  administrative_assistant: {
    name: 'Administrative Assistant',
    description: 'Client records, registrations and acceptance letters in assigned branches.',
    permissions: [
      'clients.read', 'clients.create', 'clients.update', 'registrations.read', 'registrations.manage',
      'tenders.read', 'acceptance.read', 'acceptance.manage',
    ],
  },
  sales_executive: {
    name: 'Sales Executive',
    description: 'Clients, quotes, website enquiries and sales in assigned branches where applicable.',
    permissions: [
      'clients.read', 'clients.create', 'clients.update', 'stock_items.read', 'inventory.read',
      'proformas.read', 'proformas.manage', 'sales.read', 'sales.manage', 'waybills.read',
      'transfers.read',
    ],
  },
  front_desk_personnel: {
    name: 'Front Desk Personnel',
    description: 'Client intake and registration lookup in assigned branches.',
    permissions: [
      'clients.read', 'clients.create', 'registrations.read',
      'transfers.read', 'transfers.request', 'transfers.receive',
    ],
  },
  support: {
    name: 'Support',
    description: 'Client records and operational documentation.',
    permissions: [
      'dashboard.view',
      'clients.read',
      'clients.create',
      'clients.update',
      'registrations.read',
      'stock_items.read',
      'inventory.read',
      'proformas.read',
      'proformas.manage',
      'sales.read',
      'waybills.read',
      'waybills.manage',
      'acceptance.read',
      'acceptance.manage',
      'branches.read',
      'transfers.read',
      'transfers.request',
      'transfers.receive',
    ],
  },
  social_media: {
    name: 'Social Media',
    description: 'Tracks the company social media accounts, posts and their figures. No business records.',
    permissions: ['social.read', 'social.manage'],
  },
  logistics_technical: {
    name: 'Logistics & Technical',
    description: 'Deliveries, waybills, stock movements and goods receiving in assigned branches.',
    permissions: [
      'dashboard.view', 'branches.read', 'clients.read', 'stock_items.read', 'inventory.read',
      'inventory.adjust', 'purchases.read', 'purchases.receive', 'sales.read',
      'waybills.read', 'waybills.manage', 'acceptance.read',
      'transfers.read', 'transfers.dispatch', 'transfers.receive',
    ],
  },
};

/** Permission whose holders count as administrators for the last-admin guard. */
export const ADMIN_GUARD_PERMISSION: Permission = 'users.manage';
