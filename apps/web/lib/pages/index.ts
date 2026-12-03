// Pages: the paper drawn as pages and typed on directly (docs/settings.md, `PAGES`). Staged: with
// the switch off nothing here is mounted. This file holds the switch and the view's mount point;
// the rest of the view is built in the files beside it by the tasks named in their stubs.
import { createElement, type ReactElement } from 'react';

/**
 * Whether Pages is turned on: `PAGES` is `1` (on) or unset, empty or `0` (off, the default).
 * Anything else is a mistake in the deployment and stops the one that asks, as `VERSIONS` does,
 * rather than being read as one or the other. Read on the server; pages hand the answer to the
 * editor as a prop.
 */
export function pagesEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const value = env.PAGES?.trim();
  if (value === undefined || value === '' || value === '0') return false;
  if (value === '1') return true;
  throw new Error(`PAGES must be 1 or 0, not "${value}"`);
}

/**
 * The Pages view, as wide as the workspace. Stub: P17 fills in the galley, the sheets and the
 * typing; until then it is an empty frame that is there to be found.
 */
export function PagesView(): ReactElement {
  return createElement('div', {
    className: 'pages-view',
    'data-testid': 'pages-view',
    role: 'group',
    'aria-label': 'Pages',
  });
}
