// A hard block drawn from the PDF (DESIGN 4.6): TikZ, a table, a figure, a listing, anything the
// projection cannot draw. Its place on the paper is a rectangle of the last good build, cut out of
// the PDF by crops.ts, shown at the size the build gave it (so nothing moves when the picture
// arrives). Four looks, from `cropState`:
//
// - `source`   never built: the block's own source, as text;
// - `fresh`    the picture, nothing else;
// - `stale`    the text was edited: the old picture stays, with a thin progress line under it
//              until the build that includes the edit, which then swaps it in whole;
// - `failed`   that build did not compile: the picture stays, and the line says so and links to
//              the log.
//
// A picture that cannot be drawn leaves what is shown as it was (or the source, if nothing was
// shown yet) and says so. Far from the window, the canvases are emptied but keep their size.
//
// The reference list (P52) is not a picture: where the block gives a `list`, its pieces show the
// PDF's own text, each run where the PDF has it, cut into entries (`drawList`, biblist.ts), and each
// entry is a link to its record. Until the list is read the boxes hold its place; a list that does
// not read as one is shown as its picture.
//
// What a screen reader hears (G1-F8): each piece is an image named by the text the PDF has in its
// rectangle (`text`), and until that is read, or where the PDF has none, by the block's caption or
// title (`name`); described by how to open it ("Enter to edit the LaTeX."). Each keeps the shape
// of its rectangle at any width: where the column is narrower than the picture (the reading layout,
// 400% zoom) it is scaled down to it, never cut off.
import {
  type BuildNow,
  type CropState,
  cropScale,
  cropState,
  type Crops,
  CROP_EDGE,
  painted,
  type Rect,
} from '../crops';
import { type PrintedList, type PrintedRun, type PrintedRow, joined } from '../biblist';
import type { PdfDocLike } from '../pdfdoc';

export type HardPiece = { readonly kind: 'hard' };

export type HardProps = {
  /** The build the pieces are from, and its open PDF. */
  build: string | null;
  doc: Promise<PdfDocLike> | null;
  /** The block's rectangles, one per page (from `matchRects`), or null when it was never built. */
  pieces: readonly Rect[] | null;
  /** blockHash() of the block's text now, and the text itself (for `source`). */
  hash: string;
  source: string;
  build_now: BuildNow;
  /** Where the log of the latest build is, for `failed`. */
  logUrl: string | null;
  /** CSS pixels to a PDF point on the sheet. */
  pxPerPt: number;
  /** False while the block is far from the window. */
  near: boolean;
  env: string;
  /** How far in from the column's left edge a piece is drawn, in CSS pixels (default none). */
  offset?: (piece: Rect) => number;
  /** Its name where the PDF's text is not to be had: its caption or title, or what it is. */
  name?: string;
  /** The text the PDF has in a piece, which names it (`Crops.text`). */
  text?: (piece: Rect) => Promise<string>;
  /** A replacement picture of a different height has taken the old one's place. */
  onHeightChange?: () => void;
  /** The current build's pixels are ready to swap in. */
  painted?: () => void;
  /**
   * Each build's pixels go into fresh canvases, swapped in once all are drawn: for a crop whose
   * text labels change with the build (an ICML title). Other crops repaint in place.
   */
  swapPerBuild?: boolean;
  /** How it is opened, which describes it (default "Enter to edit the LaTeX."). */
  how?: string;
  /**
   * The reference list printed in the pieces, for a bibliography (P52): drawn as its text instead
   * of its picture. Null where it does not read as one: then the picture is drawn.
   */
  list?: (pieces: readonly Rect[]) => Promise<PrintedList | null>;
  /** Where entry `i` of the list links to (its record), or null where that is not known yet. */
  entry?: (i: number) => string | null;
};

/** What a picture of a block is described by: how to open its LaTeX. */
export const HOW = 'Enter to edit the LaTeX.';

/** "1 line", "11 lines". */
export const lines = (n: number) => `${n} ${n === 1 ? 'line' : 'lines'}`;

/** The name of a picture whose text is not to be had: what it is, and that it is the PDF's. */
export const pictureName = (env: string, source: string) =>
  `${env || 'block'} (${lines(source.split('\n').length)} of LaTeX), drawn from the compiled PDF`;

// ---- what a picture is called (G1-F16) ----------------------------------------------------------
//
// A person names a picture by what the PDF prints for it: "Lemma 2.1", "Table 1", "Proof". The
// page says that name when the keyboard arrives on one, in the hint for a key typed on it, in the
// bar over its open LaTeX, and when an edit of it is saved.

/** Floats whose printed name is in their caption ("Table 1: …"), not at their start. */
const FLOATS = /^(?:table|figure|algorithm|listing|lstlisting)\*?$/;
const CAPTION = /\b(Table|Figure|Fig\.|Algorithm|Listing)\s+([0-9]+(?:\.[0-9]+)*[a-z]?)/;
/** A theorem-like head: a word or two with a capital, and its number if it has one. */
const HEAD =
  /^\s*(\p{Lu}[\p{L}-]*(?:\s+\p{Lu}[\p{L}-]*)?)(?:\s+([0-9]+(?:\.[0-9]+)*))?(?=[\s.:(]|$)/u;

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * What the PDF calls a picture of `env`, from the text it prints there (`text`, '' if not read):
 * "Lemma 2.1", "Table 1", "Proof", "Title", "References"; failing that, its environment's name.
 */
export function printedName(env: string, text: string): string {
  if (env === 'maketitle') return 'Title';
  if (/^(?:bibliography|printbibliography|thebibliography)$/.test(env)) return 'References';
  const t = text.normalize('NFKC');
  if (FLOATS.test(env)) {
    const m = CAPTION.exec(t);
    return m ? `${m[1]} ${m[2]}` : cap(env.replace(/\*$/, ''));
  }
  const m = HEAD.exec(t);
  // A head is the environment's own name ("Proof"), or a name with a number ("Theorem 2.2",
  // where the paper's environment is `thm`).
  if (m && (m[2] || m[1]!.toLowerCase() === env.replace(/\*$/, '').toLowerCase()))
    return m[2] ? `${m[1]} ${m[2]}` : m[1]!;
  return cap(env.replace(/\*$/, '')) || 'Block';
}

/** How a sentence names it: "Lemma 2.1", "the title", "the references". */
export const refName = (printed: string) =>
  printed === 'Title' || printed === 'References' ? `the ${printed.toLowerCase()}` : printed;

/** At most `n` characters of `s`, cut at a word, with "…" where it was cut. */
export function clip(s: string, n = 80): string {
  const t = s.replace(/\s+/g, ' ').trim();
  if (t.length <= n) return t;
  const cut = t.lastIndexOf(' ', n);
  return `${t.slice(0, cut > n / 2 ? cut : n).replace(/[\s,.;:]+$/, '')}…`;
}

/**
 * What a picture is said as when the keyboard arrives on it, and its accessible name: its printed
 * name and the start of what the PDF prints there ("Lemma 2.1. For every t ≥ 0 the…", "Table 1:
 * Constants of the filter.", "Title: Stability of…"). `fallback` is its caption or title from the
 * LaTeX, where the PDF's text is not to be had.
 */
export function spokenName(env: string, text: string, fallback: string): string {
  const printed = printedName(env, text);
  const t = text.normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (!t) {
    const said = fallback.replace(/^[^:]*:\s*/, '');
    return said && said !== fallback ? `${printed}: ${clip(said)}` : printed;
  }
  if (FLOATS.test(env)) {
    const m = CAPTION.exec(t);
    return m ? clip(t.slice(m.index)) : `${printed}: ${clip(t)}`;
  }
  if (printed === 'Title' || printed === 'References') return `${printed}: ${clip(t)}`;
  return t.startsWith(printed) ? clip(t) : `${printed}: ${clip(t)}`;
}

/** The first `\label{…}` in a block's LaTeX, or null. */
export const labelOf = (latex: string) => /\\label\s*\{([^{}]*)\}/.exec(latex)?.[1] ?? null;

let made = 0;

export type Hard = {
  el: HTMLElement;
  state(): CropState;
  height(): number;
  ready(): boolean;
  update(props: HardProps): void;
  destroy(): void;
};

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string) => {
  const e = document.createElement(tag);
  e.className = cls;
  return e;
};

// ---- the reference list as printed (P52) --------------------------------------------------------

/** A line box's height for a size, and how far below its top the baseline is (as sheets.ts sets
 * a line: half the line and a third of the size, near enough). */
const boxOf = (sizePx: number) => {
  const h = 1.2 * sizePx;
  return { h, baseline: h / 2 + 0.3 * sizePx };
};

/**
 * Where the rows of one piece are, in pixels from the piece's top: the box from the top of the
 * first to the bottom of the last.
 */
function spanOf(rows: readonly PrintedRow[], r: Rect, px: number) {
  let top = Infinity;
  let bottom = -Infinity;
  for (const { line } of rows) {
    const b = boxOf(line.size * px);
    const t = (line.y - r.y) * px - b.baseline;
    top = Math.min(top, t);
    bottom = Math.max(bottom, t + b.h);
  }
  return { top, bottom };
}

/**
 * The runs of `rows` in `box`, each where the PDF has it: its left edge at the run's, its baseline
 * on the run's, in its size. A run in another face than the list's text at its size is emphasis
 * (BibTeX's `\em`). Between two runs, a space where the PDF leaves a gap, so that the text reads
 * as printed (and the reading layout, which sets the runs inline, keeps its words apart).
 */
function placeRuns(
  box: HTMLElement,
  rows: readonly PrintedRow[],
  r: Rect,
  px: number,
  top: number,
  body: PrintedList['body'],
) {
  rows.forEach(({ line }, n) => {
    if (n > 0 && !box.textContent?.endsWith('-')) box.append(' ');
    let end = -Infinity;
    line.runs.forEach((run: PrintedRun) => {
      if (end > -Infinity && run.x - end > 0.15 * line.size && !/^\s/.test(run.s)) box.append(' ');
      end = run.x + run.w;
      const span = el('span', 'pg-bib-run');
      span.textContent = run.s;
      const size = run.size * px;
      const b = boxOf(size);
      span.style.left = `${(run.x - r.x) * px}px`;
      span.style.top = `${(run.y - r.y) * px - b.baseline - top}px`;
      span.style.fontSize = `${size}px`;
      span.style.lineHeight = `${b.h}px`;
      // Its baseline and width as printed: the page's face is near TeX's, not the same, and
      // where its baseline falls in its box is the face's (`fitRuns`).
      span.dataset.b = String((run.y - r.y) * px - top);
      span.dataset.w = String(run.w * px);
      if (Math.abs(run.size - body.size) < 0.5 && run.font !== body.font)
        span.style.fontStyle = 'italic';
      box.append(span);
    });
  });
}

/**
 * Each run on its baseline and as wide as the PDF has it: the page's face is near TeX's, not the
 * same, and where the baseline falls in a run's box is the face's. Measured with a mark of no size
 * on each run's baseline; all read, then all written (one layout). Not in the reading layout,
 * where the runs are set inline.
 *
 * Only a list that is laid out is measured. In one that is not (its block out of sight, whose
 * content the browser skips, `content-visibility`; or a page not shown) a mark has no box: its
 * baseline read as the window's top, and each run was put as far below its place as the list was
 * below the window, off every sheet (a seven-page paper's references, drawn blank on its page 6).
 * Such a list is left as drawn, and fitted when it is laid out (`fitWhenShown`).
 */
export function fitRuns(root: HTMLElement) {
  if (root.closest('[data-reading]')) return;
  if (root.checkVisibility && !root.checkVisibility({ contentVisibilityAuto: true })) return;
  const runs = [...root.querySelectorAll<HTMLElement>('.pg-bib-run')];
  const marks = runs.map((s) => {
    const mark = document.createElement('span');
    mark.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
    s.prepend(mark);
    return mark;
  });
  const read = runs.map((s, i) => ({
    width: s.offsetWidth,
    baseline: marks[i]!.getBoundingClientRect().bottom - s.getBoundingClientRect().top,
    scale: s.getBoundingClientRect().height / (s.offsetHeight || 1),
  }));
  marks.forEach((m) => m.remove());
  runs.forEach((s, i) => {
    const { width, baseline, scale } = read[i]!;
    const want = Number(s.dataset.w);
    s.style.transform = width > 0 && want > 0 ? `scaleX(${want / width})` : '';
    // (Measured on the screen, where the page may be zoomed: in the run's own pixels.)
    if (s.dataset.b && scale > 0) s.style.top = `${Number(s.dataset.b) - baseline / scale}px`;
  });
}

/**
 * Fit a drawn list's runs (`fitRuns`) whenever it is laid out: when it first is, which is in the
 * frame it is drawn in (its block is always laid out, `.pg-b:has(.pg-bib)` in hardview.ts, so the
 * list is right however the reader comes to it: scrolling, Page Down, a jump); again when it is
 * laid out anew after not being shown; and once the faces have loaded. A resize observer is told
 * after layout and before paint, so no frame shows the runs unfitted. Returns the stop.
 */
export function fitWhenShown(list: HTMLElement): () => void {
  const fit = () => list.isConnected && fitRuns(list);
  const seen = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
  if (seen) seen.observe(list);
  else requestAnimationFrame(fit);
  void document.fonts?.ready.then(fit);
  return () => seen?.disconnect();
}

/**
 * The reference list as the build printed it, in boxes the size of its pieces (P52): its heading,
 * then its entries in the printed order, each a list item whose words are a link to its record
 * (`href(i)`; an entry whose record is not known yet is its words only). An entry that runs on to
 * the next page goes on in the next piece, as the rest of the same entry, not again in the list.
 */
export function drawList(
  list: PrintedList,
  pieces: readonly Rect[],
  o: { pxPerPt: number; offset?: (piece: Rect) => number; href?: (i: number) => string | null },
): HTMLElement {
  const px = o.pxPerPt;
  const root = el('div', 'pg-bib');
  root.setAttribute('role', 'list');
  root.dataset.named = 'pdf';
  const boxes = pieces.map((r) => {
    const box = el('div', 'pg-bib-piece');
    box.style.width = `${r.w * px}px`;
    box.style.height = `${r.h * px}px`;
    const off = o.offset?.(r) ?? 0;
    if (off > 0) box.style.marginLeft = `${off}px`;
    root.append(box);
    return box;
  });
  /** A box over some rows of one piece, from the top of the first to the bottom of the last. */
  const place = (part: HTMLElement, rows: readonly PrintedRow[]) => {
    const piece = rows[0]!.piece;
    const r = pieces[piece]!;
    const { top, bottom } = spanOf(rows, r, px);
    part.style.top = `${top}px`;
    part.style.height = `${bottom - top}px`;
    boxes[piece]!.append(part);
    return { r, top };
  };
  if (list.head.length) {
    const head = el('div', 'pg-bib-head');
    const { r, top } = place(head, list.head);
    placeRuns(head, list.head, r, px, top, list.body);
  }
  list.entries.forEach((entry, i) => {
    const byPiece = new Map<number, PrintedRow[]>();
    for (const row of entry.rows) byPiece.set(row.piece, [...(byPiece.get(row.piece) ?? []), row]);
    [...byPiece.values()].forEach((rows, n) => {
      if (n === 0) {
        const item = el('div', 'pg-bib-item');
        item.setAttribute('role', 'listitem');
        const words = el('a', 'pg-bib-entry');
        words.dataset.i = String(i);
        words.tabIndex = -1;
        const href = o.href?.(i);
        if (href) words.href = href;
        item.append(words);
        const { r, top } = place(item, rows);
        placeRuns(words, rows, r, px, top, list.body);
        // Said as the whole entry, its lines run on as they are read.
        if (byPiece.size > 1) words.setAttribute('aria-label', entry.text);
        return;
      }
      // The rest of an entry on the next page: the same entry, not another item of the list.
      const more = el('div', 'pg-bib-more');
      more.dataset.i = String(i);
      more.setAttribute('aria-hidden', 'true');
      const { r, top } = place(more, rows);
      placeRuns(more, rows, r, px, top, list.body);
    });
  });
  root.dataset.said = [joined(list.head.map((r) => r.line)), ...list.entries.map((e) => e.text)]
    .filter(Boolean)
    .join(' ');
  return root;
}

/** Set where each entry of a drawn list links to, now that its records may be known. */
export function linkList(root: HTMLElement, href: (i: number) => string | null) {
  for (const a of root.querySelectorAll<HTMLAnchorElement>('a.pg-bib-entry')) {
    const to = href(Number(a.dataset.i));
    if (to) a.href = to;
    else a.removeAttribute('href');
  }
}

export function drawHard(crops: Crops, first: HardProps): Hard {
  const root = el('figure', 'pg-hard');
  root.style.margin = '0';
  root.style.position = 'relative';
  const body = el('div', 'pg-hard-body');
  const line = el('div', 'pg-hard-line');
  // How it is opened: the description of each picture, not shown.
  const how = el('span', 'pg-hard-how');
  how.id = `pg-hard-how-${++made}`;
  how.hidden = true;
  // What each crop draws past its right (crops.ts CROP_EDGE): beside it, not in it, so the crop
  // keeps the build's size.
  const edges = el('div', 'pg-hard-edges');
  edges.setAttribute('aria-hidden', 'true');
  root.append(body, line, how, edges);

  let props = first;
  let wanted = 0; // a drawing made for an older request is not painted
  let shown = ''; // the shape of the canvases that are in the page
  let shownHeight = 0;
  let canvases: HTMLCanvasElement[] = [];
  let sourceEl: HTMLPreElement | null = null;
  let broken = false;
  let current: CropState = 'source';
  let paintedBuild: string | null = null;
  /** The reference list shown (P52), or the boxes holding its place; and what it was drawn for. */
  let listEl: HTMLElement | null = null;
  let listFor = '';
  /** Stops fitting the list shown to the PDF's runs (`fitWhenShown`). */
  let stopFit = () => {};
  /** The builds whose list could not be read as one: drawn as their picture. */
  const noList = new Set<string>();
  const dropList = () => {
    stopFit();
    stopFit = () => {};
    listEl?.remove();
    listEl = null;
    listFor = '';
  };

  /** Each painted crop's pixels and how many of their columns are its own (the rest its edge). */
  const pixelsOf = new WeakMap<HTMLCanvasElement, { b: ImageBitmap; own: number }>();
  const paintCanvas = (c: HTMLCanvasElement, b: ImageBitmap, r: Rect, scale: number) => {
    // As renderRect sizes the rectangle alone; what is past it is the edge.
    const own = Math.min(b.width, Math.max(1, Math.ceil(r.w * scale)));
    c.width = own;
    c.height = b.height;
    c.getContext('2d')?.drawImage(b, 0, 0);
    pixelsOf.set(c, { b, own });
  };
  /** The edges of the crops on show, each just right of its crop. */
  const drawEdges = () =>
    edges.replaceChildren(
      ...canvases.flatMap((c) => {
        const got = pixelsOf.get(c);
        if (!got || !c.width || got.b.width <= got.own) return [];
        // Its pixels as an image, not a canvas: a block's drawing is its crops' canvases alone.
        const ink = document.createElement('canvas');
        ink.width = got.b.width - got.own;
        ink.height = got.b.height;
        ink.getContext('2d')?.drawImage(got.b, -got.own, 0);
        const e = el('div', 'pg-hard-edge');
        e.style.cssText = `left:${c.offsetLeft + c.offsetWidth}px;top:${c.offsetTop}px;width:${CROP_EDGE * props.pxPerPt}px;height:${c.offsetHeight}px;background:url(${ink.toDataURL()}) 0 0/100% 100%`;
        return [e];
      }),
    );

  const shapeOf = (pieces: readonly Rect[]) =>
    pieces.map((r) => `${r.page}:${r.w}x${r.h}:${props.offset?.(r) ?? 0}`).join(',') +
    `@${props.pxPerPt}`;

  /**
   * Named by what the PDF says there, once it is read (the picture may come first). Again for
   * each build, as a canvas repainted in place shows the new build's words.
   */
  function name(c: HTMLCanvasElement, r: Rect) {
    const build = props.build ?? '';
    if (c.dataset.namedFor === build) return;
    c.dataset.namedFor = build;
    props.text?.(r).then(
      (said) => {
        if (!said.trim() || c.dataset.namedFor !== build) return;
        c.setAttribute('aria-label', said);
        c.dataset.named = 'pdf';
      },
      () => {},
    );
  }

  /** Canvases for the pieces, sized as the build gave them and empty. */
  function makeCanvases(pieces: readonly Rect[]) {
    const p = props;
    return pieces.map((r) => {
      const c = el('canvas', 'pg-hard-crop');
      c.setAttribute('role', 'img');
      c.setAttribute('aria-label', p.name || pictureName(p.env, p.source));
      c.setAttribute('aria-describedby', how.id);
      c.dataset.named = 'source';
      name(c, r);
      // No pixels until a picture is painted (a canvas starts at 300 by 150).
      c.width = c.height = 0;
      c.style.display = 'block';
      c.style.width = `${r.w * p.pxPerPt}px`;
      c.style.height = `${r.h * p.pxPerPt}px`;
      // The rectangle's shape, kept where the column scales it down (max-width in the reading
      // layout): the height follows the width.
      c.style.aspectRatio = `${r.w} / ${r.h}`;
      c.style.background = '#fff';
      const off = p.offset?.(r) ?? 0;
      if (off > 0) c.style.marginLeft = `${off}px`;
      return c;
    });
  }

  function showSource() {
    edges.replaceChildren();
    canvases.forEach((c) => c.remove());
    canvases = [];
    dropList();
    shown = '';
    shownHeight = 0;
    if (!sourceEl) {
      sourceEl = el('pre', 'pg-hard-source');
      body.append(sourceEl);
    }
    sourceEl.textContent = props.source;
  }

  function note() {
    line.replaceChildren();
    line.removeAttribute('role');
    line.removeAttribute('aria-label');
    line.style.cssText = '';
    if (current === 'stale') {
      line.setAttribute('role', 'progressbar');
      line.setAttribute('aria-label', 'Redrawing after your edit');
      line.style.height = '2px';
      line.style.background =
        'linear-gradient(90deg, transparent, currentColor, transparent) 0 0 / 40% 100% no-repeat';
      line.style.color = '#146ee0';
    } else if (current === 'failed') {
      line.setAttribute('role', 'status');
      if (props.logUrl) {
        const a = el('a', 'pg-hard-log');
        a.href = props.logUrl;
        a.target = '_blank';
        a.rel = 'noreferrer';
        a.textContent = 'This did not compile';
        line.append(a);
      } else line.textContent = 'This did not compile';
    } else if (broken) {
      line.setAttribute('role', 'status');
      line.textContent = 'This picture could not be drawn.';
    }
  }

  function render() {
    const p = props;
    how.textContent = p.how ?? HOW;
    current = cropState({ pieces: p.pieces, hash: p.hash, build: p.build_now });
    root.dataset.state = current;
    const mine = ++wanted;
    if (current === 'source' || !p.pieces) {
      showSource();
      return note();
    }
    note();
    const pieces = p.pieces;
    // Text labels belong to a build even if its crop kept the same dimensions.
    const shape = (p.swapPerBuild ? (p.build ?? '') + ':' : '') + shapeOf(pieces);
    const height = pieces.reduce((sum, r) => sum + r.h * p.pxPerPt, 0);
    if (p.list && p.build && p.doc && !noList.has(p.build)) return showList(p, pieces, mine);
    const same = canvases.length > 0 && shape === shown;
    let target = canvases;
    if (same) canvases.forEach((c, i) => name(c, pieces[i]!));
    else {
      target = makeCanvases(pieces);
      // Nothing on show yet: the empty boxes hold the place. Otherwise the old picture stays
      // until every piece of the new one is ready, and they are swapped in together.
      if (canvases.length === 0) {
        sourceEl?.remove();
        sourceEl = null;
        dropList();
        canvases = target;
        shown = shape;
        shownHeight = height;
        body.append(...target);
      }
    }
    const adopt = () => {
      if (target === canvases) return;
      canvases.forEach((c) => c.remove());
      sourceEl?.remove();
      sourceEl = null;
      dropList();
      canvases = target;
      shown = shape;
      body.append(...target);
      const changed = shownHeight !== height;
      shownHeight = height;
      if (changed) p.onHeightChange?.();
    };
    if (!p.build || !p.doc) return adopt();
    if (!p.near) {
      // Far: free the pixels, keep the size.
      canvases.forEach((c) => c.width && (c.width = c.height = 0));
      edges.replaceChildren();
      return adopt();
    }
    const doc = p.doc;
    const build = p.build;
    let waiting = pieces.length;
    pieces.forEach((r, i) => {
      const c = target[i]!;
      const done = (b: ImageBitmap) => {
        paintCanvas(c, b, r, scale);
        if (--waiting === 0) {
          adopt();
          drawEdges();
          if (paintedBuild !== build) {
            paintedBuild = build;
            p.painted?.();
          }
          if (broken) {
            broken = false;
            note();
          }
        }
      };
      const scale = cropScale(p.pxPerPt, window.devicePixelRatio, r);
      const have = crops.peek(build, painted(r), scale);
      if (have) return done(have);
      crops.draw(build, doc, painted(r), scale).then(
        (b) => mine === wanted && done(b),
        () => {
          if (mine !== wanted) return;
          // What is shown stays; if nothing is, the source is.
          broken = true;
          if (!canvases.some((c) => c.width)) {
            showSource();
          }
          note();
        },
      );
    });
  }

  /**
   * The reference list instead of its picture (P52): the boxes hold its place until it is read,
   * and the list of the build before stays until this build's is. Read, it is drawn and its runs
   * fitted to the widths the PDF has them at; not read as a list, the picture is drawn.
   */
  function showList(p: HardProps, pieces: readonly Rect[], mine: number) {
    const build = p.build!;
    const key = `${build}|${shapeOf(pieces)}`;
    const height = pieces.reduce((sum, r) => sum + r.h * p.pxPerPt, 0);
    if (listEl && listFor === key) {
      if (p.entry) linkList(listEl, p.entry);
      return;
    }
    if (!listEl && canvases.length === 0) {
      sourceEl?.remove();
      sourceEl = null;
      listEl = el('div', 'pg-bib-wait');
      listEl.style.height = `${height}px`;
      body.append(listEl);
      shownHeight = height;
    }
    const fallBack = () => {
      if (mine !== wanted) return;
      noList.add(build);
      render();
    };
    p.list!(pieces).then((list) => {
      if (mine !== wanted) return;
      if (!list) return fallBack();
      const made = drawList(list, pieces, { pxPerPt: p.pxPerPt, offset: p.offset, href: p.entry });
      edges.replaceChildren();
      canvases.forEach((c) => c.remove());
      canvases = [];
      sourceEl?.remove();
      sourceEl = null;
      dropList();
      made.dataset.build = build;
      listEl = made;
      listFor = key;
      shown = shapeOf(pieces);
      body.append(made);
      stopFit = fitWhenShown(made);
      const changed = shownHeight !== height;
      shownHeight = height;
      if (changed) p.onHeightChange?.();
      if (paintedBuild !== build) {
        paintedBuild = build;
        p.painted?.();
      }
      if (broken) {
        broken = false;
        note();
      }
    }, fallBack);
  }

  render();
  return {
    el: root,
    state: () => current,
    height: () => shownHeight,
    ready: () => paintedBuild !== null && paintedBuild === props.build,
    update(next) {
      const rebuilt = next.build !== props.build || next.pieces !== props.pieces;
      props = next;
      if (rebuilt) broken = false;
      render();
    },
    destroy() {
      wanted++;
      stopFit();
      root.remove();
    },
  };
}

/** The reach of "near": 1.5 screens above and below what is in sight, in every box that scrolls. */
export const NEAR_MARGIN = '150% 0px';

/**
 * Tell `onChange` when `el` comes within 1.5 screens of the window (or `root`). Returns the stop.
 *
 * Pages sits in a pane that scrolls by itself (the editor's section, inside the window). An
 * observer cuts what it sees to every box that scrolls between the target and the root, and
 * `rootMargin` widens the root only: a block just under the pane's bottom edge was "far", however
 * near, and its picture was never painted until it was scrolled to. `scrollMargin` widens each of
 * those boxes by the same reach.
 */
export function watchNear(
  target: Element,
  onChange: (near: boolean) => void,
  root: Element | null = null,
): () => void {
  const watch = new IntersectionObserver(
    (seen) => onChange(seen[seen.length - 1]!.isIntersecting),
    { root, rootMargin: NEAR_MARGIN, scrollMargin: NEAR_MARGIN },
  );
  watch.observe(target);
  return () => watch.disconnect();
}
