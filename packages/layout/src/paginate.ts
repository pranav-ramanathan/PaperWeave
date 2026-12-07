// The paginator, v1 (DESIGN 4.2): cuts the galley, one tall column of blocks, into pages. One
// column a page. Pure: arrays in, arrays out, no DOM, so it runs in the layout worker.
//
// The galley is what the browser lays out: each block is the glue above it (`space`) and then
// its rows, a text block's lines (each `lineHeight` tall) or a box of known height (a display,
// a table, a crop of the PDF). A page is a slice of the galley, `[top, bottom)`, placed on a
// sheet. Where to end each page is chosen the way TeX's page builder chooses (The TeXbook,
// chapter 15; tex.web, "the page builder"): every legal breakpoint up to the first one at which
// the page is overfull gets a cost, badness plus penalty, and the cheapest wins, the later one on
// a tie. The penalties are LaTeX's: a club line, a widow line, nothing between a heading and what
// follows it, nothing after the first line of the paragraph after a heading, and whatever the
// block asks for before itself (`\@secpenalty` before a section, `\predisplaypenalty` before a
// display).
//
// Incremental: given the previous pagination, columns whose choice did not look at a changed
// block are kept as they were, the search restarts at the first column that did, and it stops at
// the first column end (block and line) that the previous pagination also had, past the change.
// From there on the old columns are taken over, moved by however much the galley moved.
//
// Not here yet (P15b, P15c): several columns, a title block across them, floats, footnotes,
// stretching the gaps of a `\flushbottom` page. Glue never shrinks.
//
// A paper a build has settled is paginated by settled.ts, which puts the blocks the build proved
// where the build put them and uses `buildColumn` below for the rest.
import { INF_PENALTY, type Slice } from './types.ts';

/** A block of the galley, as the paginator sees it. Lengths are points. Treated as immutable:
 * an edit makes a new object, so that an unchanged block can be known by identity. */
export type Block = {
  /** Who the block is across edits (the caller's; for example the node's key). */
  id: string;
  /** A heading keeps with what follows it; a box is never split. */
  kind: 'text' | 'heading' | 'box';
  /** Lines of a text or heading block, at least 1. Not read for a box. */
  lines?: number;
  /** Height of one line of a text or heading block; `Rules.leading` if not given. */
  lineHeight?: number;
  /** Height of a box. Required for a box; not read otherwise. */
  height?: number;
  /** The painted box needs its full height even between rows pinned to the PDF. */
  preserveHeight?: boolean;
  /** Columns a box proven by a build spans, starting at its anchor. */
  span?: number;
  /** The glue above the block. It is in the galley, but dropped at the top of a page. */
  space?: number;
  /** How far that glue may stretch (TeX's `plus`). Only used to judge breaks. */
  stretch?: number;
  /** Penalty for ending a page just before this block: −300 before a section, 10000 before a
   * display, −10000 or less to force a new page. */
  penalty?: number;
  /** Where a build set each of the block's rows (one per row; null for a row it did not prove),
   * when it proved them: read only by `paginateSettled` (settled.ts). */
  at?: readonly (Anchor | null)[];
  /** The block is not as the build that set the others saw it (edited, or new): the pages after
   * it are the page builder's again, until one starts where the build's did (settled.ts). */
  changed?: boolean;
};

/** Where a build set a row: the slice it is in, and its top there, from the slice's head. */
export type Anchor = { slice: number; top: number };

/** What the look says about how pages are built. */
export type Rules = {
  /** Height of a line where a block does not say (the body's `\baselineskip`). */
  leading: number;
  /** `\clubpenalty`: a page ending after a paragraph's first line. */
  club: number;
  /** `\widowpenalty`: a page starting with a paragraph's last line. */
  widow: number;
};

/** Where a page's column sits on the sheet (`x`, `y` of its top-left corner, PDF points from
 * the sheet's top-left) and how much of the galley it takes (`height`, galley points). */
export type PageShape = { x: number; y: number; height: number };

/** Page `i` has the shape `first[i]` if there is one, else `rest` (a first page under a title
 * block is the usual case of `first`). */
export type Shape = { first: PageShape[]; rest: PageShape };

/** Where a page (a column, in v1) starts: the block and its line. `seen` is the last block whose
 * breakpoint the choice of this page's end looked at; nothing after it can change this page. */
export type ColumnStart = { block: number; line: number; seen: number };

/** The slices a block lies in: from `slice`, and `splits[k]` is the line that starts slice
 * `slice + k + 1`. A block on one page has no splits. */
export type Place = {
  slice: number;
  splits: number[];
  /** The rows from this one on are where the build set them (`Block.at`; settled.ts). */
  fixed?: number;
  /**
   * The top of its first row, from its slice's head, for a block the build did not prove that
   * settled.ts set in the room the build left between two it did (its rows follow one another).
   */
  set?: number;
  /** A box set in less room than its height: the room the build left for it (settled.ts). */
  room?: number;
  /**
   * A box the build set out of reading order (a float: at the top of its page, or on a later
   * one). It is at `Block.at`, apart from the blocks around it: they are set as if it were not
   * among them, and its slice need not be the one the blocks around it are in (settled.ts).
   */
  apart?: true;
};

export type Pagination = {
  /** One slice per page, in order: `slices[i].page === i`. */
  slices: Slice[];
  /** One per block. */
  places: Place[];
  /** Galley y of each block's first row (below its `space`). */
  tops: number[];
  /** One per slice: where it starts. Kept for the next incremental run. */
  columns: ColumnStart[];
  /** Where a slice starts below a title spanning columns, in pixels from its usual top. */
  columnHeads?: number[];
  blocks: readonly Block[];
  rules: Rules;
  shape: Shape;
  /** What this run did: the first column it laid out, how many it laid out by searching for a
   * break (`fresh`) and how many it took over from the previous pagination (`reused`). */
  stats: { from: number; fresh: number; reused: number };
  /** Made by `paginateSettled` with blocks where a build set them: not a pagination `paginate`
   * can continue from. */
  settled?: boolean;
};

// TeX's constants (tex.web §108, §974).
const INF_BAD = 10000;
const DEPLORABLE = 100000;
const AWFUL_BAD = 0x3fffffff;
/** Rounding slack, so a page that fits exactly is not called overfull. */
const EPS = 1e-6;

/** TeX's badness of stretching glue that can stretch `stretch` by `short`: about 100 r³. */
export function badness(short: number, stretch: number): number {
  if (short <= EPS) return 0;
  if (stretch <= 0) return INF_BAD;
  return Math.min(INF_BAD, Math.round(100 * (short / stretch) ** 3));
}

/** What a page that breaks here costs (tex.web §1005). `natural` is the content's height. */
export function pageCost(natural: number, height: number, stretch: number, penalty: number) {
  if (natural > height + EPS) return AWFUL_BAD; // no glue shrinks in v1
  const b = badness(height - natural, stretch);
  if (penalty <= -INF_PENALTY) return penalty;
  if (b < INF_BAD) return b + penalty;
  return DEPLORABLE;
}

export const isBox = (b: Block) => b.kind === 'box';
/** A box that prints nothing (a `\label`, a comment): no height, no glue. */
const isNothing = (b: Block) => isBox(b) && !b.height && !b.space;
/**
 * Whether the block before block `b` is a heading, which keeps with what follows it. What prints
 * nothing does not stand between them: `\section{…}` and its `\label` on the next line are a
 * heading and a box of no height, and the paragraph after them is still the heading's (G1-F22: a
 * heading with a label was left alone at the foot of a page).
 */
function keeps(blocks: readonly Block[], b: number) {
  let i = b - 1;
  while (i > 0 && isNothing(blocks[i])) i--;
  return blocks[i]?.kind === 'heading';
}
export const rowsOf = (b: Block) => (isBox(b) ? 1 : b.lines!);
/** The height of one of a block's rows: a line, or a box's whole height. */
export const rowHeight = (b: Block, rules: Rules) =>
  isBox(b) ? b.height! : (b.lineHeight ?? rules.leading);
const blockHeight = (b: Block, rules: Rules) =>
  isBox(b) ? b.height! : b.lines! * (b.lineHeight ?? rules.leading);

export function check(blocks: readonly Block[]) {
  for (const [i, b] of blocks.entries()) {
    if (isBox(b)) {
      if (!(b.height! >= 0)) throw new RangeError(`block ${i} (${b.id}): a box needs a height`);
    } else if (!Number.isInteger(b.lines) || b.lines! < 1) {
      throw new RangeError(`block ${i} (${b.id}): a ${b.kind} block needs a whole number of lines`);
    }
  }
}

/** The penalty for a page break just before line `line` of block `b` (`INF_PENALTY` or more:
 * not a breakpoint). Reads block `b` and the block before it (and the blocks that print nothing
 * between that one and `b`), nothing else. */
export function penaltyAt(blocks: readonly Block[], b: number, line: number, rules: Rules) {
  const block = blocks[b];
  if (line === 0) return keeps(blocks, b) ? INF_PENALTY : (block.penalty ?? 0);
  if (block.kind !== 'text') return INF_PENALTY; // a heading's lines stay together
  // The first paragraph after a heading cannot be broken after its first line (LaTeX's
  // \@afterheading sets \clubpenalty to 10000 for it): the heading keeps two lines.
  if (line === 1 && keeps(blocks, b)) return INF_PENALTY;
  let p = 0;
  if (line === 1) p += rules.club;
  if (line === block.lines! - 1) p += rules.widow;
  return Math.min(p, INF_PENALTY);
}

/**
 * Lays out one page from line `line` of block `start`: walks its breakpoints, prices each, and
 * stops at the first overfull or forced one. Returns where the next page starts (`block ===
 * blocks.length` at the end) and the last block it looked at.
 *
 * `used`: the page already holds this much above (rows a build set, settled.ts), so `start` is
 * not at its head: the glue above `start` is kept, and ending the page before `start`, with
 * nothing more on it, is a breakpoint too.
 */
export function buildColumn(
  blocks: readonly Block[],
  start: number,
  line: number,
  height: number,
  rules: Rules,
  used = 0,
) {
  const n = blocks.length;
  let best: [number, number] | null = null;
  let least = AWFUL_BAD;
  let natural = used; // the page's height so far, from the top of its first row
  let stretch = 0;
  if (used > 0 && start < n) {
    const p = penaltyAt(blocks, start, line, rules);
    if (p < INF_PENALTY) {
      [best, least] = [[start, line], pageCost(used, height, 0, p)];
      // Already full: nothing more goes on this page.
      if (least === AWFUL_BAD) return { block: start, line, seen: start };
    }
    if (line === 0) natural += blocks[start].space ?? 0;
  }
  let b = start;
  let l = line;
  for (;;) {
    const block = blocks[b];
    natural += isBox(block) ? block.height! : (block.lineHeight ?? rules.leading);
    // The breakpoint after this row.
    if (++l >= rowsOf(block)) {
      b++;
      l = 0;
    }
    // The end of the document is a forced break; if the page is overfull there, the best
    // breakpoint before it still wins.
    const p = b === n ? -INF_PENALTY : penaltyAt(blocks, b, l, rules);
    if (p < INF_PENALTY) {
      const c = pageCost(natural, height, stretch, p);
      if (c <= least) {
        best = [b, l];
        least = c;
      }
      if (c === AWFUL_BAD || p <= -INF_PENALTY) return { block: best![0], line: best![1], seen: b };
    }
    // Past a break between blocks comes the next block's glue: kept unless the page ends here.
    if (l === 0) {
      natural += blocks[b].space ?? 0;
      stretch += blocks[b].stretch ?? 0;
    }
  }
}

export const shapeOf = (shape: Shape, page: number) => shape.first[page] ?? shape.rest;
const sameShape = (shape: Shape, a: number, b: number) =>
  a === b || (a >= shape.first.length && b >= shape.first.length);

function sameBlock(a: Block, b: Block) {
  return (
    a === b ||
    (a.id === b.id &&
      a.kind === b.kind &&
      a.lines === b.lines &&
      a.lineHeight === b.lineHeight &&
      a.height === b.height &&
      a.space === b.space &&
      a.stretch === b.stretch &&
      a.penalty === b.penalty)
  );
}

const sameRules = (a: Rules, b: Rules) =>
  a === b || (a.leading === b.leading && a.club === b.club && a.widow === b.widow);

const sameShapes = (a: Shape, b: Shape) => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * Cuts `blocks` into pages. With `prev` (the pagination of an earlier version of the same
 * document, under the same rules and shape), only what the edit can have changed is laid out
 * again; the answer is the same as without it.
 */
export function paginate(
  blocks: readonly Block[],
  rules: Rules,
  shape: Shape,
  prev?: Pagination,
): Pagination {
  check(blocks);
  const n = blocks.length;
  const columns: ColumnStart[] = [];
  let from = 0;
  let fresh = 0;
  let reused = 0;
  let b = 0;
  let line = 0;

  // What changed: blocks [p, n - s) of the new list replace [p, m - s) of the old one.
  let old: Pagination | undefined;
  let p = 0;
  let s = 0;
  if (prev && sameRules(prev.rules, rules) && sameShapes(prev.shape, shape)) {
    old = prev;
    const m = prev.blocks.length;
    while (p < n && p < m && sameBlock(blocks[p], prev.blocks[p])) p++;
    while (s < n - p && s < m - p && sameBlock(blocks[n - 1 - s], prev.blocks[m - 1 - s])) s++;
    // Keep every page whose end was chosen without looking at a changed block.
    while (from < prev.columns.length && prev.columns[from].seen < p) from++;
    if (p === n && n === m) from = prev.columns.length; // nothing changed
    columns.push(...prev.columns.slice(0, from));
    // (The old document's last page looked at its end, so `from` passes every old page only when
    // nothing changed or there were no pages.)
    if (from < prev.columns.length) ({ block: b, line } = prev.columns[from]);
    else if (prev.columns.length) b = n;
  }

  // Old page starts in the unchanged tail, by block and line, to stop at.
  let starts: Map<string, number> | undefined;
  const oldStart = (block: number, l: number) => {
    if (!old) return undefined;
    const m = old.blocks.length;
    if (!starts) {
      starts = new Map();
      for (const [i, c] of old.columns.entries())
        if (c.block >= m - s && c.block < m) starts.set(`${c.block}:${c.line}`, i);
    }
    return starts.get(`${block - n + m}:${l}`);
  };

  while (b < n) {
    if (old && b >= n - s) {
      // This page starts on a block and line where an old page started, after the change. The
      // pages from here are decided by the blocks from `b`, which are the old ones, and by the
      // shapes of the pages; if those are the same, the old pages from here are the answer.
      // (The block before `b` matters only to the breaks at lines 0 and 1 of `b`, and a page
      // can start at one of those only when that block is not a heading, in either version.)
      const k = oldStart(b, line);
      const m = old.blocks.length;
      if (k !== undefined && sameShape(shape, columns.length, k)) {
        for (const c of old.columns.slice(k))
          columns.push({ block: c.block + n - m, line: c.line, seen: c.seen + n - m });
        reused = old.columns.length - k;
        break;
      }
    }
    const height = shapeOf(shape, columns.length).height;
    const next = buildColumn(blocks, b, line, height, rules);
    columns.push({ block: b, line, seen: next.seen });
    fresh++;
    ({ block: b, line } = next);
  }
  return finish(blocks, rules, shape, columns, { from, fresh, reused });
}

/** The galley positions, slices and places that follow from where each page starts. */
function finish(
  blocks: readonly Block[],
  rules: Rules,
  shape: Shape,
  columns: ColumnStart[],
  stats: Pagination['stats'],
): Pagination {
  const n = blocks.length;
  const tops: number[] = new Array(n);
  let y = 0;
  for (let i = 0; i < n; i++) {
    y += blocks[i].space ?? 0;
    tops[i] = y;
    y += blockHeight(blocks[i], rules);
  }
  const rowTop = (b: number, l: number) =>
    l === 0 ? tops[b] : tops[b] + l * (blocks[b].lineHeight ?? rules.leading);
  const places: Place[] = new Array(n);
  const slices: Slice[] = columns.map((c, i) => {
    const next = columns[i + 1];
    const top = rowTop(c.block, c.line);
    // The bottom is the end of the page's last row: the next page's top, less the glue dropped
    // at the break when it falls between blocks.
    const bottom = !next
      ? y
      : next.line > 0
        ? rowTop(next.block, next.line)
        : tops[next.block] - (blocks[next.block].space ?? 0);
    const { x, y: sy } = shapeOf(shape, i);
    const last = next ? (next.line > 0 ? next.block : next.block - 1) : n - 1;
    for (let b = c.block; b <= last; b++) {
      if (b === c.block && c.line > 0) places[b].splits.push(c.line);
      else places[b] = { slice: i, splits: [] };
    }
    return { top, bottom, page: i, x, y: sy };
  });
  return { slices, places, tops, columns, blocks, rules, shape, stats };
}

/** The slice that line `line` of block `block` lies in. */
export function sliceOfLine(pag: Pagination, block: number, line: number): number {
  const { slice, splits } = pag.places[block];
  let k = 0;
  while (k < splits.length && splits[k] <= line) k++;
  return slice + k;
}
