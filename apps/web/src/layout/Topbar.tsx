import { Link, useLocation, useMatches } from 'react-router';
import { BookOpen, ChevronRight, CircleHelp, LogOut, Menu, PanelLeftClose, PanelLeftOpen, Search, UserCog } from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider';
import { useSignOutConfirm } from '@/auth/useSignOutConfirm';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { RangeSelector } from '@/features/dashboard/components/Toolbar';
import { useDashboardRange } from '@/features/dashboard/rangeStore';
import { initials } from '@/lib/utils';
import { CommandPalette, openSearch, SEARCH_SHORTCUT } from './CommandPalette';
import { filterNav, NAV, type NavItem } from './nav';
import { NotificationBell } from './NotificationBell';

export interface RouteHandle {
  title: string;
  /** Parent section label shown before the title in the breadcrumb. */
  section?: string;
}

export function useRouteTitle(): RouteHandle | undefined {
  const matches = useMatches();
  for (let i = matches.length - 1; i >= 0; i--) {
    const handle = matches[i]?.handle as RouteHandle | undefined;
    if (handle?.title) return handle;
  }
  return undefined;
}

export function Topbar({
  onOpenNav,
  rail,
  onToggleRail,
}: {
  onOpenNav: () => void;
  rail: boolean;
  onToggleRail: () => void;
}) {
  const { me, canAny } = useAuth();
  const { requestSignOut, signOutDialog } = useSignOutConfirm();
  const handle = useRouteTitle();
  const user = me?.user;
  const { pathname } = useLocation();
  const [range, setRange] = useDashboardRange();
  const showRange = pathname === '/';
  const sectionLink = handle?.section ? firstPageIn(handle.section, filterNav(NAV, canAny)) : undefined;
  // Pages that share one route (every report) take their name from the sidebar entry.
  const title = (pathname.startsWith('/reports/') && navLabel(pathname, NAV)) || handle?.title || '';

  return (
    <header className="sticky top-0 z-30 flex h-16 min-w-0 shrink-0 items-center gap-2 sm:gap-3 border-b border-border bg-surface/95 px-4 backdrop-blur-md sm:px-6">
      <button
        type="button"
        onClick={onOpenNav}
        className="-ml-2 rounded-full p-2.5 text-ink-muted hover:bg-surface-muted lg:hidden"
        aria-label="Open navigation"
      >
        <Menu className="size-5" />
      </button>
      <button
        type="button"
        onClick={onToggleRail}
        className="-ml-2 hidden rounded-full p-2.5 text-ink-muted hover:bg-surface-muted lg:block"
        aria-label={rail ? 'Expand the sidebar' : 'Collapse the sidebar'}
        aria-pressed={rail}
        title={rail ? 'Expand the sidebar' : 'Collapse the sidebar'}
      >
        {rail ? <PanelLeftOpen className="size-5" /> : <PanelLeftClose className="size-5" />}
      </button>

      <nav aria-label="Breadcrumb" className="min-w-0 flex-1">
        <ol className="flex items-center gap-2 text-sm">
          {handle?.section && (
            <>
              <li className="hidden truncate text-ink-subtle sm:block">
                {sectionLink && sectionLink !== pathname ? (
                  <Link to={sectionLink} className="rounded hover:text-ink hover:underline">
                    {handle.section}
                  </Link>
                ) : (
                  handle.section
                )}
              </li>
              <li className="hidden text-ink-subtle sm:block" aria-hidden>
                <ChevronRight className="size-3.5" />
              </li>
            </>
          )}
          <li className="truncate font-semibold text-ink" aria-current="page">
            {title}
          </li>
        </ol>
      </nav>

      {showRange && <RangeSelector value={range} onChange={setRange} />}

      {user && (
        <button
          type="button"
          onClick={openSearch}
          className="flex h-10 items-center gap-2 rounded-full border border-border px-3 text-sm text-ink-subtle transition-colors hover:bg-surface-muted hover:text-ink md:w-56"
          aria-label={`Search (${SEARCH_SHORTCUT})`}
          aria-keyshortcuts="Control+K Meta+K"
        >
          <Search className="size-4 shrink-0" aria-hidden />
          <span className="hidden flex-1 text-left md:block">Search…</span>
          <kbd className="hidden rounded border border-border px-1 text-[10px] md:block">{SEARCH_SHORTCUT}</kbd>
        </button>
      )}
      {user && <CommandPalette />}

      {user && pathname !== '/manual' && (
        <Link
          to={`/manual?from=${encodeURIComponent(pathname)}`}
          className="flex size-10 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-surface-muted hover:text-ink"
          aria-label="Help for this page"
          title="Help for this page"
        >
          <CircleHelp className="size-5" aria-hidden />
        </Link>
      )}

      {user && <NotificationBell />}

      {user && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="flex items-center gap-2.5 rounded-full py-1 pl-1 pr-3 transition-colors hover:bg-surface-muted"
              aria-label={`Account menu for ${user.fullName}`}
            >
              <Avatar>
                <AvatarFallback>{initials(user.fullName)}</AvatarFallback>
              </Avatar>
              <span className="hidden text-left sm:block">
                <span className="block max-w-[160px] truncate text-sm font-medium text-ink">
                  {user.fullName}
                </span>
                <span className="block max-w-[160px] truncate text-xs text-ink-subtle">
                  {user.roles.map((r) => r.name).join(', ') || 'No role'}
                </span>
              </span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="w-60">
            <DropdownMenuLabel>
              <span className="block truncate text-sm font-medium text-ink">{user.fullName}</span>
              <span className="block truncate">{user.email}</span>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link to="/account">
                <UserCog aria-hidden /> Account settings
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link to="/manual">
                <BookOpen aria-hidden /> User manual
              </Link>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {/* Opened on the next frame so the menu finishes closing and returning
                focus before the dialog claims it. */}
            <DropdownMenuItem onSelect={() => requestAnimationFrame(requestSignOut)}>
              <LogOut aria-hidden /> Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {signOutDialog}
    </header>
  );
}

/** The first page the user can open in a sidebar section, so the breadcrumb section is a link. */
function firstPageIn(section: string, items: NavItem[]): string | undefined {
  for (const item of items) {
    if (item.group !== section && item.label !== section) continue;
    if (item.to) return item.to;
    const child = item.children?.find((c) => c.to);
    if (child?.to) return child.to;
  }
  return undefined;
}

function navLabel(path: string, items: NavItem[]): string | undefined {
  for (const item of items) {
    if (item.to === path) return item.label;
    const child = item.children && navLabel(path, item.children);
    if (child) return child;
  }
  return undefined;
}
