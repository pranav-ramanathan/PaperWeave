// What the review, assistant and look specs share about the editor's frame (Wave 3): making a
// paper from a ZIP on the new papers page, inviting someone from the paper's overview, and the
// right-hand drawer with Review and the Assistant. Kept apart from helpers.ts, which another
// part of the suite owns.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { writeZip } from '../../packages/server/src/archive';
import { emailedLink, importPaper, signIn, signInWithCookie } from './helpers';

/** A ZIP on disk holding these files, named so that the paper it makes is named `name`. */
export async function zipOf(name: string, files: { path: string; text: string | Buffer }[]) {
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `${name}.zip`);
  writeFileSync(
    zip,
    await writeZip(
      files.map((f) => ({
        path: f.path,
        bytes: typeof f.text === 'string' ? Buffer.from(f.text) : f.text,
      })),
    ),
  );
  return zip;
}

/**
 * Import a ZIP as one paper, which lands the person in its editor, on the root file (as the
 * dialog does; helpers.ts importPaper posts it to the dialog's route).
 */
export async function importZip(page: Page, zip: string) {
  await importPaper(page, zip);
  await page.waitForURL(/\/projects\/[0-9a-f-]{36}\/files\/[0-9a-f-]{36}/);
  await expect(page.getByRole('region', { name: /^Editor for/ })).toBeVisible();
}

/** Import these files and open their editor in a signed-in browser. */
export async function signInWithPaper(
  page: Page,
  email: string,
  name: string,
  files: { path: string; text: string | Buffer }[],
) {
  await signInWithCookie(page, email);
  await importZip(page, await zipOf(name, files));
}

/** The id of the paper the page is on. */
export const paperId = (page: Page) => new URL(page.url()).pathname.split('/')[2];

/**
 * From the paper's editor: invite someone from the overview page and have them join. Both pages
 * end on the editor of the root file.
 */
export async function inviteAndJoin(
  owner: Page,
  guest: Page,
  guestEmail: string,
  role: 'editor' | 'reviewer' | 'viewer' = 'reviewer',
) {
  const editor = owner.url();
  await owner.goto(`/projects/${paperId(owner)}/overview`);
  await owner.getByLabel('Their email address').fill(guestEmail);
  await owner.getByLabel('Their role').selectOption(role);
  await owner.getByRole('button', { name: 'Send invitation' }).click();
  await expect(owner.getByRole('status')).toContainText(guestEmail);
  await guest.goto(await emailedLink(guestEmail, '/invitations/'));
  await signIn(guest, guestEmail);
  await guest.getByRole('button', { name: 'Join this paper' }).click();
  await guest.waitForURL(/\/files\/[0-9a-f-]{36}/);
  await owner.goto(editor);
}

/** The Review / Assistant pills in the app bar. */
export const drawerToggle = (page: Page, mode: 'review' | 'assistant') =>
  page.locator(`[data-drawer-toggle="${mode}"]`);

/** The right-hand drawer, open or not. */
export const drawer = (page: Page) => page.locator('aside.workspace-drawer');

/** Open the drawer on Review or the Assistant, if it is not open there already. */
export async function openDrawer(page: Page, mode: 'review' | 'assistant' = 'review') {
  const pill = drawerToggle(page, mode);
  // Pressed before the page has come to life, the pill does nothing: pressed again until it
  // takes. (Read each time: the drawer the person left open is put back as the page starts.)
  await expect(async () => {
    if (!(await pill.isVisible())) {
      // The bar of a phone-width window has the toggles under More (checked while open).
      await page.getByRole('button', { name: 'More', exact: true }).click();
      const item = page.getByRole('menuitemcheckbox', {
        name: mode === 'review' ? /^Review/ : /^Assistant/,
      });
      if ((await item.getAttribute('aria-checked')) === 'true') await page.keyboard.press('Escape');
      else await item.click();
      await expect(drawer(page)).toBeVisible({ timeout: 1000 });
      return;
    }
    if ((await pill.getAttribute('aria-pressed')) !== 'true') await pill.click();
    await expect(pill).toHaveAttribute('aria-pressed', 'true', { timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await expect(drawer(page)).toBeVisible();
}

/** Open the Review drawer and show one of its lists (All, Comments, Changes, Language). */
export async function showReview(
  page: Page,
  list: 'All' | 'Comments' | 'Changes' | 'Language' = 'All',
) {
  await openDrawer(page, 'review');
  const button = drawer(page)
    .getByRole('group', { name: 'Show' })
    .getByRole('button', { name: new RegExp(`^${list}`) });
  await expect(async () => {
    if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true', { timeout: 1000 });
  }).toPass({ timeout: 15_000 });
}

/** Turn on "send text to a model" for the paper, from the overview page, and come back. */
export async function allowModel(page: Page) {
  const back = page.url();
  await page.goto(`/projects/${paperId(page)}/overview`);
  const allow = page.getByRole('checkbox', {
    name: /Allow passages of this paper, including the open file, its outline, file names and bibliography, to be sent to Anthropic for AI assistance\. If the person asking has connected their own AI account, we send the text there instead\./,
  });
  await allow.check();
  await page.locator('form').filter({ has: allow }).getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved.');
  await page.goto(back);
}
