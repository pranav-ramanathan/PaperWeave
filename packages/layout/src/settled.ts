// The pages of a settled paper (DESIGN 4.2, "Vertical glue"; 4.5, "Settling"): the blocks a build
// proved are put where the build put them, row by row, and the rest flow around them. Pure, like
// the paginator it calls (paginate.ts).
//
// A block's rows are where the build set them (`Block.at`: per row, its slice and its top there;
// none for a row the build did not prove, such as a list item's whose lines it could not read,
// which goes under the row before it) only while the pages before them are as the build made
// them. The walk is in one of two modes:
//
// - In step with the build (from the start of the paper): a block with `at` is put there. The
//   blocks between two such blocks (a heading, a display, a paragraph the build did not prove)
//   are set from the bottom of the one before, the glue above each kept; if the next proven block
//   is on a later page, they are cut where the page builder may cut (a heading stays with what
//   follows it, a display with what is before it), as much as fits staying on the earlier page.
// - Out of step, from a block that `changed` (or one whose place the build's pages cannot give
//   any more): the page builder lays the blocks out from the bottom of the last one set, as it
//   does a paper no build has seen (`buildColumn`). It is in step again from a page that starts
//   where the build's page of the same number started (a block and line with `at`), as the
//   paginator's incremental run stops where a page starts where it did before.
//
// The answer has the shape of `paginate`'s, with `Place.fixed` on the blocks set where the build
// set them, so that the view (apps/web/lib/pages/slices.ts) can place every row. It is laid out
// whole each time: a settled paper's pages cost no search where the build gave them.
import {
  type Anchor,
  type Block,
  buildColumn,
  check,
  type ColumnStart,
  type Pagination,
  paginate,
  penaltyAt,
  type Place,
  rowHeight,
  rowsOf,
  type Rules,
  type Shape,
  shapeOf,
} from './paginate.ts';
import { INF_PENALTY, type Slice } from './types.ts';

/** Slack, in pixels, for heights the look can only estimate: this much over still fits. */
const FIT = 0.5;

/**
 * How much of the smaller of two rows one may be set over the other and not be over its ink: a
 * quarter (a line box is taller than its ink). The web app's status counts an overlap the same way
 * (apps/web/lib/pages/honest.ts `OVERLAP_SHARE`).
 */
const SHARE = 0.25;

/**
 * A block's anchors, if they can be used: one per row (the first one proven), in reading order (a
 * later row is on a later slice, or lower on the same one). Otherwise none: the block flows.
 */
export function anchorsOf(b: Block): Block['at'] | null {
  const at = b.at;
  if (!at || b.changed || at.length !== rowsOf(b) || !at[0]) return null;
  let p: Anchor | null = null;
  for (const a of at) {
    if (!a) continue;
    if (!Number.isInteger(a.slice) || a.slice < 0 || !Number.isFinite(a.top)) return null;
    if (p && (a.slice < p.slice || (a.slice === p.slice && a.top <= p.top))) return null;
    p = a;
  }
  return at;
}

/**
 * Cuts `blocks` into pages with the rows of proven blocks where a build set them (see the top of
 * this file). Without any such block, this is `paginate` (incremental from `prev`, unless `prev`
 * was itself settled).
 */
export function paginateSettled(
  blocks: readonly Block[],
  rules: Rules,
  shape: Shape,
  prev?: Pagination,
): Pagination {
  const anchors = blocks.map(anchorsOf);
  if (!anchors.some(Boolean))
    return paginate(blocks, rules, shape, prev?.settled ? undefined : prev);
  check(blocks);
  const n = blocks.length;
  const places: Place[] = new Array(n);
  const columns: ColumnStart[] = [];
  const height = (k: number) => shapeOf(shape, k).height;

  // Where the walk is: the slice being filled, the bottom of what is in it (from its head), and
  // whether it is empty (the glue above the next block is then dropped, as at any page's head).
  let k = 0;
  let y = 0;
  let empty = true;
  /** The height of the last row set in the slice being filled. */
  let lastH = 0;
  /** The last row set where the build set it. */
  let mark: Anchor | null = null;
  /** Slice `to` (and any before it not yet started) starts with row `line` of block `b`. */
  const open = (to: number, b: number, line: number) => {
    while (columns.length <= to) columns.push({ block: b, line, seen: n });
    if (to > k) [k, y, empty, lastH] = [to, 0, true, 0];
  };
  /** Row `line` of block `b` is in slice `s`: the block's place says so. */
  const enter = (b: number, line: number, s: number) => {
    if (line === 0) places[b] = { slice: s, splits: [] };
    else
      for (let at = places[b].slice + places[b].splits.length; at < s; at++)
        places[b].splits.push(line);
  };
  /** Set row `line` of block `b` below what is in the slice being filled. */
  const stack = (b: number, line: number) => {
    open(k, b, line);
    if (line === 0 && !empty) y += blocks[b].space ?? 0;
    enter(b, line, k);
    lastH = rowHeight(blocks[b], rules);
    y += lastH;
    empty = false;
  };
  /** Set block `b`'s rows from `from` on where the build set them (one it did not prove, below). */
  const fix = (b: number, from: number) => {
    const at = anchors[b]!;
    for (let r = from; r < at.length; r++) {
      const a = at[r];
      if (!a) {
        stack(b, r);
        continue;
      }
      open(a.slice, b, r);
      enter(b, r, a.slice);
      lastH = rowHeight(blocks[b], rules);
      y = a.top + lastH;
      empty = false;
      mark = a;
    }
    places[b].fixed = from;
  };
  /** Whether a slice starting with row `line` of block `b` starts where the build's did. */
  const inStep = (b: number, line: number, s: number) => {
    const at = anchors[b];
    const a = at?.[line];
    if (!at || !a || a.slice !== s) return false;
    const before = line > 0 ? at[line - 1] : null;
    return line === 0 || (!!before && before.slice < s);
  };
  /**
   * Lay blocks out by the page builder from row `line` of block `b`, below what is in the slice
   * being filled: up to the end (null), or to a slice that starts in step with the build, whose
   * block and line are returned.
   */
  const flow = (b: number, line: number): [number, number] | null => {
    for (;;) {
      if (b >= n) return null;
      open(k, b, line);
      const next = buildColumn(blocks, b, line, height(k), rules, empty ? 0 : y);
      for (let i = b; i <= next.block && i < n; i++) {
        const from = i === b ? line : 0;
        const to = i === next.block ? next.line : rowsOf(blocks[i]);
        for (let r = from; r < to; r++) stack(i, r);
      }
      if (next.block >= n) return null;
      open(k + 1, next.block, next.line);
      [b, line] = [next.block, next.line];
      if (inStep(b, line, k)) return [b, line];
    }
  };
  /**
   * Set the blocks waiting between two proven ones (`wait`), before row `line` of block `b`,
   * which the build set at `to`. On the same slice, below what is there; on a later one, cut
   * where the page builder may cut, as much as fits staying on this slice and the rest at the
   * head of `to`'s.
   *
   * False, and nothing set, where no cut does that and the rows kept on this slice would run past
   * its foot by more than a SHARE of a row into the room a picture takes there (a footnote's text,
   * which makes the slice shorter than the column: G1-F16). The walk is then out of step from the
   * first block waiting, and the page builder lays them out, the proven block after them
   * included. (Past a whole column's foot, as the page builder itself may set a block that cannot
   * be cut, they are kept as before: nothing is drawn there.)
   */
  const between = (wait: number[], b: number, line: number, to: Anchor): boolean => {
    const rows: [number, number][] = [];
    for (const w of wait) for (let r = 0; r < rowsOf(blocks[w]); r++) rows.push([w, r]);
    if (to.slice === k || !rows.length) {
      rows.forEach(([w, r]) => stack(w, r));
      return true;
    }
    // Breakpoint i is before rows[i] (rows.length: before `b` itself).
    const at = (i: number): [number, number] => (i < rows.length ? rows[i] : [b, line]);
    const legal = (i: number) => penaltyAt(blocks, ...at(i), rules) < INF_PENALTY;
    /** The height of rows [from, end), set from the head of a slice (`head`) or below a row. */
    const tall = (from: number, end: number, head: boolean) => {
      let h = 0;
      for (let i = from; i < end; i++) {
        const [w, r] = rows[i];
        if (r === 0 && !(head && i === from)) h += blocks[w].space ?? 0;
        h += rowHeight(blocks[w], rules);
      }
      return h;
    };
    let cut = -1;
    let fallback = -1;
    for (let i = rows.length; i >= 0 && cut < 0; i--) {
      if (!legal(i)) continue;
      if (tall(i, rows.length, true) > to.top + FIT) continue;
      if (fallback < 0) fallback = i;
      if ((empty ? 0 : y) + tall(0, i, empty) <= height(k) + FIT) cut = i;
    }
    if (cut < 0) {
      cut = fallback >= 0 ? fallback : rows.length;
      // Kept here, they would run into the room drawn at this slice's foot (it is shorter than
      // the column: a footnote's picture is there).
      const past = (empty ? 0 : y) + tall(0, cut, empty) - height(k);
      if (height(k) < shape.rest.height - FIT && past > SHARE * rules.leading + FIT) return false;
    }
    rows.slice(0, cut).forEach(([w, r]) => stack(w, r));
    open(to.slice, ...at(cut));
    rows.slice(cut).forEach(([w, r]) => stack(w, r));
    return true;
  };

  let b = 0;
  let line = 0;
  let wait: number[] = [];
  /** Whether the build's place for a row can still be had: not above what is set already. */
  const behind = (a: Anchor) =>
    a.slice < k || (!!mark && a.slice === mark.slice && a.top <= mark.top);
  /**
   * Whether the build's place for row `line` of block `b`, on the slice being filled, is under
   * what is set above it there once the blocks waiting (`wait`) are set below that: by more than a
   * SHARE of the smaller row. A block with a height of its own between two proven ones (a heading,
   * a box: a picture, a place-holder) can need more room than the build gave it; the rows after it
   * are then not put where the build put them, under it, but laid out below it (G1-F8).
   */
  const over = (wait: readonly number[], b: number, line: number, a: Anchor) => {
    if (a.slice !== k) return false;
    let bottom = y;
    let h = lastH;
    let none = empty;
    for (const w of wait)
      for (let r = 0; r < rowsOf(blocks[w]); r++) {
        if (r === 0 && !none) bottom += blocks[w].space ?? 0;
        h = rowHeight(blocks[w], rules);
        bottom += h;
        none = false;
      }
    if (none) return false;
    return bottom - a.top > SHARE * Math.min(h, rowHeight(blocks[b], rules)) + FIT;
  };
  while (b < n) {
    const at = anchors[b];
    // In step: the blocks waiting are set before it (`between`, which can refuse), then it is
    // set where the build set it.
    const inStep =
      !blocks[b].changed &&
      !!at &&
      !behind(at[line]!) &&
      !over(wait, b, line, at[line]!) &&
      between(wait, b, line, at[line]!);
    if (inStep) {
      wait = [];
      fix(b, line);
      [b, line] = [b + 1, 0];
    } else if (!blocks[b].changed && !at) {
      wait.push(b);
      b++;
    } else {
      // Out of step: from the first block waiting (they are as the build saw them, but where
      // they go now is the page builder's), or this one.
      const back = wait.length ? flow(wait[0], 0) : flow(b, line);
      wait = [];
      if (!back) break;
      [b, line] = back;
      fix(b, line);
      [b, line] = [b + 1, 0];
    }
  }
  if (wait.length) flow(wait[0], 0);
  if (!columns.length) columns.push({ block: 0, line: 0, seen: n });
  return finish(blocks, rules, shape, columns, places);
}

/**
 * The slices and the galley's tops of a settled pagination. Its galley is the view's: slice k
 * starts where the slices before it end (each one a column high), and a row is where the build set
 * it, or below the row before it in its slice (the glue between blocks kept), or at its head.
 */
function finish(
  blocks: readonly Block[],
  rules: Rules,
  shape: Shape,
  columns: ColumnStart[],
  places: Place[],
): Pagination {
  const n = blocks.length;
  const tops: number[] = new Array(n).fill(0);
  const slices: Slice[] = [];
  let head = 0;
  columns.forEach((c, k) => {
    const next = columns[k + 1] ?? { block: n, line: 0 };
    let y = 0;
    let empty = true;
    for (
      let b = c.block, line = c.line;
      b < next.block || (b === next.block && line < next.line);
    ) {
      const block = blocks[b];
      const p = places[b];
      const at = p.fixed !== undefined && line >= p.fixed ? (block.at![line]?.top ?? null) : null;
      if (at !== null) y = at;
      else if (line === 0 && !empty) y += block.space ?? 0;
      if (line === 0) tops[b] = head + y;
      y += rowHeight(block, rules);
      empty = false;
      if (++line >= rowsOf(block)) [b, line] = [b + 1, 0];
    }
    const { x, y: sy } = shapeOf(shape, k);
    slices.push({ top: head, bottom: head + y, page: k, x, y: sy });
    head += shapeOf(shape, k).height;
  });
  return {
    slices,
    places,
    tops,
    columns,
    blocks,
    rules,
    shape,
    stats: { from: 0, fresh: columns.length, reused: 0 },
    settled: true,
  };
}
