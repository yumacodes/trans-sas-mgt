import { canUseLedger, type Permission } from './permissions';

/**
 * The menu tabs an administrator can show or hide for each role, separate from
 * permissions. A tab shows when one of the user's roles both permits it (holds one of
 * `see`) and doesn't hide it. Hiding a tab removes it from the menu and blocks its pages
 * in the app; the permissions stay, so other pages that look things up (for example a
 * client or stock item while making a sale) keep working.
 */
export interface MenuTab {
  id: string;
  label: string;
  section: string;
  /** Pages the tab covers (path prefixes). The first is where the tab opens. */
  paths: string[];
  /** Permissions that open the tab; the user needs any one. Empty: everyone. */
  see: Permission[];
}

export const MENU_TABS = [
  { id: 'dashboard', label: 'Dashboard', section: 'Overview', paths: ['/'], see: ['dashboard.view'] },

  { id: 'proforma', label: 'Proforma', section: 'Sales & Delivery', paths: ['/proforma'], see: ['proformas.read'] },
  { id: 'website-requests', label: 'Website Requests', section: 'Sales & Delivery', paths: ['/website-requests'], see: ['proformas.read'] },
  { id: 'tender-schedule', label: 'Tender Price Schedule', section: 'Sales & Delivery', paths: ['/tender-schedule'], see: ['tenders.read'] },
  { id: 'sales', label: 'Sales', section: 'Sales & Delivery', paths: ['/sales'], see: ['sales.read'] },
  { id: 'waybill', label: 'Way Bill', section: 'Sales & Delivery', paths: ['/waybills'], see: ['waybills.read'] },
  { id: 'acceptance', label: 'Acceptance Letter', section: 'Sales & Delivery', paths: ['/acceptance-letters'], see: ['acceptance.read'] },

  { id: 'stock-items', label: 'Stock Items', section: 'Records', paths: ['/stock-items'], see: ['stock_items.read'] },
  { id: 'clients', label: 'Clients', section: 'Records', paths: ['/clients'], see: ['clients.read'] },

  { id: 'communication', label: 'Communication', section: 'Communication', paths: ['/communication'], see: ['messages.read', 'messages.send'] },
  { id: 'social', label: 'Social Media', section: 'Communication', paths: ['/social'], see: ['social.read'] },

  { id: 'payment', label: 'Payment', section: 'Accounting', paths: ['/payments'], see: ['payments.read'] },

  { id: 'books-home', label: 'Accounting home', section: 'Accounting (Account Officer only)', paths: ['/accounting/home'], see: ['ledger.use'] },
  {
    id: 'books-journals',
    label: 'Journals, templates and chart of accounts',
    section: 'Accounting (Account Officer only)',
    paths: ['/accounting/journals', '/accounting/templates', '/accounting/accounts'],
    see: ['ledger.use'],
  },
  {
    id: 'books-reports',
    label: 'Financial statements, general ledger and trial balance',
    section: 'Accounting (Account Officer only)',
    paths: ['/accounting/income-statement', '/accounting/financial-position', '/accounting/cash-flows', '/accounting/general-ledger', '/accounting/trial-balance'],
    see: ['ledger.use'],
  },
  {
    id: 'books-payables',
    label: 'Supplier bills, payments and aged payables',
    section: 'Accounting (Account Officer only)',
    paths: ['/accounting/bills', '/accounting/supplier-payments', '/accounting/aged-payables'],
    see: ['ledger.use'],
  },
  {
    id: 'books-receivables',
    label: 'Aged receivables and statements of account',
    section: 'Accounting (Account Officer only)',
    paths: ['/accounting/aged-receivables', '/accounting/statements-of-account'],
    see: ['ledger.use'],
  },
  { id: 'books-bank', label: 'Bank reconciliation', section: 'Accounting (Account Officer only)', paths: ['/accounting/bank'], see: ['ledger.use'] },
  {
    id: 'books-assets',
    label: 'Fixed assets and month-end run',
    section: 'Accounting (Account Officer only)',
    paths: ['/accounting/assets', '/accounting/depreciation'],
    see: ['ledger.use'],
  },
  {
    id: 'books-payroll',
    label: 'Payroll, employees and staff loans',
    section: 'Accounting (Account Officer only)',
    paths: ['/accounting/payroll', '/accounting/employees'],
    see: ['ledger.use'],
  },
  {
    id: 'books-settings',
    label: 'Exceptions and settings',
    section: 'Accounting (Account Officer only)',
    paths: ['/accounting/exceptions', '/accounting/settings'],
    see: ['ledger.use'],
  },

  { id: 'expenses-general', label: 'General expenses', section: 'Expenses', paths: ['/expenses/general'], see: ['expenses.read'] },
  { id: 'tender-in', label: 'Tender-In', section: 'Expenses', paths: ['/expenses/tender-in'], see: ['expenses.read'] },
  { id: 'tender-out', label: 'Tender-Out', section: 'Expenses', paths: ['/expenses/tender-out'], see: ['expenses.read'] },

  { id: 'stock', label: 'Stock', section: 'Stock Management', paths: ['/stock'], see: ['inventory.read'] },
  {
    id: 'transfers',
    label: 'Transfers',
    section: 'Stock Management',
    paths: ['/transfers'],
    see: ['transfers.read', 'transfers.request', 'transfers.approve', 'transfers.dispatch', 'transfers.receive'],
  },
  { id: 'purchase', label: 'Purchase', section: 'Stock Management', paths: ['/purchases'], see: ['purchases.read'] },
  { id: 'suppliers', label: 'Suppliers', section: 'Stock Management', paths: ['/suppliers'], see: ['purchases.read'] },

  { id: 'reports', label: 'Reports', section: 'Reports', paths: ['/reports'], see: ['reports.view', 'reports.financial'] },

  { id: 'leave', label: 'Leave', section: 'Staff', paths: ['/leave'], see: [] },

  { id: 'company', label: 'Company Profile', section: 'Administration', paths: ['/admin/company'], see: ['company.manage'] },
  { id: 'users', label: 'Users', section: 'Administration', paths: ['/admin/users'], see: ['users.manage'] },
  { id: 'branches', label: 'Branches', section: 'Administration', paths: ['/admin/branches'], see: ['branches.read'] },
  { id: 'audit', label: 'Audit Log', section: 'Administration', paths: ['/admin/audit-log'], see: ['audit.read'] },
] as const satisfies readonly MenuTab[];

export type MenuTabId = (typeof MENU_TABS)[number]['id'];
export const MENU_TAB_IDS: readonly string[] = MENU_TABS.map((t) => t.id);
export const isMenuTabId = (id: string): id is MenuTabId => MENU_TAB_IDS.includes(id);

/**
 * Roles & Permissions, your own account and the User Manual are not in the list: they
 * can't be hidden, so nobody can lock the administrators out of the Roles screen.
 */

const LEDGER_ONLY = (t: MenuTab) => (t.see as readonly string[]).includes('ledger.use');

/** May a set of permissions open the tab at all? The books follow canUseLedger. */
function permits(tab: MenuTab, permissions: { has(key: string): boolean }) {
  if (tab.see.length === 0) return true;
  if (LEDGER_ONLY(tab)) return canUseLedger(permissions);
  return tab.see.some((p) => permissions.has(p));
}

/**
 * The tabs a user sees: each role contributes the tabs its own permissions open and it
 * doesn't hide. The books still need the user as a whole to pass canUseLedger.
 */
export function visibleMenuTabs(roles: { permissions: Iterable<string>; hiddenTabs?: readonly string[] | null }[]): MenuTabId[] {
  const all = new Set<string>();
  for (const r of roles) for (const p of r.permissions) all.add(p);
  const out = new Set<MenuTabId>();
  for (const r of roles) {
    const own = new Set(r.permissions);
    const hidden = new Set(r.hiddenTabs ?? []);
    for (const tab of MENU_TABS as readonly MenuTab[]) {
      if (hidden.has(tab.id)) continue;
      if (!permits(tab, LEDGER_ONLY(tab) ? all : own)) continue;
      if (LEDGER_ONLY(tab) && !own.has('ledger.use')) continue;
      out.add(tab.id as MenuTabId);
    }
  }
  return MENU_TABS.map((t) => t.id).filter((id) => out.has(id));
}

/** The tab a page belongs to: the longest matching path. Null for pages no tab covers. */
export function menuTabForPath(pathname: string): MenuTab | null {
  let best: MenuTab | null = null;
  let length = -1;
  for (const tab of MENU_TABS as readonly MenuTab[]) {
    for (const p of tab.paths) {
      const match = p === '/' ? pathname === '/' : pathname === p || pathname.startsWith(`${p}/`);
      if (match && p.length > length) {
        best = tab;
        length = p.length;
      }
    }
  }
  return best;
}
