// Small steps shared by the editor, build and SyncTeX specs (T3.3), on top of helpers.ts. An
// imported paper opens in its editor now; importZip lands on its overview instead
// (/projects/[id]/overview), the page that used to be at the paper's address, with its files,
// people and invitation form, where these specs begin.
import { expect, type Page } from '@playwright/test';
import { importPaper, importPaperByDialog, type Archive, toOverview } from './helpers';

/** Import a ZIP (or tar) of a LaTeX project, as one paper, and open its overview. */
export async function importZip(
  page: Page,
  zip: string,
  how: (page: Page, archive: Archive) => Promise<void> = importPaper,
) {
  if (new URL(page.url()).pathname !== '/projects') await page.goto('/projects');
  await how(page, zip);
  // Where the import lands: the paper's address redirects on to its editor (or its overview). The
  // overview is opened once that has finished, or the redirect would cut the visit short.
  await page.waitForURL(/\/projects\/[0-9a-f-]{36}\/(files\/[0-9a-f-]{36}|overview)/, {
    timeout: 60_000,
  });
  await toOverview(page);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  return page.url();
}

/** The same, through the dialog on the papers page: for the tests of importing. */
export const importZipByDialog = (page: Page, zip: string) =>
  importZip(page, zip, importPaperByDialog);

/**
 * Turn compiling on every edit on or off. It is a checkbox item in the "Compile options" menu of
 * the PDF toolbar, beside Recompile.
 */
export async function compileAutomatically(page: Page, on: boolean) {
  const toolbar = page.getByRole('region', { name: 'PDF toolbar' });
  await toolbar.getByRole('button', { name: 'Compile options' }).click();
  const item = page.getByRole('menuitemcheckbox', { name: 'Compile automatically' });
  if ((await item.getAttribute('aria-checked')) === String(on)) await page.keyboard.press('Escape');
  else await item.click();
  await expect(page.getByRole('menu')).toHaveCount(0);
}

/** From the editor, open the paper's full overview, as a person does: Menu, then Full Paper Overview. */
export async function openOverview(page: Page) {
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Full Paper Overview' }).click();
  await page.waitForURL(/\/projects\/[0-9a-f-]{36}\/overview/);
}
