import { describe, expect, it } from 'vitest';
import { MENU_TABS, menuTabForPath, visibleMenuTabs } from './menu-tabs';
import { ADMIN_ROLE_PERMISSIONS } from './permissions';

describe('menu tabs', () => {
  it('finds the tab a page belongs to', () => {
    expect(menuTabForPath('/')?.id).toBe('dashboard');
    expect(menuTabForPath('/sales')?.id).toBe('sales');
    expect(menuTabForPath('/salesperson')).toBeNull();
    expect(menuTabForPath('/reports/sales')?.id).toBe('reports');
    expect(menuTabForPath('/accounting/depreciation')?.id).toBe('books-assets');
    expect(menuTabForPath('/admin/roles')).toBeNull();
    expect(menuTabForPath('/manual')).toBeNull();
  });

  it('shows the tabs a role’s permissions open, less the ones it hides', () => {
    const tabs = visibleMenuTabs([{ permissions: ['sales.read', 'clients.read'], hiddenTabs: ['clients'] }]);
    expect(tabs).toEqual(['sales', 'leave']);
  });

  it('shows a tab when any one of the user’s roles shows it', () => {
    const tabs = visibleMenuTabs([
      { permissions: ['sales.read'], hiddenTabs: ['sales', 'leave'] },
      { permissions: ['sales.read'], hiddenTabs: [] },
    ]);
    expect(tabs).toContain('sales');
    expect(tabs).toContain('leave');
  });

  it('does not let a role show a tab another role’s permission opens', () => {
    const tabs = visibleMenuTabs([
      { permissions: ['sales.read'], hiddenTabs: ['sales'] },
      { permissions: ['clients.read'], hiddenTabs: [] },
    ]);
    expect(tabs).not.toContain('sales');
  });

  it('keeps the books from anyone who manages users, and lets the Account Officer hide Books pages', () => {
    const officer = { permissions: ['ledger.use'], hiddenTabs: ['books-bank'] };
    expect(visibleMenuTabs([officer])).toContain('books-home');
    expect(visibleMenuTabs([officer])).not.toContain('books-bank');
    expect(visibleMenuTabs([officer, { permissions: ADMIN_ROLE_PERMISSIONS, hiddenTabs: [] }]).some((t) => t.startsWith('books-'))).toBe(false);
  });

  it('has unique ids', () => {
    expect(new Set(MENU_TABS.map((t) => t.id)).size).toBe(MENU_TABS.length);
  });
});
