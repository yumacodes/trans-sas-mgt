import { menuTabForPath } from '@tsm/shared';

/** Pages outside every tab, and sign-ins from before tabs existed, are always shown. */
export function tabAllows(tabs: readonly string[] | undefined, path: string) {
  const tab = menuTabForPath(path);
  return !tab || !tabs || tabs.includes(tab.id);
}
