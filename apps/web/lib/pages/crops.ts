// Crops (DESIGN 4.6): a block the page cannot draw itself (TikZ, a table, a figure) is shown as
// the rectangle of the last compiled PDF that the build found for it, drawn with pdf.js at the
// size and sharpness it is shown at, and kept as an ImageBitmap in a small least-recently-used
// cache. Three pure parts and one that does the work:
//
// - `matchRects`: which rectangles belong to which block of the text as it is now (the carry
//   test: the same hash, or else the same place among the leftovers);
// - `cropState`: whether what is shown is fresh, stale (the block was edited since the build) or
//   failed (the build that includes the edit did not compile);
// - `CropCache`: the bitmaps, at most `LIMIT`, closed when they fall out;
// - `Crops`: draws a rectangle on request, once for each build, block and size, and reads the
//   text the PDF has in it (`textIn`), which is what a screen reader is told it shows (G1-F8).
import type { BlockRect } from '@paperweave/latex';
import { type OperatorList, type PdfRule, rulesOf } from './pdf-rules';
import type { PdfDocLike, PdfPageLike } from './pdfdoc';

/** A block's rectangle on one page of a build (`BlockRect` of @paperweave/latex, as served). */
export type Rect = {
  file: string;
  from: number;
  to: number;
  hash: string;
  env: string;
  n: number;
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  fit?: BlockRect['fit'];
};

/** A hard block of the text as it is now. */
export type HardBlock = { file: string; from: number; env: string; hash: string };

/** The crops kept decoded (DESIGN 4.2). */
export const LIMIT = 24;
/** A crop's picture is never more than this many pixels: a canvas beyond it fails or crawls. */
export const MAX_PIXELS = 12_000_000;

/**
 * How far past its rectangle's right edge a crop is drawn, in PDF points: as far as the sheet
 * leaves to the page (sheets.ts `furnitureHole`), whose furniture draws the PDF beyond it. So a
 * line TeX could not fit (an overfull box), printed past its column, shows whole: the crop draws
 * it to here, the furniture from here.
 */
export const CROP_EDGE = 3;

/** The rectangle a crop paints: its own and `CROP_EDGE` more to the right. */
export const painted = <R extends Pick<Rect, 'w'>>(r: R): R => ({ ...r, w: r.w + CROP_EDGE });

// ---------------------------------------------------------------- which rectangles

/**
 * The pieces (one per page) of each block, from the last good build's rectangles. A block whose
 * hash is a rectangle's hash takes it (the nearest to where it stands, if the text has the same
 * block twice). A block that has been edited takes the rectangle left over in its place: the
 * i-th unclaimed block of its file and environment takes the i-th unclaimed group of rectangles,
 * and only if there are as many of the one as the other. Anything else has none and shows its
 * source: a wrong picture is worse than none.
 */
export function matchRects(
  blocks: readonly HardBlock[],
  rects: readonly Rect[],
): (Rect[] | null)[] {
  const groups = new Map<number, Rect[]>();
  for (const r of rects) groups.set(r.n, [...(groups.get(r.n) ?? []), r]);
  for (const [n, g] of groups) {
    g.sort((a, b) => a.page - b.page || a.y - b.y);
    // A title across the columns, and lines \maketitle set in one column under it on the same
    // page (acmart's "Abstract" and keywords, with the abstract's own text between): the picture
    // is the part across the columns, set where it is printed (P15b).
    if (g.length > 1 && g[0]!.fit === 'text' && g.every((r) => r.page === g[0]!.page))
      groups.set(n, [g[0]!]);
  }
  const all = [...groups.values()].sort((a, b) => a[0]!.from - b[0]!.from);
  const out: (Rect[] | null)[] = blocks.map(() => null);
  const taken = new Set<Rect[]>();
  blocks.forEach((b, i) => {
    let best: Rect[] | undefined;
    for (const g of all) {
      const r = g[0]!;
      if (taken.has(g) || r.file !== b.file || r.hash !== b.hash) continue;
      if (!best || Math.abs(r.from - b.from) < Math.abs(best[0]!.from - b.from)) best = g;
    }
    if (best) {
      taken.add(best);
      out[i] = best;
    }
  });
  const key = (file: string, env: string) => `${file}\0${env}`;
  const left = new Map<string, number[]>();
  blocks.forEach((b, i) => {
    if (!out[i]) left.set(key(b.file, b.env), [...(left.get(key(b.file, b.env)) ?? []), i]);
  });
  for (const [k, mine] of left) {
    const theirs = all.filter((g) => !taken.has(g) && key(g[0]!.file, g[0]!.env) === k);
    if (mine.length !== theirs.length) continue;
    mine.sort((a, b) => blocks[a]!.from - blocks[b]!.from);
    mine.forEach((i, j) => (out[i] = theirs[j]!));
  }
  return out;
}

// ---------------------------------------------------------------- state

/** How the latest build stands: running, the one that includes the text as it is now, or failed. */
export type BuildNow = 'building' | 'done' | 'failed';

/**
 * What a block shows. `source`: it was never built, so its source. `fresh`: the picture is of
 * this very text. `stale`: the text was edited; the old picture stays, with a thin progress line
 * until the build that includes the edit. `failed`: that build did not compile; the picture stays
 * and the line becomes "This did not compile", linked to the log.
 */
export type CropState = 'source' | 'fresh' | 'stale' | 'failed';

export function cropState(input: {
  pieces: readonly Rect[] | null;
  /** blockHash() of the block's text now. */
  hash: string;
  build: BuildNow;
}): CropState {
  const { pieces, hash, build } = input;
  if (!pieces || pieces.length === 0) return 'source';
  if (pieces[0]!.hash === hash) return 'fresh';
  return build === 'failed' ? 'failed' : 'stale';
}

// ---------------------------------------------------------------- cache

type Held = { bitmap: ImageBitmap; bytes: number };

/** Bitmaps by key, the least recently used closed when there are more than `limit`. */
export class CropCache {
  private readonly held = new Map<string, Held>();
  readonly limit: number;
  constructor(limit = LIMIT) {
    this.limit = limit;
  }

  get(key: string): ImageBitmap | undefined {
    const h = this.held.get(key);
    if (!h) return undefined;
    this.held.delete(key);
    this.held.set(key, h);
    return h.bitmap;
  }

  set(key: string, bitmap: ImageBitmap) {
    this.held.get(key)?.bitmap.close();
    this.held.delete(key);
    this.held.set(key, { bitmap, bytes: bitmap.width * bitmap.height * 4 });
    while (this.held.size > this.limit) {
      const [oldest, h] = this.held.entries().next().value as [string, Held];
      this.held.delete(oldest);
      h.bitmap.close();
    }
  }

  /** Let go of every bitmap of a build (its PDF is no longer the one shown). */
  dropBuild(build: string) {
    for (const [k, h] of this.held)
      if (k.startsWith(`${build}|`)) {
        h.bitmap.close();
        this.held.delete(k);
      }
  }

  get size() {
    return this.held.size;
  }
  /** What the bitmaps hold, at 4 bytes a pixel. */
  get bytes() {
    let n = 0;
    for (const h of this.held.values()) n += h.bytes;
    return n;
  }
  clear() {
    for (const h of this.held.values()) h.bitmap.close();
    this.held.clear();
  }
}

// ---------------------------------------------------------------- drawing

/** Pixels per PDF point worth drawing at: quarter steps, so that a small zoom is the same crop. */
export function cropScale(pxPerPt: number, dpr: number, rect: Pick<Rect, 'w' | 'h'>): number {
  const want = Math.max(0.25, Math.round(pxPerPt * Math.min(dpr || 1, 2) * 4) / 4);
  const room = Math.sqrt(MAX_PIXELS / Math.max(1, rect.w * rect.h));
  return Math.min(want, room);
}

// ---------------------------------------------------------------- text

/** A run of a PDF page's text as pdf.js gives it: its characters and where its baseline starts. */
export type TextItem = { str: string; transform: number[]; width?: number };

/**
 * The text of a page that is inside a rectangle, in reading order: each run whose baseline starts
 * in it (a point of slack each way: a run starts at its ink, the rectangle at its boxes), lines
 * top to bottom and runs left to right, one space between runs. `view` is the page's box in PDF
 * points, whose origin is at the bottom (pdf.js `page.view`); the rectangle's is at the top.
 */
export function textInRect(
  page: { view: readonly number[]; items: readonly TextItem[] },
  rect: Pick<Rect, 'x' | 'y' | 'w' | 'h'>,
): string {
  const top = page.view[3] ?? 0;
  const inside = page.items
    .map((it) => ({ s: it.str, x: it.transform[4] ?? 0, y: top - (it.transform[5] ?? 0) }))
    .filter(
      (it) =>
        it.s.trim() &&
        it.x >= rect.x - 1 &&
        it.x <= rect.x + rect.w &&
        it.y >= rect.y - 1 &&
        it.y <= rect.y + rect.h + 1,
    );
  // A run whose baseline is within 2 points of the line's is on it (a superscript is higher).
  inside.sort((a, b) => (Math.abs(a.y - b.y) > 2 ? a.y - b.y : a.x - b.x));
  return inside
    .map((it) => it.s.trim())
    .join(' ')
    .replace(/\s+/g, ' ');
}

const keyOf = (build: string, r: Rect, scale: number) =>
  `${build}|${r.n}|${r.page}|${r.x},${r.y},${r.w},${r.h}|${scale}`;

function surface(w: number, h: number): HTMLCanvasElement | OffscreenCanvas {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/**
 * Paint a rectangle of a page (PDF points from its top-left) at `scale` pixels to the point onto
 * `canvas`, sized to it: the page is rendered through a viewport that moves the rectangle's corner
 * to the canvas's, so only the rectangle is painted.
 */
export async function renderRect(
  page: PdfPageLike,
  rect: Pick<Rect, 'x' | 'y' | 'w' | 'h'>,
  scale: number,
  canvas: HTMLCanvasElement | OffscreenCanvas = surface(1, 1),
) {
  canvas.width = Math.max(1, Math.ceil(rect.w * scale));
  canvas.height = Math.max(1, Math.ceil(rect.h * scale));
  const viewport = page.getViewport({ scale, offsetX: -rect.x * scale, offsetY: -rect.y * scale });
  await page.render({ canvas, viewport }).promise;
  return canvas;
}

/** What a page of a build prints that a crop is placed by: its box, its text and its rules. */
export type Printed = { view: number[]; runs: TextItem[]; rules: PdfRule[] };

/** Draws crops from a build's document, once for each build, rectangle and size. */
export class Crops {
  private readonly pending = new Map<string, Promise<ImageBitmap>>();
  readonly cache: CropCache;
  constructor(cache = new CropCache()) {
    this.cache = cache;
  }

  private readonly texts = new Map<string, Promise<string>>();

  /**
   * The text the PDF has in a rectangle (`textInRect`), once for each build and rectangle: '' where
   * the page has no text to give.
   */
  text(build: string, doc: Promise<PdfDocLike>, rect: Rect): Promise<string> {
    const key = `${build}|${rect.page}|${rect.x},${rect.y},${rect.w},${rect.h}`;
    let job = this.texts.get(key);
    if (!job) {
      job = (async () => {
        const page = await (await doc).getPage(rect.page);
        if (!page.getTextContent || !page.view) return '';
        const { items } = await page.getTextContent();
        const runs = items.filter((it): it is TextItem => 'str' in it);
        return textInRect({ view: page.view, items: runs }, rect);
      })();
      // Not kept if it failed: the next ask tries again.
      job.catch(() => this.texts.delete(key));
      this.texts.set(key, job);
      if (this.texts.size > 400) this.texts.delete(this.texts.keys().next().value!);
    }
    return job;
  }

  private readonly pages = new Map<string, Promise<Printed>>();

  /**
   * A page's box, text and rules (pdf-rules.ts `rulesOf`), once for each build and page: none
   * where the page has none to give.
   */
  printed(build: string, doc: Promise<PdfDocLike>, n: number): Promise<Printed> {
    const key = `${build}|${n}`;
    let job = this.pages.get(key);
    if (!job) {
      job = (async () => {
        const page = (await (await doc).getPage(n)) as PdfPageLike & {
          getOperatorList?(): Promise<OperatorList>;
        };
        const view = page.view ?? [0, 0, 0, 0];
        const [content, ops] = await Promise.all([
          page.getTextContent?.(),
          page.getOperatorList?.(),
        ]);
        const runs = (content?.items ?? []).filter((it): it is TextItem => 'str' in it);
        return { view, runs, rules: ops ? rulesOf(ops, view) : [] };
      })();
      job.catch(() => this.pages.delete(key));
      this.pages.set(key, job);
      if (this.pages.size > 64) this.pages.delete(this.pages.keys().next().value!);
    }
    return job;
  }

  /** Let go of the texts of a build that is no longer shown. */
  dropTexts(build: string) {
    for (const k of this.texts.keys()) if (k.startsWith(`${build}|`)) this.texts.delete(k);
    for (const k of this.pages.keys()) if (k.startsWith(`${build}|`)) this.pages.delete(k);
  }

  /** The bitmap if it is already there. */
  peek(build: string, rect: Rect, scale: number): ImageBitmap | undefined {
    return this.cache.get(keyOf(build, rect, scale));
  }

  /**
   * The rectangle drawn at `scale` pixels to the point: the page is rendered through a viewport
   * that moves the rectangle's corner to the canvas's, so only the rectangle is painted.
   * Rejects if the page cannot be drawn.
   */
  draw(build: string, doc: Promise<PdfDocLike>, rect: Rect, scale: number): Promise<ImageBitmap> {
    const key = keyOf(build, rect, scale);
    const have = this.cache.get(key);
    if (have) return Promise.resolve(have);
    const going = this.pending.get(key);
    if (going) return going;
    const job = (async () => {
      const page = await (await doc).getPage(rect.page);
      const canvas = await renderRect(page, rect, scale);
      const bitmap = await createImageBitmap(canvas);
      this.cache.set(key, bitmap);
      return bitmap;
    })();
    this.pending.set(key, job);
    const done = () => this.pending.delete(key);
    job.then(done, done);
    return job;
  }
}
