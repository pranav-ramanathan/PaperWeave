// Pages and the review's marks (FileEditor.tsx `remark`): while Pages is shown, neither editor that
// draws the marks is, and a key no longer places them (that was 5 to 7 ms of every key on a long
// paper with the checker's findings). They are placed when an editor is shown, where the words
// stand then.
// Runs only where the web server was started with PAGES=1 (README.md, "Test slots"). Needs the
// grammar checker (the services) and the sync server.
import { expect, test } from '@playwright/test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeZip } from '../../packages/server/src/archive';
import { person, run, signIn, typingSaved } from './helpers';
import { importZip, showReview } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const MAIN = [
  '\\documentclass{article}',
  '\\begin{document}',
  'The sentense is short.',
  '',
  'A second paragraph follows it.',
  '\\end{document}',
  '',
].join('\n');

test('a finding typed away from in Pages is marked on its word when Source is shown', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { page, email } = await person(browser, 'pages-marks');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Pages marks ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(MAIN) }]));
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, zip);
  const view = page.getByTestId('pages-view');
  const galley = view.locator('.pg-galley');
  await expect(galley).toContainText('The sentense is short.');

  // The checker's finding is in.
  await showReview(page, 'Language');
  const panel = page.getByRole('region', { name: 'Spelling and grammar' });
  await expect(panel.getByRole('article', { name: 'Spelling: “sentense”' })).toBeVisible({
    timeout: 30_000,
  });
  // No check after this one: the marks that follow are placed from the finding already in hand,
  // not from a new check's (an unanswered check keeps the findings it had).
  await page.route(/\/grammar\?file=/, (route) => route.abort());

  // Words typed before it, in Pages.
  const para = galley.locator('p', { hasText: 'The sentense' });
  await para.click();
  await page.keyboard.press('Home');
  await page.keyboard.press('End');
  await page.keyboard.press('Home');
  for (let i = 0; i < 'The '.length; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.type('new ');
  await expect(galley).toContainText('The new sentense is short.');
  await typingSaved(page);

  // Source: the mark is on the word where it stands now, not where it stood.
  await page.keyboard.press('ControlOrMeta+Shift+L');
  const code = page.locator('.editor .cm-content');
  await expect(code).toContainText('The new sentense is short.');
  await expect(code.locator('.finding-mark')).toHaveText(['sentense']);

  // And typed in Source, the mark moves with its word at once.
  await code.getByText('A second paragraph').click();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Home');
  await page.keyboard.type('So ');
  await expect(code).toContainText('So The new sentense is short.');
  await expect(code.locator('.finding-mark')).toHaveText(['sentense']);
});
