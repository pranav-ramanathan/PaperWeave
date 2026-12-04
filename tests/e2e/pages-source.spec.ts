// Source mode in the Overleaf arrangement (DESIGN 4.9): the file tree, the code with line numbers
// and syntax colours, a divider, the PDF with Recompile and Logs above it, completion, a build
// error in the gutter, and double-click between the code and the PDF both ways. Runs only where
// the web server was started with PAGES=1; needs Docker, the TeX image, the services and the worker.
import { expect, type Page, test } from '@playwright/test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeZip } from '../../packages/server/src/archive';
import {
  audit,
  caretLine,
  importPaper,
  person,
  run,
  showSource,
  signIn,
  typingSaved,
} from './helpers';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const MAIN = [
  '\\documentclass{article}',
  '\\begin{document}',
  '\\section{First}\\label{sec:first}',
  'The opening paragraph of the paper, citing~\\cite{knuth84}.',
  '',
  'A second paragraph, further down the first page.',
  '',
  '\\bibliographystyle{plain}',
  '\\bibliography{refs}',
  '\\end{document}',
  '',
].join('\n');
const BIB =
  '@book{knuth84,\n  author = {Donald Knuth},\n  title = {The TeXbook},\n  year = {1984}\n}\n';

const code = (page: Page) => page.locator('.editor .cm-content');
const build = (page: Page) => page.locator('.build');
const handle = (page: Page) =>
  page.getByRole('separator', { name: 'Resize the editor and the PDF' });
const widths = async (page: Page) => ({
  text: (await page.getByRole('region', { name: 'Editor for main.tex' }).boundingBox())!.width,
  pdf: (await build(page).boundingBox())!.width,
});

async function open(browser: Parameters<typeof person>[0], who: string) {
  const { page, email } = await person(browser, who);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/sign-in');
  await signIn(page, email);
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Source ${run}.zip`);
  writeFileSync(
    zip,
    await writeZip([
      { path: 'main.tex', bytes: Buffer.from(MAIN) },
      { path: 'refs.bib', bytes: Buffer.from(BIB) },
    ]),
  );
  await importPaper(page, zip);
  await expect(page.getByTestId('pages-view')).toBeVisible({ timeout: 60_000 });
  await showSource(page);
  await expect(code(page)).toBeVisible();
  await expect(build(page).getByRole('status', { includeHidden: true })).toHaveText(
    'The PDF is up to date.',
    { timeout: 120_000 },
  );
  return page;
}

test('the layout, completion, the divider, Recompile, Logs and the gutter', async ({ browser }) => {
  test.setTimeout(240_000);
  const page = await open(browser, 'pages-source');

  // The layout: tree, code with line numbers and colours, divider, the PDF under its toolbar.
  await expect(page.getByRole('navigation', { name: 'Files' })).toBeVisible();
  await expect(page.locator('.editor .cm-lineNumbers')).toBeVisible();
  const colour = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((el) => getComputedStyle(el).color);
  const [command, env, key, comment] = [
    await colour('.editor .pw-src-command'),
    await colour('.editor .pw-src-env'),
    await colour('.editor .pw-src-key'),
    await colour('.editor .pw-src-brace'),
  ];
  expect(new Set([command, env, key, comment]).size).toBe(4);
  const [box, pdf] = [await code(page).boundingBox(), await build(page).boundingBox()];
  expect(box!.x + box!.width).toBeLessThanOrEqual(pdf!.x);
  await expect(handle(page)).toBeVisible();
  const toolbar = build(page).getByRole('region', { name: 'PDF toolbar' });
  await expect(toolbar.getByRole('button', { name: 'Recompile', exact: true })).toBeVisible();
  await expect(toolbar.getByRole('link', { name: 'Logs' })).toBeVisible();

  // Completion offers a command and a citation key.
  await code(page).click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type('\n\\sect');
  await expect(page.locator('.cm-tooltip-autocomplete')).toContainText('\\section');
  await page.keyboard.press('Escape');
  await page.keyboard.type('ion{x}\n\\cite{knu');
  await expect(page.locator('.cm-tooltip-autocomplete')).toContainText('knuth84');
  await page.keyboard.press('Escape');

  // The divider: by drag, by keyboard, and its place is kept.
  const before = await widths(page);
  await handle(page).focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect.poll(async () => (await widths(page)).text).toBeLessThan(before.text - 10);
  const keyed = await widths(page);
  const h = (await handle(page).boundingBox())!;
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(h.x - 100, h.y + h.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await widths(page)).pdf).toBeGreaterThan(keyed.pdf + 60);
  const kept = await widths(page);
  await page.reload();
  await expect(handle(page)).toBeVisible();
  await expect
    .poll(async () => Math.abs((await widths(page)).pdf - kept.pdf), { timeout: 15_000 })
    .toBeLessThan(6);

  // Recompile builds, and its options open.
  await expect(code(page)).toBeVisible();
  await code(page).click();
  await page.keyboard.press('ControlOrMeta+Home');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.type('\\undefinedcommandhere\n');
  await typingSaved(page);
  await toolbar.getByRole('button', { name: 'Recompile', exact: true }).click();
  await toolbar.getByRole('button', { name: 'Compile options' }).click();
  await expect(page.getByRole('menuitemcheckbox', { name: 'Compile automatically' })).toBeVisible();
  await page.keyboard.press('Escape');

  // The build's error is in the gutter, and Logs opens the log.
  await expect(page.locator('.editor .cm-lint-marker-error').first()).toBeVisible({
    timeout: 120_000,
  });
  await expect(toolbar.getByRole('link', { name: 'Logs' })).toHaveAttribute('href', /.+/);

  // Light and dark.
  if (process.env.SOURCE_SHOT) await page.screenshot({ path: process.env.SOURCE_SHOT });
  await audit(page, 'source mode, light');
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
  await audit(page, 'source mode, dark');
  await page.evaluate(() => document.documentElement.removeAttribute('data-theme'));
});

test('a double-click in the code shows the place in the PDF, and in the PDF puts the caret on the line', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const page = await open(browser, 'pages-source-dbl');
  await expect(build(page).getByRole('group', { name: 'Page 1 of 1' })).toBeAttached();

  // Code to PDF.
  await page.locator('.editor .cm-line', { hasText: 'second paragraph' }).dblclick();
  await expect(build(page).locator('.pdf-said')).toHaveText(/Shown on page 1/);
  await expect(build(page).locator('.pdf-mark')).toHaveAttribute('data-page', '1');

  // PDF to code: ask where line 6 is, then double-click there.
  const at = await page.evaluate(async () => {
    const link = document.querySelector<HTMLAnchorElement>('.build a[href$="/pdf"]')!;
    const main = [...document.querySelectorAll<HTMLAnchorElement>('nav[aria-label=Files] a')]
      .find((a) => a.textContent === 'main.tex')!
      .href.split('/')
      .pop();
    const res = await fetch(`${link.href.replace(/pdf$/, 'sync')}?file=${main}&line=4`);
    return res.json() as Promise<{ x: number; y: number; height: number }>;
  });
  const shown = build(page).getByRole('group', { name: 'Page 1 of 1' });
  await expect(shown).toHaveAttribute('data-drawn', 'yes');
  await shown.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  const size = await shown.evaluate((el: HTMLElement) => ({
    w: Number(el.dataset.width),
    h: Number(el.dataset.height),
    box: el.getBoundingClientRect().toJSON(),
  }));
  await code(page).click();
  await page.keyboard.press('ControlOrMeta+Home');
  await page.mouse.dblclick(
    size.box.x + ((at.x + 30) / size.w) * size.box.width,
    size.box.y + ((at.y + at.height * 0.7) / size.h) * size.box.height,
  );
  await expect.poll(() => caretLine(page)).toBe(4);
});
