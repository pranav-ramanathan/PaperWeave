// Pages, page one of an `article` paper (G1-F3): what TeX prints nothing for takes no room, the
// abstract is drawn as the build printed it, and a display is a box of its own height. Read on
// `article-basic` once its build and line map have arrived. Runs only where the web server was
// started with PAGES=1 (README.md, "Test slots").
import { type Browser, expect, type Page, test } from '@playwright/test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lineMapNext } from '../../apps/workers/src/linemap';
import { writeZip } from '../../packages/server/src/archive';
import { blobStore } from '../../packages/server/src/blobs';
import { connect } from '../../packages/server/src/db';
import { openDetails, PAGES_DETAILS, person, run, signIn } from './helpers';
import { importZip } from './start';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;
const ROOT = `${VIEW} .pg-root`;
const NOTICE = 'Appears after the next build';
const FIXTURE = join(import.meta.dirname, '..', '..', 'fixtures', 'article-basic');

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;
const builds = async (page: Page) =>
  (await (await page.request.get(`/projects/${projectOf(page)}/builds`)).json()) as {
    latest: { id: string; status: string } | null;
  };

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

/** What the page is, as the reader sees it: every block's box, and what is drawn in it. */
type Geometry = {
  blocks: {
    tag: string;
    unprinted: string | null;
    display: boolean;
    top: number;
    bottom: number;
    /** The lowest point of what is drawn in it. */
    ink: number;
    sheet: number;
    text: string;
  }[];
  /** Every word the view shows (what is not hidden). */
  text: string;
  abstract: { title: string; size: number; left: number; right: number; indent: number } | null;
  body: { size: number; left: number; right: number } | null;
  /** The page's own marks in the margin. */
  marks: number;
};

const geometry = (page: Page): Promise<Geometry> =>
  page.evaluate((galleySel) => {
    const galley = document.querySelector(galleySel) as HTMLElement;
    const seen = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && (el as HTMLElement).checkVisibility();
    };
    const sheets = [...document.querySelectorAll('.pg-root .pg-sheet')].map((s) =>
      s.getBoundingClientRect(),
    );
    const blocks = [...galley.children]
      .filter((el) => el.classList.contains('pg-b'))
      .map((el) => {
        const box = el.getBoundingClientRect();
        let ink = box.top;
        for (const part of el.querySelectorAll('.pg-l, .katex-display, .katex, canvas')) {
          if (seen(part)) ink = Math.max(ink, part.getBoundingClientRect().bottom);
        }
        return {
          tag: el.tagName.toLowerCase(),
          unprinted: (el as HTMLElement).dataset.unprinted ?? null,
          display: !!el.querySelector('.pw-m-d') || el.classList.contains('pw-m-d'),
          top: box.top,
          bottom: box.bottom,
          ink,
          sheet: sheets.findIndex((s) => box.top >= s.top - 1 && box.top < s.bottom),
          text: (el as HTMLElement).innerText,
        };
      });
    const style = (el: Element | undefined | null) => {
      if (!el) return null;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return {
        size: parseFloat(cs.fontSize),
        left: r.left,
        right: r.right,
        indent: parseFloat(cs.textIndent),
      };
    };
    const first = galley.querySelector('p.pg-abs');
    const plain = [...galley.querySelectorAll('p.pg-b')].find(
      (p) => !p.classList.contains('pg-abs'),
    );
    return {
      blocks,
      text: (document.querySelector('[data-testid="pages-view"]') as HTMLElement).innerText,
      abstract: first
        ? {
            title: (galley.querySelector('.pg-abs-title') as HTMLElement | null)?.innerText ?? '',
            ...style(first)!,
          }
        : null,
      body: style(plain),
      marks: document.querySelectorAll('.pg-mark').length,
    };
  }, GALLEY);

/**
 * A person with article-basic imported and open in Pages. The line map is let through when the
 * test says (`arrive`), so that the page before and after it can be looked at.
 */
async function openPaper(browser: Browser, who: string) {
  const { page, email } = await person(browser, who);
  await page.setViewportSize({ width: 1280, height: 1400 });
  let open = false;
  await page.route('**/projects/*/builds/*/lines', (route) =>
    open ? route.fallback() : route.fulfill({ status: 202, json: { pending: true } }),
  );
  await page.goto('/sign-in');
  await signIn(page, email);
  const files = ['main.tex', 'refs.bib'].map((path) => ({
    path,
    bytes: readFileSync(join(FIXTURE, path)),
  }));
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Page one ${run}.zip`);
  writeFileSync(zip, await writeZip(files));
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false', { timeout: 60_000 });

  /** The build has succeeded and its map is let through: the page has settled on it. */
  const arrive = async () => {
    let build = '';
    await expect
      .poll(
        async () => {
          const b = (await builds(page)).latest;
          if (b?.status === 'succeeded') build = b.id;
          return b?.status;
        },
        { timeout: 180_000, intervals: [500] },
      )
      .toBe('succeeded');
    const url = `/projects/${projectOf(page)}/builds/${build}/lines`;
    await expect
      .poll(
        async () => {
          await mapBuilds();
          return (await page.request.get(url)).status();
        },
        { timeout: 60_000, intervals: [500] },
      )
      .toBe(200);
    open = true;
    await expect(page.locator(ROOT)).toHaveAttribute('data-settled', build, { timeout: 30_000 });
    await still(page);
    // The pictures of the blocks the page cannot draw have come (their states stop changing).
    let last = '';
    let since = Date.now();
    await expect
      .poll(
        async () => {
          const now = await page
            .locator(`${GALLEY} .pg-hard-wrap`)
            .evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.state).join(','));
          if (now !== last) [last, since] = [now, Date.now()];
          return Date.now() - since > 4000;
        },
        { message: 'the hard blocks are drawn', timeout: 60_000, intervals: [500] },
      )
      .toBe(true);
    await still(page);
  };
  return { page, arrive };
}

/** Laid out, fonts loaded, and every block laid out by the browser (not skipped off screen). */
async function still(page: Page) {
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false', { timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready.then(() => null));
  await page.evaluate(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('.pg-b { content-visibility: visible !important; }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
}

/** What TeX prints nothing for, as LaTeX: none of it may be read off the page. */
const NOT_PRINTED = [
  '\\documentclass',
  '\\usepackage',
  '\\newcommand',
  '\\begin{document}',
  '\\label{sec:',
  '\\label{eq:',
  '\\begin{abstract}',
  '\\end{abstract}',
  '\\bibliographystyle',
  '\\end{document}',
  '% Synthetic',
  '% TODO',
];

test('page one of article-basic: nothing unprinted takes a row, the abstract is set as printed, a display clears the block after it', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, arrive } = await openPaper(browser, 'pages-pageone');
  // Before the build: already no row for what TeX does not print, and no notice for the abstract.
  await expect(page.locator(`${GALLEY} .pw-m-d`).first()).toBeAttached({ timeout: 60_000 });
  const early = await geometry(page);
  for (const word of NOT_PRINTED)
    expect(early.text, `before the build: ${word}`).not.toContain(word);
  expect(early.abstract?.title, 'the abstract has its heading before the build').toBe('Abstract');

  await arrive();
  const g = await geometry(page);

  // 1. Nothing unprinted is on the page, and none of it has a row. (The table's own label is in
  // its picture now; before the build its source stands in for it, as a hard block's does.)
  expect(g.text).not.toContain('\\label{');
  for (const word of NOT_PRINTED) expect(g.text, `after the build: ${word}`).not.toContain(word);
  const unprinted = g.blocks.filter((b) => b.unprinted);
  // The preamble, the end of the abstract, three labels, the bibliography style, the end.
  expect(unprinted.map((b) => b.unprinted)).toEqual([
    'preamble',
    'end-abstract',
    'label',
    'label',
    'label',
    'bibliographystyle',
    'end-document',
  ]);
  for (const b of unprinted) {
    expect(b.bottom - b.top, `a ${b.unprinted} takes no room`).toBeLessThan(0.5);
    expect(b.text, `a ${b.unprinted} shows no text`).toBe('');
  }
  // Nor does the block after it start lower than the one before it ends, by more than the glue.
  const shown = g.blocks.filter((b) => !b.unprinted);
  const LINE = 27;
  shown.forEach((b, i) => {
    const next = shown[i + 1];
    if (next && next.sheet === b.sheet)
      expect(next.top - b.bottom, `the gap after block ${i}`).toBeLessThan(LINE);
  });
  // They are in the document still, and reached by a mark in the margin: a label's.
  expect(g.marks).toBe(4);

  // 2. The abstract: its heading, then text set in and smaller than the body's.
  expect(g.text).not.toContain(NOTICE);
  expect(g.abstract?.title).toBe('Abstract');
  expect(g.abstract!.size, 'the abstract is set smaller').toBeLessThan(g.body!.size);
  expect(g.abstract!.left - g.body!.left, 'the abstract is set in on the left').toBeGreaterThan(10);
  expect(g.body!.right - g.abstract!.right, 'the abstract is set in on the right').toBeGreaterThan(
    10,
  );
  expect(g.abstract!.indent, 'its paragraph is indented').toBeGreaterThan(10);

  // 3. A display is a box of its own height: it holds what is drawn in it, and the next block
  // starts below it.
  const displays = g.blocks.filter((b) => b.display);
  expect(displays.length).toBeGreaterThan(0);
  g.blocks.forEach((b, i) => {
    if (!b.display) return;
    expect(b.ink, 'a display is drawn inside its box').toBeLessThanOrEqual(b.bottom + 0.5);
    const next = g.blocks.slice(i + 1).find((n) => !n.unprinted);
    if (next && next.sheet === b.sheet)
      expect(b.bottom, 'the block after a display starts below it').toBeLessThanOrEqual(
        next.top + 0.5,
      );
  });
});

test('what takes no room is still reached: its mark, Enter on it, Alt+M, and the strip', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, arrive } = await openPaper(browser, 'pages-pageone-reach');
  await arrive();
  const marks = page.locator(`${GALLEY} .pg-mark`);
  await expect(marks).toHaveCount(4);
  await expect(marks.first()).toHaveAccessibleName('Label sec:intro. Edit');

  // A label opens where it is, in a field named for it, holding its own LaTeX.
  await marks.first().click();
  const field = page.getByRole('textbox', { name: 'LaTeX of label sec:intro' });
  await expect(field).toHaveValue('\\label{sec:intro}');
  // Its mistakes are said, and nothing is changed.
  await field.fill('Some prose now');
  await field.press('Tab');
  await expect(page.locator(`${ROOT} .pg-note-problem`)).toContainText('A label is');
  // A label again, with another name: put in place of the old bytes when the field is left.
  await field.fill('\\label{sec:start}');
  await field.press('Tab');
  await expect(field).toHaveCount(0);
  await expect(marks.first()).toHaveAccessibleName('Label sec:start. Edit');
  await expect(marks).toHaveCount(4);

  // Alt+M from the text opens the next one after the caret.
  await page.locator(`${GALLEY} p.pg-abs`).first().click();
  await page.keyboard.press('Alt+m');
  await expect(page.locator(`${ROOT} .pg-note`)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator(`${ROOT} .pg-note`)).toHaveCount(0);

  // The strip says how the paper is set up, and opens the setup. It is in the page indicator's
  // details, a click away, off the page (it was above page one).
  await openDetails(page);
  const strip = page.locator(PAGES_DETAILS).getByRole('region', { name: 'Paper setup' });
  await expect(strip).toContainText('article, 11pt');
  await strip.getByRole('button', { name: 'Edit setup' }).click();
  const setup = page.getByRole('textbox', { name: 'LaTeX of paper setup' });
  await expect(setup).toHaveValue(/\\documentclass\[11pt\]\{article\}[\s\S]*\\begin\{document\}$/);
  await setup.press('Escape');
  await expect(setup).toHaveCount(0);
});
