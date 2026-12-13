// Pages, what is drawn on the sheets, read from the screen as the reader sees it: every row of
// text and every picture, by sheet, top to bottom (`drawn`), and a paper settled on its build
// (`settledPaper`, `settledOn`). Shared by the specs that hold the page to the PDF
// (pages-pagebreaks.spec.ts) and that hold pictures clear of the text (pages-clear.spec.ts).
import { expect, type Page } from '@playwright/test';
import { lineMapNext, pdfText } from '../../apps/workers/src/linemap';
import type { BlockRect } from '../../packages/latex/src/blockrects.ts';
import type { LineMap } from '../../packages/latex/src/linemap.ts';
import { blobStore } from '../../packages/server/src/blobs';
import { connect } from '../../packages/server/src/db';
import { atRest, choosePages, PAGES_STATUS, person, run } from './helpers';
import { signInWithPaper } from './review-kit';

export const VIEW = '[data-testid="pages-view"]';
export const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;
export const ROOT = `${VIEW} .pg-root`;
export const STATUS = PAGES_STATUS;
/** CSS pixels to the PDF point, as the sheets are drawn (apps/web/lib/pages/sheets.ts). */
export const PX = 96 / 72;

type B = { id: string; status: string; stale: boolean };
const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;
export const builds = async (page: Page) =>
  (await (await page.request.get(`/projects/${projectOf(page)}/builds`)).json()) as {
    latest: B | null;
  };

/** Run the worker's line-map job until it has nothing left to map (as the worker would). */
export async function mapBuilds() {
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

/** The letters and digits of a text, in one spelling: what the PDF and the page both print. */
export const norm = (s: string) =>
  s
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}]/gu, '')
    .toLowerCase();

/** What the build made: its line map with the rectangles, and the first words of each PDF page. */
export type Built = { build: string; map: LineMap & { rects: BlockRect[] }; tops: string[] };

/**
 * A paper imported and open in Pages, settled on its build: the build has succeeded, its line map
 * is made, the page is settled on it with the text the build printed, and nothing is still to move.
 */
export async function settledPaper(
  browser: Parameters<typeof person>[0],
  paper: { name: string; files: { path: string; text: string | Buffer }[] },
  who = `pagebreaks-${paper.name}`,
  pictures = '[data-crop]',
): Promise<{ page: Page; email: string } & Built> {
  const { page, email } = await person(browser, who);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInWithPaper(page, email, `${who} ${run}`, paper.files);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  // A paper in two columns or several files opens in Source (lib/pages/opens.ts).
  await choosePages(page);
  return { page, email, ...(await settledOn(page, '', pictures)) };
}

/**
 * A paper imported and open in Pages with its own look held back until `release`: its build has
 * succeeded, its line map is made and the page is settled on it, drawn in the class's checked-in
 * look (`data-look` pending). The look arrives when the test says, to land while a field is open
 * (P20, FIELDOPEN-PARTS).
 */
export async function lookHeldPaper(
  browser: Parameters<typeof person>[0],
  paper: { name: string; files: { path: string; text: string | Buffer }[] },
  who: string,
): Promise<{ page: Page; release: () => void }> {
  const { page, email } = await person(browser, who);
  await page.setViewportSize({ width: 1280, height: 900 });
  let release = () => {};
  const look = new Promise<void>((r) => (release = r));
  await page.route('**/projects/*/builds/*/look', async (route) => {
    await look;
    await route.fallback();
  });
  await signInWithPaper(page, email, `${who} ${run}`, paper.files);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  let build = '';
  await expect
    .poll(
      async () => {
        const b = (await builds(page)).latest;
        if (b?.status !== 'succeeded' || b.stale) return b?.status ?? 'waiting';
        await mapBuilds();
        const res = await page.request.get(`/projects/${projectOf(page)}/builds/${b.id}/lines`);
        if (res.status() !== 200) return `no line map yet (${res.status()})`;
        build = b.id;
        return 'mapped';
      },
      {
        message: 'the paper has built, and the build has a line map',
        timeout: 240_000,
        intervals: [500],
      },
    )
    .toBe('mapped');
  await expect(page.locator(ROOT)).toHaveAttribute('data-settled', build, { timeout: 90_000 });
  await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'pending');
  return { page, release };
}

/** Wait until the page's own check has finished and found no hidden rows. */
export async function expectNoHiddenRows(page: Page, options?: { timeout: number }) {
  const root = page.locator(ROOT);
  await expect(root, 'the page has checked for hidden rows (data-cover="0")').toHaveAttribute(
    'data-cover',
    '0',
    options,
  );
  await expect(root).not.toHaveAttribute('data-hidden', /./, options);
}

/**
 * The paper open in Pages on `page` is settled on its latest build (see `settledPaper`); `after`:
 * a build later than that one, of the text as it is now. `pictures`: the blocks that must be drawn
 * from the build (every one, unless a spec names those it is about). `status`: what the status
 * then says (that it matches the PDF, or how nearly, unless a spec names what it says). `hidden`:
 * the lines the page's own check names hidden, on its root (covered.ts, `data-hidden`; none,
 * unless a spec names them). The status said them before (the owner's decision of 9 December:
 * the person is not told).
 */
export async function settledOn(
  page: Page,
  after = '',
  pictures = '[data-crop]',
  status: RegExp = /^(Matches the PDF|Approximate: )/,
  hidden: RegExp | null = null,
): Promise<Built> {
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false', { timeout: 60_000 });
  // The latest build, of the text as it is, and its line map: a build made while a co-author was
  // still typing is followed by another, and has no map of its own.
  let build = '';
  let map: Built['map'] | null = null;
  await expect
    .poll(
      async () => {
        const b = (await builds(page)).latest;
        if (b?.status !== 'succeeded' || b.stale || b.id === after) return b?.status ?? 'waiting';
        await mapBuilds();
        const res = await page.request.get(`/projects/${projectOf(page)}/builds/${b.id}/lines`);
        if (res.status() !== 200) return `no line map yet (${res.status()})`;
        [build, map] = [b.id, (await res.json()) as Built['map']];
        return 'mapped';
      },
      {
        message: 'the paper has built, and the build has a line map',
        timeout: 240_000,
        intervals: [500],
      },
    )
    .toBe('mapped');
  const base = `/projects/${projectOf(page)}/builds/${build}`;
  await expect(page.locator(ROOT)).toHaveAttribute('data-settled', build, { timeout: 90_000 });
  await expect(page.locator(ROOT)).toHaveAttribute('data-printed', build, { timeout: 60_000 });
  await atRest(page);
  await expect(page.locator(STATUS)).toHaveText(status, { timeout: 90_000 });
  if (hidden)
    await expect(page.locator(ROOT)).toHaveAttribute('data-hidden', hidden, { timeout: 90_000 });
  else await expectNoHiddenRows(page);
  // Every picture is the build's: drawn, and named by what the PDF prints there. (The reference
  // list is drawn as the PDF's text, P52: read from the build in the same way.)
  const crops = page.locator(`${GALLEY} > ${pictures}:not(.pg-covered)`);
  await expect
    .poll(
      () =>
        crops.evaluateAll((els) =>
          els.every(
            (e) =>
              (e as HTMLElement).dataset.state === 'fresh' &&
              !!e.querySelector('canvas[data-named="pdf"], .pg-bib[data-named="pdf"]'),
          ),
        ),
      { message: 'the pictures are drawn from the build', timeout: 60_000 },
    )
    .toBe(true);
  await atRest(page);

  // The PDF itself: the first words of each page (its topmost line of text).
  const pdf = await page.request.get(`${base}/pdf`);
  expect(pdf.status()).toBe(200);
  const tops = (await pdfText(new Uint8Array(await pdf.body()))).map((p) => {
    const rows = new Map<number, { x: number; str: string }[]>();
    for (const item of p.items) {
      if (!norm(item.str)) continue;
      const y = Math.round(p.view[3]! - item.transform[5]!);
      rows.set(y, [...(rows.get(y) ?? []), { x: item.transform[4]!, str: item.str }]);
    }
    const top = Math.min(...rows.keys());
    return rows
      .get(top)!
      .sort((a, b) => a.x - b.x)
      .map((i) => i.str)
      .join(' ');
  });
  return { build, map: map!, tops };
}

/** A thing drawn on a sheet: a row of text, or a picture; places in points from the sheet's top. */
export type Drawn = {
  kind: 'row' | 'picture' | 'display';
  sheet: number;
  top: number;
  bottom: number;
  /** What it prints (a picture: what the PDF prints there, as the page names it). */
  text: string;
  /** A picture's environment. */
  env?: string;
  /** A row of a block on the build's lines. */
  pinned?: boolean;
  /** A row's width as drawn, in CSS pixels. */
  width?: number;
  /**
   * Whether the reader sees it: what is drawn on top at its middle, of all that the galley draws,
   * is its own block (not another block's box over it, and not cut off by its own block's box).
   * Not said of what is outside the window.
   */
  seen?: boolean;
};

/**
 * Rows of text under a picture on the same sheet: each with the picture and by how many points
 * they overlap. A row may reach a little into a picture's box (a line box is taller than its ink).
 */
export const covered = (things: Drawn[], least = 4) =>
  things
    .filter((t) => t.kind === 'picture')
    .flatMap((pic) =>
      things
        .filter((t) => t.kind === 'row' && t.sheet === pic.sheet)
        .map((row) => ({
          row: row.text,
          picture: pic.env ?? pic.text,
          sheet: pic.sheet,
          over: Math.min(row.bottom, pic.bottom) - Math.max(row.top, pic.top),
        }))
        .filter((c) => c.over >= least),
    );

/** What the reader cannot see of what is in the window: another block is over it, or it is cut off. */
export const unseen = (things: Drawn[]) =>
  things
    .filter((t) => t.seen === false)
    .map((t) => `page ${t.sheet}, ${t.kind} at ${t.top.toFixed(1)} pt: ${t.text.slice(0, 50)}`);

/**
 * Every two things on a sheet whose ink overlaps by `least` points or more (rows of text are a
 * little taller than their leading: two lines of a paragraph overlap by a point or two).
 */
export const overlapping = (things: Drawn[], least = 4) =>
  things.flatMap((a, i) =>
    things
      .slice(i + 1)
      .filter(
        (b) =>
          b.sheet === a.sheet && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) >= least,
      )
      .map(
        (b) =>
          `page ${a.sheet}: ${a.kind} “${a.text.slice(0, 30)}” and ${b.kind} “${b.text.slice(0, 30)}”`,
      ),
  );

/** Everything drawn on the sheets, as the reader sees it: by sheet, top to bottom. */
export async function drawn(page: Page): Promise<Drawn[]> {
  const things = await page.evaluate(
    ({ VIEW, GALLEY }) => {
      const sheets = [...document.querySelectorAll<HTMLElement>(`${VIEW} .pg-sheet`)].map((s) => ({
        n: Number(s.dataset.page),
        r: s.getBoundingClientRect(),
      }));
      const words = (el: Node): string => {
        if (el.nodeType === 3) return el.nodeValue ?? '';
        if (!(el instanceof Element) || el.classList.contains('katex-mathml')) return '';
        return (
          [...el.childNodes].map(words).join('') +
          (el.classList.contains('pg-hnum') || el.classList.contains('pg-thm-head') ? ' ' : '')
        );
      };
      const out: Omit<Drawn, 'top' | 'bottom'>[] & { top: number; bottom: number }[] = [];
      const galley = document.querySelector(GALLEY)!;
      /** Whether the point is the block's to the reader (see `Drawn.seen`). */
      const seenAt = (block: Element, x: number, y: number) => {
        if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return undefined;
        const top = document
          .elementsFromPoint(x, y)
          .find((e) => galley.contains(e) && e !== galley);
        return top ? block.contains(top) : undefined;
      };
      const add = (
        kind: Drawn['kind'],
        r: { top: number; bottom: number; left: number; right: number },
        text: string,
        block: Element,
        more: Partial<Drawn> = {},
      ) => {
        const mid = (r.top + r.bottom) / 2;
        const sheet = sheets.find((s) => mid >= s.r.top && mid < s.r.bottom);
        if (!sheet) return;
        const seen = seenAt(block, r.left + Math.min(30, (r.right - r.left) / 2), mid);
        out.push({
          kind,
          sheet: sheet.n,
          top: r.top - sheet.r.top,
          bottom: r.bottom - sheet.r.top,
          text: text.replace(/[\u200b\u2060]/g, '').replace(/\s+/g, ' '),
          ...(seen === undefined ? {} : { seen }),
          ...more,
        } as never);
      };
      for (const el of galley.children) {
        if (!(el instanceof HTMLElement) || el.classList.contains('pg-covered')) continue;
        if (el.dataset.crop) {
          const canvas = el.querySelector('canvas.pg-hard-crop');
          if (canvas)
            add(
              'picture',
              canvas.getBoundingClientRect(),
              canvas.getAttribute('aria-label') ?? '',
              el,
              { env: el.dataset.crop },
            );
          // The reference list, drawn as the PDF's text where the PDF has it (P52): its box is
          // the PDF's, as a picture's is, and no row of the text may be under it either.
          const list = el.querySelector<HTMLElement>('.pg-bib');
          if (list)
            add('picture', list.getBoundingClientRect(), list.dataset.said ?? '', el, {
              env: el.dataset.crop,
            });
          continue;
        }
        if (el.classList.contains('pw-m-d')) {
          const ink = el.querySelector('.katex-html') ?? el;
          add('display', ink.getBoundingClientRect(), '', el);
          continue;
        }
        const pieces = [...el.querySelectorAll<HTMLElement>('[data-line]')];
        if (!pieces.length) {
          const r = el.getBoundingClientRect();
          // The abstract's heading: a box that prints its word. Not what prints nothing.
          if (r.height > 1 && words(el).trim()) add('row', r, words(el), el);
          continue;
        }
        const pinned = el.hasAttribute('data-pinned');
        // The pieces of a line (its text, and each formula, reference or macro in it) are side by
        // side: a piece whose middle is below the row so far starts the next row.
        let row: { top: number; bottom: number; left: number; right: number; text: string } | null =
          null;
        // A heading's number, a theorem's head (P32): drawn at the start of the first row.
        const number = el.querySelector('.pg-hnum, .pg-thm-head');
        for (const piece of pieces) {
          for (const r of piece.getClientRects()) {
            if (r.height <= 1 || r.width <= 0) continue;
            const mid = (r.top + r.bottom) / 2;
            if (row && mid < row.bottom && mid > row.top) {
              row.text += words(piece);
              row.right = Math.max(row.right, r.right);
              continue;
            }
            if (row) add('row', row, row.text, el, { pinned, width: row.right - row.left });
            row = {
              top: r.top,
              bottom: r.bottom,
              left: r.left,
              right: r.right,
              text: (row || !number ? '' : words(number)) + words(piece),
            };
            break;
          }
        }
        if (row) add('row', row, row.text, el, { pinned, width: row.right - row.left });
      }
      return out as unknown as Drawn[];
    },
    { VIEW, GALLEY },
  );
  return things
    .map((t) => ({ ...t, top: t.top / PX, bottom: t.bottom / PX }))
    .sort((a, b) => a.sheet - b.sheet || a.top - b.top);
}
