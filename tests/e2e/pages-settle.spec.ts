// Pages, settling (P21, DESIGN 4.5): typed in at once, corrected by the build. Runs only where the
// web server was started with PAGES=1 (README.md, "Test slots").
//
// - Type, wait for the build: every paragraph the build saw is pinned, and its lines are the PDF's
//   lines, word for word (read from the build's own PDF with pdf.js).
// - The caret's place on the screen moves by under 1 px when the page settles.
// - A paragraph typed in while the build ran is not pinned, until the build after.
// - Changed lines are drawn in over 120 ms; with reduced motion nothing animates.
// - The number DESIGN 5's "settle" row is about: from the line map being there to the status
//   saying "Matches the PDF".
//
// The page is told a build's line map is not made yet (202) until the spec lets the answer
// through, so that the spec says exactly when the map arrives and can look at the page just
// before. The map is made by the worker (its line-map job); the spec also runs the job itself,
// as the worker does, so that it does not wait on a worker that is busy or started without it.
import { expect, type Page, test } from '@playwright/test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lineMapNext, pdfText } from '../../apps/workers/src/linemap';
import { blockHash, canon, type LineMap, type MapLine } from '../../packages/latex/src/linemap.ts';
import { readZip, writeZip } from '../../packages/server/src/archive';
import { blobStore } from '../../packages/server/src/blobs';
import { connect } from '../../packages/server/src/db';
import {
  atRest,
  clickAfter,
  ORIGIN,
  PAGES_SAID,
  PAGES_STATUS,
  person,
  pointAfter,
  run,
  savedBytes,
  signIn,
  typingSaved,
} from './helpers';
import { importZip } from './start';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley`;
const ROOT = `${VIEW} .pg-root`;
const STATUS = PAGES_STATUS;

const VOCABULARY = (
  'the a measured signal of each run improves when its window is held steady and every ' +
  'sample is weighed against the noise floor that the instrument reports so that a ' +
  'reader can follow how one change in the method moves the result through the table ' +
  'below while the second experiment repeats it with fresh data from another site'
).split(' ');

/** Prose that reads as prose, the same every run. */
function prose(seed: number, words: number) {
  let s = seed >>> 0;
  const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const out: string[] = [];
  for (let i = 0; i < words; i++) out.push(VOCABULARY[Math.floor(rnd() * VOCABULARY.length)]);
  out[0] = out[0][0].toUpperCase() + out[0].slice(1);
  return `${out.join(' ')}.`;
}

/**
 * A one-file `article` paper of about three pages: paragraph 3 ends "Quince.", 8 "Plum." Its
 * seeds are chosen so that first fit, in the paper's own face (Latin Modern, at 11pt), gives the
 * paragraphs above "Plum." four lines more than TeX's ends do (TeX's own build, counted from its
 * PDF): settling moves the lines above the caret. With the seeds before (from 11), the two gave
 * the same number of lines in each of those paragraphs, and only a page drawn in a stand-in face
 * moved them.
 */
function article() {
  const parts = ['\\documentclass[11pt]{article}', '\\begin{document}', ''];
  for (let i = 0; i < 11; i++) {
    if (i % 4 === 0) parts.push(`\\section{Part ${i / 4 + 1}}`, '');
    let text = prose(i + 14, 75 + (i % 5) * 9);
    if (i === 3) text = text.replace(/\.$/, ' and ends with Quince.');
    if (i === 8) text = text.replace(/\.$/, ' and ends with Plum.');
    parts.push(text, '');
  }
  parts.push('\\end{document}', '');
  return parts.join('\n');
}

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;
type B = { id: string; status: string; revisionId: string | null; stale: boolean };
type Builds = { latest: B | null; lastGood: B | null };
const builds = async (page: Page) =>
  (await (await page.request.get(`/projects/${projectOf(page)}/builds`)).json()) as Builds;

/** Run the worker's line-map job until it has nothing left to map. */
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

/** The build after `after` (or the first), once it has succeeded. */
async function nextBuild(page: Page, after: string | null) {
  let id = '';
  await expect
    .poll(
      async () => {
        const b = await builds(page);
        if (!b.latest || b.latest.id === after) return 'waiting for a build';
        if (b.latest.status !== 'succeeded') return b.latest.status;
        id = b.latest.id;
        return 'succeeded';
      },
      { timeout: 150_000, intervals: [500] },
    )
    .toBe('succeeded');
  return id;
}

/** Whether the page may hear that a build's line map is made, by page. */
const gates = new WeakMap<Page, { open: boolean }>();
async function gateLines(page: Page) {
  const gate = { open: false };
  gates.set(page, gate);
  await page.route('**/projects/*/builds/*/lines', (route) =>
    gate.open ? route.fallback() : route.fulfill({ status: 202, json: { pending: true } }),
  );
}

/**
 * Map a build, then wait for the page to settle on it. Returns the map and how long the page took
 * from the map being there to the status saying so (the "settle" row of DESIGN 5).
 */
async function settleOn(page: Page, build: string, status?: string) {
  const url = `/projects/${projectOf(page)}/builds/${build}/lines`;
  await expect
    .poll(
      async () => {
        await mapBuilds();
        return (await page.request.get(url)).status();
      },
      { message: 'the build has a line map', timeout: 60_000, intervals: [500] },
    )
    .toBe(200);
  const res = await page.request.get(url);
  gates.get(page)!.open = true;
  const t0 = Date.now();
  await expect(page.locator(ROOT)).toHaveAttribute('data-settled', build, { timeout: 10_000 });
  if (status) await expect(page.locator(STATUS)).toHaveText(status, { timeout: 10_000 });
  const ms = Date.now() - t0;
  gates.get(page)!.open = false;
  // The lines are drawn, the pages below too, and no animation is still running.
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => a.playState !== 'running'),
  );
  return { map: (await res.json()) as LineMap, ms };
}

/** The PDF's lines, in reading order, each as its text in the line map's spelling. */
async function pdfLines(page: Page, build: string) {
  const bytes = await (
    await page.request.get(`/projects/${projectOf(page)}/builds/${build}/pdf`)
  ).body();
  const pages = await pdfText(new Uint8Array(bytes));
  const out: string[] = [];
  for (const p of pages) {
    const rows = new Map<number, { x: number; s: string }[]>();
    for (const it of p.items) {
      if (!it.str.trim()) continue;
      const y = Math.round(it.transform[5]);
      const row = rows.get(y) ?? [];
      row.push({ x: it.transform[4], s: it.str });
      rows.set(y, row);
    }
    for (const y of [...rows.keys()].sort((a, b) => b - a)) {
      const line = canon(
        rows
          .get(y)!
          .sort((a, b) => a.x - b.x)
          .map((r) => r.s)
          .join(''),
      );
      // The page number at the foot is not a line of the text: a paragraph runs on past it.
      if (!/^\d+$/.test(line)) out.push(line);
    }
  }
  return out;
}

type Para = { marker: string; pinned: boolean; lines: { text: string; hyphen: boolean }[] };

/** Every paragraph of the page: whether it is pinned, and its lines as drawn. */
const paragraphs = (page: Page) =>
  page.evaluate((galley) => {
    return [...document.querySelectorAll(`${galley} p`)].map((p) => ({
      marker: p.textContent!.slice(-12),
      pinned: p.hasAttribute('data-pinned'),
      lines: [...p.querySelectorAll<HTMLElement>('[data-line]')].map((s) => {
        // A line that ends inside a word is followed by its hyphen (drawn, not in the text).
        let next = s.nextSibling;
        while (next && next.nodeType === 3 && !next.textContent!.trim()) next = next.nextSibling;
        return {
          text: s.textContent!,
          hyphen: !!(next as Element | null)?.classList?.contains('pg-hy'),
        };
      }),
    }));
  }, GALLEY);

/**
 * Each pinned paragraph's lines are lines of the PDF, one for one and in order: the page breaks
 * where the PDF breaks. Returns how many lines were compared.
 */
function lineForLine(paras: Para[], pdf: string[]) {
  let at = 0;
  let compared = 0;
  for (const p of paras.filter((x) => x.pinned)) {
    const want = p.lines.map((l) => canon(l.text) + (l.hyphen ? '-' : ''));
    const first = pdf.indexOf(want[0], at);
    expect(
      first,
      `the first line of the paragraph ending "${p.marker}" is a line of the PDF`,
    ).toBeGreaterThanOrEqual(0);
    expect(pdf.slice(first, first + want.length), `the paragraph ending "${p.marker}"`).toEqual(
      want,
    );
    at = first + want.length;
    compared += want.length;
  }
  return compared;
}

/** Where the caret is drawn, in the window and from the view's root. */
const caretAt = (page: Page) =>
  page.evaluate((root) => {
    const sel = document.getSelection()!;
    const range = sel.getRangeAt(0).cloneRange();
    range.collapse(false);
    const r = range.getClientRects()[0] ?? range.getBoundingClientRect();
    const o = document.querySelector(root)!.getBoundingClientRect();
    return { x: r.left, y: r.top, rootY: r.top - o.top };
  }, ROOT);

/** Count the settle animations that start, from now on. */
const countAnimations = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __settled: number };
    w.__settled = 0;
    document.addEventListener('animationstart', (e) => {
      if (e.animationName === 'pw-settle') w.__settled++;
    });
  });
const animations = (page: Page) =>
  page.evaluate(() => (window as unknown as { __settled: number }).__settled);

async function openPaper(page: Page, name: string, source = article(), marker = 'Plum.') {
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `${name} ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(source) }]));
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  await expect(page.locator(GALLEY)).toContainText(marker, { timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready.then(() => null));
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
}

// The settle times of all this file's tests, summed up once after the last: one worker, in order.
test.describe.configure({ mode: 'default' });
const settleMs: number[] = [];
test.afterAll(() => {
  if (!settleMs.length) return;
  const s = [...settleMs].sort((a, b) => a - b);
  console.log(
    `pages settle, map there to "Matches the PDF" or settled: ${JSON.stringify({ n: s.length, medianMs: s[Math.floor(s.length / 2)], maxMs: s.at(-1) })}`,
  );
});

test('type, build, settle: pinned lines are the PDF lines; the caret stays; a paragraph typed during the build is not pinned', async ({
  browser,
}) => {
  test.setTimeout(480_000);
  const { page, email } = await person(browser, 'pages-settle');
  await gateLines(page);
  // First fit, which is not TeX, so that settling moves lines (TeX's breaker is the default,
  // policy.ts): chosen in this browser as the switch keeps it, before the page reads it.
  await page.addInitScript(() => localStorage.setItem('pw:pages:breaker', 'first-fit'));
  await page.goto('/sign-in');
  await signIn(page, email);
  await openPaper(page, 'Settle');
  await expect(page.locator(ROOT)).toHaveAttribute('data-breaker', 'first-fit');

  // Automatic builds are held at the door once the first is made, so that the spec says when one
  // is made.
  let hold = false;
  await page.route('**/projects/*/builds', (route) =>
    hold && route.request().method() === 'POST' ? route.abort() : route.fallback(),
  );
  const b0 = await nextBuild(page, null);
  hold = true;
  // The paper's own look is made from that build, and the view is drawn again in it when it comes
  // (PagesView: taken down and made anew, the caret put back where it was). Its page is not the
  // class's look's to the pixel: the caret's line moved 17.7 px with it. Arriving after the caret
  // was read below, that was taken for the settle moving the caret; arriving after the settle, it
  // left a new view that was not settled at all (its map held back again by the spec). So the
  // caret is read, and the page settled, in the view as it stays: drawn in the look it keeps.
  await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 90_000 });

  // The build has read the text; its line map is on its way. The "Plum." paragraph is typed in
  // meanwhile, and the caret left there a second, so that it is not held back for being typed in.
  await clickAfter(page, GALLEY, 'Plum.');
  await page.keyboard.type(' Pear too.');
  await page.waitForTimeout(1200);
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
  const before = await caretAt(page);

  // The map arrives: every paragraph the build saw as it is now is pinned, on the PDF's lines;
  // first fit is not TeX, so lines above the caret change, and the eye is kept where it was.
  await countAnimations(page);
  const s0 = await settleOn(page, b0, 'Your text is ahead of the PDF.');
  settleMs.push(s0.ms);
  const after = await caretAt(page);
  const exact0 = s0.map.blocks.filter((b) => b.confidence === 'exact').length;
  let paras = await paragraphs(page);
  const compared0 = lineForLine(paras, await pdfLines(page, b0));
  const moved0 = await animations(page);
  console.log(
    `pages settle, first build: ${JSON.stringify({ exact: exact0, blocks: s0.map.blocks.length, pinned: paras.filter((p) => p.pinned).length, linesCompared: compared0, linesAnimated: moved0, caretMovedPx: { x: after.x - before.x, y: after.y - before.y }, caretMovedInPage: after.rootY - before.rootY, ms: s0.ms })}`,
  );
  expect(exact0).toBeGreaterThan(8);
  // The caret is where it was on the screen, to the pixel, though the lines above it moved it on
  // the page (the fixture's paragraphs above it come out with fewer lines on TeX's ends).
  expect(Math.abs(after.rootY - before.rootY)).toBeGreaterThan(1);
  expect(Math.abs(after.x - before.x)).toBeLessThan(1);
  expect(Math.abs(after.y - before.y)).toBeLessThan(1);
  // The paragraph typed in during the build is the one the page did not pin.
  expect(paras.find((p) => p.marker.endsWith('too.'))!.pinned).toBe(false);
  expect(paras.filter((p) => p.pinned)).toHaveLength(exact0 - 1);
  // The settle changed lines, and they were drawn in.
  expect(moved0).toBeGreaterThan(0);

  // Typed into a pinned paragraph: it is live again, and the page is ahead of the PDF.
  await clickAfter(page, GALLEY, 'Quince.');
  await page.keyboard.type(' Fig and lime.');
  await expect(page.locator(STATUS)).toHaveText('Your text is ahead of the PDF.');
  paras = await paragraphs(page);
  expect(paras.find((p) => p.marker.endsWith('lime.'))!.pinned).toBe(false);

  // The next build reads both: now everything is pinned, and the page matches the PDF.
  hold = false;
  const posted = await page.request.post(`/projects/${projectOf(page)}/builds`, {
    headers: { origin: ORIGIN },
  });
  expect(posted.ok()).toBe(true);
  const b1 = await nextBuild(page, b0);
  await page.waitForTimeout(1200);
  const s1 = await settleOn(page, b1, 'Matches the PDF');
  settleMs.push(s1.ms);
  paras = await paragraphs(page);
  expect(paras.find((p) => p.marker.endsWith('too.'))!.pinned).toBe(true);
  expect(paras.find((p) => p.marker.endsWith('lime.'))!.pinned).toBe(true);
  expect(paras.filter((p) => p.pinned)).toHaveLength(
    s1.map.blocks.filter((b) => b.confidence === 'exact').length,
  );
  const compared1 = lineForLine(paras, await pdfLines(page, b1));
  console.log(
    `pages settle, next build: ${JSON.stringify({ pinned: paras.filter((p) => p.pinned).length, linesCompared: compared1, ms: s1.ms })}`,
  );
});

test('undo restores proved line positions while the next line map is pending', async ({
  browser,
}) => {
  test.setTimeout(480_000);
  const { page, email } = await person(browser, 'pages-undo-positions');
  await gateLines(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/sign-in');
  await signIn(page, email);
  const source = article();
  await openPaper(page, 'Undo positions', source);
  const original = await nextBuild(page, null);
  await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 90_000 });
  await settleOn(page, original);
  await atRest(page);

  const paragraph = page.locator(`${GALLEY} p`).filter({ hasText: 'Quince.' });
  const positions = () =>
    paragraph.evaluate((block) => {
      const top = block.closest('.pg-galley')!.getBoundingClientRect().top;
      return [...block.querySelectorAll('[data-line]')].map(
        (line) => line.getBoundingClientRect().top - top,
      );
    });
  await expect(paragraph).toHaveAttribute('data-pinned', '');
  const originalPositions = await positions();
  expect(originalPositions.length).toBeGreaterThan(1);

  await clickAfter(page, GALLEY, 'Quince.');
  const added = ' A second measurement shows the same pattern across several separate samples.';
  await page.keyboard.insertText(added);
  await expect(paragraph).toContainText('separate samples.');
  await typingSaved(page);
  const edited = await nextBuild(page, original);
  await settleOn(page, edited);
  await atRest(page);
  await expect(paragraph).toHaveAttribute('data-pinned', '');
  const editedPositions = await positions();
  expect(editedPositions).not.toEqual(originalPositions);

  await page.keyboard.press('ControlOrMeta+z');
  await expect(paragraph).not.toContainText('separate samples.');
  await expect(paragraph).toHaveAttribute('data-pinned', '');
  expect(await positions()).toEqual(originalPositions);
  await expect(page.locator(ROOT)).toHaveAttribute('data-settled', edited);
  await savedBytes(
    page,
    source,
    async () => {
      const res = await page.request.get(`/projects/${projectOf(page)}/export`);
      expect(res.status()).toBe(200);
      const { entries } = await readZip(new Uint8Array(await res.body()));
      return Buffer.from(entries.find((entry) => entry.path === 'main.tex')!.bytes).toString();
    },
    { within: 15_000, message: 'undo restores the original source' },
  );

  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(paragraph).toContainText('separate samples.');
  await expect(paragraph).toHaveAttribute('data-pinned', '');
  expect(await positions()).toEqual(editedPositions);

  await page.keyboard.press('ControlOrMeta+z');
  await expect(paragraph).not.toContainText('separate samples.');
  const later = page.locator(`${GALLEY} p`).filter({ hasText: 'Plum.' });
  await later.scrollIntoViewIfNeeded();
  await clickAfter(page, GALLEY, 'Plum.');
  await page.keyboard.insertText(' The follow-up is in another paragraph.');
  await expect(later).toContainText('The follow-up is in another paragraph.');
  await expect(later).not.toHaveAttribute('data-pinned', '');
  await paragraph.scrollIntoViewIfNeeded();
  await expect(paragraph).toHaveAttribute('data-pinned', '');
  expect(await positions()).toEqual(originalPositions);
  await expect(page.locator(ROOT)).toHaveAttribute('data-settled', edited);
});

test('undo keeps an unchanged verbatim crop below restored text while the new map is held', async ({
  browser,
}) => {
  test.setTimeout(480_000);
  const { page, email } = await person(browser, 'pages-undo-crop');
  await gateLines(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/sign-in');
  await signIn(page, email);

  const lead = 'This opening remains.';
  const padding = ` ${prose(14, 75)} End of padding.`;
  const crop = '\\begin{verbatim}\nfirst example\nsecond example\n\\end{verbatim}';
  const source = article()
    .replace(prose(14, 75), lead + padding)
    .replace('Quince.\n\n', `Quince.\n\n${crop}\n\n`);
  await openPaper(page, 'Undo next to a crop', source);
  const initial = await nextBuild(page, null);
  await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 90_000 });
  await settleOn(page, initial);
  await atRest(page);

  const picture = page.locator(`${GALLEY} .pg-hard-wrap[data-crop="verbatim"] canvas`);
  const paragraph = page.locator(`${GALLEY} p`).filter({ hasText: 'Quince.' });
  const boxes = () =>
    paragraph.evaluate((p) => {
      const galley = p.closest('.pg-galley')!;
      const top = galley.getBoundingClientRect().top;
      const wrap = galley.querySelector('.pg-hard-wrap[data-crop="verbatim"]')!;
      const canvas = wrap.querySelector('canvas')!.getBoundingClientRect();
      const last = [...p.querySelectorAll('[data-line]')].at(-1)!;
      const ink = document.createRange();
      ink.selectNodeContents(last);
      const line = ink.getBoundingClientRect();
      return {
        wrapTop: wrap.getBoundingClientRect().top - top,
        cropTop: canvas.top - top,
        lineTop: line.top - top,
        lineBottom: line.bottom - top,
      };
    });
  await expect(picture).toBeVisible();
  await expect(paragraph).toHaveAttribute('data-pinned', '');
  const before = await boxes();
  expect(before.wrapTop).toBeGreaterThanOrEqual(before.lineBottom);
  expect(before.cropTop).toBeGreaterThanOrEqual(before.lineBottom);

  await clickAfter(page, GALLEY, lead);
  const end = await pointAfter(page, GALLEY, 'End of padding.');
  await page.keyboard.down('Shift');
  try {
    await page.mouse.click(end.x, end.y);
  } finally {
    await page.keyboard.up('Shift');
  }
  await page.keyboard.press('Backspace');
  await expect(page.locator(GALLEY)).not.toContainText('End of padding.');
  await typingSaved(page);
  const shortened = await nextBuild(page, initial);
  await settleOn(page, shortened);
  await atRest(page);
  expect((await boxes()).cropTop).toBeLessThan(before.lineTop);

  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.locator(GALLEY)).toContainText('End of padding.');
  await expect(paragraph).toHaveAttribute('data-pinned', '');
  await expect(page.locator(ROOT)).toHaveAttribute('data-settled', shortened);
  const restored = await boxes();
  expect(restored.lineTop).toBeCloseTo(before.lineTop, 1);
  expect(restored.cropTop).toBeCloseTo(before.cropTop, 1);
  expect(restored.wrapTop).toBeGreaterThanOrEqual(restored.lineBottom);
  expect(restored.cropTop).toBeGreaterThanOrEqual(restored.lineBottom);
  await savedBytes(
    page,
    source,
    async () => {
      const res = await page.request.get(`/projects/${projectOf(page)}/export`);
      expect(res.status()).toBe(200);
      const { entries } = await readZip(new Uint8Array(await res.body()));
      return Buffer.from(entries.find((entry) => entry.path === 'main.tex')!.bytes).toString();
    },
    { within: 15_000, message: 'undo restores the source before the crop is rebuilt' },
  );
});

test('reduced motion: settling changes the lines and animates nothing', async ({ browser }) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-settle-still');
  await gateLines(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // First fit, so that settling changes lines (see the test above).
  await page.addInitScript(() => localStorage.setItem('pw:pages:breaker', 'first-fit'));
  await page.goto('/sign-in');
  await signIn(page, email);
  await openPaper(page, 'Settle still');
  const b0 = await nextBuild(page, null);
  await countAnimations(page);
  const s0 = await settleOn(page, b0, 'Matches the PDF');
  settleMs.push(s0.ms);
  // Lines did change (first fit is not TeX), and were marked: but nothing ran.
  expect(await page.locator(`${GALLEY} .pg-settled`).count()).toBeGreaterThan(0);
  expect(await animations(page)).toBe(0);
  lineForLine(await paragraphs(page), await pdfLines(page, b0));
});

test('a rejected Delete during a drag leaves the notice crop waiting for layout', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-settle-notice-drag');
  const source = [
    '\\documentclass{article}',
    '\\begin{document}',
    'Birds gathered {\\let\\thefootnote\\relax\\footnotetext{A notice from the first survey.}} near the river.\\par',
    '',
    'The next survey is in May.',
    '\\end{document}',
    '',
  ].join('\n');
  await gateLines(page);
  await page.goto('/sign-in');
  await signIn(page, email);
  await openPaper(page, 'Settle notice drag', source, 'near the river.');
  const build = await nextBuild(page, null);
  await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 90_000 });
  const map = `/projects/${projectOf(page)}/builds/${build}/lines`;
  await expect
    .poll(
      async () => {
        await mapBuilds();
        return (await page.request.get(map)).status();
      },
      { timeout: 60_000 },
    )
    .toBe(200);

  const foot = page.locator(`${ROOT} .pg-foot[data-crop="footnotetext"]`);
  const to = await pointAfter(page, GALLEY, 'river.');
  await pointAfter(page, GALLEY, 'Birds');
  await page.mouse.down();
  try {
    await page.mouse.move(to.x, to.y, { steps: 5 });
    gates.get(page)!.open = true;
    let sway = 0;
    await expect
      .poll(
        async () => {
          await page.mouse.move(to.x + (sway++ % 2), to.y);
          return page.locator(ROOT).getAttribute('data-settled');
        },
        { timeout: 10_000, intervals: [200] },
      )
      .toBe(build);
    await expect(foot).toHaveCount(0);

    await page.keyboard.press('Delete');
    await expect(page.locator(PAGES_SAID)).toHaveText(
      'That edit spans LaTeX structure. Make it in the source editor.',
    );
    await expect(foot).toHaveCount(0);
  } finally {
    await page.mouse.up();
  }
  await expect(foot).toHaveAttribute('data-state', 'fresh');
  const exported = await page.request.get(`/projects/${projectOf(page)}/export`);
  expect(exported.ok()).toBe(true);
  const { entries } = await readZip(new Uint8Array(await exported.body()));
  expect(Buffer.from(entries.find(({ path }) => path === 'main.tex')!.bytes).toString()).toBe(
    source,
  );
});

/** Every paragraph: where its first line is drawn, from the view's root, and whether pinned. */
const tops = (page: Page) =>
  page.evaluate(
    ({ galley, root }) => {
      const o = document.querySelector(root)!.getBoundingClientRect();
      return [...document.querySelectorAll(`${galley} p`)].map((p) => ({
        marker: p.textContent!.slice(-12),
        pinned: p.hasAttribute('data-pinned'),
        top: p.querySelector('[data-line]')!.getBoundingClientRect().top - o.top,
      }));
    },
    { galley: GALLEY, root: ROOT },
  );

test('an edit inside a settled page unpins its block and re-flows the page only from there (G1-F1)', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-settle-reflow');
  await gateLines(page);
  await page.goto('/sign-in');
  await signIn(page, email);
  await openPaper(page, 'Settle reflow');
  // The paper's own look is made from its build, and the view is drawn again in it when it comes,
  // which lets go of the pins: the view settled on is to be the one typed in, so the spec waits
  // for that first.
  const first = await page.locator(GALLEY).elementHandle();
  const b0 = await nextBuild(page, null);
  await expect
    .poll(() => first!.evaluate((el) => el.isConnected), {
      message: 'the view is drawn in the paper’s own look',
      timeout: 90_000,
    })
    .toBe(false);
  await expect(page.locator(GALLEY)).toContainText('Plum.');
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
  const s0 = await settleOn(page, b0, 'Matches the PDF');
  settleMs.push(s0.ms);
  const galley = await page.locator(GALLEY).elementHandle();
  const before = await tops(page);
  expect(before.every((p) => p.pinned)).toBe(true);
  const at = before.findIndex((p) => p.marker.endsWith('Quince.'));
  expect(at).toBeGreaterThan(0);

  // Thirty words more in the paragraph that ends "Quince.": it takes more lines than TeX gave it.
  await clickAfter(page, GALLEY, 'Quince.');
  await page.keyboard.type(` ${prose(99, 30)}`);
  await expect(page.locator(STATUS)).toHaveText('Your text is ahead of the PDF.');
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
  // The same view as before: it was not drawn again.
  expect(await galley!.evaluate((el) => el.isConnected)).toBe(true);
  const after = await tops(page);
  const line = await page
    .locator(ROOT)
    .evaluate((el) => parseFloat(getComputedStyle(el).getPropertyValue('--pg-line')));
  console.log(
    `pages settle, edit in a settled page: ${JSON.stringify({ at, moved: after.map((p, i) => +(p.top - before[i].top).toFixed(3)) })}`,
  );
  // The paragraphs before it are where the build set them, to the layout unit.
  for (let i = 0; i < at; i++) expect(Math.abs(after[i].top - before[i].top)).toBeLessThan(0.02);
  // It is live again, and starts below the one before it, where it started.
  expect(after[at].pinned).toBe(false);
  expect(Math.abs(after[at].top - before[at].top)).toBeLessThan(1);
  // The paragraphs after it keep TeX's lines (the build saw them as they are) but not its places:
  // the page builder sets them below the longer paragraph.
  for (let i = at + 1; i < after.length; i++) expect(after[i].pinned).toBe(true);
  expect(after[at + 1].top - before[at + 1].top).toBeGreaterThan(line / 2);
});

/** Every paragraph: its first line's and last line's tops, from the view's root, and its lines. */
const spans = (page: Page) =>
  page.evaluate(
    ({ galley, root }) => {
      const o = document.querySelector(root)!.getBoundingClientRect();
      return [...document.querySelectorAll(`${galley} p`)].map((p) => {
        const lines = [...p.querySelectorAll('[data-line]')];
        return {
          marker: p.textContent!.slice(-12),
          top: lines[0]!.getBoundingClientRect().top - o.top,
          last: lines.at(-1)!.getBoundingClientRect().top - o.top,
          lines: lines.length,
        };
      });
    },
    { galley: GALLEY, root: ROOT },
  );

test('a newer build with unchanged pins retires the live paragraph’s old line count', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-settle-built-count');
  await gateLines(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/sign-in');
  await signIn(page, email);
  const before = 'Before the edit.';
  const edited = 'Edit this paragraph.';
  const following = 'Following paragraph.';
  const source = String.raw`\documentclass[11pt]{article}
\begin{document}
${before}

${edited}

\vspace{\fill}
\section*{Stable heading}
${following}

\vspace*{18\baselineskip}
\end{document}
`;
  await openPaper(page, 'Settle built count', source, following);
  const first = await nextBuild(page, null);
  await page.route('**/projects/*/builds', (route) =>
    route.request().method() === 'POST' ? route.abort() : route.fallback(),
  );
  await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 90_000 });
  const { map: initial } = await settleOn(page, first);
  const mounted = await page.locator(GALLEY).elementHandle();
  const line = await page
    .locator(ROOT)
    .evaluate((el) => parseFloat(getComputedStyle(el).getPropertyValue('--pg-line')));
  const para = async (ends: string) =>
    (await paragraphs(page)).find((p) => p.marker.endsWith(ends));
  const followingTop = async () =>
    (await spans(page)).find((p) => p.marker === following.slice(-12))!.top;
  expect(await para(edited.slice(-12))).toMatchObject({ pinned: true });
  expect(await para(following.slice(-12))).toMatchObject({ pinned: true });
  const original = await followingTop();

  const snapshot = ` ${prose(17, 36)} Snapshot.`;
  await clickAfter(page, GALLEY, edited);
  await page.keyboard.type(snapshot);
  await typingSaved(page);
  const url = `/projects/${projectOf(page)}/builds`;
  expect((await page.request.post(url, { headers: { origin: ORIGIN } })).ok()).toBe(true);
  const second = await nextBuild(page, first);

  // The worker has already frozen and built the snapshot. Keep the map at the gate until the
  // live paragraph has grown again, so those new lines cannot be pinned to the second build.
  await clickAfter(page, GALLEY, 'Snapshot.');
  await page.keyboard.type(` ${prose(23, 30)} Current.`);
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
  const live = await para('Current.');
  expect(live?.pinned).toBe(false);
  expect(await followingTop()).toBeGreaterThan(original + line);
  const { map: next } = await settleOn(page, second);
  const exact = (map: LineMap, text: string) => {
    const block = map.blocks.find((b) => b.hash === blockHash(text));
    expect(block?.confidence).toBe('exact');
    return block!.lines;
  };
  const snapshotRows = exact(next, `${edited}${snapshot}`).length;
  expect(snapshotRows).toBeGreaterThan(exact(initial, edited).length);
  expect(live!.lines.length).toBeGreaterThan(snapshotRows);
  const pin = ({ page, x, y, width, lead, hyphen }: MapLine) => ({
    page,
    x,
    y,
    width,
    lead,
    hyphen,
  });
  for (const text of [before, following]) {
    expect(exact(next, text).map(pin)).toEqual(exact(initial, text).map(pin));
  }
  expect(await mounted!.evaluate((el) => el.isConnected)).toBe(true);
  expect(await para('Current.')).toMatchObject({ pinned: false });
  expect(Math.abs((await followingTop()) - original)).toBeLessThan(0.02);

  await clickAfter(page, GALLEY, 'Current.');
  await page.keyboard.type('x');
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
  expect((await para('Current.x'))!.lines).toHaveLength(live!.lines.length);
  expect(Math.abs((await followingTop()) - original)).toBeLessThan(0.02);
});

test('text deleted above a heading: the heading and the paragraph under it go up with it at once (REST-IN-STEP)', async ({
  browser,
}) => {
  // The paragraph that ends "Quince." is the last of Part 1: "Part 2" is right under it. Settled
  // on its build, a long stretch of it is deleted. Until the build lands, the page had the
  // heading go up under it and the paragraph under the heading stay where the build set it: a
  // hole of the lines deleted between the heading and its text. TeX closes it up, and so does
  // the page now: it knows the paragraph was set in more lines by the build than it has now.
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-settle-close-up');
  await gateLines(page);
  await page.goto('/sign-in');
  await signIn(page, email);
  await openPaper(page, 'Settle close up');
  const first = await page.locator(GALLEY).elementHandle();
  const b0 = await nextBuild(page, null);
  await expect
    .poll(() => first!.evaluate((el) => el.isConnected), {
      message: 'the view is drawn in the paper’s own look',
      timeout: 90_000,
    })
    .toBe(false);
  await expect(page.locator(GALLEY)).toContainText('Plum.');
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
  const s0 = await settleOn(page, b0, 'Matches the PDF');
  settleMs.push(s0.ms);
  const before = await spans(page);
  const at = before.findIndex((p) => p.marker.endsWith('Quince.'));
  expect(at).toBeGreaterThan(0);

  // From before " and ends with Quince.", 240 characters back: two lines or more of it.
  await clickAfter(page, GALLEY, 'Quince.');
  for (let i = 0; i < ' and ends with Quince.'.length; i++) await page.keyboard.press('ArrowLeft');
  for (let i = 0; i < 240; i++) await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Backspace');
  await expect(page.locator(STATUS)).toHaveText('Your text is ahead of the PDF.');
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
  const after = await spans(page);
  const line = await page
    .locator(ROOT)
    .evaluate((el) => parseFloat(getComputedStyle(el).getPropertyValue('--pg-line')));
  const lost = before[at].lines - after[at].lines;
  /** From the last line of the paragraph to the first line under the heading. */
  const gap = (ps: typeof before) => ps[at + 1].top - ps[at].last;
  console.log(
    `pages settle, text deleted above a heading: ${JSON.stringify({ at, lost, line, gap: [gap(before), gap(after)], moved: after.map((p, i) => +(p.top - before[i].top).toFixed(3)) })}`,
  );
  expect(lost).toBeGreaterThanOrEqual(2);
  // The paragraphs before it are where the build set them, and it starts where it started.
  for (let i = 0; i <= at; i++) expect(Math.abs(after[i].top - before[i].top)).toBeLessThan(0.02);
  // The paragraph under the heading went up with it: no hole between them, less than half a line
  // off TeX's room for the heading (the page's own glue around it).
  expect(after[at + 1].top - before[at + 1].top).toBeLessThan(-line / 2);
  expect(Math.abs(gap(after) - gap(before))).toBeLessThan(line / 2);
  // And every paragraph under it moved by a whole number of lines, as TeX will move them (half a
  // point, the feel check's tolerance, is two thirds of a pixel).
  for (let i = at + 1; i < after.length; i++) {
    const moved = after[i].top - before[i].top;
    expect(
      Math.abs(moved - Math.round(moved / line) * line),
      `paragraph ${i} moved ${moved}`,
    ).toBeLessThan(2 / 3);
  }
});
