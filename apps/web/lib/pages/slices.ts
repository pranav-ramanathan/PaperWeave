// Pages: the galley cut into slices (DESIGN 4.2, "Galley and slices", as the view spike changed
// it: docs/pages-spike-view.md, changes 1 and 2).
//
// The galley is one column of blocks, laid out by the browser. A slice is one column of one page:
// slice k is shown at `target(k)`. Every slice is exactly one column high in the galley (`colH`),
// slice k starting at k·colH, so the offset that moves slice k into place never depends on the
// text and its style rule is written once (`sliceRules`). What makes a column hold less than a
// full column (a page ended early before a heading, a widow kept back) is room left in the galley:
//
// - a block that starts a slice gets padding above it down to the slice's head;
// - a block split across slices keeps one DOM box; its lines after each split are moved to the
//   next slice's head by a jump in the flow inside the box (lines.ts), and the box is made as much
//   taller as the column it left had room, so that the blocks after it stay on the grid.
//
// Where each page ends is the paginator's (`packages/layout/src/paginate.ts`): this file only
// turns its slices of any length into slices of one length.
//
// A block a build proved is set where the build set it (`packages/layout/src/settled.ts`, DESIGN
// 4.2 "Vertical glue"): its first row where its padding puts it (a margin above it where that is
// less than nothing: TeX's lines are a little closer than the look's), and each row after it by a
// jump in the flow at the line end before it (`jumps`), or the margin above a list item. Every
// place is a number from the line map; nothing is measured.
import {
  type Block,
  type Pagination,
  paginateSettled,
  type Rules,
  type Shape,
} from '@paperweave/layout';
import { type Frame, q } from './sheets';
import type { Stacked } from './spacing';

/**
 * Where the paginator's columns are: `f.cols` a sheet, every one alike, less the room at the foot
 * of a slice that something drawn there takes (a footnote's text, G1-F8: `room`, by slice). The
 * galley still gives every slice a whole column (`place`): the text only stops sooner.
 */
export const shapeOf = (f: Frame, room?: ReadonlyMap<number, number>): Shape => {
  const rest = { x: f.x, y: f.y, height: f.colH };
  if (!room?.size) return { first: [], rest, cols: f.cols };
  const last = Math.max(...room.keys());
  return {
    first: Array.from({ length: last + 1 }, (_, k) => ({
      ...rest,
      height: Math.max(f.lineH, f.colH - (room.get(k) ?? 0)),
    })),
    rest,
    cols: f.cols,
  };
};

/** Whether two shapes are the same columns. */
const sameShape = (a: Shape, b: Shape) =>
  a.cols === b.cols &&
  a.rest.height === b.rest.height &&
  a.first.length === b.first.length &&
  a.first.every((s, i) => s.height === b.first[i]!.height);

/** Where slice k's top left corner is shown, from the top left of the first sheet. */
export function target(k: number, f: Frame) {
  const page = Math.floor(k / f.cols);
  const col = k % f.cols;
  return { x: f.x + col * (f.colW + f.colGap), y: page * (f.pageH + f.gap) + f.y, page, col };
}

/**
 * The slice whose rows a press in slice `k` looks among: on a page across the whole text (after
 * `\onecolumn`), its first column, the only one with rows; else `k`. Its other columns are empty:
 * one starts with a block across the whole text, or with the block after the run (`\twocolumn`
 * starts a page), and is then of no height.
 */
export function pressSlice(pag: Pagination, k: number, cols: number) {
  const first = k - (k % cols);
  const whole = (s: number) => !!pag.blocks[pag.columns[s]?.block ?? -1]?.whole;
  const empty = !!pag.slices[k] && pag.slices[k].bottom === pag.slices[k].top;
  return whole(k) || (empty && whole(first)) ? first : k;
}

/** The width of a float's box (`Placed.apart`): the columns it covers and the gaps between them. */
export const apartWidth = (p: Placed, f: Frame) =>
  f.colW + ((p.span ?? 1) - 1) * (f.colW + f.colGap);

/** How far slice k of the galley is moved, from where it is laid out to where it is shown. */
export function offset(k: number, f: Frame) {
  const to = target(k, f);
  return { x: to.x, y: to.y - k * f.colH };
}

/** Where a split block's lines from `row` on are shown: in `slice`, after a jump in the flow. */
export type Split = { row: number; slice: number; jump: number; head?: number };

/** A block's place in the galley. */
export type Placed = {
  /** The slice its first row is in. */
  slice: number;
  /** Its top in the galley, above its padding. */
  top: number;
  /** Room above its first row: the glue above it, or down to the head of the slice it starts. */
  pad: number;
  /** Its box's height: the padding, the rows, and the room left in each column it leaves. */
  height: number;
  /** For a block in several slices, one entry for each later slice. */
  splits: Split[];
  /**
   * A block set where a build set it: the jump in the flow before each row (`undefined` for the
   * first, and for a row that flows on from the one before), and where each row is shown, from
   * the top left of the first sheet. The padding may then be less than nothing.
   */
  jumps?: (number | undefined)[];
  shown?: number[];
  /**
   * A float (the paginator's `Place.apart`): its box is taken out of the galley's flow and put
   * where the build set it (`shown`), on its slice, at this height. It takes no room in the
   * galley: `top` is where the galley was when it came, and the block after it goes on from there.
   */
  apart?: true;
  /** Columns an out-of-flow picture covers. */
  span?: number;
};

export type Placement = {
  pag: Pagination;
  blocks: Placed[];
  /** How many slices the text fills: at least one. */
  slices: number;
  headingFit?: HeadingFit;
};

type HeadingMeasurement = {
  stackedAt: (b: number) => Stacked | undefined;
  paragraphContinues: (b: number) => boolean;
  fontVersion: number;
};

type HeadingFit = {
  index: number;
  crop: Block;
  heading: Block;
  fitted: Block;
  frame: Frame;
  fontVersion: number;
  below: number;
};

/**
 * A crop's bottom includes space below its last printed baseline. Where the look measured only
 * the pitch after the opening heading, read its spacing from the following paragraph's pin.
 * That same spacing can be used while a change within that paragraph releases its pin.
 */
function fitOpeningHeading(
  blocks: readonly Block[],
  f: Frame,
  measure: HeadingMeasurement | undefined,
  previous: HeadingFit | undefined,
): HeadingFit | undefined {
  if (!measure || f.cols !== 1) return;
  const first = blocks.findIndex((block) => block.kind !== 'box' || block.height || block.space);
  if (first < 0) return;
  const index = first + 1;
  const crop = blocks[first];
  const heading = blocks[index];
  const body = blocks[index + 1];
  const cropAt = crop.at?.[0];
  if (
    crop.kind !== 'box' ||
    !crop.preserveHeight ||
    crop.changed ||
    !cropAt ||
    cropAt.slice !== 0 ||
    crop.float ||
    (crop.span ?? 1) > 1 ||
    crop.whole ||
    heading?.kind !== 'heading' ||
    heading.lines !== 1 ||
    heading.changed ||
    heading.at ||
    heading.notes?.length ||
    heading.whole ||
    body?.kind !== 'text' ||
    body.whole ||
    measure.stackedAt(index + 1)?.kind !== 'text'
  )
    return;
  const style = measure.stackedAt(index);
  if (style?.kind !== 'heading' || style.key === undefined || style.level === undefined) return;
  const own = f.heads[style.level]?.own.get(style.key);
  if (!own || own.above !== null || own.below === null) return;
  const below = body.space ?? 0;
  const height = heading.lineHeight ?? 0;
  if (!(below > 0 && height > 0)) return;

  const same =
    previous?.index === index &&
    previous.frame === f &&
    previous.fontVersion === measure.fontVersion &&
    previous.crop === crop &&
    previous.heading === heading &&
    previous.below === below;
  const bodyAt = body.at?.[0];
  if (!bodyAt) {
    if (body.changed && same && measure.paragraphContinues(index + 1)) return previous;
    return;
  }
  if (bodyAt.slice !== 0 || body.changed) return;
  // The paragraph's space already accounts for both faces' baselines in the measured pitch.
  const above = q(bodyAt.top - below - height - (cropAt.top + crop.height!));
  if (!(above >= 0 && above < (heading.space ?? 0))) return;
  if (same && previous.fitted.space === above) return previous;
  return {
    index,
    crop,
    heading,
    fitted: { ...heading, space: above },
    frame: f,
    fontVersion: measure.fontVersion,
    below,
  };
}

function headingFits(fit: HeadingFit, pag: Pagination, blocks: readonly Block[]) {
  const { index, crop, fitted } = fit;
  const top = crop.at![0]!.top + crop.height! + fitted.space!;
  const before = pag.places[index - 1];
  const heading = pag.places[index];
  const body = pag.places[index + 1];
  if (
    before.slice !== 0 ||
    before.fixed !== 0 ||
    before.apart ||
    heading.slice !== 0 ||
    heading.fixed !== undefined ||
    (heading.set !== undefined && heading.set !== top) ||
    body.slice !== 0 ||
    (blocks[index + 1].at?.[0] && body.fixed !== 0)
  )
    return false;
  return !pag.places.some((p, i) => {
    if (!p.apart || p.slice !== 0) return false;
    const from = blocks[i].at![0]!.top;
    return from < top + fitted.lineHeight! && from + blocks[i].height! > top;
  });
}

/**
 * Cut the galley into pages and place every block on the grid of slices. With `prev` (the
 * placement of an earlier version of the same document) the paginator lays out again only from
 * the first column the change can have moved.
 */
export function place(
  original: readonly Block[],
  rules: Rules,
  f: Frame,
  prev?: Placement,
  room?: ReadonlyMap<number, number>,
  measurement?: HeadingMeasurement,
): Placement {
  const shape = shapeOf(f, room);
  // A paginator's run is reused only with the shape it was made with.
  const same = !!prev && sameShape(prev.pag.shape, shape);
  let headingFit = fitOpeningHeading(original, f, measurement, same ? prev.headingFit : undefined);
  let blocks = original;
  if (headingFit) {
    const fitted = [...original];
    fitted[headingFit.index] = headingFit.fitted;
    blocks = fitted;
  }
  const paginate = () =>
    paginateSettled(
      blocks,
      { ...rules, flushBottom: f.flushBottom === true },
      shape,
      same ? prev.pag : undefined,
    );
  let pag = paginate();
  if (headingFit && !headingFits(headingFit, pag, blocks)) {
    headingFit = undefined;
    blocks = original;
    pag = paginate();
  }
  const H = f.colH;
  const out: Placed[] = new Array(blocks.length);
  let g = 0; // the galley's bottom so far
  for (let b = 0; b < blocks.length; b++) {
    const block = blocks[b];
    const { slice: k, splits, fixed, set, room, apart } = pag.places[b];
    if (apart) {
      // A float: where the build set it, out of the galley's flow (`Placed.apart`).
      const shown = [target(k, f).y + (set ?? block.at![0]!.top)];
      out[b] = {
        slice: k,
        top: g,
        pad: 0,
        height: block.height!,
        splits: [],
        shown,
        apart: true,
        // On a page across the whole text (after `\onecolumn`), all the frame's columns.
        span: block.whole ? f.cols : block.span,
      };
      continue;
    }
    if (fixed !== undefined) {
      out[b] = placeSet(block, pag, b, g, rules, f);
      g = out[b].top + out[b].height;
      continue;
    }
    const col = pag.columns[k];
    const starts = col.block === b && col.line === 0;
    // Where its first row goes in the galley. Where the paginator set it (`Place.set`: in the room
    // a build left between two blocks it proved); or at a slice's head, down to it (the glue above
    // is dropped there, as TeX drops it; a box taller than a column can leave the galley below the
    // head, and it then starts where it is); or below the block before it, its glue between.
    const first =
      set !== undefined
        ? k * H + set
        : starts
          ? Math.max(g, k * H + (pag.columnHeads?.[k] ?? 0))
          : g + (block.space ?? 0);
    // Less than nothing where the room a build left is less than the glue.
    const pad = first - g;
    const lh = block.lineHeight ?? rules.leading;
    const rows = block.kind === 'box' ? (room ?? block.height!) : block.lines! * lh;
    const top = g;
    const shownTop = top + offset(k, f).y;
    let extra = 0;
    let jumped = 0;
    const placed: Split[] = [];
    splits.forEach((row, i) => {
      const j = k + i; // the slice the lines before `row` are in
      const used = top + pad + row * lh + extra - j * H;
      const head = pag.columnHeads?.[j + 1] ?? 0;
      extra += H - used + head;
      const jump = target(j + 1, f).y + head - (shownTop + pad + row * lh + jumped);
      jumped += jump;
      // A slice it has no rows in (the empty column of a page across the whole text, after
      // `\onecolumn`) is passed over: one jump, to the slice after it.
      const last = placed.at(-1);
      if (last?.row === row) Object.assign(last, { slice: j + 1, jump: last.jump + jump, head });
      else placed.push({ row, slice: j + 1, jump, head });
    });
    const height = pad + rows + extra;
    out[b] = { slice: k, top, pad, height, splits: placed };
    g = top + height;
  }
  return {
    pag,
    blocks: out,
    slices: Math.max(1, pag.slices.length),
    ...(headingFit && { headingFit }),
  };
}

/**
 * A block with rows a build set (`Place.fixed` on: those rows are at `Block.at`), its top at `g`:
 * every row's place on the sheets, and the jumps in the flow and the padding that put it there.
 * The rows before `fixed` (a block the pages come back in step with partway) flow as any other's.
 */
function placeSet(block: Block, pag: Pagination, b: number, g: number, rules: Rules, f: Frame) {
  const { slice: k, splits, fixed, set } = pag.places[b];
  const box = block.kind === 'box';
  const rows = box ? 1 : block.lines!;
  const step = box ? block.height! : (block.lineHeight ?? rules.leading);
  const at = (block.changed ? block.atPrefix : block.at)!;
  const H = f.colH;
  const col = pag.columns[k];
  const starts = col.block === b && col.line === 0;
  const top = g;
  const shownTop = top + offset(k, f).y;
  const firstTop = fixed === 0 ? at[0]!.top : set;
  const first =
    firstTop !== undefined
      ? target(k, f).y + firstTop
      : shownTop +
        (starts ? Math.max(0, k * H + (pag.columnHeads?.[k] ?? 0) - g) : (block.space ?? 0));
  const shown = [first];
  const jumps: (number | undefined)[] = [undefined];
  const placed: Split[] = [];
  let slice = k;
  let s = 0;
  for (let row = 1; row < rows; row++) {
    let next = slice;
    while (s < splits.length && splits[s] === row) [next, s] = [next + 1, s + 1];
    const was = shown[row - 1] + step;
    // Where the build set it; a row it did not prove under the row before, or at its slice's head.
    const a = row >= fixed! ? at[row] : null;
    const want = a
      ? target(next, f).y + a.top
      : next !== slice
        ? target(next, f).y + (pag.columnHeads?.[next] ?? 0)
        : was;
    if (next !== slice) placed.push({ row, slice: next, jump: want - was });
    // A row of the part the build set always has its jump, if only of nothing: its line ends in a
    // block of its own, never where the browser would wrap.
    const set = row >= fixed! && row < at.length;
    jumps.push(set || want !== was || next !== slice ? want - was : undefined);
    shown.push(want);
    slice = next;
  }
  // The galley's bottom below the block: its last row's, in the slice that row is in.
  const bottom = slice * H + (shown[rows - 1] + step - target(slice, f).y);
  return {
    slice: k,
    top,
    pad: first - shownTop,
    height: bottom - top,
    splits: placed,
    jumps,
    shown,
  };
}

/** The jump in the flow just before a block's row, if there is one. */
export const jumpAt = (p: Placed, row: number) =>
  p.jumps ? (p.jumps[row] ?? null) : (p.splits.find((s) => s.row === row)?.jump ?? null);

/**
 * The margin above each item of a split list after the first (null for none): the jump in the
 * flow before its row, and what the item before it rose above its own top. An item that goes on
 * at the head of the next column beside it ends above where it began, but its box in the browser
 * is never less than nothing high: without that, the next item would start at its top.
 */
export function itemMargins(p: Placed, items: { row: number; lines: number }[], lh: number) {
  let rose = 0;
  return items.map((it, i) => {
    const own = i > 0 ? jumpAt(p, it.row) : null;
    let h = 0;
    for (let li = 0; li < it.lines; li++) h += lh + (li > 0 ? (jumpAt(p, it.row + li) ?? 0) : 0);
    const margin = own === null && rose === 0 ? null : (own ?? 0) + rose;
    rose = Math.min(0, h);
    return margin;
  });
}

/** The slice a block's row is in, and the row that slice starts with (0 for its first). */
export function sliceOfRow(p: Placed, row: number) {
  let slice = p.slice;
  let base = 0;
  let head = 0;
  for (const s of p.splits) {
    if (row < s.row) break;
    slice = s.slice;
    base = s.row;
    head = s.head ?? 0;
  }
  return { slice, base, head };
}

/**
 * Where a block's row is shown, from the top left of the first sheet. `lh` is its rows' height
 * (a box has one row, its whole height).
 */
export function rowBox(p: Placed, row: number, lh: number, f: Frame) {
  const { slice, base, head } = sliceOfRow(p, row);
  const to = target(slice, f);
  if (p.shown) return { slice, x: to.x, y: p.shown[row], col: to.col };
  const y =
    slice === p.slice
      ? p.top + p.pad + row * lh + offset(p.slice, f).y
      : to.y + head + (row - base) * lh;
  return { slice, x: to.x, y, col: to.col };
}

/**
 * The style rules that move the slices into place: `.s<k>{left;top}`, one per slice, each
 * written once, since where slice k goes does not depend on the text. In a style element that
 * carries the page's nonce (its content policy refuses others).
 */
export function sliceRules(nonce: string) {
  const el = document.createElement('style');
  el.nonce = nonce;
  document.head.append(el);
  let shape = '';
  return {
    update(slices: number, f: Frame) {
      const sheet = el.sheet!;
      const now = `${f.x}|${f.y}|${f.colW}|${f.colGap}|${f.cols}|${f.colH}|${f.pageH}|${f.gap}`;
      if (now !== shape) {
        shape = now;
        while (sheet.cssRules.length) sheet.deleteRule(0);
      }
      for (let k = sheet.cssRules.length; k < slices; k++) {
        const o = offset(k, f);
        // `--pg-col`: which column of its page the slice is (the file marks' margin, filemark.ts).
        sheet.insertRule(`.pg-galley .s${k}{left:${o.x}px;top:${o.y}px;--pg-col:${k % f.cols}}`, k);
      }
    },
    destroy: () => el.remove(),
  };
}

// The reading layout (DESIGN 3.4, WCAG 1.4.10): the same galley with the slices off, as one column
// that wraps to the window. It is switched on by `data-reading` on the view's root, and is a style
// sheet only: the DOM, the editor and the line decorations are the same, so what is typed and
// where the caret is do not change. The line ends the layout chose are not drawn (the lines are
// joined and the browser wraps them, as in any text field), and the sheets, offsets and heights
// the slices need are overridden, which takes `!important` against their inline styles.

/** Below this width of the view (40rem) the reading layout is on by itself. */
export const READING_REM = 40;

const READING_KEY = 'pw-pages-reading';
let chosen: boolean | null = null;
const choiceListeners = new Set<() => void>();

/** Whether the person has chosen the reading layout (the toolbar's button), kept in this browser. */
export function readingChoice(): boolean {
  if (chosen === null) {
    try {
      chosen = localStorage.getItem(READING_KEY) === '1';
    } catch {
      chosen = false;
    }
  }
  return chosen;
}

export function setReadingChoice(on: boolean) {
  chosen = on;
  try {
    localStorage.setItem(READING_KEY, on ? '1' : '0');
  } catch {
    // Not kept: the choice holds until the page is left.
  }
  choiceListeners.forEach((f) => f());
}

/** For `useSyncExternalStore`. */
export function onReadingChoice(listener: () => void) {
  choiceListeners.add(listener);
  return () => choiceListeners.delete(listener);
}

const R = '.pg-root[data-reading]';
const READING_CSS = `
${R}{width:auto!important;height:auto!important;max-width:100%;margin:0;overflow:visible}
${R} .pg-sheets,${R} .pg-jump,${R} .pg-column-offset{display:none!important}
${R} .pg-cite-break{display:none}
${R} .pg-cite-head::after{content:' ';white-space:pre}
${R} .pg-hy::before{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
${R} .pg-galley{width:auto;max-width:44rem;margin:0 auto;padding:1rem;box-sizing:border-box;background:#fff;text-align:left;overflow-wrap:anywhere}
${R} .pg-galley .pg-b,${R} .pg-galley .pg-b.pg-x{position:relative!important;left:auto!important;top:auto!important;--pg-col:0!important;--pg-shift:0px!important;width:auto!important;height:auto!important;padding-top:0!important;content-visibility:visible!important}
${R} .pg-galley .pg-b:not(li){margin-bottom:.7em}
${R} .pg-galley :is(h2,h3,h4,h5,h6).pg-b{margin-top:1em}
${R} .pg-l{white-space:pre-wrap;word-spacing:normal!important;margin-left:0!important}
${R} .pg-galley .pg-b,${R} .pg-galley li{margin-top:0!important}
${R} .pg-galley .pw-atom{white-space:pre-wrap}
`;

/**
 * Keep `data-reading` on `root` right: on when the view `host` is narrower than 40rem (a narrow
 * window, or a wide one at 400% zoom) or when the person chose it. The style sheet goes in with
 * the page's nonce.
 */
export function watchReading(root: HTMLElement, host: HTMLElement, nonce: string) {
  const el = document.createElement('style');
  el.nonce = nonce;
  el.textContent = READING_CSS;
  document.head.append(el);
  const apply = () => {
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const width = Math.min(host.clientWidth || Infinity, window.innerWidth);
    root.toggleAttribute('data-reading', readingChoice() || width < READING_REM * rem);
  };
  apply();
  const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(apply);
  watch?.observe(host);
  window.addEventListener('resize', apply);
  choiceListeners.add(apply);
  return {
    reading: () => root.hasAttribute('data-reading'),
    destroy() {
      watch?.disconnect();
      window.removeEventListener('resize', apply);
      choiceListeners.delete(apply);
      root.removeAttribute('data-reading');
      el.remove();
    },
  };
}
