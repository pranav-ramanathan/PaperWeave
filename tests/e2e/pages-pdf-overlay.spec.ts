// Pages, the PDF overlay (G1-F14): it answers "does the page match the PDF?". The PI and the
// PhD student of the G1 run opened it and could not read the PDF: it did not scroll (the dialog
// was `overflow:hidden`, 2,567 px of pages in 868), it always opened at the top, and its header
// did not say whether the page matched. Runs only where the web server was started with PAGES=1
// (README.md, "Test slots").
//
// - (a) It scrolls with the wheel and the keyboard; it stays a modal (focus starts on Close, Tab
//   stays inside, Esc gives focus back to the PDF button); axe finds nothing.
// - (b) It opens at the caret's place in the PDF: the caret on page 2, the overlay on page 2.
// - (c) Its header says "The page matches this PDF" where the page's status says it matches, and
//   the page's own words where it does not.
import { expect, type Locator, type Page, test } from '@playwright/test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lineMapNext } from '../../apps/workers/src/linemap';
import { writeZip } from '../../packages/server/src/archive';
import { blobStore } from '../../packages/server/src/blobs';
import { connect } from '../../packages/server/src/db';
import { audit, atRest, clickAfter, person, run, signIn } from './helpers';
import { importZip } from './start';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;
const ROOT = `${VIEW} .pg-root`;
const STATUS = `${VIEW} .pg-status`;
const MATCHES = 'Matches the PDF';

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;
const fileOf = (page: Page) => /\/files\/([0-9a-f-]{36})/.exec(page.url())![1]!;
type B = { id: string; status: string; stale: boolean };
const builds = async (page: Page) =>
  (await (await page.request.get(`/projects/${projectOf(page)}/builds`)).json()) as {
    latest: B | null;
    lastGood: B | null;
  };

/** Run the worker's line-map job until it has nothing left to map (as the worker would). */
async function mapBuilds() {
  const pool = connect(
    process.env.DATABASE_URL ?? 'postgres://paperweave:paperweave@localhost:5432/paperweave',
  );
  try {
    const store = blobStore({
      S3_ENDPOINT: process.env.S3_ENDPOINT ?? 'http://localhost:8333',
      S3_BUCKET: process.env.S3_BUCKET ?? 'paperweave',
      S3_ACCESS_KEY: process.env.S3_ACCESS_KEY ?? 'dev',
      S3_SECRET_KEY: process.env.S3_SECRET_KEY ?? 'dev',
    });
    while (await lineMapNext(pool, store));
  } finally {
    await pool.end();
  }
}

/** The paragraph that ends in the word the caret is put at. */
const MARKED = 8;
const WORDS =
  'the measured signal improves when the estimate of noise is robust and the proposed method ' +
  'holds for sparse networks in the general case where convergence remains linear and bounded';

/**
 * article-basic, which Pages draws as the PDF is (pages-status.spec.ts, c: but for its sentence of
 * TeX's ligatures, put in words), with paragraphs added to its Introduction until it is four pages
 * long. One of them ends in a word to put the caret at, and the PDF puts it on page 2.
 */
const FIXTURE = join(import.meta.dirname, '..', '..', 'fixtures', 'article-basic');
const CLEAN = readFileSync(join(FIXTURE, 'main.tex'), 'utf8')
  .replace('one machine -- no network hops --', 'one machine, with no network hops,')
  .replace("The ``slow path'' covers", 'The slow path covers');
const LONG = (() => {
  const more: string[] = [];
  for (let i = 1; i <= 20; i++)
    // Each paragraph says its own number, so that no two are alike.
    more.push(
      `Paragraph number ${i}: ${WORDS} ${WORDS}.${i === MARKED ? ' Zanzibar ends it.' : ''}`,
    );
  const text = CLEAN.replace(
    'and describe it in Section~\\ref{sec:method}.\n',
    `and describe it in Section~\\ref{sec:method}.\n\n${more.join('\n\n')}\n`,
  );
  return { text, line: text.split('\n').findIndex((l) => l.includes('Zanzibar')) + 1 };
})();

/** A person, signed in, with the paper imported and open in Pages, built and settled. */
async function open(browser: Parameters<typeof person>[0], who: string, text: string) {
  const { page, email } = await person(browser, who);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/sign-in');
  await signIn(page, email);
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `${who} ${run}.zip`);
  writeFileSync(
    zip,
    await writeZip([
      { path: 'main.tex', bytes: Buffer.from(text) },
      { path: 'refs.bib', bytes: readFileSync(join(FIXTURE, 'refs.bib')) },
    ]),
  );
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  let build = '';
  await expect
    .poll(
      async () => {
        const b = (await builds(page)).latest;
        if (b && b.status === 'succeeded' && !b.stale) build = b.id;
        return b?.status ?? 'waiting';
      },
      { message: 'the paper has built', timeout: 180_000, intervals: [500] },
    )
    .toBe('succeeded');
  await expect
    .poll(
      async () => {
        await mapBuilds();
        return (
          await page.request.get(`/projects/${projectOf(page)}/builds/${build}/lines`)
        ).status();
      },
      { message: 'the build has a line map', timeout: 60_000, intervals: [500] },
    )
    .toBe(200);
  await expect(page.locator(ROOT)).toHaveAttribute('data-settled', build, { timeout: 90_000 });
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false', { timeout: 30_000 });
  await expect(page.locator(STATUS)).not.toHaveText(/^$|Building…|Not built yet/, {
    timeout: 90_000,
  });
  await atRest(page);
  return { page, build };
}

/** The overlay, open, with its first page drawn. */
async function overlay(page: Page) {
  const button = page.getByRole('button', { name: 'PDF', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Compiled PDF' });
  await button.click();
  await expect(dialog).toBeVisible();
  const pane = dialog.getByRole('region', { name: 'Pages of the PDF' });
  await expect(dialog.locator('.pdf-page canvas').first()).toBeVisible({ timeout: 30_000 });
  return { button, dialog, pane };
}

const scrollTop = (pane: Locator) => pane.evaluate((el) => Math.round(el.scrollTop));

/**
 * Do something that scrolls the pages, and wait until the scrolling has come to rest (`scrollend`).
 * The browser scrolls for the keys and the wheel with an animation, and a key pressed while the
 * last one is still moving the pages can be taken up into it or dropped: on a busy machine the
 * pages then stood still for good (the PageDown, Space and ArrowDown in a row, and End after).
 * Reading the position part-way through it, as `before`, had the same flaw. A reader who presses a
 * key waits for nothing; the test does, for it asserts where the pages came to.
 */
async function scrolled(pane: Locator, act: () => Promise<void>, what: string) {
  const ended = `scrolled-${what}`;
  await pane.evaluate((el, name) => {
    const w = window as unknown as Record<string, boolean>;
    w[name] = false;
    el.addEventListener('scrollend', () => (w[name] = true), { once: true });
  }, ended);
  await act();
  await expect
    .poll(
      () => pane.evaluate((_, name) => (window as unknown as Record<string, boolean>)[name], ended),
      {
        message: `the pages came to rest after ${what}`,
      },
    )
    .toBe(true);
}

test('(a) the overlay scrolls with the wheel and the keyboard, and is still a modal', async ({
  browser,
}) => {
  test.setTimeout(360_000);
  const { page } = await open(browser, 'pages-overlay-scroll', LONG.text);
  const { button, dialog, pane } = await overlay(page);

  // Its pages are taller than the box, and the box scrolls them (not the dialog around it).
  const sizes = await pane.evaluate((el) => ({ all: el.scrollHeight, box: el.clientHeight }));
  expect(sizes.all).toBeGreaterThan(sizes.box + 200);
  expect(await dialog.evaluate((d) => d.scrollHeight <= d.clientHeight + 1)).toBe(true);

  // Focus starts on Close, also the second time the overlay is opened.
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused();

  // The wheel, with the pointer over the pages.
  const box = (await pane.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const start = await scrollTop(pane);
  await scrolled(pane, () => page.mouse.wheel(0, 500), 'the wheel');
  expect(await scrollTop(pane)).toBeGreaterThan(start + 100);

  // The keyboard: Tab to the pages, then PageDown, Space, the arrow, End and Home.
  await page.keyboard.press('Tab');
  await expect(pane).toBeFocused();
  let before = await scrollTop(pane);
  for (const key of ['PageDown', 'Space', 'ArrowDown']) {
    await scrolled(pane, () => page.keyboard.press(key), key);
    expect(await scrollTop(pane), key).toBeGreaterThan(before);
    before = await scrollTop(pane);
  }
  await scrolled(pane, () => page.keyboard.press('End'), 'End');
  expect(
    await pane.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop),
  ).toBeLessThan(2);
  await scrolled(pane, () => page.keyboard.press('Home'), 'Home');
  expect(await scrollTop(pane)).toBe(0);

  // Still a modal: Tab stays inside, and Esc gives focus back to the PDF button.
  for (let i = 0; i < 6; i++) {
    expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Tab');
  }
  await audit(page, 'pages PDF overlay, scrolled');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(button).toBeFocused();

  // Opened again, focus is on Close again, though the pages are shown at once.
  await button.click();
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused();
});

test('(b) the overlay opens at the caret’s place in the PDF', async ({ browser }) => {
  test.setTimeout(360_000);
  const { page, build } = await open(browser, 'pages-overlay-place', LONG.text);
  // Where the PDF puts the line the caret will be on: the second page.
  const at = await (
    await page.request.get(
      `/projects/${projectOf(page)}/builds/${build}/sync?file=${fileOf(page)}&line=${LONG.line}`,
    )
  ).json();
  expect(at.page).toBe(2);

  await clickAfter(page, GALLEY, 'Zanzibar ends it.');
  const { dialog, pane } = await overlay(page);
  // Page 2 is what is on the screen: its top is in the box, the caret's line within it.
  const mark = dialog.locator('.pdf-mark');
  await expect(mark).toBeVisible();
  await expect(mark).toHaveAttribute('data-page', '2');
  await expect(mark).toBeInViewport();
  const inBox = await pane.evaluate((el) => {
    const m = el.querySelector('.pdf-mark')!.getBoundingClientRect();
    const b = el.getBoundingClientRect();
    return m.top >= b.top && m.bottom <= b.bottom;
  });
  expect(inBox).toBe(true);
  expect(await scrollTop(pane)).toBeGreaterThan(0);
  await audit(page, 'pages PDF overlay, opened at the caret');

  // Where the PDF does not say, it opens at the top.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page.route(/\/sync\?/, (route) =>
    route.fulfill({ status: 404, json: { error: 'The PDF does not say where that line is.' } }),
  );
  await overlay(page);
  await expect(dialog.locator('.pdf-mark')).toHaveCount(0);
  expect(await scrollTop(pane)).toBe(0);
});

test('(c) the header says the page matches this PDF where the page matches', async ({
  browser,
}) => {
  test.setTimeout(360_000);
  const { page } = await open(browser, 'pages-overlay-words', CLEAN);
  // This paper is drawn as the PDF is: the page's status says it matches.
  await expect(page.locator(STATUS)).toHaveText(MATCHES);
  const { dialog } = await overlay(page);
  const status = dialog.getByRole('status');
  await expect(status).toHaveText('The page matches this PDF');
  // The overlay follows the builds: once the text is ahead of the PDF it says so.
  await page.route(/\/projects\/[^/]+\/builds$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const res = await route.fetch();
    const body = await res.json();
    if (body.lastGood) body.lastGood.stale = true;
    return route.fulfill({ response: res, json: body });
  });
  await expect(status).toHaveText('Your text is ahead of this PDF. Building…', { timeout: 30_000 });
});
