import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_ROLE_PERMISSIONS, type Permission } from '@tsm/shared';
import { fakeAuth } from '@/test/authMock';
import type { AuthContextValue } from '@/auth/AuthProvider';
import { NAV, type NavItem } from '@/layout/nav';
import { MANUAL, sectionForPath } from './content';

let auth: AuthContextValue = fakeAuth();
vi.mock('@/auth/AuthProvider', () => ({ useAuth: () => auth }));
const { default: ManualPage } = await import('./ManualPage');

function renderManual(permissions: Permission[], path = '/manual') {
  auth = fakeAuth({ permissions });
  return render(
    <MemoryRouter initialEntries={[path]}>
      <ManualPage />
    </MemoryRouter>,
  );
}

const headings = () => screen.queryAllByRole('heading', { level: 3 }).map((h) => h.textContent);

describe('manual content', () => {
  it('covers every tab in the menu', () => {
    const routes: string[] = [];
    const walk = (items: NavItem[]) =>
      items.forEach((i) => {
        if (i.to && i.to !== '/manual') routes.push(i.to);
        if (i.children) walk(i.children);
      });
    walk(NAV);
    for (const to of routes) expect(sectionForPath(to), to).not.toBe('getting-started');
  });

  it('has unique section ids, and every section has a guide', () => {
    const ids = MANUAL.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const s of MANUAL) expect(s.guides.length, s.id).toBeGreaterThan(0);
  });

  it('maps pages to their section', () => {
    expect(sectionForPath('/')).toBe('dashboard');
    expect(sectionForPath('/transfers')).toBe('transfers');
    expect(sectionForPath('/expenses/tender-in')).toBe('expenses');
    expect(sectionForPath('/reports/sales')).toBe('reports');
    expect(sectionForPath('/admin/users')).toBe('users');
  });
});

describe('manual page', () => {
  it('shows only the tabs the reader can use, until they ask for everything', () => {
    renderManual(DEFAULT_ROLE_PERMISSIONS.support.permissions);
    expect(headings()).toContain('Clients');
    expect(headings()).not.toContain('Payment');
    expect(headings()).not.toContain('Users');

    fireEvent.click(screen.getByRole('switch'));
    expect(headings()).toContain('Payment');
    expect(screen.getAllByText('Not available to your role').length).toBeGreaterThan(0);
  });

  it('searches the whole text and opens the matching guides', () => {
    renderManual(DEFAULT_ROLE_PERMISSIONS.admin.permissions);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search the manual' }), { target: { value: 'transfer' } });
    expect(headings()).toContain('Transfers');
    expect(headings()).not.toContain('Leave');

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search the manual' }), { target: { value: 'zzqqxx' } });
    expect(headings()).toEqual([]);
    expect(screen.getByText(/Nothing matches/)).toBeInTheDocument();
  });

  it('opens the whole manual when the Help button points at a tab the reader cannot use', () => {
    renderManual(DEFAULT_ROLE_PERMISSIONS.support.permissions, '/manual?from=%2Fpayments');
    expect(headings()).toContain('Payment');
  });
});
