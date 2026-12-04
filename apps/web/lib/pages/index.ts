// Pages: the paper drawn as pages and typed on directly (docs/settings.md, `PAGES`). Staged: with
// the switch off nothing here is mounted. This file holds the switch and names the view's mount
// point; the view itself is built in the files beside it (view.ts and what it imports).

// The switch comes from its own entry point, not the package's index: this file is also loaded in
// the browser (FileEditor), and the index brings in the database driver.
export { pagesEnabled } from '@paperweave/server/pages-switch';

/** The Pages view, as wide as the workspace (a client component: PagesView.ts). */
export { PagesView, type PagesHandle, type PagesPlace } from './PagesView';
export type { PagesSource } from './view';
