// An automated accessibility audit of the pages people spend their time on. It finds what a
// machine can find (names, roles, contrast, structure); it does not replace trying the pages
// with a keyboard and a screen reader. Needs the services, the sync server and the worker.
import { expect, test } from '@playwright/test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeZip } from '../../packages/server/src/archive';
import { audit, openReview, paperId, person, run, signIn, sticksOut } from './helpers';
import { openDrawer } from './review-kit';
import { importZip } from './start';

const MAIN = [
  '\\documentclass{article}',
  '\\usepackage{graphicx}',
  '\\begin{document}',
  '\\section{Results}',
  'Latency stays below forty milliseconds, see Equation~\\ref{eq:mean} and \\cite{knuth1984}.',
  '\\begin{equation}',
  '  \\label{eq:mean}',
  '  \\bar{x} = 1',
  '\\end{equation}',
  '\\begin{table}[t]',
  '  \\caption{What was measured.}',
  '  \\begin{tabular}{ll}',
  '    A & B \\\\',
  '    1 & 2 \\\\',
  '  \\end{tabular}',
  '\\end{table}',
  'The sentense has a mistake.',
  '\\bibliographystyle{plain}',
  '\\bibliography{refs}',
  '\\end{document}',
  '',
].join('\n');
const BIB = '@book{knuth1984, author = {Donald Knuth}, title = {The TeXbook}, year = 1984}\n';

test(
  'a paper with a revision that has no PDF has no accessibility failures',
  { tag: '@a11y' },
  async ({ browser }) => {
    test.setTimeout(120_000);
    const { page, email } = await person(browser, 'a11y-revision');
    await page.goto('/sign-in');
    await signIn(page, email);
    const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Unbuilt ${run}.zip`);
    writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(MAIN) }]));
    await importZip(page, zip);
    await expect(page.getByRole('heading', { name: 'Language' })).toBeVisible();
    await page.getByLabel('Name for the paper as it is now').fill('Not built');
    await page.getByRole('button', { name: 'Save revision' }).click();
    await expect(page.getByRole('status')).toHaveText('Saved as revision 1.');
    // The button's visible text, "Build PDF", is what the audit compares its accessible name to.
    await expect(page.getByText('Build PDF', { exact: true })).toBeVisible();
    await audit(page, 'paper with a revision that has no PDF');
  },
);

test('a thread is started and a line is shown in the PDF with the keyboard alone', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page, email } = await person(browser, 'a11y-keys');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Keys ${run}.zip`);
  writeFileSync(
    zip,
    await writeZip([
      { path: 'main.tex', bytes: Buffer.from(MAIN) },
      { path: 'refs.bib', bytes: Buffer.from(BIB) },
    ]),
  );
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.locator('.build').getByRole('status')).toHaveText('The PDF is up to date.', {
    timeout: 90_000,
  });
  // The comments are in the Review drawer, beside the text.
  await openReview(page);

  /** Press Tab (or Shift+Tab) until the thing with this name has the keyboard. */
  const tabTo = async (name: string | RegExp, key = 'Tab') => {
    for (let i = 0; i < 60; i++) {
      await page.keyboard.press(key);
      const now = await page.evaluate(() => {
        const el = document.activeElement as (HTMLElement & { labels?: NodeList }) | null;
        // What it is called: its own name, or its label, or what it says.
        const label = el?.labels?.[0]?.firstChild?.textContent;
        return (el?.getAttribute('aria-label') ?? label ?? el?.textContent ?? '').trim();
      });
      if (typeof name === 'string' ? now === name : name.test(now)) return;
    }
    throw new Error(`Tab never reached ${name}`);
  };

  // Into the text, and five characters selected, without the pointer. (The first click only
  // gives the page the keyboard, as opening it in a tab would.)
  await page.locator('h1').click();
  await tabTo(/visual editor$/);
  // The caret is in the text, though the file begins with a preamble that is not text.
  await expect
    .poll(() =>
      page.evaluate(() => !!getSelection()?.anchorNode?.parentElement?.closest('.ProseMirror')),
    )
    .toBe(true);
  await page.keyboard.press('ArrowDown');
  for (let i = 0; i < 7; i++) await page.keyboard.press('Shift+ArrowRight');
  const picked = await page.evaluate(() => getSelection()!.toString());
  expect(picked.length).toBeGreaterThan(3);

  // Leaving the text keeps what was selected: on to the comments, and a thread on it.
  await tabTo('Comment on the selected text');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: 'Comments' }).locator('blockquote')).toHaveText(
    picked,
  );
  // The form takes the keyboard as it opens.
  await expect(page.getByLabel('Comment', { exact: true })).toBeFocused();
  await page.keyboard.type('Started without a mouse.');
  await tabTo('Start thread');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('article', { name: /^Thread on/ })).toContainText(
    'Started without a mouse.',
  );

  // Back up to the toolbar: the caret's line is shown in the PDF, and the page says so.
  await tabTo('Visual', 'Shift+Tab');
  await page.keyboard.press('End');
  await expect(page.getByRole('button', { name: 'Show in PDF' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('.build .pdf-said')).toHaveText('Shown on page 1 of the PDF.');
  // The PDF itself can be reached and scrolled from the keyboard.
  await tabTo('Pages of the PDF');
  await expect(page.getByRole('region', { name: 'Pages of the PDF' })).toBeFocused();
});

test("a paper's name with no space in it does not make its pages wider than a narrow window", async ({
  browser,
}) => {
  // A ZIP is often named with underscores, and the paper takes the ZIP's name.
  const name = `Camera_ready_submission_for_the_workshop_on_latency_${run}`;
  const { page, email } = await person(browser, 'a11y-unbroken');
  await page.setViewportSize({ width: 320, height: 480 });
  const found: string[] = [];
  const look = async (what: string) =>
    void found.push(...(await sticksOut(page)).map((s) => `${what}: ${s}`));

  await page.goto('/sign-in');
  await signIn(page, email);
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `${name}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(MAIN) }]));
  await importZip(page, zip);
  // The whole name is there, on as many lines as it takes.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
  const paper = page.url();
  const id = paperId(page);
  await look('paper');
  await page.goto('/projects');
  await expect(page.getByRole('link', { name, exact: true })).toBeVisible();
  await look('papers');
  await page.goto(`/projects/${id}/submit`);
  await expect(page.getByRole('heading', { name: /before submitting/ })).toBeVisible();
  await look('checks before submitting');
  await page.goto(paper);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByRole('region', { name: /^Editor for/ }).getByRole('status')).toHaveText(
    'All edits saved.',
  );
  // The editor's title shows the whole name too.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
  await look('editor');
  await openDrawer(page, 'review');
  await look('editor, Review drawer');
  expect(found).toEqual([]);
});
