// The colours of the new look (apps/web/lib/theme.ts): the control in the app bar and the cookie
// `pw_theme`, the page being drawn in the choice from its first byte, the device's own colours when
// nothing is chosen, and the editor in dark in both views with its marks, an open window and the
// menu at the caret. Every page outside the editor is swept in both colours in sweep.spec.ts.
import { expect, type Page, test } from '@playwright/test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeZip } from '../../packages/server/src/archive';
import {
  audit,
  clickAfter,
  person,
  run,
  selectWord,
  showSource,
  signIn,
  sticksOut,
} from './helpers';
import { enlarged, lost } from './look';
import { importZip, inviteAndJoin, openDrawer, showReview } from './review-kit';

const MAIN = [
  '\\documentclass{article}',
  '\\begin{document}',
  '\\section{Results}\\label{sec:r}',
  'Latency stays below forty milliseconds~\\cite{knuth1984}, see Section~\\ref{sec:r}.',
  '\\bibliographystyle{plain}',
  '\\bibliography{refs}',
  '\\end{document}',
  '',
].join('\n');

const DESK = 'rgb(18, 22, 20)'; // --background, dark
const LIGHT_DESK = 'rgb(238, 241, 239)'; // --background, light

/** The colour of the page's own <main>: the desk. */
const desk = (page: Page) =>
  page.evaluate(() => getComputedStyle(document.querySelector('main')!).backgroundColor);

const choose = (page: Page, theme: 'light' | 'dark' | 'system') =>
  page.context().addCookies(
    theme === 'system'
      ? []
      : [
          {
            name: 'pw_theme',
            value: theme,
            domain: new URL(page.url() === 'about:blank' ? 'http://localhost' : page.url())
              .hostname,
            path: '/',
          },
        ],
  );

test('the control: three states in a cookie, the page in them from the first byte, the device’s own when nothing is chosen', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { page, email } = await person(browser, 'theme-switch');
  // Nothing is chosen, whatever E2E_THEME says for the rest of the suite.
  await page.context().clearCookies({ name: 'pw_theme' });
  // The device is dark, and nothing is chosen: the page follows it. (A sign-in page is the only
  // page there is before the first sign-in, and the pages have no control: the cookie decides.)
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/sign-in');
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.*/);
  expect(await desk(page)).toBe(DESK);
  await page.emulateMedia({ colorScheme: 'light' });
  expect(await desk(page)).toBe(LIGHT_DESK);

  await signIn(page, email);
  await expect(page.getByRole('heading', { name: 'Your papers' })).toBeVisible();
  const cookie = async () => (await page.context().cookies()).find((c) => c.name === 'pw_theme');
  const button = (name: RegExp) => page.getByRole('button', { name });
  const theme = page.getByRole('form', { name: 'Theme' });
  await expect(theme.getByRole('button')).toHaveCount(1);

  // Nothing chosen: no attribute, no cookie, and the control offers light.
  await expect(button(/^Colours: the device’s own\. Switch to light$/)).toBeVisible();
  expect(await cookie()).toBeUndefined();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.*/);

  // Press: light. The device being dark changes nothing now.
  await page.emulateMedia({ colorScheme: 'dark' });
  await button(/Switch to light$/).click();
  await expect(button(/^Colours: light\. Switch to dark$/)).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await desk(page)).toBe(LIGHT_DESK);
  expect(await cookie()).toMatchObject({
    value: 'light',
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
  });
  expect((await cookie())!.expires - Date.now() / 1000).toBeGreaterThan(300 * 24 * 3600);

  // Press: dark, even on a device that is light, and the server has put it in the first byte.
  await page.emulateMedia({ colorScheme: 'light' });
  await button(/Switch to dark$/).click();
  await expect(button(/^Colours: dark\. Switch to the device’s own$/)).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await desk(page)).toBe(DESK);
  const first = await (await page.request.get('/projects')).text();
  expect(first).toMatch(/<html[^>]* data-theme="dark"/);
  await page.reload();
  expect(await desk(page)).toBe(DESK);

  // Press: back to the device's own, and the cookie is gone.
  await button(/Switch to the device’s own$/).click();
  await expect(button(/^Colours: the device’s own\. Switch to light$/)).toBeVisible();
  expect(await cookie()).toBeUndefined();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.*/);
  expect(await desk(page)).toBe(LIGHT_DESK);
});

test('the editor in dark: axe over both views with a thread and a proposal in the text, an open window and the menu at the caret', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const owner = await person(browser, 'theme-editor');
  const reviewer = await person(browser, 'theme-editor-reviewer');
  for (const p of [owner.page, reviewer.page]) {
    await p.goto('/sign-in');
    await choose(p, 'dark');
  }
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Dark editor ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(MAIN) }]));
  await signIn(owner.page, owner.email);
  await importZip(owner.page, zip);
  await inviteAndJoin(owner.page, reviewer.page, reviewer.email);

  const VISUAL = '.editor .visual .ProseMirror';
  const shots = process.env.THEME_SHOTS;
  const shot = async (page: Page, name: string) => {
    if (!shots) return;
    for (const [w, h] of [
      [1440, 900],
      [390, 844],
    ]) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(shots, `${name}-${w}.png`), animations: 'disabled' });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  };

  // The reviewer marks two stretches: a comment and a proposal.
  await showReview(reviewer.page);
  await expect(reviewer.page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await selectWord(reviewer.page, VISUAL, 'Latency');
  const threads = reviewer.page.getByRole('region', { name: 'Comments' });
  await threads.getByRole('button', { name: 'Comment on the selected text' }).click();
  await threads.getByLabel('Comment', { exact: true }).fill('Is that the median?');
  await threads.getByRole('button', { name: 'Start thread' }).click();
  await selectWord(reviewer.page, VISUAL, 'forty');
  const proposals = reviewer.page.getByRole('region', { name: 'Proposed changes' });
  await proposals.getByRole('button', { name: 'Propose a change here' }).click();
  await proposals.getByLabel('Replace it with').fill('thirty');
  await proposals.getByRole('button', { name: 'Propose', exact: true }).click();
  await expect(reviewer.page.locator(`${VISUAL} .proposal-mark`)).toHaveText('forty');

  // The owner's editor: the marks in the text, the PDF pane, the cards.
  const page = owner.page;
  await page.reload();
  await showReview(page);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator(`${VISUAL} .thread-mark`)).toHaveText('Latency', { timeout: 20_000 });
  await expect(page.locator(`${VISUAL} .proposal-mark`)).toHaveText('forty');
  await expect(page.locator('.build').getByRole('status')).toHaveText('The PDF is up to date.', {
    timeout: 90_000,
  });
  expect(
    await page.locator(VISUAL).evaluate((e) => getComputedStyle(e).backgroundColor),
    'the sheet is dark',
  ).toBe('rgb(26, 31, 28)');
  await audit(page, 'editor, visual view, marks, in dark');
  await shot(page, 'editor-visual');

  // A thread selected: "Show in the text".
  await page
    .getByRole('article', { name: /Latency/ })
    .getByRole('button', { name: 'Show in the text' })
    .click();
  await audit(page, 'editor, a thread selected, in dark');
  await shot(page, 'editor-thread');

  // The Assistant's side of the drawer, in dark (AI is off: its privacy note shows).
  await openDrawer(page, 'assistant');
  await expect(page.getByRole('region', { name: 'AI privacy setting' })).toBeVisible();
  await audit(page, 'editor, the Assistant drawer, in dark');
  await shot(page, 'editor-assistant');
  await showReview(page);

  // An open window, and the menu at the caret.
  await clickAfter(page, VISUAL, 'forty');
  await page.keyboard.press('Alt+=');
  const equation = page.getByRole('dialog', { name: 'Insert an equation' });
  await equation.getByLabel('LaTeX').fill('\\frac{a}{b} + \\sqrt{x}');
  await expect(equation.locator('.preview .katex')).toBeVisible();
  await audit(page, 'insert window, in dark');
  await shot(page, 'editor-insert');
  await equation.getByRole('button', { name: 'Cancel' }).click();
  await expect(equation).toBeHidden();
  await clickAfter(page, VISUAL, 'milliseconds');
  await page.keyboard.press('Shift+F10');
  await expect(page.getByRole('menu', { name: 'At this place' })).toBeVisible();
  await audit(page, 'menu at the caret, in dark');
  await shot(page, 'editor-menu');
  await page.keyboard.press('Escape');

  // The source view, the marks in it.
  await showSource(page);
  await expect(page.locator('.editor .cm-content .thread-mark')).toHaveText('Latency');
  expect(
    await page.locator('.editor .cm-editor').evaluate((e) => getComputedStyle(e).backgroundColor),
    'the source view is dark',
  ).toBe('rgb(26, 31, 28)');
  await audit(page, 'editor, source view, in dark');
  await shot(page, 'editor-source');

  // 320 px wide, and text twice as big.
  const url = page.url();
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(url);
  expect(await sticksOut(page), 'editor at 320 px').toEqual([]);
  await audit(page, 'editor in dark at 320 px');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(url);
  await enlarged(page);
  expect(await lost(page), 'editor with text twice as big').toEqual([]);
});
