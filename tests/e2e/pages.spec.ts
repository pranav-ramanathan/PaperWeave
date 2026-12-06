// Pages, the view's core (P17): the file's text on sheets, broken into lines by the layout and moved
// onto pages by slices, edited through the bridge as the visual view is. Runs only where the web
// server was started with PAGES=1 (README.md, "Test slots").
//
// - Typing, deleting, Enter and undo on a three-page `article` paper write the same bytes as the
//   same edits made in the source view.
// - The lines are the layout's: each starts at its column's edge and a justified one ends at the
//   other; a paragraph split by a page break goes on at the head of the next sheet.
// - Key to painted character, typing mid-paper on a long paper (DESIGN 5).
import { expect, type Page, test } from '@playwright/test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readZip, writeZip } from '../../packages/server/src/archive';
import {
  atRest,
  clickAfter,
  languageChecks,
  person,
  run,
  showSource,
  signIn,
  typingSaved,
} from './helpers';
import { importZip, openOverview } from './start';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley`;
const SOURCE = '.editor .cm-content';

/**
 * The page is told that no build's line map is made yet (202), so it is never settled: it stays as
 * its own breaker and paginator set it, which is what this test measures. Settled, a page's lines
 * and pages are TeX's (G1-F1, pages-settle.spec.ts), and a build that lands part-way through the
 * test would move them under it.
 */
const unsettled = (page: Page) =>
  page.route('**/projects/*/builds/*/lines', (route) =>
    route.fulfill({ status: 202, json: { pending: true } }),
  );

/**
 * For the timing row: the page is told that no build has a line map, and none is to come (404,
 * as the server says it). It stays as its own breaker and paginator set it, as `unsettled` keeps
 * it, but asks once per build instead of again and again: with 202 the settler and the printed text
 * each asked again every 250 ms for a minute after every build (settle.ts, printedfeed.ts), and
 * the windows, which start after the first build, were full of those answers. In traces, every
 * frame in a window with no script and no rendering (45 to 149 ms, with under 2 ms of the main
 * thread's CPU) was a task delivering one of them: the rows timed the test's stand-in.
 */
const withoutLineMaps = (page: Page) =>
  page.route('**/projects/*/builds/*/lines', (route) =>
    route.fulfill({ status: 404, json: { error: 'This build has no line map.' } }),
  );

/** Prose that reads as prose, the same every run. */
function prose(seed: number, words: number) {
  const vocabulary = (
    'the a measured signal of each run improves when its window is held steady and every ' +
    'sample is weighed against the noise floor that the instrument reports so that a ' +
    'reader can follow how one change in the method moves the result through the table ' +
    'below while the second experiment repeats it with fresh data from another site'
  ).split(' ');
  let s = seed >>> 0;
  const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const out: string[] = [];
  for (let i = 0; i < words; i++) out.push(vocabulary[Math.floor(rnd() * vocabulary.length)]);
  out[0] = out[0][0].toUpperCase() + out[0].slice(1);
  return `${out.join(' ')}.`;
}

/** A one-file `article` paper of about `pages` pages, with marker words where tests edit. */
function article(pages: number) {
  const parts = ['\\documentclass[11pt]{article}', '\\begin{document}', ''];
  // Two more than the pages hold: what TeX prints nothing for takes no room on the page.
  const paras = Math.round(pages * 3.6) + 2;
  for (let i = 0; i < paras; i++) {
    if (i % 4 === 0) parts.push(`\\section{Part ${i / 4 + 1}}`, '');
    let text = prose(i + 1, 70 + (i % 5) * 9);
    if (i === 4) text = text.replace(/\.$/, ' Marmalade sits here.');
    if (i === 8) text = text.replace(/\.$/, ' and ends with Quince.');
    parts.push(text, '');
  }
  parts.push('\\end{document}', '');
  return parts.join('\n');
}

/**
 * The paper of the lines test. `article` at the class's own size (10 pt): the size of the class's
 * checked-in look, which draws the page until the paper's own look arrives (classlooks.ts), so the
 * sheets are the same before the first build and after it. (`article`'s [11pt] is drawn at 10 pt,
 * on two sheets, until then.) Its first paragraph is taller than a column, so a page break falls
 * inside it whatever the fonts measure; in `article` that was left to where the breaks fell.
 */
function linesPaper() {
  const parts = ['\\documentclass{article}', '\\begin{document}', ''];
  for (let i = 0; i < 10; i++) {
    if (i % 4 === 0) parts.push(`\\section{Part ${i / 4 + 1}}`, '');
    parts.push(i === 0 ? prose(101, 720) : prose(i + 1, 70 + (i % 5) * 9), '');
  }
  parts.push('\\end{document}', '');
  return parts.join('\n');
}

async function zipOf(name: string, main: string) {
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `${name} ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  return zip;
}

/** Import a paper and open its main.tex in the editor. */
async function openPaper(page: Page, zip: string) {
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
}

/** The main.tex of the paper on screen, as its ZIP gives it. */
async function downloaded(page: Page) {
  await openOverview(page);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: 'Download ZIP' }).click(),
  ]);
  const back = await readZip(readFileSync(await download.path()));
  return Buffer.from(back.entries.find((e) => e.path === 'main.tex')!.bytes);
}

/** Lets one undo step end before the next begins (the history groups what comes within 500 ms). */
const pause = (page: Page) => page.waitForTimeout(700);

test('typing, deleting, Enter and undo on the pages write what the source view writes', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const main = article(3);
  const { page, email } = await person(browser, 'pages-core');
  await page.goto('/sign-in');
  await signIn(page, email);

  // In Pages.
  await openPaper(page, await zipOf('Pages core', main));
  const galley = page.locator(GALLEY);
  await expect(galley).toHaveAttribute('role', 'textbox');
  await expect(galley).toHaveAttribute('contenteditable', 'true');
  await expect(page.locator(`${VIEW} .pg-sheet`)).toHaveCount(3);
  await clickAfter(page, GALLEY, 'Marmalade');
  await page.keyboard.type(' quickly');
  await pause(page);
  for (let i = 0; i < 2; i++) await page.keyboard.press('Backspace');
  await expect(galley).toContainText('Marmalade quick sits');
  await pause(page);
  await clickAfter(page, GALLEY, 'Quince.');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Fresh words.');
  await expect(galley.locator('p', { hasText: 'Fresh words.' })).toHaveCount(1);
  await pause(page);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(galley).not.toContainText('Fresh words.');
  await pause(page);
  await clickAfter(page, GALLEY, 'Quince.');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Kept words.');
  await expect(galley.locator('p', { hasText: 'Kept words.' })).toHaveCount(1);
  await typingSaved(page);
  const fromPages = await downloaded(page);

  // The same edits in the source view of a second copy.
  await openPaper(page, await zipOf('Source core', main));
  await showSource(page);
  await clickAfter(page, SOURCE, 'Marmalade');
  await page.keyboard.type(' quickly');
  await pause(page);
  for (let i = 0; i < 2; i++) await page.keyboard.press('Backspace');
  await pause(page);
  await clickAfter(page, SOURCE, 'Quince.');
  await page.keyboard.type('\n\nFresh words.');
  await pause(page);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.locator(SOURCE)).not.toContainText('Fresh words.');
  await pause(page);
  await clickAfter(page, SOURCE, 'Quince.');
  await page.keyboard.type('\n\nKept words.');
  await typingSaved(page);
  const fromSource = await downloaded(page);

  const expected = main
    .replace('Marmalade sits', 'Marmalade quick sits')
    .replace('Quince.', 'Quince.\n\nKept words.');
  expect(fromSource.toString()).toBe(expected);
  expect(fromPages.toString()).toBe(fromSource.toString());
  expect(fromPages.equals(fromSource)).toBe(true);
});

test('the lines are the layout’s, and a page break moves a paragraph’s lines to the next sheet', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const { page, email } = await person(browser, 'pages-lines');
  await unsettled(page);
  await page.goto('/sign-in');
  await signIn(page, email);
  await openPaper(page, await zipOf('Pages lines', linesPaper()));
  await expect(page.locator(`${VIEW} .pg-sheet`)).toHaveCount(3);
  // The paper's own look is made from its first build, and the view is drawn again in it when it
  // comes, as a new root: what is measured here is the view that stays. Measured in the first,
  // the redraw came part-way through, between the lines and the press beside one of them (the
  // hold above is of the line map, not of the look).
  const first = await page.locator(GALLEY).elementHandle();
  await expect(page.locator('.build').getByRole('status', { includeHidden: true })).toHaveText(
    'The PDF is up to date.',
    { timeout: 120_000 },
  );
  await expect
    .poll(() => first!.evaluate((el) => el.isConnected), {
      message: 'the view is drawn in the paper’s own look',
      timeout: 60_000,
    })
    .toBe(false);
  await expect(page.locator(`${VIEW} .pg-sheet`)).toHaveCount(3);
  // The body is set in the font service's Latin Modern, loaded in the page, not in whatever the
  // machine has installed: on a machine without Latin Modern the lines were Literata's.
  const body = await page.locator(`${VIEW} .pg-root`).evaluate((root) => ({
    family: getComputedStyle(root.querySelector('.pg-galley')!).fontFamily.split(',')[0]!.trim(),
    loaded: [...document.fonts]
      .filter((f) => f.family.replace(/["']/g, '') === 'PW Latin Modern' && f.status === 'loaded')
      .map((f) => `${f.style} ${f.weight}`),
  }));
  expect(body.family).toBe('"PW Latin Modern"');
  expect(body.loaded).toContain('normal 400');
  await expect(page.locator(`${VIEW}`)).toHaveAttribute('data-pending', 'false');

  // Every line's box, from the top left of the view's root (the first sheet's corner), so that
  // what is measured at one scroll can be compared with what is measured at another.
  const found = await page.evaluate((view) => {
    const root = document.querySelector<HTMLElement>(`${view} .pg-root`)!;
    const at = (r: DOMRect) => {
      const o = root.getBoundingClientRect();
      return {
        left: r.left - o.left,
        right: r.right - o.left,
        top: r.top - o.top,
        bottom: r.bottom - o.top,
      };
    };
    const sheets = [...root.querySelectorAll<HTMLElement>('.pg-sheet')].map((s) =>
      at(s.getBoundingClientRect()),
    );
    const lines: {
      left: number;
      right: number;
      top: number;
      /** The top of the line's row, where it is known exactly: a block's first, or the first
       * after a jump to another slice. */
      row: number | null;
      page: number;
      last: boolean;
      /** The start of the line's paragraph's text, to find it in the source. */
      para: string;
    }[] = [];
    for (const p of root.querySelectorAll('.pg-galley :is(p, h2, h3, h4)')) {
      // A block out of sight is not laid out (content-visibility): each is brought into view.
      p.scrollIntoView({ block: 'center' });
      const spans = [...p.querySelectorAll<HTMLElement>('[data-line]')];
      spans.forEach((span, i) => {
        // A line is one element here (no marks in this paper). Its text without the spaces it
        // ends in, which a line split between pages keeps in its element.
        const text = [...span.childNodes].filter((n): n is Text => n.nodeType === 3);
        const range = document.createRange();
        range.setStart(text[0], 0);
        const last = text[text.length - 1];
        range.setEnd(last, last.data.replace(/ +$/, '').length);
        const r = at(range.getBoundingClientRect());
        // A line that ends inside a word is drawn with a hyphen the style sheet adds (`.pg-hy`,
        // after the text, in no text node): the line as drawn ends where that hyphen does.
        const hy = span.querySelector('.pg-hy') ?? span.nextElementSibling?.closest('.pg-hy');
        if (hy?.classList.contains('pg-hy'))
          r.right = Math.max(r.right, at(hy.getBoundingClientRect()).right);
        const page = sheets.findIndex((s) => r.top >= s.top && r.bottom <= s.bottom);
        const before = span.previousElementSibling;
        const row =
          i === 0
            ? at(p.getBoundingClientRect()).top + parseFloat(getComputedStyle(p).paddingTop)
            : before?.classList.contains('pg-jump')
              ? at(before.getBoundingClientRect()).bottom
              : null;
        lines.push({
          left: r.left,
          right: r.right,
          top: r.top,
          row,
          page,
          last: i === spans.length - 1,
          para: (p.textContent ?? '').slice(0, 40),
        });
      });
    }
    return { lines, sheets };
  }, VIEW);

  expect(found.lines.length).toBeGreaterThan(60);
  // Every line on a sheet.
  expect(found.lines.filter((l) => l.page < 0)).toEqual([]);
  // The column's edges, as the most common left and right of the lines.
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  const left = median(found.lines.map((l) => l.left));
  const right = median(found.lines.filter((l) => !l.last).map((l) => l.right));
  const overfull: typeof found.lines = [];
  for (const l of found.lines) {
    // Indented or not, a line starts at the column's edge or one indent in.
    expect(l.left).toBeGreaterThanOrEqual(left - 0.5);
    expect(l.left).toBeLessThan(left + 40);
    // Justified: every line but a paragraph's last ends at the right edge.
    // A line may stick out of the column only where TeX's own build says the same line is
    // overfull (checked below, against the log); every other line is held to the edge.
    if (!l.last && l.right > right + 0.5) overfull.push(l);
    else if (!l.last) expect(Math.abs(l.right - right)).toBeLessThanOrEqual(0.5);
    else expect(l.right).toBeLessThanOrEqual(right + 0.5);
  }
  // Where a line sticks out, TeX's build of this same paper says the same: an `Overfull \hbox` in
  // that line's paragraph, and as many of them as lines of ours (the build is of the paper as
  // opened; nothing has been typed yet). The log says the source lines of the paragraph.
  const href = await page
    .locator('.build')
    .getByRole('link', { name: 'Logs', includeHidden: true })
    .getAttribute('href');
  const log = await (await page.request.get(href!)).text();
  const sourceLines = linesPaper().split('\n');
  const reported = new Map<number, number>();
  for (const m of log.matchAll(
    /Overfull \\hbox \(([\d.]+)pt too wide\) in paragraph at lines (\d+)--(\d+)/g,
  )) {
    if (+m[1] < 0.1) continue;
    for (let n = +m[2]; n <= +m[3]; n++)
      if (sourceLines[n - 1]?.trim()) reported.set(n, (reported.get(n) ?? 0) + 1);
  }
  const ours = new Map<number, number>();
  for (const l of overfull) {
    const n = sourceLines.findIndex((t) => t.startsWith(l.para)) + 1;
    expect(n, `a paragraph of the source starts ${l.para}`).toBeGreaterThan(0);
    ours.set(n, (ours.get(n) ?? 0) + 1);
  }
  console.log(
    `pages lines, overfull: ours ${JSON.stringify([...ours])}, TeX ${JSON.stringify([...reported])}`,
  );
  expect([...ours]).toEqual([...reported]);

  // Something on every sheet, and a full page's first row (a paragraph's or a heading's) at the
  // head of its column, the same place on every sheet. (The first sheet starts with the preamble,
  // which the view shows as a block of source.)
  for (const p of [0, 1, 2])
    expect(found.lines.filter((l) => l.page === p).length).toBeGreaterThan(10);
  const firstRow = [1, 2].map((p) => {
    const first = found.lines.filter((l) => l.page === p).reduce((a, l) => (l.top < a.top ? l : a));
    expect(first.row).not.toBeNull();
    return first.row! - found.sheets[p].top;
  });
  expect(Math.abs(firstRow[0] - firstRow[1])).toBeLessThanOrEqual(0.5);

  // A paragraph split by a page break: its box holds lines on two sheets, one after the other.
  const split = page.locator(`${GALLEY} .pg-x`).first();
  await expect(split).toBeAttached();
  const pagesOfSplit = await split.evaluate((el) => {
    el.scrollIntoView({ block: 'center' });
    const sheets = [...document.querySelectorAll('.pg-sheet')].map((s) =>
      s.getBoundingClientRect(),
    );
    return [
      ...new Set(
        [...el.querySelectorAll('[data-line]')].map((s) => {
          const r = s.getBoundingClientRect();
          return sheets.findIndex((sh) => r.top >= sh.top && r.bottom <= sh.bottom);
        }),
      ),
    ];
  });
  expect(pagesOfSplit.length).toBe(2);
  expect(pagesOfSplit[1]).toBe(pagesOfSplit[0] + 1);

  // A press in the left margin beside a line on page 2 puts the caret at that line's start: it is
  // placed from the layout (the galley's nearest text there is elsewhere), and typing goes there.
  const at = found.lines.findIndex((l) => l.page === 1 && l.left - left < 1 && !l.last);
  const line = found.lines[at];
  await page
    .locator(`${GALLEY} :is(p, h2, h3, h4) [data-line]`)
    .nth(at)
    .evaluate((span) => span.scrollIntoView({ block: 'center' }));
  const origin = (await page.locator(`${VIEW} .pg-root`).boundingBox())!;
  const lineY = origin.y + line.top + 8;
  await page.mouse.click(origin.x + found.sheets[1].left + 20, lineY);
  await page.keyboard.type('Zebra ');
  const zebra = await page.evaluate((galley) => {
    const walker = document.createTreeWalker(document.querySelector(galley)!, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const i = n.textContent!.indexOf('Zebra');
      if (i < 0) continue;
      const r = document.createRange();
      r.setStart(n, i);
      r.setEnd(n, i + 5);
      return { top: r.getBoundingClientRect().top, left: r.getBoundingClientRect().left };
    }
    return null;
  }, GALLEY);
  expect(zebra).not.toBeNull();
  const now = (await page.locator(`${VIEW} .pg-root`).boundingBox())!;
  expect(Math.abs(zebra!.top - (now.y + line.top))).toBeLessThanOrEqual(4);
  expect(Math.abs(zebra!.left - (now.x + left))).toBeLessThanOrEqual(1);
});

// The paper's own look comes after its first build, and the view is drawn again in it. The page
// stays where the person had it, though the caret is elsewhere: what was on screen is where it was,
// and a press beside a line then puts the caret on that line. The look is held back ("still being
// made") until the build is done and the second sheet is on screen; the caret is on the first,
// where an untouched view has it. Before, the pane was scrolled to the caret (or as far back as the
// new view's height allowed while it was made), and the press went to the first sheet.
test('the paper’s own look arriving leaves the page where it was on screen', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const { page, email } = await person(browser, 'pages-look-scroll');
  await unsettled(page);
  let held = true;
  await page.route(/\/projects\/[0-9a-f-]+\/builds\/[0-9a-f-]+\/look$/, (route) =>
    held ? route.fulfill({ status: 202, json: {} }) : route.fallback(),
  );
  await page.goto('/sign-in');
  await signIn(page, email);
  await openPaper(page, await zipOf('Pages look scroll', linesPaper()));
  await expect(page.locator(`${VIEW} .pg-sheet`)).toHaveCount(3);
  await expect(page.locator('.build').getByRole('status', { includeHidden: true })).toHaveText(
    'The PDF is up to date.',
    { timeout: 120_000 },
  );
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');

  // A line in the middle of the second sheet, in the middle of the screen.
  const LINES = `${GALLEY} p [data-line]`;
  const at = await page.locator(VIEW).evaluate((view, lines) => {
    // A block out of sight is not laid out (content-visibility): the sheet is brought into view.
    view.querySelectorAll('.pg-sheet')[1]!.scrollIntoView({ block: 'center' });
    const sheet = view.querySelectorAll('.pg-sheet')[1]!.getBoundingClientRect();
    const spans = [...document.querySelectorAll(lines)];
    const i = spans.findIndex((s) => s.getBoundingClientRect().top > sheet.top + sheet.height / 2);
    spans[i]!.scrollIntoView({ block: 'center' });
    return i;
  }, LINES);
  const line = page.locator(LINES).nth(at);
  const text = await line.textContent();
  const before = (await line.boundingBox())!;
  const galley = await page.locator(GALLEY).elementHandle();

  held = false;
  await expect
    .poll(() => galley!.evaluate((el) => el.isConnected), {
      message: 'the view is drawn in the paper’s own look',
      timeout: 60_000,
    })
    .toBe(false);
  // The same line (the class's look and this paper's are the same page), where it was.
  await expect(line).toHaveText(text!);
  const after = (await line.boundingBox())!;
  expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1);

  // A press in the left margin beside it, and typing: the words go at the start of that line.
  const sheet = (await page.locator(`${VIEW} .pg-sheet`).nth(1).boundingBox())!;
  await page.mouse.click(sheet.x + 20, after.y + after.height / 2);
  await page.keyboard.type('Yak ');
  await expect(line).toHaveText(/^Yak /);
});

/**
 * The view drawn in the paper's own look and at rest, and that drawing painted: where a timed
 * window starts. The look comes with the paper's first build, which the editor asks for once the
 * paper has been still for a moment; where that moment fell before the first key (a slower
 * runner), the look landed inside the window, and its redraw (PagesView.ts: a new view made in one
 * task, the scroll put back) was a long task of 52 to 93 ms, timed as a key's.
 *
 * At rest (helpers.ts `atRest`): no build is running and the text is not ahead of the PDF, so no
 * build lands in the window (one is asked for only after a still moment, and the keys come every
 * 70 ms), and nothing is left to lay out. No build has a line map (`withoutLineMaps`), so there is
 * none to settle on: `held`. A later build's look is read again, but draws the view again only if the
 * paper's setup changed (`setupOf`, PagesView.ts), which typing prose does not: `sameView` checks.
 */
async function inItsLook(page: Page, checks: ReturnType<typeof languageChecks>) {
  // At most a minute of asking for the look (PagesView.ts), after a build of a second or two.
  await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 90_000 });
  await atRest(page, { held: true });
  // The checker shares the machine: no check of this paper is running in the window (helpers.ts).
  await checks.answered();
  // Two frames: the first is painted once the second begins.
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  // The view the window starts in, to see that no new look drew it again under the keys.
  const root = (await page.locator(`${VIEW} .pg-root`).elementHandle())!;
  return { sameView: () => root.evaluate((r) => r.isConnected) };
}

/**
 * Event Timing: each keydown's duration from the press to the next paint (16 ms and more). And
 * what each frame over 50 ms ran (Long Animation Frames), printed with the row: a long task in the
 * window says what it was, whether a key's handler (and which key's, counted from 0) or something
 * that came in beside the keys.
 */
async function observeKeys(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as {
      __keys: number[];
      __long: number[];
      __frames: string[];
      __at: number[];
    };
    w.__keys = [];
    w.__long = [];
    w.__frames = [];
    // When each key of the window was pressed, to name the key of a long frame.
    w.__at = [];
    document.addEventListener('keydown', (e) => w.__at.push(e.timeStamp), true);
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) if (e.name === 'keydown') w.__keys.push(e.duration);
    }).observe({ type: 'event', durationThreshold: 16 } as PerformanceObserverInit);
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) w.__long.push(e.duration);
    }).observe({ type: 'longtask' });
    type Script = { invoker: string; sourceFunctionName: string; duration: number };
    type Frame = PerformanceEntry & {
      scripts: Script[];
      renderStart: number;
      blockingDuration: number;
    };
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as Frame[]) {
        if (e.duration <= 50) continue;
        const ran = e.scripts.map(
          (s) => `${s.invoker} ${s.sourceFunctionName || '?'} ${Math.round(s.duration)}`,
        );
        // Rendering (style, layout, paint) is the end of the frame from renderStart; 0: none.
        const render = e.renderStart ? e.startTime + e.duration - e.renderStart : 0;
        // Which key's frame it is: the last key pressed before the frame ended, if it was pressed
        // in the frame (or just before it: the press comes before the frame's first task).
        const k = w.__at.findLastIndex((t) => t <= e.startTime + e.duration);
        const key = k >= 0 && w.__at[k] >= e.startTime - 20 ? `key ${k}` : `after key ${k}`;
        w.__frames.push(
          `${Math.round(e.duration)} ms, ${key} (render ${Math.round(render)}, blocking ` +
            `${Math.round(e.blockingDuration)}): ${ran.join(', ') || 'no script'}`,
        );
      }
    }).observe({ type: 'long-animation-frame' });
  });
}

// Tagged @timing: it runs in the `timing` project, alone, after the others (playwright.config.ts).
test(
  'key to painted character, typing mid-paper: within the budget',
  { tag: '@timing' },
  async ({ browser }) => {
    test.setTimeout(240_000);
    const { page, email } = await person(browser, 'pages-keys');
    const checks = languageChecks(page);
    await withoutLineMaps(page);
    await page.goto('/sign-in');
    await signIn(page, email);
    // In the paper's own look, with Latin Modern, 36 pages' worth of text set on 27 sheets, too few
    // for the wait below; 38 set on 29 (about 33 with the wider stand-in face of a runner without
    // the TeX fonts, under the 34 below).
    await openPaper(page, await zipOf('Pages keys', article(38)));
    await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 90_000 });
    // About 30 pages (DESIGN 5's paper is 30).
    await expect(page.locator(`${VIEW} .pg-sheet`).nth(27)).toBeAttached({ timeout: 30_000 });
    const sheets = await page.locator(`${VIEW} .pg-sheet`).count();
    expect(sheets).toBeLessThanOrEqual(34);
    // Mid-paper: a paragraph half way down.
    const para = page.locator(`${GALLEY} p`).nth(65);
    await para.scrollIntoViewIfNeeded();
    await para.locator('[data-line]').first().click();
    const drawn = await inItsLook(page, checks);
    await observeKeys(page);
    const n = 200;
    const text = 'measured signal improves ';
    for (let i = 0; i < n; i++) {
      const k = text[i % text.length];
      await page.keyboard.press(k === ' ' ? 'Space' : k);
      await page.waitForTimeout(70);
    }
    await page.waitForTimeout(200);
    const got = await page.evaluate(() => {
      const w = window as unknown as {
        __keys: number[];
        __long: number[];
        __frames: string[];
        __at: number[];
      };
      return { keys: w.__keys, long: w.__long, frames: w.__frames };
    });
    // A key that is not reported took under 16 ms; it is counted as 16.
    const times = [...got.keys, ...Array(Math.max(0, n - got.keys.length)).fill(16)].sort(
      (a, b) => a - b,
    );
    const at = (p: number) => times[Math.min(n - 1, Math.ceil(p * n) - 1)];
    const r = {
      keys: n,
      medianMs: at(0.5),
      p95Ms: at(0.95),
      maxMs: times[n - 1],
      over16: got.keys.filter((d) => d > 16).length,
      longTasks: got.long.length,
      longTaskMaxMs: Math.max(0, ...got.long),
      frames: got.frames,
    };
    console.log(`pages, key to painted character (${sheets} pages): ${JSON.stringify(r)}`);
    await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
    expect(await drawn.sameView(), 'the view was not drawn again in the window').toBe(true);
    // DESIGN 5: the CI ceiling of the row (the target is one frame, 16 ms).
    expect(r.p95Ms).toBeLessThanOrEqual(50);
    expect(r.longTaskMaxMs).toBeLessThanOrEqual(50);
  },
);
