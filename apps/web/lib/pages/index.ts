// Pages: the paper drawn as pages and typed on directly (docs/settings.md, `PAGES`). Staged: with
// the switch off nothing here is mounted. This file holds the switch and the view's mount point;
// the rest of the view is built in the files beside it by the tasks named in their stubs.
import { createElement, type ReactElement } from 'react';

// The switch comes from its own entry point, not the package's index: this file is also loaded in
// the browser (FileEditor), and the index brings in the database driver.
export { pagesEnabled } from '@paperweave/server/pages-switch';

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
