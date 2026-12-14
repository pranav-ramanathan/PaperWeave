// Pages, the accessibility pass (P44; docs/accessibility.md, "Pages"). The bar is WCAG 2.1 AA.
//
// - axe (WCAG 2.1 A and AA, `axeFound`) finds nothing on a file's page with Pages showing, settled
//   on its build, in light and in dark, on four of the Pages fixtures (synthetic papers).
// - Tab from the text leaves it (2.1.2, 2.4.3). It did not: on a paper with a title block, Tab
//   went to the title's field, and Tab there put the caret back in the text, round and round; on
//   a paper with a display formula, Tab stopped on the formula's box, which has no name and does
//   nothing with the keys (KaTeX's display scrolls sideways, and Chromium puts a scroller in the
//   Tab order).
// - The keyboard alone, with motion reduced: open a paper from the list of papers, reach the
//   text, move the caret, type (the saved file has exactly those bytes), select, open a display
//   formula and leave it, and Tab out. Nothing animates or transitions on the way, including the
//   settle on the build that follows the typing (2.3.3, the project's rule for reduced motion).
//
// Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import { expect, type Page, test } from '@playwright/test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { readZip } from '../../packages/server/src/archive';
import { atRest, axeFound, EDITOR, PAGES_SAID, run } from './helpers';
import { GALLEY, ROOT, settledPaper, VIEW } from './pages-drawn';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const FIXTURES = join(import.meta.dirname, '..', '..', 'fixtures');

/** Every file of a fixture's folder, as the paper's files. */
function folder(dir: string, root = dir): { path: string; text: Buffer }[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory()
      ? folder(p, root)
      : [{ path: relative(root, p), text: readFileSync(p) }];
  });
}

/** The page drawn in `theme` from its first byte, as the person's choice of colours does. */
async function inTheme(page: Page, theme: 'light' | 'dark') {
  await page.context().addCookies([{ name: 'pw_theme', value: theme, url: page.url() }]);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  await expect(page.locator(VIEW)).toBeVisible();
  await atRest(page);
}

/** Whether the keyboard is in the text of the paper (the galley or anything inside it). */
const inText = (page: Page) =>
  page.evaluate(
    (galley) => !!document.activeElement?.closest(galley),
    `${VIEW} .pg-galley:not(.pg-probe)`,
  );

for (const fixture of ['pages-feel/article', 'pages-feel/twocol', 'pages-spacing', 'pages-theorem'])
  test(`axe finds nothing in light and dark, and Tab leaves the text: ${fixture}`, async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const name = fixture.replace('/', '-');
    const { page } = await settledPaper(
      browser,
      { name, files: folder(join(FIXTURES, fixture)) },
      `pages-a11y-${name}`,
    );
    const found: string[] = [];
    for (const theme of ['light', 'dark'] as const) {
      await inTheme(page, theme);
      found.push(...(await axeFound(page, `${fixture}, ${theme}`)));
    }
    expect(found).toEqual([]);

    await page.locator(GALLEY).focus();
    await page.keyboard.press('Tab');
    expect(await inText(page), 'Tab from the text leaves it').toBe(false);

    // The title's field is not a Tab stop, and is still reached from the keyboard: Up from the
    // first text onto the title block, which says so, and Enter. Tab from it is the text again,
    // and the next Tab leaves the text.
    if (fixture !== 'pages-feel/twocol') return;
    await page.locator(GALLEY).focus();
    await page.keyboard.press('ControlOrMeta+Home');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    await expect(page.locator(PAGES_SAID)).toHaveText('Paper title. Enter to edit it.');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('textbox', { name: 'Paper title' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator(GALLEY)).toBeFocused();
    await page.keyboard.press('Tab');
    expect(await inText(page), 'Tab from the text leaves it').toBe(false);
  });

const SPACING = readFileSync(join(FIXTURES, 'pages-spacing', 'main.tex'), 'utf8');
const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;

/** The saved text of main.tex, as the paper's export gives it. */
async function exported(page: Page): Promise<string> {
  const res = await page.request.get(`/projects/${projectOf(page)}/export`);
  expect(res.status()).toBe(200);
  const { entries } = await readZip(new Uint8Array(await res.body()));
  return Buffer.from(entries.find((e) => e.path === 'main.tex')!.bytes).toString();
}

/** Press Tab until the thing with this accessible name has the keyboard; how many presses. */
async function tabTo(page: Page, name: string) {
  for (let i = 1; i <= 40; i++) {
    await page.keyboard.press('Tab');
    const now = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      return (el?.getAttribute('aria-label') ?? el?.textContent ?? '').trim();
    });
    if (now === name) return i;
  }
  throw new Error(`Tab never reached ${name}`);
}

test('the keyboard alone, with motion reduced: open a paper, move, type, select, open a formula and leave it', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const paper = `pages-a11y-keys ${run}`;
  const { page, build } = await settledPaper(
    browser,
    { name: 'keys', files: [{ path: 'main.tex', text: SPACING }] },
    'pages-a11y-keys',
  );
  // From here on: what moves on the page, from its first byte.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    const moved: string[] = ((window as unknown as { moved: string[] }).moved = []);
    for (const type of ['animationstart', 'transitionrun'])
      document.addEventListener(
        type,
        (e) => {
          const t = e.target as Element;
          moved.push(
            `${type} ${t.tagName.toLowerCase()}.${t.className} ${String((e as AnimationEvent).animationName ?? (e as TransitionEvent).propertyName)}`,
          );
        },
        true,
      );
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      moved.push(`animate() ${this.tagName.toLowerCase()}.${this.className}`);
      return animate.apply(this, args);
    };
  });

  // ---- Open the paper from the list of papers, and reach the text by the skip link.
  await page.goto('/projects');
  await tabTo(page, paper);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(EDITOR);
  await expect(page.locator(VIEW)).toBeVisible();
  await atRest(page);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to the text' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator(GALLEY)).toBeFocused();

  // ---- Move the caret down a line, to the start of the first paragraph, and type.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.type('Keyed ');
  const want = SPACING.replace('Openers of a paper', 'Keyed Openers of a paper');
  await expect.poll(() => exported(page), { timeout: 15_000 }).toBe(want);

  // ---- Select the word typed, with Shift and the arrows.
  await page.keyboard.press('ArrowLeft');
  for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowLeft');
  expect(await page.evaluate(() => getSelection()?.toString())).toBe('Keyed');

  // ---- Down, line by line, into the display formula: it opens on its LaTeX. Escape leaves it as
  // it was, with the keyboard back in the text.
  const field = page.getByRole('textbox', { name: 'LaTeX of formula' });
  for (let i = 0; i < 40 && !(await field.count()); i++) await page.keyboard.press('ArrowDown');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(/g = s_\{\\mathrm\{par\}\} \+ s_\{\\mathrm\{line\}\}/);
  await page.keyboard.press('Escape');
  await expect(field).toHaveCount(0);
  await expect(page.locator(GALLEY)).toBeFocused();
  expect(await exported(page)).toBe(want);

  // ---- The build of the typing lands and the page settles on it, with nothing moving.
  await expect(page.locator(ROOT)).not.toHaveAttribute('data-settled', build, { timeout: 120_000 });
  await atRest(page);
  expect(await page.evaluate(() => (window as unknown as { moved: string[] }).moved)).toEqual([]);

  // ---- And Tab leaves the text.
  await page.keyboard.press('Tab');
  expect(await inText(page), 'Tab from the text leaves it').toBe(false);
});
