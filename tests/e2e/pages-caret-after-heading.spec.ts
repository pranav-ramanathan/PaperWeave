// Pages: what is typed after a heading is put in, or after Enter twice at a paragraph's end, goes
// in a paragraph of its own, never into the heading that follows (walk finding W9: typing after
// the Heading window wrote `\section{Body typed…Conclusion}`, and Enter, Enter, X wrote
// `\section{XConclusion}`). Each case types, then reads the saved main.tex.
//
// Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import { expect, type Page, test } from '@playwright/test';
import { readZip } from '../../packages/server/src/archive';
import { atRest, person, pointAfter, run } from './helpers';
import { signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');
test.use({ viewport: { width: 1280, height: 900 } });

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley.ProseMirror`;

const MAIN = [
  '\\documentclass[11pt]{article}',
  '\\begin{document}',
  '',
  '\\section{Results}',
  '',
  'Report what was found here.',
  '',
  '\\section{Conclusion}',
  '',
  'Say what follows from the results.',
  '',
  '\\end{document}',
  '',
].join('\n');

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;

/** The saved text of main.tex, as the paper's export gives it. */
async function exported(page: Page): Promise<string> {
  const res = await page.request.get(`/projects/${projectOf(page)}/export`);
  expect(res.status()).toBe(200);
  const { entries } = await readZip(new Uint8Array(await res.body()));
  return Buffer.from(entries.find((e) => e.path === 'main.tex')!.bytes).toString();
}

/** The paper open in Pages, at rest, with the caret just after "here." */
async function open(page: Page, email: string, name: string) {
  await signInWithPaper(page, email, `${name} ${run}`, [{ path: 'main.tex', text: MAIN }]);
  await expect(page.locator(GALLEY)).toBeVisible();
  await atRest(page);
  expect(await exported(page)).toBe(MAIN);
  const at = await pointAfter(page, GALLEY, 'here.');
  await page.mouse.click(at.x, at.y);
}

test('text typed after a heading is put in at a paragraph’s end goes after it, not into the next heading', async ({
  browser,
}) => {
  const { page, email } = await person(browser, 'pages-caret-after-heading');
  await open(page, email, 'Pages caret after heading');

  await page.keyboard.press('ControlOrMeta+Alt+1');
  const win = page.getByRole('dialog', { name: 'Insert a heading' });
  await expect(win).toBeVisible();
  await win.getByLabel('Title').fill('Made by dialog');
  await page.keyboard.press('Enter');
  await expect(win).toBeHidden();
  await expect(page.locator(GALLEY)).toContainText('Made by dialog');
  await page.keyboard.type('Typed after.');

  let want = MAIN.replace('here.\n\n', 'here.\n\n\\section{Made by dialog}\n\nTyped after.\n\n');
  await expect.poll(() => exported(page), { timeout: 15_000 }).toBe(want);

  // In the middle of a paragraph the heading splits it, and typing goes on in what was split off.
  const mid = await pointAfter(page, GALLEY, 'Say');
  await page.mouse.click(mid.x, mid.y);
  await page.keyboard.press('ControlOrMeta+Alt+1');
  await expect(win).toBeVisible();
  await win.getByLabel('Title').fill('Split');
  await page.keyboard.press('Enter');
  await expect(win).toBeHidden();
  await expect(page.locator(GALLEY)).toContainText('Split');
  await page.keyboard.type('Z');
  want = want.replace('Say what', 'Say\n\n\\section{Split}\n\n Zwhat');
  await expect.poll(() => exported(page), { timeout: 15_000 }).toBe(want);
});

test('Enter twice at a paragraph’s end, then a letter: a paragraph of its own, not the next heading', async ({
  browser,
}) => {
  const { page, email } = await person(browser, 'pages-caret-enter-twice');
  await open(page, email, 'Pages caret Enter twice');

  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('X');

  await expect
    .poll(() => exported(page), { timeout: 15_000 })
    .toBe(MAIN.replace('here.\n\n', 'here.\n\nX\n\n'));
});
