import { describe, expect, it } from 'vitest';
import { ALL_PERMISSIONS, DEFAULT_ROLE_PERMISSIONS, type Permission } from '@tsm/shared';
import { filterNav, NAV } from '@/layout/nav';
import { hasPermission } from './AuthProvider';

const navLabels = (perms: readonly Permission[]) => {
  const set = new Set(perms);
  const out: string[] = [];
  const walk = (items: ReturnType<typeof filterNav>) =>
    items.forEach((i) => {
      out.push(i.label);
      if (i.children) walk(i.children);
    });
  walk(filterNav(NAV, (...ps) => ps.some((p) => hasPermission(set, p))));
  return out;
};

describe('the books', () => {
  it('appear for the Account Officer', () => {
    expect(navLabels(DEFAULT_ROLE_PERMISSIONS.accountant.permissions)).toEqual(
      expect.arrayContaining(['Books', 'Journals', 'Trial Balance', 'General Ledger']),
    );
  });

  it('stay hidden from administrators, even holding every permission', () => {
    expect(navLabels(DEFAULT_ROLE_PERMISSIONS.admin.permissions)).not.toContain('Books');
    expect(navLabels(ALL_PERMISSIONS)).not.toContain('Books');
  });
});
