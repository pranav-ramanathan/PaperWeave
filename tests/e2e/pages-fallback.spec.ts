// A paper Pages can't lay out well yet opens in Source, with its real PDF beside the code, and the
// status says why in one line (lib/pages/opens.ts): a root file that reads subfiles, each a
// document of its own. Pages chosen by hand for such a file stays chosen after a reload. A
// one-column article, and a two-column paper (which edits byte-exactly and builds in Pages:
// pages-accept.spec.ts), open in Pages; a paper of `\input` files opens in Pages as one document
// (pages-multifile.spec.ts). Runs only where the web server was started with PAGES=1 (README.md, "Test
// slots").
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { person, run } from './helpers';
import { signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const REPO = join(import.meta.dirname, '..', '..');
const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;
const OPENED = /^Opened in Source/;

/** A folder of fixtures/, as the files of a paper. */
function fixture(name: string) {
  const dir = join(REPO, 'fixtures', name);
  const out: { path: string; text: string }[] = [];
  const walk = (at: string) => {
    for (const f of readdirSync(at)) {
      const p = join(at, f);
      if (statSync(p).isDirectory()) walk(p);
      else out.push({ path: relative(dir, p), text: readFileSync(p, 'utf8') });
    }
  };
  walk(dir);
  return out;
}

/** The file is open in Source, the PDF pane beside the code, and the status says why. */
async function inSource(page: Page, why: string) {
  await expect(page.locator('.editor .cm-content')).toBeVisible();
  await expect(page.locator(VIEW)).toHaveCount(0);
  await expect(page.locator('.build')).toBeVisible();
  await expect(
    page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Source' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('status').filter({ hasText: OPENED })).toHaveText(
    `Opened in Source: ${why}. Switch to Pages with Ctrl+Shift+L.`,
  );
}

test('a two-column paper opens in Pages, saying nothing of Source', async ({ browser }) => {
  test.setTimeout(150_000);
  const { page, email } = await person(browser, 'pages-fallback-two');
  // One file, as ICML's papers start their columns.
  await signInWithPaper(page, email, `Fallback two columns ${run}`, [
    {
      path: 'main.tex',
      text: '\\documentclass{article}\n\\begin{document}\n\\twocolumn[\\section*{Two columns}]\nText in two columns.\n\\end{document}\n',
    },
  ]);
  await expect(page.locator(`${VIEW} .pg-sheet`).first()).toBeVisible();
  await expect(page.locator('.editor .source .cm-content')).toBeAttached();
  await expect(page.getByRole('status').filter({ hasText: OPENED })).toHaveCount(0);
});

test('a paper made of subfiles opens in Source and says why; Pages chosen by hand stays after a reload', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const { page, email } = await person(browser, 'pages-fallback-files');
  await signInWithPaper(page, email, `Fallback files ${run}`, fixture('real-biblatex-subfiles'));
  await inSource(page, 'this paper is made of subfiles, which Pages doesn’t handle yet');

  // By hand, to Pages: the reason goes, and after a reload the file opens in Pages again.
  await page.keyboard.press('ControlOrMeta+Shift+L');
  await expect(page.locator(`${VIEW} .pg-sheet`).first()).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: OPENED })).toHaveCount(0);
  // Pages shows the root alone: no subfile's text is put in place of its command, as one of
  // `\input` would be (lib/pages/paper.ts), and so no file's mark.
  await expect(page.locator(GALLEY)).toContainText('\\subfile{intro}\\subfile{sections/model}');
  await expect(page.locator(`${GALLEY} .pg-filemark`)).toHaveCount(0);
  await expect(page.locator(GALLEY)).not.toContainText('A greenhouse has many zones');
  await page.reload();
  await expect(page.locator(`${VIEW} .pg-sheet`).first()).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: OPENED })).toHaveCount(0);
});

test('a one-column article still opens in Pages, saying nothing of Source', async ({ browser }) => {
  test.setTimeout(150_000);
  const { page, email } = await person(browser, 'pages-fallback-article');
  await signInWithPaper(page, email, `Fallback article ${run}`, fixture('article-basic'));
  await expect(page.locator(`${VIEW} .pg-sheet`).first()).toBeVisible();
  await expect(page.locator('.editor .source .cm-content')).toBeAttached();
  await expect(page.getByRole('status').filter({ hasText: OPENED })).toHaveCount(0);
});
