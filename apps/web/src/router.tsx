import { lazy } from 'react';
import { createBrowserRouter, Navigate, type RouteObject } from 'react-router';
import { RequireAuth, RequirePermission } from '@/auth/guards';
import { AppShell } from '@/layout/AppShell';
import type { RouteHandle } from '@/layout/Topbar';
import { useAuth } from '@/auth/AuthProvider';
import { NotFoundPage } from '@/pages/NotFoundPage';
import { ForbiddenPage } from '@/pages/ForbiddenPage';
import { MENU_TABS } from '@tsm/shared';

const LoginPage = lazy(() => import('@/pages/auth/LoginPage'));
const ForgotPasswordPage = lazy(() => import('@/pages/auth/ForgotPasswordPage'));
const ResetPasswordPage = lazy(() => import('@/pages/auth/ResetPasswordPage'));
const DashboardPage = lazy(() => import('@/pages/DashboardPage'));
const ClientsPage = lazy(() => import('@/pages/clients/ClientsPage'));
const ProformaPage = lazy(() => import('@/pages/proforma/ProformaPage'));
const WebsiteRequestsPage = lazy(() =>
  import('@/pages/proforma/ProformaPage').then((m) => ({ default: m.WebsiteRequestsPage })),
);
const TendersPage = lazy(() => import('@/pages/tenders/TendersPage'));
const SalesPage = lazy(() => import('@/pages/sales/SalesPage'));
const WaybillsPage = lazy(() => import('@/pages/waybills/WaybillsPage'));
const PaymentsPage = lazy(() => import('@/pages/payments/PaymentsPage'));
const PurchasesPage = lazy(() => import('@/pages/purchases/PurchasesPage'));
const SuppliersPage = lazy(() => import('@/pages/purchases/SuppliersPage'));
const AcceptancePage = lazy(() => import('@/pages/acceptance/AcceptancePage'));
const GeneralExpensesPage = lazy(() =>
  import('@/pages/expenses/ExpensesPage').then((m) => ({ default: m.GeneralExpensesPage })),
);
const TenderInPage = lazy(() => import('@/pages/expenses/ExpensesPage').then((m) => ({ default: m.TenderInPage })));
const TenderOutPage = lazy(() => import('@/pages/expenses/ExpensesPage').then((m) => ({ default: m.TenderOutPage })));
const StockItemsPage = lazy(() => import('@/pages/stock/StockItemsPage'));
const CommunicationPage = lazy(() => import('@/pages/communication/CommunicationPage'));
const StockBalancesPage = lazy(() => import('@/pages/stock/StockBalancesPage'));
const CompanyProfilePage = lazy(() => import('@/pages/admin/CompanyProfilePage'));
const UsersPage = lazy(() => import('@/pages/admin/UsersPage'));
const RolesPage = lazy(() => import('@/pages/admin/RolesPage'));
const BranchesPage = lazy(() => import('@/pages/admin/BranchesPage'));
const AuditLogPage = lazy(() => import('@/pages/admin/AuditLogPage'));
const AccountPage = lazy(() => import('@/pages/account/AccountPage'));

const ReportPage = lazy(() => import('@/pages/reports/ReportPage'));
const SocialPage = lazy(() => import('@/pages/social/SocialPage'));
const LeavePage = lazy(() => import('@/pages/leave/LeavePage'));
const TransfersPage = lazy(() => import('@/pages/transfers/TransfersPage'));
const ChartOfAccountsPage = lazy(() => import('@/pages/ledger/ChartOfAccountsPage'));
const JournalsPage = lazy(() => import('@/pages/ledger/JournalsPage'));
const GeneralLedgerPage = lazy(() => import('@/pages/ledger/LedgerReportPages').then((m) => ({ default: m.GeneralLedgerPage })));
const TrialBalancePage = lazy(() => import('@/pages/ledger/LedgerReportPages').then((m) => ({ default: m.TrialBalancePage })));
const LedgerExceptionsPage = lazy(() => import('@/pages/ledger/LedgerAdminPages').then((m) => ({ default: m.LedgerExceptionsPage })));
const LedgerSettingsPage = lazy(() => import('@/pages/ledger/LedgerAdminPages').then((m) => ({ default: m.LedgerSettingsPage })));
const BooksHomePage = lazy(() => import('@/pages/ledger/BooksHomePage'));
const TemplatesPage = lazy(() => import('@/pages/ledger/TemplatesPage'));
const IncomeStatementPage = lazy(() => import('@/pages/ledger/StatementPages').then((m) => ({ default: m.IncomeStatementPage })));
const FinancialPositionPage = lazy(() => import('@/pages/ledger/StatementPages').then((m) => ({ default: m.FinancialPositionPage })));
const CashFlowsPage = lazy(() => import('@/pages/ledger/StatementPages').then((m) => ({ default: m.CashFlowsPage })));
const BillsPage = lazy(() => import('@/pages/ledger/PayablesPages').then((m) => ({ default: m.BillsPage })));
const SupplierPaymentsPage = lazy(() => import('@/pages/ledger/PayablesPages').then((m) => ({ default: m.SupplierPaymentsPage })));
const AgeingPage = lazy(() => import('@/pages/ledger/AgeingPages').then((m) => ({ default: m.AgeingPage })));
const PartyStatementPage = lazy(() => import('@/pages/ledger/AgeingPages').then((m) => ({ default: m.PartyStatementPage })));
const BankPage = lazy(() => import('@/pages/ledger/BankPage'));
const FixedAssetsPage = lazy(() => import('@/pages/ledger/AssetsPages').then((m) => ({ default: m.FixedAssetsPage })));
const DepreciationPage = lazy(() => import('@/pages/ledger/AssetsPages').then((m) => ({ default: m.DepreciationPage })));
const PayrollPage = lazy(() => import('@/pages/ledger/PayrollPages').then((m) => ({ default: m.PayrollPage })));
const PayrollRunPage = lazy(() => import('@/pages/ledger/PayrollPages').then((m) => ({ default: m.PayrollRunPage })));
const EmployeesPage = lazy(() => import('@/pages/ledger/EmployeesPages').then((m) => ({ default: m.EmployeesPage })));
const ManualPage = lazy(() => import('@/pages/manual/ManualPage'));

const h = (title: string, section?: string): RouteHandle => ({ title, section });

/** Users without dashboard access land on the first module they can open. */
function HomeRoute() {
  const { can, me, canSeePath } = useAuth();
  if (can('dashboard.view') && canSeePath('/')) return <DashboardPage />;
  // Otherwise the first tab the user sees.
  const first = me?.tabs?.map((id) => MENU_TABS.find((t) => t.id === id)?.paths[0]).find((p) => p && p !== '/');
  if (first) return <Navigate to={first} replace />;
  if (!me?.tabs) {
    if (can('clients.read')) return <Navigate to="/clients" replace />;
    if (can('stock_items.read')) return <Navigate to="/stock-items" replace />;
    if (can('social.read')) return <Navigate to="/social" replace />;
  }
  return <Navigate to="/account" replace />;
}

/** Books opens on the first Books page the user's role shows. */
function BooksIndex() {
  const { canSeePath } = useAuth();
  const first = MENU_TABS.filter((t) => t.id.startsWith('books-'))
    .map((t) => t.paths[0])
    .find((p) => canSeePath(p));
  return first ? <Navigate to={first} replace /> : <ForbiddenPage />;
}

export const routes: RouteObject[] = [
  { path: '/login', element: <LoginPage /> },
  { path: '/forgot-password', element: <ForgotPasswordPage /> },
  { path: '/reset-password', element: <ResetPasswordPage /> },
  {
    element: (
      <RequireAuth>
        <AppShell />
      </RequireAuth>
    ),
    children: [
      { index: true, element: <HomeRoute />, handle: h('Dashboard', 'Overview') },
      {
        path: 'clients',
        element: <RequirePermission anyOf={['clients.read']} />,
        children: [{ index: true, element: <ClientsPage />, handle: h('Clients', 'Records') }],
      },
      {
        path: 'proforma',
        element: <RequirePermission anyOf={['proformas.read']} />,
        children: [{ index: true, element: <ProformaPage />, handle: h('Proforma', 'Sales & Delivery') }],
      },
      {
        path: 'website-requests',
        element: <RequirePermission anyOf={['proformas.read']} />,
        children: [{ index: true, element: <WebsiteRequestsPage />, handle: h('Website Requests', 'Sales & Delivery') }],
      },
      { path: 'registered-clients', element: <Navigate to="/clients" replace /> },
      {
        path: 'sales',
        element: <RequirePermission anyOf={['sales.read']} />,
        children: [{ index: true, element: <SalesPage />, handle: h('Sales', 'Sales & Delivery') }],
      },
      {
        path: 'waybills',
        element: <RequirePermission anyOf={['waybills.read']} />,
        children: [{ index: true, element: <WaybillsPage />, handle: h('Way Bill', 'Sales & Delivery') }],
      },
      {
        path: 'purchases',
        element: <RequirePermission anyOf={['purchases.read']} />,
        children: [{ index: true, element: <PurchasesPage />, handle: h('Purchase', 'Stock Management') }],
      },
      {
        path: 'suppliers',
        element: <RequirePermission anyOf={['purchases.read']} />,
        children: [{ index: true, element: <SuppliersPage />, handle: h('Suppliers', 'Stock Management') }],
      },
      {
        path: 'payments',
        element: <RequirePermission anyOf={['payments.read']} />,
        children: [{ index: true, element: <PaymentsPage />, handle: h('Payment', 'Accounting') }],
      },
      {
        path: 'tender-schedule',
        element: <RequirePermission anyOf={['tenders.read']} />,
        children: [{ index: true, element: <TendersPage />, handle: h('Tender Price Schedule', 'Sales & Delivery') }],
      },
      {
        path: 'acceptance-letters',
        element: <RequirePermission anyOf={['acceptance.read']} />,
        children: [{ index: true, element: <AcceptancePage />, handle: h('Acceptance Letter', 'Sales & Delivery') }],
      },
      {
        path: 'expenses',
        element: <RequirePermission anyOf={['expenses.read']} />,
        children: [
          { index: true, element: <Navigate to="/expenses/general" replace /> },
          { path: 'general', element: <GeneralExpensesPage />, handle: h('General Expenses', 'Expenses') },
          { path: 'tender-in', element: <TenderInPage />, handle: h('Tender-In', 'Expenses') },
          { path: 'tender-out', element: <TenderOutPage />, handle: h('Tender-Out', 'Expenses') },
        ],
      },
      {
        path: 'communication',
        element: <RequirePermission anyOf={['messages.read', 'messages.send']} />,
        children: [
          {
            index: true,
            element: <CommunicationPage />,
            handle: h('Communication', 'Communication'),
          },
        ],
      },
      { path: 'leave', element: <LeavePage />, handle: h('Leave', 'Staff') },
      { path: 'manual', element: <ManualPage />, handle: h('User Manual', 'Help') },
      {
        path: 'social',
        element: <RequirePermission anyOf={['social.read']} />,
        children: [{ index: true, element: <SocialPage />, handle: h('Social Media', 'Communication') }],
      },
      {
        path: 'stock-items',
        element: <RequirePermission anyOf={['stock_items.read']} />,
        children: [{ index: true, element: <StockItemsPage />, handle: h('Stock Items', 'Records') }],
      },
      {
        path: 'stock',
        element: <RequirePermission anyOf={['inventory.read']} />,
        children: [
          { index: true, element: <StockBalancesPage />, handle: h('Stock', 'Stock Management') },
        ],
      },
      {
        path: 'transfers',
        element: (
          <RequirePermission
            anyOf={['transfers.read', 'transfers.request', 'transfers.approve', 'transfers.dispatch', 'transfers.receive']}
          />
        ),
        children: [{ index: true, element: <TransfersPage />, handle: h('Transfers', 'Stock Management') }],
      },
      {
        // The books: the Account Officer only (administrators are refused, see canUseLedger).
        path: 'accounting',
        element: <RequirePermission anyOf={['ledger.use']} />,
        children: [
          { index: true, element: <BooksIndex /> },
          { path: 'home', element: <BooksHomePage />, handle: h('Accounting', 'Accounting') },
          { path: 'income-statement', element: <IncomeStatementPage />, handle: h('Income Statement', 'Accounting') },
          { path: 'financial-position', element: <FinancialPositionPage />, handle: h('Financial Position', 'Accounting') },
          { path: 'cash-flows', element: <CashFlowsPage />, handle: h('Cash Flows', 'Accounting') },
          { path: 'templates', element: <TemplatesPage />, handle: h('Journal Templates', 'Accounting') },
          { path: 'bills', element: <BillsPage />, handle: h('Supplier Bills', 'Accounting') },
          { path: 'supplier-payments', element: <SupplierPaymentsPage />, handle: h('Supplier Payments', 'Accounting') },
          { path: 'aged-payables', element: <AgeingPage kind="supplier" />, handle: h('Aged Payables', 'Accounting') },
          { path: 'aged-receivables', element: <AgeingPage kind="client" />, handle: h('Aged Receivables', 'Accounting') },
          { path: 'statements-of-account', element: <PartyStatementPage />, handle: h('Statements of Account', 'Accounting') },
          { path: 'bank', element: <BankPage />, handle: h('Bank Reconciliation', 'Accounting') },
          { path: 'assets', element: <FixedAssetsPage />, handle: h('Fixed Assets', 'Accounting') },
          { path: 'depreciation', element: <DepreciationPage />, handle: h('Month-end run', 'Accounting') },
          { path: 'payroll', element: <PayrollPage />, handle: h('Payroll', 'Accounting') },
          { path: 'payroll/:id', element: <PayrollRunPage />, handle: h('Payroll run', 'Accounting') },
          { path: 'employees', element: <EmployeesPage />, handle: h('Employees', 'Accounting') },
          { path: 'accounts', element: <ChartOfAccountsPage />, handle: h('Chart of Accounts', 'Accounting') },
          { path: 'journals', element: <JournalsPage />, handle: h('Journals', 'Accounting') },
          { path: 'general-ledger', element: <GeneralLedgerPage />, handle: h('General Ledger', 'Accounting') },
          { path: 'trial-balance', element: <TrialBalancePage />, handle: h('Trial Balance', 'Accounting') },
          { path: 'exceptions', element: <LedgerExceptionsPage />, handle: h('Exceptions', 'Accounting') },
          { path: 'settings', element: <LedgerSettingsPage />, handle: h('Accounting Settings', 'Accounting') },
        ],
      },
      {
        path: 'admin',
        children: [
          {
            path: 'company',
            element: <RequirePermission anyOf={['company.manage']} />,
            children: [
              { index: true, element: <CompanyProfilePage />, handle: h('Company Profile', 'Admin') },
            ],
          },
          {
            path: 'users',
            element: <RequirePermission anyOf={['users.manage']} />,
            children: [{ index: true, element: <UsersPage />, handle: h('Users', 'Admin') }],
          },
          {
            path: 'roles',
            element: <RequirePermission anyOf={['roles.manage']} />,
            children: [
              { index: true, element: <RolesPage />, handle: h('Roles & Permissions', 'Admin') },
            ],
          },
          {
            path: 'branches',
            element: <RequirePermission anyOf={['branches.read']} />,
            children: [{ index: true, element: <BranchesPage />, handle: h('Branches', 'Admin') }],
          },
          {
            path: 'audit-log',
            element: <RequirePermission anyOf={['audit.read']} />,
            children: [{ index: true, element: <AuditLogPage />, handle: h('Audit Log', 'Admin') }],
          },
        ],
      },
      {
        path: 'reports/:key',
        element: <RequirePermission anyOf={['reports.view', 'reports.financial']} />,
        children: [{ index: true, element: <ReportPage />, handle: h('Report', 'Reports') }],
      },
      { path: 'account', element: <AccountPage />, handle: h('Account settings') },
      { path: '*', element: <NotFoundPage />, handle: h('Page not found') },
    ],
  },
];

export const router = createBrowserRouter(routes);
