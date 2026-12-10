import { describe, expect, it } from 'vitest';
import { menuTabForPath } from '@tsm/shared';
import { tabAllows } from '@/auth/tabs';
import { filterNav, NAV, type NavItem } from './nav';

const leaves = (items: NavItem[]): NavItem[] => items.flatMap((i) => (i.children ? leaves(i.children) : [i]));
const ALWAYS_SHOWN = ['/admin/roles', '/manual'];

describe('menu tabs in the sidebar', () => {
  it('puts every menu page under a tab the Roles screen can hide', () => {
    for (const item of leaves(NAV)) {
      if (!item.to || ALWAYS_SHOWN.includes(item.to)) continue;
      expect(menuTabForPath(item.to), item.to).not.toBeNull();
    }
  });

  it('drops hidden tabs from the menu, and empty groups with them', () => {
    const canAny = () => true;
    const tabs = ['sales', 'reports', 'books-bank'];
    const shown = leaves(filterNav(NAV, canAny, (p) => tabAllows(tabs, p))).map((i) => i.to);
    expect(shown).toContain('/sales');
    expect(shown).toContain('/accounting/bank');
    expect(shown).toContain('/manual');
    expect(shown).toContain('/admin/roles');
    expect(shown).not.toContain('/clients');
    expect(shown).not.toContain('/accounting/journals');
  });

  it('shows every tab to a sign-in from before tabs existed', () => {
    expect(tabAllows(undefined, '/clients')).toBe(true);
  });
});
