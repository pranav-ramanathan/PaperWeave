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
// The worker's line-map job is not in the worker's loop on main yet (P07 wires it in), so the
// spec runs the job itself, as the worker will: it maps the latest successful build of a paper.
// Until it is run nothing is pinned, which lets the spec say exactly when a map arrives.
import { expect, type Page, test } from '@playwright/test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lineMapNext, pdfText } from '../../apps/workers/src/linemap';
import { canon } from '../../packages/latex/src/linemap.ts';
import { writeZip } from '../../packages/server/src/archive';
import { blobStore } from '../../packages/server/src/blobs';
import { connect } from '../../packages/server/src/db';
import { clickAfter, ORIGIN, person, run, signIn } from './helpers';
import { importZip } from './start';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley`;
const ROOT = `${VIEW} .pg-root`;
const STATUS = `${VIEW} .pg-status`;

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

/** A one-file `article` paper of about three pages: paragraph 3 ends "Quince.", 8 "Plum." */
function article() {
  const parts = ['\\documentclass[11pt]{article}', '\\begin{document}', ''];
  for (let i = 0; i < 11; i++) {
    if (i % 4 === 0) parts.push(`\\section{Part ${i / 4 + 1}}`, '');
    let text = prose(i + 11, 75 + (i % 5) * 9);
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

type LineMapJson = {
  blocks: { file: string; confidence: string; lines: unknown[]; hash: string }[];
};

/**
 * Map a build, then wait for the page to settle on it. Returns the map and how long the page took
 * from the map being there to the status saying so (the "settle" row of DESIGN 5).
 */
async function settleOn(page: Page, build: string, status: string) {
  await mapBuilds();
  const res = await page.request.get(`/projects/${projectOf(page)}/builds/${build}/lines`);
  expect(res.status(), 'the build has a line map').toBe(200);
  const t0 = Date.now();
  await expect(page.locator(ROOT)).toHaveAttribute('data-settled', build, { timeout: 10_000 });
  await expect(page.locator(STATUS)).toHaveText(status, { timeout: 10_000 });
  const ms = Date.now() - t0;
  // The lines are drawn, the pages below too, and no animation is still running.
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => a.playState !== 'running'),
  );
  return { map: (await res.json()) as LineMapJson, ms };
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
    for (const y of [...rows.keys()].sort((a, b) => b - a))
      out.push(
        canon(
          rows
            .get(y)!
            .sort((a, b) => a.x - b.x)
            .map((r) => r.s)
            .join(''),
        ),
      );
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

async function openPaper(page: Page, name: string) {
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `${name} ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(article()) }]));
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  await expect(page.locator(GALLEY)).toContainText('Plum.', { timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready.then(() => null));
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
}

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
  await page.goto('/sign-in');
  await signIn(page, email);
  await openPaper(page, 'Settle');
  await expect(page.locator(ROOT)).toHaveAttribute('data-breaker', 'first-fit');

  // The first build: everything it saw is pinned, on the PDF's lines.
  const b0 = await nextBuild(page, null);
  await countAnimations(page);
  const s0 = await settleOn(page, b0, 'Matches the PDF');
  settleMs.push(s0.ms);
  const exact0 = s0.map.blocks.filter((b) => b.confidence === 'exact').length;
  let paras = await paragraphs(page);
  expect(exact0).toBeGreaterThan(8);
  expect(paras.filter((p) => p.pinned)).toHaveLength(exact0);
  const compared0 = lineForLine(paras, await pdfLines(page, b0));
  // First fit and TeX differ somewhere: the settle changed lines, and they were drawn in.
  const moved0 = await animations(page);
  expect(moved0).toBeGreaterThan(0);
  console.log(
    `pages settle, first build: ${JSON.stringify({ exact: exact0, blocks: s0.map.blocks.length, linesCompared: compared0, linesAnimated: moved0, ms: s0.ms })}`,
  );

  // Automatic builds are held at the door from here, so that the spec says when one is made.
  let hold = false;
  await page.route('**/projects/*/builds', (route) =>
    hold && route.request().method() === 'POST' ? route.abort() : route.fallback(),
  );

  // Typed at the end of the "Quince." paragraph: it is live, and the page is ahead.
  await clickAfter(page, GALLEY, 'Quince.');
  await page.keyboard.type(' Fig and lime.');
  await expect(page.locator(STATUS)).not.toHaveText('Matches the PDF');
  const quince = (await paragraphs(page)).find((p) => p.marker.endsWith('lime.'))!;
  expect(quince.pinned).toBe(false);

  // The build of it starts, and has read the text: then the "Plum." paragraph is typed in.
  let b1 = '';
  await expect
    .poll(
      async () => {
        const b = await builds(page);
        if (b.latest && b.latest.id !== b0 && b.latest.revisionId) b1 = b.latest.id;
        return b1 !== '';
      },
      { timeout: 60_000, intervals: [200] },
    )
    .toBe(true);
  hold = true;
  await clickAfter(page, GALLEY, 'Plum.');
  await page.keyboard.type(' Pear too.');
  expect(await nextBuild(page, b0)).toBe(b1);
  // A second past the last key: the caret's paragraph is not held back for being typed in.
  await page.waitForTimeout(1200);
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
  const before = await caretAt(page);

  const s1 = await settleOn(page, b1, 'Your text is ahead of the PDF.');
  settleMs.push(s1.ms);
  const after = await caretAt(page);
  paras = await paragraphs(page);
  const plum = paras.find((p) => p.marker.endsWith('too.'))!;
  const lime = paras.find((p) => p.marker.endsWith('lime.'))!;
  const exact1 = s1.map.blocks.filter((b) => b.confidence === 'exact').length;
  console.log(
    `pages settle, during the build: ${JSON.stringify({ exact: exact1, pinned: paras.filter((p) => p.pinned).length, caretMovedPx: { x: after.x - before.x, y: after.y - before.y }, caretMovedInPage: after.rootY - before.rootY, ms: s1.ms })}`,
  );
  // The caret is where it was on the screen, to the pixel.
  expect(Math.abs(after.x - before.x)).toBeLessThan(1);
  expect(Math.abs(after.y - before.y)).toBeLessThan(1);
  // The paragraph typed during the build is the only one the build saw and the page did not pin.
  expect(plum.pinned).toBe(false);
  expect(lime.pinned).toBe(true);
  expect(paras.filter((p) => p.pinned)).toHaveLength(exact1 - 1);
  lineForLine(paras, await pdfLines(page, b1));

  // The next build reads it: now it is pinned too, and the page matches the PDF.
  hold = false;
  const posted = await page.request.post(`/projects/${projectOf(page)}/builds`, {
    headers: { origin: ORIGIN },
  });
  expect(posted.ok()).toBe(true);
  const b2 = await nextBuild(page, b1);
  const s2 = await settleOn(page, b2, 'Matches the PDF');
  settleMs.push(s2.ms);
  paras = await paragraphs(page);
  expect(paras.find((p) => p.marker.endsWith('too.'))!.pinned).toBe(true);
  expect(paras.filter((p) => p.pinned)).toHaveLength(
    s2.map.blocks.filter((b) => b.confidence === 'exact').length,
  );
  lineForLine(paras, await pdfLines(page, b2));
});

test('reduced motion: settling changes the lines and animates nothing', async ({ browser }) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-settle-still');
  await page.emulateMedia({ reducedMotion: 'reduce' });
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
