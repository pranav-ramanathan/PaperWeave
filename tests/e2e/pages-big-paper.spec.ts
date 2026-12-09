// Pages, a paper of more files than it opens at once (lib/pages/paper.ts, `MAX_FILES`: each file is
// a connection of its own to the sync server). Such a paper is shown one file at a time, as before
// P36, and a note above the pages says so, why, and that Source shows the whole paper. Before, the
// page showed the open file alone and said nothing: the other files' sections were just missing.
// A paper of as many files as Pages opens is one document, with no such note.
//
// Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import { expect, type Page, test } from '@playwright/test';
import { GALLEY, VIEW } from './pages-drawn';
import { openDetails, PAGES_BAR, PAGES_DETAILS, person, run } from './helpers';
import { signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

/** `MAX_FILES` in lib/pages/paper.ts: the most files of a paper Pages opens at once. */
const MAX_FILES = 48;
const ALONE = /^Pages shows this file alone/;

/** A root that reads `n - 1` files, one paragraph each: `n` files in all. */
function paperOf(n: number) {
  const parts = Array.from({ length: n - 1 }, (_, i) => `parts/p${String(i + 1).padStart(2, '0')}`);
  const main = [
    '\\documentclass{article}',
    '\\begin{document}',
    '\\section{Opening}',
    'The root file opens the paper with a paragraph of its own.',
    '',
    ...parts.flatMap((p) => [`\\input{${p}}`, '']),
    'The root file closes the paper.',
    '\\end{document}',
    '',
  ].join('\n');
  return [
    { path: 'main.tex', text: main },
    ...parts.map((p, i) => ({ path: `${p}.tex`, text: `Part ${i + 1} says its own words.\n` })),
  ];
}

/** The paper of `n` files is open at its root, in Pages. */
async function openAtRoot(page: Page, email: string, n: number) {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInWithPaper(page, email, `pages-big-paper ${n} ${run}`, paperOf(n));
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  await expect(
    page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Pages' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator(GALLEY)).toContainText('The root file opens the paper', {
    timeout: 60_000,
  });
}

test('a paper of more files than Pages opens at once shows the open file alone, and says why', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-big-paper-over');
  await openAtRoot(page, email, MAX_FILES + 1);

  // Said in the page indicator's details, off the page; the indicator says it has a note.
  await expect(page.locator(`${PAGES_BAR} .pg-indicator`)).toHaveAccessibleName(
    'Pages details, with a note',
  );
  await openDetails(page);
  await expect(page.locator(`${PAGES_DETAILS} .pages-note`).filter({ hasText: ALONE })).toHaveText(
    'Pages shows this file alone: the paper read more than 48 files when it was opened, more than Pages opens at once. Source shows the whole paper.',
  );
  await expect(page.locator(VIEW)).not.toContainText('Pages shows this file alone');
  // The root alone: no other file's words, and no mark where one would start.
  await expect(page.locator(`${GALLEY} .pg-filemark`)).toHaveCount(0);
  await expect(page.locator(GALLEY)).not.toContainText('says its own words');

  // In Source the note goes with the pages.
  await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Source' }).click();
  await expect(page.locator(VIEW)).toHaveCount(0);
  await expect(page.locator('.pages-note').filter({ hasText: ALONE })).toHaveCount(0);
});

test('a paper of as many files as Pages opens at once is one document, with no such note', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-big-paper-under');
  await openAtRoot(page, email, MAX_FILES);

  // Every file in place, each marked where it starts: the paper's text is final, and no note can
  // come after it.
  await expect(page.locator(`${GALLEY} .pg-filemark`)).toHaveCount(MAX_FILES - 1, {
    timeout: 60_000,
  });
  await expect(page.locator(GALLEY)).toContainText(`Part ${MAX_FILES - 1} says its own words.`);
  await expect(page.locator('.pages-note').filter({ hasText: ALONE })).toHaveCount(0);
});
