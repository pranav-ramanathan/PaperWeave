// Pages, what M1 doesn't draw takes its PDF room (G1-F8). A table and the title are not drawn by
// the page itself yet (that is M2: P30, P20). Theorem environments were not either until P32, which
// draws them as text (pages-theorem.spec.ts), so they are no crops here; a note in running text is
// drawn as text at the foot of its page since P15c, and is checked so here. The
// mathematician of the G1 run saw them as raw `\begin{lemma}` slabs saying "Appears after the next
// build", with the text pinned to the PDF's baselines drawn over them; keyboard-sr found the title
// and the table named "LaTeX: maketitle, 1 lines" and cut off at 400%. Here, on a trimmed copy of
// the mathematician's paper (fixtures/theorems):
//
// - Before the first build: every block keeps its own room (its source, or its place-holder), no
//   two overlap, and the status does not say "Matches the PDF".
// - Built and settled: each of them is a crop of the PDF, at the place and the height the PDF gave
//   it, overlapping no other block and no text. Its accessible name is the PDF's own text there,
//   and it says that Enter edits its LaTeX. axe finds nothing.
// - 320 px wide (the reading layout): no crop is cut off; each is scaled to the column, keeping its
//   shape, and the page does not scroll sideways.
// - A block the build drew nowhere Pages can find stands as its place-holder: it is not under the
//   text, and the status does not say "Matches the PDF".
//
// Waits are on what the page says it is doing (`data-look`, `data-settled`, `atRest`), never on a
// clock. Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { lineMapNext, pdfText } from '../../apps/workers/src/linemap';
import { blobStore } from '../../packages/server/src/blobs';
import { connect } from '../../packages/server/src/db';
import { atRest, person, run } from './helpers';
import { signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;
const ROOT = `${VIEW} .pg-root`;
const STATUS = `${VIEW} .pg-status`;
const MATCHES = 'Matches the PDF';
/** CSS pixels to a PDF point: the sheets are drawn at 96 dpi (sheets.ts). */
const PX = 96 / 72;

const MAIN = readFileSync(
  join(import.meta.dirname, '..', '..', 'fixtures', 'theorems', 'main.tex'),
  'utf8',
);

/**
 * What the build of the fixture prints that the page does not draw itself, in reading order.
 * (Until P32 its definition, lemma, proof, theorem, corollary and remark too; until P15c its
 * footnote.)
 */
const UNDRAWN = ['maketitle', 'table'];
/** The theorems of the fixture: drawn by the page as text since P32, each by its head. */
const THEOREMS = [
  'Definition 1.1.',
  'Lemma 2.1.',
  'Proof.',
  'Theorem 2.2 (Uniform bound).',
  'Corollary 2.3.',
  'Remark 2.4.',
];

type Rect = { env: string; n: number; page: number; x: number; y: number; w: number; h: number };
type B = { id: string; status: string; stale: boolean };

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;
const builds = async (page: Page) =>
  (await (await page.request.get(`/projects/${projectOf(page)}/builds`)).json()) as {
    latest: B | null;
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

/**
 * Hold the page's asks about builds (the list, and each build's map and rectangles) until
 * `release()`: until then, as far as the page knows, the paper was never built.
 */
async function holdBuilds(page: Page) {
  let release!: () => void;
  const open = new Promise<void>((r) => (release = r));
  const wait = async (route: Route) => {
    await open;
    await route.fallback();
  };
  await page.route('**/projects/*/builds', (route) =>
    route.request().method() === 'GET' ? wait(route) : route.fallback(),
  );
  await page.route('**/projects/*/builds/*/lines', wait);
  return release;
}

/** A person with the fixture imported and open in Pages, `width` pixels wide. */
async function open(browser: Parameters<typeof person>[0], who: string, width = 1280) {
  const { page, email } = await person(browser, who);
  await page.setViewportSize({ width, height: 900 });
  return { page, email };
}

async function importPaper(page: Page, email: string) {
  await signInWithPaper(page, email, `Unsupported ${run}`, [{ path: 'main.tex', text: MAIN }]);
  await expect(page.locator(GALLEY)).toContainText('Closing words', { timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready.then(() => null));
}

/**
 * The first build has succeeded, the worker has mapped it, and the page is settled on it, drawn in
 * the paper's own look, at rest, its status past "Building…". Returns the build and its rectangles.
 */
async function settled(page: Page) {
  let build = '';
  await expect
    .poll(
      async () => {
        const b = (await builds(page)).latest;
        if (b?.status === 'succeeded' && !b.stale) build = b.id;
        return b?.status ?? 'waiting';
      },
      { message: 'the paper has built', timeout: 180_000, intervals: [500] },
    )
    .toBe('succeeded');
  let rects: Rect[] = [];
  await expect
    .poll(
      async () => {
        await mapBuilds();
        const res = await page.request.get(`/projects/${projectOf(page)}/builds/${build}/lines`);
        if (res.status() === 200) rects = ((await res.json()) as { rects: Rect[] }).rects;
        return res.status();
      },
      { message: 'the build has a line map', timeout: 60_000, intervals: [500] },
    )
    .toBe(200);
  await expect(page.locator(ROOT)).toHaveAttribute('data-settled', build, { timeout: 90_000 });
  await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 90_000 });
  await atRest(page);
  await expect(page.locator(STATUS)).not.toHaveText(/^$|Building…|Not built yet/, {
    timeout: 90_000,
  });
  return { build, rects };
}

/** The PDF's text inside each rectangle, as pdf.js reads it (what a screen reader is to hear). */
async function textIn(page: Page, build: string, rects: Rect[]) {
  const bytes = await (
    await page.request.get(`/projects/${projectOf(page)}/builds/${build}/pdf`)
  ).body();
  const pages = await pdfText(new Uint8Array(bytes));
  return rects.map((r) => {
    const p = pages[r.page - 1]!;
    const top = p.view[3]!;
    return p.items
      .filter((it) => {
        const x = it.transform[4]!;
        const y = top - it.transform[5]!;
        return it.str.trim() && x >= r.x - 1 && x <= r.x + r.w && y >= r.y && y <= r.y + r.h + 1;
      })
      .map((it) => it.str)
      .join(' ');
  });
}

/** Letters and digits only: names are compared as the words they say, not their spacing. */
const words = (s: string) => s.normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '');

type Box = { left: number; top: number; right: number; bottom: number };
type Shown = {
  crops: {
    env: string;
    state: string;
    box: Box;
    canvases: {
      box: Box;
      ink: number;
      w: number;
      h: number;
      name: string;
      named: string;
      hint: string;
    }[];
    sheet: Box | null;
  }[];
  placeholders: { env: string; box: Box }[];
  text: { what: string; box: Box }[];
  scroll: { width: number; client: number };
  galley: Box;
};

/**
 * What the page shows, measured in the DOM: each block drawn from the PDF (`[data-crop]`), each
 * place-holder of one (a hard block standing as its LaTeX), the sheet each is on, and the boxes of
 * every piece of text in the galley that is drawn (each line of each text node; math included).
 */
const shown = (page: Page): Promise<Shown> =>
  page.evaluate((galleySel) => {
    const galley = document.querySelector(galleySel)!;
    const box = (r: DOMRect) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
    // What a block draws: its children's boxes together (the room above it inside its own box,
    // where the layout pads it down to its place, is empty).
    const drawn = (el: Element) => {
      const parts = [...el.querySelectorAll('canvas, .pg-hard-source, .pg-hard-hint, .pw-mini')]
        .map((c) => c.getBoundingClientRect())
        .filter((r) => r.width > 0 && r.height > 0);
      if (!parts.length) return box(el.getBoundingClientRect());
      return {
        left: Math.min(...parts.map((r) => r.left)),
        top: Math.min(...parts.map((r) => r.top)),
        right: Math.max(...parts.map((r) => r.right)),
        bottom: Math.max(...parts.map((r) => r.bottom)),
      };
    };
    const sheets = [...document.querySelectorAll('[data-testid="pages-view"] .pg-sheet')].map((s) =>
      s.getBoundingClientRect(),
    );
    // (A hard block that has no `data-crop` names itself by the LaTeX it starts with.)
    const envOf = (el: Element) =>
      (el as HTMLElement).dataset.crop ??
      /\\(?:begin\{)?([a-zA-Z]+)/.exec(el.textContent ?? '')?.[1] ??
      '';
    const blocks = [
      ...document.querySelectorAll('[data-testid="pages-view"] :is([data-crop], .pg-hard-wrap)'),
    ];
    const crops = blocks
      .filter((el) => (el as HTMLElement).dataset.state !== 'source')
      .map((el) => {
        const r = el.getBoundingClientRect();
        const canvases = [...el.querySelectorAll('canvas')].map((c) => {
          let ink = 0;
          if (c.width) {
            const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
            for (let i = 0; i < d.length; i += 4) if (d[i]! < 160) ink++;
          }
          const hint = (c.getAttribute('aria-describedby') ?? '')
            .split(/\s+/)
            .map((id) => (id ? (document.getElementById(id)?.textContent ?? '') : ''))
            .join(' ');
          return {
            box: box(c.getBoundingClientRect()),
            ink,
            w: c.width,
            h: c.height,
            name: c.getAttribute('aria-label') ?? '',
            named: c.dataset.named ?? '',
            hint,
          };
        });
        const mid = (r.top + r.bottom) / 2;
        const sheet = sheets.find((s) => s.top <= mid && mid <= s.bottom);
        return {
          env: envOf(el),
          state: (el as HTMLElement).dataset.state ?? '',
          box: drawn(el),
          canvases,
          sheet: sheet ? box(sheet) : null,
        };
      });
    const placeholders = blocks
      .filter((el) => (el as HTMLElement).dataset.state === 'source')
      .map((el) => ({ env: envOf(el), box: drawn(el) }));
    // Every line of text drawn in the galley, but not a crop's or a place-holder's own.
    const text: { what: string; box: ReturnType<typeof box> }[] = [];
    const walk = document.createTreeWalker(galley, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const t = n as Text;
      if (!t.data.trim() || t.parentElement?.closest('[data-crop], .pg-hard-wrap, .katex-mathml'))
        continue;
      range.selectNodeContents(t);
      for (const r of range.getClientRects())
        if (r.width > 1 && r.height > 1)
          text.push({ what: t.data.trim().slice(0, 30), box: box(r) });
    }
    const el = document.scrollingElement!;
    return {
      crops,
      placeholders,
      text,
      scroll: { width: el.scrollWidth, client: el.clientWidth },
      galley: box(galley.getBoundingClientRect()),
    };
  }, GALLEY);

/** By how much two boxes overlap, in both directions (0 where they do not). */
const overlap = (a: Box, b: Box) => {
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? Math.min(w, h) : 0;
};

/**
 * How far a line of text may reach into a block and not touch it: a quarter of the line's own box.
 * A text node's box is its font's whole height (and a formula's, KaTeX's struts), taller than its
 * ink by about that much; the status counts an overlap the same way (honest.ts, OVERLAP_SHARE).
 */
const TEXT_SHARE = 0.25;

/**
 * Every pair of blocks that overlap (by more than a pixel: edges are rounded to device pixels),
 * and every block a line of text reaches into (by more than TEXT_SHARE of the line), in words.
 */
function overlapping(s: Pick<Shown, 'crops' | 'placeholders' | 'text'>) {
  const blocks = [
    ...s.crops.map((c) => ({ what: `the ${c.env} crop`, box: c.box })),
    ...s.placeholders.map((p) => ({ what: `the ${p.env} place-holder`, box: p.box })),
  ];
  const found: string[] = [];
  blocks.forEach((a, i) => {
    for (const b of blocks.slice(i + 1))
      if (overlap(a.box, b.box) > 1) found.push(`${a.what} is over ${b.what}`);
    for (const t of s.text)
      if (overlap(a.box, t.box) > Math.max(1, TEXT_SHARE * (t.box.bottom - t.box.top)))
        found.push(`"${t.what}" is drawn over ${a.what}`);
  });
  return found;
}

/** What the status lists as not drawn as in the PDF ("Show which"), one part each. */
async function parts(page: Page) {
  const which = page.locator(`${VIEW} .pg-which`);
  if (!(await which.count()) || !(await which.isVisible())) return [];
  if ((await which.getAttribute('aria-expanded')) !== 'true') await which.click();
  return page.locator(`${VIEW} .pg-unlike li`).allTextContents();
}

/** What axe says about the pages, as a list of what is wrong. */
async function wrong(page: Page) {
  await atRest(page);
  const { violations } = await new AxeBuilder({ page })
    .include(VIEW)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join('; ')}`);
}

test('a table and the title: their own room before the build, then crops of the PDF where it put them; the theorems as text, the footnote as text at its foot', async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const { page, email } = await open(browser, 'pages-unsupported');
  const release = await holdBuilds(page);
  await importPaper(page, email);

  // Not built, as far as the page knows: nothing is drawn over anything, and nothing says it
  // matches a PDF.
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false', { timeout: 60_000 });
  const before = await shown(page);
  expect(before.crops).toEqual([]);
  expect(before.placeholders.length).toBeGreaterThan(0);
  expect(overlapping(before)).toEqual([]);
  await expect(page.locator(STATUS)).not.toHaveText(MATCHES);

  // Built: each one is the PDF's own picture of it.
  release();
  const { build, rects } = await settled(page);
  const want = UNDRAWN.map((env) => rects.filter((r) => r.env === env));
  for (const [i, pieces] of want.entries())
    expect(pieces.length, `the build found the ${UNDRAWN[i]}`).toBeGreaterThan(0);
  await expect
    .poll(
      async () => {
        const s = await shown(page);
        return s.crops
          .filter(
            (c) => c.state === 'fresh' && c.canvases.every((k) => k.ink > 20 && k.named === 'pdf'),
          )
          .map((c) => c.env)
          .sort();
      },
      { message: 'every block is its picture', timeout: 60_000 },
    )
    .toEqual([...UNDRAWN].sort());
  // The footnote is no picture: it is drawn as text at the foot of its page (P15c).
  await expect(page.locator(`${VIEW} .pg-fnl [role="note"]`)).toHaveText(
    /Gaussian and independent of the signal\./,
  );
  const after = await shown(page);
  expect(after.placeholders).toEqual([]);
  // The theorems are no crops: each is drawn as text, its head as the PDF prints it (P32).
  await expect(page.locator(`${GALLEY} .pg-thm-head`)).toHaveText(THEOREMS);
  expect(await page.locator(GALLEY).textContent()).not.toContain('\\begin{');
  expect(await page.locator(GALLEY).textContent()).not.toContain('Appears after the next build');

  // At the PDF's place and height: its top and left on its sheet are the rectangle's, and it is as
  // tall as the rectangle. Within a pixel: the layout keeps 1/64 px, the screen rounds to whole
  // pixels, and the sheets themselves are placed on whole pixels.
  const text = await textIn(
    page,
    build,
    want.map((p) => p[0]!),
  );
  for (const [i, env] of UNDRAWN.entries()) {
    const pieces = want[i]!;
    const crop = after.crops.find((c) => c.env === env)!;
    expect(crop.canvases.length, env).toBe(pieces.length);
    const height = crop.canvases.reduce((h, c) => h + (c.box.bottom - c.box.top), 0);
    expect(
      Math.abs(height - pieces.reduce((h, r) => h + r.h * PX, 0)),
      `${env} height`,
    ).toBeLessThan(1);
    const first = crop.canvases[0]!;
    expect(crop.sheet, `${env} is on a sheet`).not.toBeNull();
    expect(
      Math.abs(first.box.top - crop.sheet!.top - pieces[0]!.y * PX),
      `${env} top`,
    ).toBeLessThan(1.5);
    expect(
      Math.abs(first.box.left - crop.sheet!.left - pieces[0]!.x * PX),
      `${env} left`,
    ).toBeLessThan(1.5);
    // Its name is what the PDF says there, and it tells how to edit it.
    expect(words(text[i]!).length, `${env} has text in the PDF`).toBeGreaterThan(3);
    expect(words(first.name), `${env} is named from the PDF`).toContain(
      words(text[i]!).slice(0, 20),
    );
    expect(first.hint, `${env} says how to edit it`).toContain('Enter to edit the LaTeX');
    expect(first.name).not.toMatch(/\b1 lines\b/);
  }
  expect(overlapping(after)).toEqual([]);
  // The status counts each picture as the PDF's own: none of them is a part "not drawn as in the
  // PDF". (What else it lists is not this spec's: the paragraph that holds the footnote is not on
  // the PDF's lines, which the line map does not prove yet, and the class's look note.)
  expect(await parts(page)).not.toContainEqual(
    expect.stringMatching(
      /(maketitle|title|definition|table|lemma|proof|theorem|corollary|remark|footnote|picture)\b.*(not drawn|older build|drawn over)/i,
    ),
  );
  expect(await wrong(page)).toEqual([]);
});

test('at 320 px the crops are scaled to the column, never cut off', async ({ browser }) => {
  test.setTimeout(420_000);
  const { page, email } = await open(browser, 'pages-unsupported-narrow', 320);
  await importPaper(page, email);
  const { rects } = await settled(page);
  await expect(page.locator(ROOT)).toHaveAttribute('data-reading', '');
  await expect
    .poll(
      async () =>
        (await shown(page)).crops.filter((c) => c.canvases.every((k) => k.ink > 20)).length,
      { message: 'every block is its picture', timeout: 60_000 },
    )
    .toBe(UNDRAWN.length);
  const s = await shown(page);
  // No crop runs past the column, each keeps the shape of its rectangle, and nothing scrolls
  // sideways.
  for (const c of s.crops) {
    const r = rects.find((x) => x.env === c.env)!;
    for (const k of c.canvases) {
      expect(k.box.right, `${c.env} is not cut off`).toBeLessThanOrEqual(s.galley.right + 0.5);
      expect(k.box.left).toBeGreaterThanOrEqual(s.galley.left - 0.5);
      const shape = (k.box.right - k.box.left) / (k.box.bottom - k.box.top);
      expect(Math.abs(shape / (r.w / r.h) - 1), `${c.env} keeps its shape`).toBeLessThan(0.03);
    }
  }
  expect(s.scroll.width).toBeLessThanOrEqual(s.scroll.client);
  expect(overlapping(s)).toEqual([]);
  expect(await wrong(page)).toEqual([]);
});

test('a block the build drew nowhere Pages can find is its place-holder, under nothing, and nothing says "Matches"', async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const { page, email } = await open(browser, 'pages-unsupported-missing');
  // The build's rectangles as the page gets them, less the table's: as if the build had drawn it
  // where the page cannot find it. (Until P32 the lemma's: a theorem is drawn as text now.)
  await page.route('**/projects/*/builds/*/lines', async (route) => {
    const res = await route.fetch();
    if (res.status() !== 200) return route.fulfill({ response: res });
    const map = (await res.json()) as { rects: Rect[] };
    map.rects = map.rects.filter((r) => r.env !== 'table');
    return route.fulfill({ response: res, json: map });
  });
  await importPaper(page, email);
  await settled(page);
  await expect
    .poll(async () => (await shown(page)).placeholders.map((p) => p.env), {
      message: 'the table is its place-holder',
    })
    .toContain('table');
  await expect
    .poll(
      async () =>
        (await shown(page)).crops.filter((c) => c.canvases.every((k) => k.ink > 20)).length,
      { message: 'every other block is its picture', timeout: 60_000 },
    )
    .toBe(UNDRAWN.length - 1);
  const s = await shown(page);
  expect(s.placeholders.map((p) => p.env)).toEqual(['table']);
  expect(overlapping(s)).toEqual([]);
  await expect(page.locator(STATUS)).not.toHaveText(MATCHES);
  await expect(page.locator(STATUS)).toHaveText(/^Approximate/);
  expect(await parts(page)).toContainEqual(
    expect.stringMatching(/a table is not drawn in Pages yet/),
  );
  expect(await wrong(page)).toEqual([]);
});
