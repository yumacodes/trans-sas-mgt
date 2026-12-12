import type { LucideIcon } from 'lucide-react';
import {
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  CalendarDays,
  BarChart3,
  BookOpen,
  BookOpenCheck,
  Boxes,
  Briefcase,
  CreditCard,
  Landmark,
  PieChart,
  Scale,
  Settings2,
  Building2,
  ClipboardCheck,
  FileSignature,
  FileText,
  Globe,
  Gavel,
  LayoutDashboard,
  MessagesSquare,
  Share2,
  Package,
  ShieldCheck,
  ShoppingBag,
  Factory,
  ShoppingCart,
  Truck,
  Users,
  Wallet,
} from 'lucide-react';
import type { Permission } from '@tsm/shared';

export const NAV_GROUPS = [
  'Overview',
  'Sales & Delivery',
  'Records',
  'Communication',
  'Accounting',
  'Expenses',
  'Stock Management',
  'Reports',
  'Staff',
  'Administration',
  'Help',
] as const;
export type NavGroup = (typeof NAV_GROUPS)[number];

export interface NavItem {
  id: string;
  label: string;
  icon?: LucideIcon;
  to?: string;
  /** Visible when the user holds any of these. Omitted = visible to every signed-in user. */
  anyOf?: Permission[];
  /** Module not yet built: rendered as a non-interactive entry with a "Planned" badge. */
  planned?: boolean;
  /** Section heading this top-level item is listed under. */
  group?: NavGroup;
  /** Shows the number of open password-reset requests beside the label. */
  showsResetRequests?: boolean;
  /** Shows the number of website requests still in draft beside the label. */
  showsWebsiteRequests?: boolean;
  /** Shows how many transfers wait on the user (to approve, dispatch or receive). */
  showsTransferQueue?: boolean;
  children?: NavItem[];
}

/** Sidebar structure (CLAUDE.md §8). Server-side authorization is enforced independently. */
const ITEMS: NavItem[] = [
  { id: 'dashboard', group: 'Overview', label: 'Dashboard', icon: LayoutDashboard, to: '/', anyOf: ['dashboard.view'] },
  { id: 'proforma', to: '/proforma', group: 'Sales & Delivery', label: 'Proforma', icon: FileText, anyOf: ['proformas.read'] },
  {
    id: 'website-requests', to: '/website-requests', group: 'Sales & Delivery',
    label: 'Website Requests',
    icon: Globe,
    anyOf: ['proformas.read'],
    showsWebsiteRequests: true,
  },
  {
    id: 'tender-schedule', to: '/tender-schedule', group: 'Sales & Delivery',
    label: 'Tender Price Schedule',
    icon: Gavel,
    anyOf: ['tenders.read'],
  },
  { id: 'sales', to: '/sales', group: 'Sales & Delivery', label: 'Sales', icon: ShoppingCart, anyOf: ['sales.read'] },
  { id: 'waybill', to: '/waybills', group: 'Sales & Delivery', label: 'Way Bill', icon: Truck, anyOf: ['waybills.read'] },
  {
    id: 'stock-items', group: 'Records',
    label: 'Stock Items',
    icon: Package,
    to: '/stock-items',
    anyOf: ['stock_items.read'],
  },
  { id: 'clients', group: 'Records', label: 'Clients', icon: Users, to: '/clients', anyOf: ['clients.read'] },
  {
    id: 'acceptance', to: '/acceptance-letters', group: 'Sales & Delivery',
    label: 'Acceptance Letter',
    icon: FileSignature,
    anyOf: ['acceptance.read'],
  },
  {
    id: 'communication', group: 'Communication',
    label: 'Communication',
    icon: MessagesSquare,
    to: '/communication',
    anyOf: ['messages.read', 'messages.send'],
  },
  { id: 'social', to: '/social', group: 'Communication', label: 'Social Media', icon: Share2, anyOf: ['social.read'] },
  // The books pages are the Account Officer's only: canAny refuses 'ledger.use' to anyone
  // who manages users. Payment sits here too, for everyone who can see payments.
  { id: 'ledger-home', group: 'Accounting', label: 'Overview', icon: PieChart, to: '/accounting/home', anyOf: ['ledger.use'] },
  { id: 'payment', group: 'Accounting', label: 'Payment', icon: CreditCard, to: '/payments', anyOf: ['payments.read'] },
  {
    id: 'ledger-records', group: 'Accounting', label: 'Bookkeeping', icon: BookOpenCheck, anyOf: ['ledger.use'],
    children: [
      { id: 'ledger-journals', label: 'Journals', to: '/accounting/journals', anyOf: ['ledger.use'] },
      { id: 'ledger-bills', label: 'Supplier Bills', to: '/accounting/bills', anyOf: ['ledger.use'] },
      { id: 'ledger-spay', label: 'Supplier Payments', to: '/accounting/supplier-payments', anyOf: ['ledger.use'] },
      { id: 'ledger-bank', label: 'Bank Reconciliation', to: '/accounting/bank', anyOf: ['ledger.use'] },
      { id: 'ledger-templates', label: 'Templates', to: '/accounting/templates', anyOf: ['ledger.use'] },
    ],
  },
  {
    id: 'ledger-statements', group: 'Accounting', label: 'Statements', icon: Landmark, anyOf: ['ledger.use'],
    children: [
      { id: 'ledger-is', label: 'Income Statement', to: '/accounting/income-statement', anyOf: ['ledger.use'] },
      { id: 'ledger-fp', label: 'Financial Position', to: '/accounting/financial-position', anyOf: ['ledger.use'] },
      { id: 'ledger-cf', label: 'Cash Flows', to: '/accounting/cash-flows', anyOf: ['ledger.use'] },
      { id: 'ledger-gl', label: 'General Ledger', to: '/accounting/general-ledger', anyOf: ['ledger.use'] },
      { id: 'ledger-tb', label: 'Trial Balance', to: '/accounting/trial-balance', anyOf: ['ledger.use'] },
    ],
  },
  {
    id: 'ledger-owed', group: 'Accounting', label: 'Receivables & Payables', icon: Scale, anyOf: ['ledger.use'],
    children: [
      { id: 'ledger-ar', label: 'Aged Receivables', to: '/accounting/aged-receivables', anyOf: ['ledger.use'] },
      { id: 'ledger-ap', label: 'Aged Payables', to: '/accounting/aged-payables', anyOf: ['ledger.use'] },
      { id: 'ledger-soa', label: 'Statements of Account', to: '/accounting/statements-of-account', anyOf: ['ledger.use'] },
    ],
  },
  {
    id: 'ledger-assets-payroll', group: 'Accounting', label: 'Assets & Payroll', icon: Briefcase, anyOf: ['ledger.use'],
    children: [
      { id: 'ledger-assets', label: 'Fixed Assets', to: '/accounting/assets', anyOf: ['ledger.use'] },
      { id: 'ledger-dep', label: 'Month-end run', to: '/accounting/depreciation', anyOf: ['ledger.use'] },
      { id: 'ledger-payroll', label: 'Payroll', to: '/accounting/payroll', anyOf: ['ledger.use'] },
      { id: 'ledger-employees', label: 'Employees', to: '/accounting/employees', anyOf: ['ledger.use'] },
    ],
  },
  {
    id: 'ledger-setup', group: 'Accounting', label: 'Setup', icon: Settings2, anyOf: ['ledger.use'],
    children: [
      { id: 'ledger-accounts', label: 'Chart of Accounts', to: '/accounting/accounts', anyOf: ['ledger.use'] },
      { id: 'ledger-exceptions', label: 'Exceptions', to: '/accounting/exceptions', anyOf: ['ledger.use'] },
      { id: 'ledger-settings', label: 'Settings', to: '/accounting/settings', anyOf: ['ledger.use'] },
    ],
  },
  { id: 'expenses-general', to: '/expenses/general', group: 'Expenses', label: 'General', icon: Wallet, anyOf: ['expenses.read'] },
  { id: 'tender-in', to: '/expenses/tender-in', group: 'Expenses', label: 'Tender-In', icon: ArrowDownToLine, anyOf: ['expenses.read'] },
  { id: 'tender-out', to: '/expenses/tender-out', group: 'Expenses', label: 'Tender-Out', icon: ArrowUpFromLine, anyOf: ['expenses.read'] },
  { id: 'stock', group: 'Stock Management', label: 'Stock', icon: Boxes, to: '/stock', anyOf: ['inventory.read'] },
  {
    id: 'transfers', to: '/transfers', group: 'Stock Management', label: 'Transfers', icon: ArrowLeftRight,
    anyOf: ['transfers.read', 'transfers.request', 'transfers.approve', 'transfers.dispatch', 'transfers.receive'],
    showsTransferQueue: true,
  },
  { id: 'purchase', to: '/purchases', group: 'Stock Management', label: 'Purchase', icon: ShoppingBag, anyOf: ['purchases.read'] },
  { id: 'suppliers', to: '/suppliers', group: 'Stock Management', label: 'Suppliers', icon: Factory, anyOf: ['purchases.read'] },
  {
    id: 'reports', group: 'Reports',
    label: 'Reports',
    icon: BarChart3,
    anyOf: ['reports.view', 'reports.financial'],
    children: [
      { id: 'r-income', label: 'Income Statement', to: '/reports/income-statement', anyOf: ['reports.financial'] },
      { id: 'r-sales', label: 'Sales Report', to: '/reports/sales', anyOf: ['reports.view'] },
      { id: 'r-payment', label: 'Payment Report', to: '/reports/payments', anyOf: ['reports.financial'] },
      { id: 'r-expense', label: 'Expense Report', to: '/reports/expenses', anyOf: ['reports.financial'] },
      { id: 'r-tender', label: 'Tender Report', to: '/reports/tenders', anyOf: ['reports.view'] },
      { id: 'r-stock', label: 'Stock Report', to: '/reports/stock', anyOf: ['reports.view'] },
      { id: 'r-movement', label: 'Stock Movement Report', to: '/reports/stock-movement', anyOf: ['reports.view'] },
      { id: 'r-low-stock', label: 'Low-Stock Report', to: '/reports/low-stock', anyOf: ['reports.view'] },
      { id: 'r-purchase', label: 'Purchase Report', to: '/reports/purchases', anyOf: ['reports.view'] },
      { id: 'r-clients', label: 'Client Report', to: '/reports/clients', anyOf: ['reports.view'] },
      { id: 'r-outstanding', label: 'Outstanding Balances', to: '/reports/outstanding-balances', anyOf: ['reports.financial'] },
      { id: 'r-branch', label: 'Branch Performance', to: '/reports/branch-performance', anyOf: ['reports.view'] },
      { id: 'r-tax', label: 'Tax Summary', to: '/reports/tax-summary', anyOf: ['reports.financial'] },
    ],
  },
  { id: 'leave', to: '/leave', group: 'Staff', label: 'Leave', icon: CalendarDays },
  {
    id: 'admin', group: 'Administration',
    label: 'Admin',
    icon: ShieldCheck,
    anyOf: ['company.manage', 'users.manage', 'roles.manage', 'branches.read', 'audit.read'],
    children: [
      {
        id: 'company',
        label: 'Company Profile',
        icon: Building2,
        to: '/admin/company',
        anyOf: ['company.manage'],
      },
      { id: 'users', label: 'Users', to: '/admin/users', anyOf: ['users.manage'], showsResetRequests: true },
      {
        id: 'roles',
        label: 'Roles & Permissions',
        to: '/admin/roles',
        anyOf: ['roles.manage'],
      },
      { id: 'branches', label: 'Branches', to: '/admin/branches', anyOf: ['branches.read'] },
      { id: 'audit', label: 'Audit Log', icon: ClipboardCheck, to: '/admin/audit-log', anyOf: ['audit.read'] },
    ],
  },
  { id: 'manual', to: '/manual', group: 'Help', label: 'User Manual', icon: BookOpen },
];


/** Top-level entries in section order (stable within a section). */
export const NAV: NavItem[] = [...ITEMS].sort(
  (a, b) => (a.group ? NAV_GROUPS.indexOf(a.group) : -1) - (b.group ? NAV_GROUPS.indexOf(b.group) : -1),
);

/** Removes items the user may not see; drops groups left without visible children. */
export function filterNav(
  items: NavItem[],
  canAny: (...p: Permission[]) => boolean,
  canSeePath: (path: string) => boolean = () => true,
): NavItem[] {
  const out: NavItem[] = [];
  for (const item of items) {
    if (item.anyOf && !canAny(...item.anyOf)) continue;
    // Menu tabs the user's roles hide (Roles & Permissions › Menu tabs).
    if (item.to && !canSeePath(item.to)) continue;
    if (item.children) {
      const children = filterNav(item.children, canAny, canSeePath);
      if (children.length === 0) continue;
      out.push({ ...item, children });
    } else {
      out.push(item);
    }
  }
  return out;
}
