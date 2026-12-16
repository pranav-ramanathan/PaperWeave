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
//   The pages break where the build's do (G1-F22): what waits between two proven blocks takes
//   the room the build left there, and never moves a proven block off the build's page.
//   - Where they need more room than the build left (a display the page draws in whole lines,
//     taller than TeX's), they are fitted into it: first the glue between them is let go, then a
//     box is given less room than its height (`Place.room`; what it draws is centred in it).
//     Each is then where `Place.set` says.
//     A box that draws nothing (`Block.blank`: a `\begin{center}`, for the room TeX leaves
//     around what it centres) is glue there: it takes the room they leave it, down to none.
//   - A box the build set out of reading order is a float (`floatsOf`): it is put where the build
//     put it, once, apart from the blocks around it (`Place.apart`), and they are set as if it
//     were not among them. What waits is set clear of it: below a float at the head of the page.
// - Out of step, from a block that `changed` (or one whose place the build's pages cannot give
//   any more): the page builder lays the blocks out from the bottom of the last one set, as it
//   does a paper no build has seen (`buildColumn`). It is in step again at the next block the
//   build proved whose place is on the slice being filled and not above what is set there
//   (`rejoins`), the blocks before it that the build did not prove fitted into the room left as
//   in step: a paragraph TeX printed nothing for (no line of it to prove), or one typed in that
//   kept its lines, moves only what is between it and that block, not the rest of the paper.
//   After a paragraph typed in with fewer or more lines than the build set it in (`Block.built`),
//   the next block the build proved is set as many lines up or down from its place, as TeX will
//   set it, or as many lines further down as what is above it needs: by whole lines, never
//   fitted into TeX's old room and never over what is above (in step again where that is the
//   build's place). Where the build's count is not known, what is laid out there is paragraphs
//   only, and the room is half a row or more beyond what the page's own glue between them lacks
//   against TeX's, the text above is taken to be shorter than the build's (a line deleted) and
//   closes up. Failing all that, from a page that starts where the build's page of the same
//   number started (a block and line with `at`), as the paginator's incremental run stops where a
//   page starts where it did before.
//   - A title across the columns, and a LaTeX float set apart (`Block.float`), stay where the
//     build set them while the text around them flows: LaTeX moves neither for the text written
//     around it. A column starts below such a float if the build set no text above it there
//     (P15b: a figure at the head of the right column, the paragraph before it typed in).
//
// The answer has the shape of `paginate`'s, with `Place.fixed` on the blocks set where the build
// set them, so that the view (apps/web/lib/pages/slices.ts) can place every row. It is laid out
// whole each time: a settled paper's pages cost no search where the build gave them.
//
// Footnotes (P15c) go at the foot of the slice their mark's row is set in, each slice's in its
// `ColumnStart.feet`. Those of a block set where the build set it, whose lines the build proved
// (`Note.slices`), are where the build set them, a note it split across two pages included; the
// others come as TeX's insertions do (paginate.ts `Foot`): split, or held over to the next slice,
// where they come first. The room they take is taken from the slice's rows the page builder sets.
import {
  type Anchor,
  type Block,
  buildColumn,
  check,
  emptyColumn,
  Foot,
  isBox,
  noteHeight,
  type ColumnStart,
  type Note,
  type NotePart,
  type Pagination,
  paginate,
  penaltyAt,
  quietEnd,
  type Place,
  rowHeight,
  rowsOf,
  type Rules,
  type Shape,
  shapeOf,
  turnsAt,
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

/** The most of its height a box may be given less than (see `fits`): a third. */
const GIVE = 1 / 3;

/**
 * A block's anchors, if they can be used: one per row (the first one proven), in reading order (a
 * later row is on a later slice, or lower on the same one). Otherwise none: the block flows.
 */
export function anchorsOf(b: Block): Block['at'] | null {
  const at = b.at;
  if (!at || b.changed || at.length !== rowsOf(b) || !at[0]) return null;
  return ordered(at) ? at : null;
}

function ordered(at: readonly (Anchor | null)[]) {
  let p: Anchor | null = null;
  for (const a of at) {
    if (!a) continue;
    if (!Number.isInteger(a.slice) || a.slice < 0 || !Number.isFinite(a.top)) return false;
    if (p && (a.slice < p.slice || (a.slice === p.slice && a.top <= p.top))) return false;
    p = a;
  }
  return true;
}

/** Whether a row the build set comes before another: on an earlier slice, or higher on the same. */
const before = (a: Anchor, b: Anchor) =>
  a.slice < b.slice || (a.slice === b.slice && a.top < b.top);

/**
 * The boxes a build set out of reading order: floats. LaTeX moves a float from where it is
 * written to the top of its page (above text written before it), to the foot of the page, or to a
 * later page (after text written after it). A box is one of them when the build set it
 *
 * - above the last row it set of the proven blocks before it, or
 * - below the first row of the next text block it proved, or
 * - written as a float (`Block.float`), on a later slice than that last row, with text before the
 *   next proven block whose rows the build did not prove (typed in since, or as it was but not
 *   proven): where that text's rows were is not known, and LaTeX went on with the text after a
 *   float where the text before it ended (P15b: a figure at the head of the right column, the
 *   paragraph after it typed in).
 *
 * A box set in reading order (a theorem's picture, a table set `[h]` where it is written) is not:
 * it is set among the blocks around it, as any proven block.
 */
export function floatsOf(blocks: readonly Block[], anchors = blocks.map(anchorsOf)): boolean[] {
  const n = blocks.length;
  const out: boolean[] = new Array(n).fill(false);
  /** The first row of the next proven text block after each block. */
  const next: (Anchor | null)[] = new Array(n).fill(null);
  /** Whether a text block the build did not prove (changed or not) comes before it. */
  const unknown: boolean[] = new Array(n).fill(false);
  let coming: Anchor | null = null;
  let unproven = false;
  for (let b = n - 1; b >= 0; b--) {
    next[b] = coming;
    unknown[b] = unproven;
    if (isBox(blocks[b])) continue;
    if (anchors[b]) [coming, unproven] = [anchors[b]![0], false];
    else if (blocks[b].kind === 'text') unproven = true;
  }
  let last: Anchor | null = null;
  for (let b = 0; b < n; b++) {
    const at = anchors[b];
    if (!at) continue;
    const a = at[0]!;
    if (
      isBox(blocks[b]) &&
      ((blocks[b].span ?? 1) > 1 ||
        (last && before(a, last)) ||
        (next[b] && before(next[b]!, a)) ||
        (blocks[b].float && unknown[b] && last && last.slice < a.slice))
    ) {
      out[b] = true;
      continue;
    }
    for (const row of at) if (row) last = row;
  }
  return out;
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
  // A box open for editing is where the build set it only if that is apart from the text (LaTeX
  // moved it there, and does not move it for its LaTeX being open); in reading order, it flows.
  if (blocks.some((b) => b.open)) {
    const apart = floatsOf(blocks, anchors);
    blocks.forEach((b, i) => {
      if (b.open && !apart[i]) anchors[i] = null;
    });
  }
  // A changed block's prefix can extend an in-step walk, but cannot start one on its own.
  if (!anchors.some(Boolean))
    return paginate(blocks, rules, shape, prev?.settled ? undefined : prev);
  check(blocks);
  blocks = quietEnd(blocks);
  const n = blocks.length;
  const places: Place[] = new Array(n);
  const columns: ColumnStart[] = [];
  const height = (k: number) => shapeOf(shape, k).height;

  // The floats: the room each takes on its slice. `floats` are all of them, where they are if
  // the walk stays in step; `done` those set apart so far (one laid out again, out of step, by
  // the page builder is not among them any more).
  type Room = { b: number; slice: number; top: number; bottom: number };
  const apart = floatsOf(blocks, anchors);
  const spanning = apart.map((is, b) => is && (blocks[b].span ?? 1) > 1);
  // Set apart where the build set it even when the text around it has to flow: a title across
  // the columns, and a LaTeX float (`Block.float`; LaTeX does not move one for the text written
  // around it). Any other box set apart is laid out again where it is written once what is before
  // it flows.
  const held = apart.map((is, b) => is && (spanning[b] || !!blocks[b].float));
  const outOfFlow = (b: number) =>
    held[b] || (blocks[b].kind === 'box' && !blocks[b].height && !blocks[b].space);
  /** The first proved text row on each slice and the paragraph space above it in running text. */
  const firstText: { top: number; space: number }[] = [];
  blocks.forEach((block, b) => {
    if (isBox(block) || block.changed) return;
    (anchors[b] ?? []).forEach((a, row) => {
      if (a && a.top < (firstText[a.slice]?.top ?? Infinity))
        firstText[a.slice] = { top: a.top, space: row === 0 ? (block.space ?? 0) : 0 };
    });
  });
  const apartTop: (number | undefined)[] = new Array(n);
  const topOf = (b: number) => apartTop[b] ?? anchors[b]![0]!.top;
  const resolveTop = (rooms: readonly Room[], b: number) => {
    const a = anchors[b]![0]!;
    const h = rowHeight(blocks[b], rules);
    const end = a.slice + (blocks[b].span ?? 1);
    let top = a.top;
    for (let moved = true; moved;) {
      moved = false;
      for (const r of rooms) {
        if (r.b === b || r.slice < a.slice || r.slice >= end) continue;
        if (r.top < top + h && r.bottom > top) {
          top = r.bottom;
          moved = true;
        }
      }
    }
    return top;
  };
  const reserve = (rooms: Room[], b: number) => {
    const a = anchors[b]![0]!;
    const placed = topOf(b);
    const bottom = placed + rowHeight(blocks[b], rules);
    const end = a.slice + (blocks[b].span ?? 1);
    // A column under the title starts below it, including when the PDF leaves room above it.
    const top = spanning[b] ? Math.min(0, placed) : placed;
    for (let slice = a.slice; slice < end; slice++) rooms.push({ b, slice, top, bottom });
  };
  const floats: Room[] = [];
  const byTop = (a: number, b: number) =>
    anchors[a]![0]!.top - anchors[b]![0]!.top || Number(spanning[b]) - Number(spanning[a]) || a - b;
  const heldOrder = blocks.flatMap((_, b) => (held[b] ? [b] : [])).sort(byTop);
  for (const b of heldOrder) {
    apartTop[b] = resolveTop(floats, b);
    reserve(floats, b);
  }
  const otherOrder = blocks.flatMap((_, b) => (apart[b] && !held[b] ? [b] : [])).sort(byTop);
  for (const b of otherOrder) {
    apartTop[b] = resolveTop(floats, b);
    reserve(floats, b);
  }
  let done: Room[] = [];
  /** Where slice `s` is clear of the floats that start above `limit` on it: below them. */
  const headOf = (among: readonly Room[], s: number, limit: number) =>
    among.reduce((y, f) => (f.slice === s && f.top < limit ? Math.max(y, f.bottom) : y), 0);
  /**
   * Where slice `s` is clear of the floats for what the page builder sets from `y` down: below
   * every float whose room `y` is in, or that starts less than a line below it (no row fits in
   * between), and so on below the float after that one (G1-F26: a table and a figure stacked at
   * the head of a page; a float taller than the room the build gave it, into the next one's).
   */
  const clearOf = (among: readonly Room[], s: number, y: number) => {
    for (let moved = true; moved;) {
      moved = false;
      for (const f of among)
        if (f.slice === s && f.bottom > y + FIT && f.top < y + rules.leading - FIT) {
          y = f.bottom;
          moved = true;
        }
    }
    return y;
  };
  /** The foot of slice `s` for what is set from `from` down: the column's, or a float's top. */
  const footOf = (among: readonly Room[], s: number, from: number) =>
    among.reduce(
      (y, f) => (f.slice === s && f.top >= from - FIT ? Math.min(y, f.top) : y),
      height(s),
    );

  // A box already passed by the walk keeps its old room only if it was set apart.
  const reservationsFor = (b: number) => [...done, ...floats.filter((f) => f.b > b && !held[f.b])];
  const overlapsRoom = (rooms: readonly Room[], slice: number, top: number, bottom: number) =>
    rooms.some((f) => f.slice === slice && Math.min(f.bottom, bottom) - Math.max(f.top, top) > FIT);

  // Where the walk is: the slice being filled, the bottom of what is in it (from its head), and
  // whether it is empty (the glue above the next block is then dropped, as at any page's head).
  let k = 0;
  let y = 0;
  let empty = true;
  /** The height of the last row set in the slice being filled. */
  let lastH = 0;
  let originRowHeight: number | undefined;
  let columnAtOrigin = false;
  let recheckNotes = false;
  /** The last row set where the build set it. */
  let mark: Anchor | null = null;
  /** After flow, the notes can leave different room under the build's rows. */
  let flowed = false;
  /** The slice being filled starts below a float, and nothing is set in it yet. */
  let below = false;
  // The notes at the foot of the slice being filled (`Foot`), and the parts of notes the build set
  // on later slices, by slice: they come first there.
  let foot = new Foot(blocks, rules, height(0));
  const later = new Map<number, NotePart[]>();
  const hasNotes = !!rules.notes && blocks.some((b) => b.notes?.length);
  /** Held notes come first on the next slice, followed by parts the build set there. */
  const carryNotes = (from: Foot, next: Map<number, NotePart[]>, to: number, empty: boolean) => {
    const f = new Foot(blocks, rules, height(to));
    if (empty) f.wait = from.wait;
    else for (const part of from.wait) f.arrive(part, 0);
    for (const [s, parts] of [...next].sort((a, b) => a[0] - b[0]))
      if (s <= to) {
        for (const part of parts) f.put(part);
        next.delete(s);
      }
    return f;
  };
  /**
   * The slice being filled is done: its notes are its feet, and what it holds over goes on, past
   * slice `to` if that is left empty (`emptyColumn`: a page across the whole text sets nothing in
   * its other columns, its notes neither).
   */
  const footDone = (to: number, empty = false) => {
    if (foot.feet.length) columns[k].feet = foot.feet;
    if (foot.wait.length) columns[to].held = foot.wait;
    foot = carryNotes(foot, later, to, empty);
  };
  /**
   * Where the build set the lines of note `i` of block `b`, by slice, where that is to be followed
   * at foot `f`, below rows `natural` high: on a row the build proved; or where the build began
   * the note on this slice and set no more of it here than TeX's rule would now (a row that flows,
   * where the rule for the rows as set here can split the note a line from where the build did;
   * not after a change above has left less room). Else null: the rule sets it.
   */
  const builds = (
    f: Foot,
    b: number,
    i: number,
    note: Note,
    natural: number,
    proven: boolean,
    slice: number,
  ) => {
    const at = note.slices?.length === note.lines ? note.slices : null;
    if (!at || proven) return at;
    if (at[0] !== slice) return null;
    const probe = f.clone();
    probe.arrive({ block: b, note: i, from: 0, to: note.lines }, natural);
    const tex = probe.feet.length > f.feet.length ? probe.feet.at(-1)!.to : 0;
    return at.filter((s) => s === slice).length <= tex ? at : null;
  };
  /** Set the notes marked at row bottom `natural`. A probe need only fill its own foot. */
  const notesOf = (
    f: Foot,
    b: number,
    line: number,
    natural: number,
    proven: boolean,
    next?: Map<number, NotePart[]>,
    slice = k,
  ) => {
    for (const [i, note] of (blocks[b].notes ?? []).entries()) {
      if (note.row !== line) continue;
      const at = builds(f, b, i, note, natural, proven, slice);
      if (!at) {
        f.arrive({ block: b, note: i, from: 0, to: note.lines }, natural);
        continue;
      }
      // Where the build set its lines: a part on each slice it set some on.
      for (let from = 0; from < at.length;) {
        let to = from + 1;
        while (to < at.length && at[to] === at[from]) to++;
        const part = { block: b, note: i, from, to };
        if (at[from] <= slice) f.put(part);
        else if (next) next.set(at[from], [...(next.get(at[from]) ?? []), part]);
        from = to;
      }
    }
  };
  /**
   * Where `rows` reach when set below `from`, and how far down they may go: TeX's page goal, less
   * the room of the notes at its foot and of those marked on these rows (as `notesOf` would set
   * them), the notes' glue shrunk as far as it may. A rejoin probe also records where the waiting
   * rows end and checks the actual row positions against the floats already set on the slice.
   */
  type Offset = { top?: number; room?: number; proven?: boolean };
  type RowPosition = (b: number, r: number, i: number) => Offset | undefined;
  type Budget = { slice: number; foot: Foot; empty: boolean; later?: Map<number, NotePart[]> };
  const goalWith = (
    rows: Rows,
    from: number,
    position?: RowPosition,
    budget: Budget = { slice: k, foot, empty },
    rejoin?: {
      waitingCount: number;
      checkFloats: boolean;
      reservations: readonly Room[];
      unprovedBlock?: number;
    },
  ) => {
    const f = budget.foot.clone();
    let natural = from;
    let bottom = from;
    let waitingEnd: number | undefined;
    let unprovedEnd: number | undefined;
    let afterUnproved = false;
    let overlapsFloat = false;
    let overlapsPin = false;
    rows.forEach(([w, r], i) => {
      const at = position?.(w, r, i);
      if (
        afterUnproved &&
        at?.proven &&
        at.top !== undefined &&
        natural - at.top > overlapRoom(rowHeight(blocks[w], rules), w) + FIT
      )
        overlapsPin = true;
      if (at?.top !== undefined) natural = at.top;
      else if (r === 0 && !(budget.empty && i === 0)) natural += blocks[w].space ?? 0;
      const top = natural;
      natural += at?.room ?? rowHeight(blocks[w], rules);
      bottom = Math.max(bottom, natural);
      if (rejoin) {
        if (i + 1 === rejoin.waitingCount) waitingEnd = bottom;
        afterUnproved = w === rejoin.unprovedBlock && !at?.proven;
        if (afterUnproved) unprovedEnd = bottom;
        if (afterUnproved || rejoin.checkFloats)
          overlapsFloat ||= overlapsRoom(
            afterUnproved ? rejoin.reservations : done,
            budget.slice,
            top,
            natural,
          );
      }
      notesOf(f, w, r, natural, !!at?.proven, budget.later, budget.slice);
    });
    return {
      end: bottom,
      waitingEnd,
      unprovedEnd,
      overlapsFloat,
      overlapsPin,
      goal: f.goal + f.shrink,
      foot: f,
    };
  };
  type RejoinLimit = { bottom: number; whole?: boolean; fitWaiting?: boolean };
  const withinBudget = (
    { end, goal }: { end: number; goal: number },
    slice: number,
    {
      bottom = height(slice),
      allowOverfull = false,
    }: { bottom?: number; allowOverfull?: boolean } = {},
  ) => {
    const reserve = Math.max(0, height(slice) - goal);
    return (allowOverfull && reserve === 0) || end <= bottom - reserve + FIT;
  };
  const printedNoteBaselines = (foot: Foot, slice: number) => {
    let first: number | undefined;
    let last = -Infinity;
    for (const part of foot.feet) {
      const note = blocks[part.block].notes?.[part.note];
      for (let l = part.from; l < part.to; l++) {
        const baseline = note?.baselines?.[l];
        if (
          note?.slices?.[l] !== slice ||
          baseline === undefined ||
          !Number.isFinite(baseline) ||
          baseline <= last
        )
          return;
        first ??= baseline;
        last = baseline;
      }
    }
    if (first !== undefined) return { first, last };
  };
  /** A pictured note can share its reserved room with a note drawn at its printed baselines. */
  const printedNoteGoal = (first: number, nr: NonNullable<Rules['notes']>) =>
    first - nr.sep - nr.skip + nr.shrink;
  const noteOverlapsFloat = (
    trial: ReturnType<typeof goalWith>,
    slice: number,
    printed: ReturnType<typeof printedNoteBaselines>,
    reservations: readonly Room[],
  ) => {
    const nr = rules.notes;
    if (!nr || !trial.foot.feet.length) return false;
    // Use the same baseline clearance as the view before assuming the note stays on the PDF grid.
    if (printed && trial.end <= printedNoteGoal(printed.first, nr) + FIT)
      return overlapsRoom(reservations, slice, printed.first - nr.sep, printed.last + nr.depth);
    const start = trial.end + nr.skip;
    const lines = trial.foot.feet.reduce((count, part) => count + part.to - part.from, 0);
    return overlapsRoom(reservations, slice, start, start + noteHeight(nr, lines));
  };
  const openHead = (to: number) => {
    // Where the build proved no text on the slice (typed in since, or not proven), its text
    // starts where the page's other columns' does: LaTeX starts every column of a page at one
    // height, and a float set there is at the column's head, above all its text.
    const page = to - (to % (shape.cols ?? 1));
    const others = firstText
      .slice(page, page + (shape.cols ?? 1))
      .flatMap((t) => (t ? [t.top] : []));
    const limit = firstText[to]?.top ?? (others.length ? Math.min(...others) + FIT : 0);
    const top = done.reduce(
      (h, f) => (held[f.b] && f.slice === to && f.top < limit ? Math.max(h, f.bottom) : h),
      0,
    );
    return clearOf(done, to, top);
  };
  /** Slice `to` (and any before it not yet started) starts with row `line` of block `b`. */
  const open = (to: number, b: number, line: number) => {
    while (columns.length <= to) columns.push({ block: b, line, seen: n });
    if (to > k) {
      footDone(to, emptyColumn(blocks, shape, to, b, line));
      // Below the floats set at the slice's head already (one, or one under another): the glue
      // above what comes next is kept.
      // So are a float the build set above every row of text it proved there (at the column's
      // head, under a title across the columns: LaTeX sets no text above it).
      const head = openHead(to);
      [k, y, empty, lastH, below] = [to, head, head === 0, 0, head > 0];
      originRowHeight = undefined;
      columnAtOrigin = false;
      // The view starts the slice there too: a row the page builder carries on into it (a
      // paragraph typed in since the build, under a figure at the column's head) is drawn below
      // the float, not under it.
      if (head > 0) columnHeads[to] = Math.max(columnHeads[to] ?? 0, head);
    }
  };
  /** Row `line` of block `b` is in slice `s`: the block's place says so. */
  const enter = (b: number, line: number, s: number) => {
    if (line === 0) places[b] = { slice: s, splits: [] };
    else
      for (let at = places[b].slice + places[b].splits.length; at < s; at++)
        places[b].splits.push(line);
  };
  /**
   * Set row `line` of block `b` below what is in the slice being filled, or with its top at `at`
   * (a block's first row: `Place.set`), in `room` if that is less than its height (`Place.room`).
   */
  const stack = (b: number, line: number, at?: number, room?: number, origin = false) => {
    open(k, b, line);
    const glue = line === 0 && !empty ? (blocks[b].space ?? 0) : 0;
    // The first block below a float at the slice's head says where it is: nothing else would.
    if (below && at === undefined && line === 0) at = y + glue;
    below = false;
    if (at !== undefined) y = at;
    else y += glue;
    enter(b, line, k);
    if (at !== undefined && line === 0) places[b].set = at;
    if (room !== undefined) places[b].room = room;
    lastH = room ?? rowHeight(blocks[b], rules);
    if (origin) {
      originRowHeight = lastH;
      columnAtOrigin = true;
      recheckNotes = true;
    } else if (lastH > 0) originRowHeight = undefined;
    y += lastH;
    empty = false;
    notesOf(foot, b, line, y, false, later);
  };
  /** The column breaks chosen by `fixedFits` for the next block `fix` commits. */
  let fixedTurns: { block: number; from: number; rows: Set<number> } | undefined;
  /** Set block `b`'s rows from `from` on where the build set them (one it did not prove, below). */
  const fix = (b: number, from: number, at = anchors[b]!) => {
    const turns = fixedTurns?.block === b && fixedTurns.from === from ? fixedTurns.rows : undefined;
    fixedTurns = undefined;
    if (turns) recheckNotes = true;
    for (let r = from; r < at.length; r++) {
      const a = at[r];
      if (!a) {
        if (turns?.has(r)) open(k + 1, b, r);
        stack(b, r);
        continue;
      }
      open(a.slice, b, r);
      enter(b, r, a.slice);
      lastH = rowHeight(blocks[b], rules);
      if (lastH > 0) originRowHeight = undefined;
      y = a.top + lastH;
      empty = false;
      below = false;
      mark = a;
      notesOf(foot, b, r, y, true, later);
    }
    places[b].fixed = from;
  };
  /** Set a float where the build set it, apart: the walk is where it was. */
  const float = (b: number) => {
    const a = anchors[b]![0]!;
    const top = topOf(b);
    places[b] = {
      slice: a.slice,
      splits: [],
      fixed: 0,
      apart: true,
      ...(top !== a.top && { set: top }),
    };
    reserve(done, b);
  };
  // A spanning title keeps its PDF room even when the text around it has to flow.
  spanning.forEach((is, b) => {
    if (is) float(b);
  });
  const columnHeads: number[] = [];
  for (const room of done)
    columnHeads[room.slice] = Math.max(columnHeads[room.slice] ?? 0, room.bottom);
  // And so does a LaTeX float.
  held.forEach((is, b) => {
    if (is && !spanning[b]) float(b);
  });
  const flowing = held.some(Boolean)
    ? blocks.map((block, b) => (held[b] ? { ...block, height: 0, space: 0 } : block))
    : blocks;
  /**
   * The page's own glue between two paragraphs (`plain`: what most of them have), and how much
   * less it is than TeX's (`lack`), from the paragraphs the build set one under the other on a
   * slice: the middle of what they show, if two or more show it. A \parskip of 6pt that the look
   * does not draw lacks 8 px. (None where the page's glue is TeX's.)
   */
  const [plain, lack] = ((): [number, number] => {
    const pairs: [number, number][] = [];
    for (let t = 1; t < n; t++) {
      const [p, q] = [anchors[t - 1], anchors[t]];
      if (!p || !q || apart[t - 1] || apart[t]) continue;
      if (blocks[t - 1].kind !== 'text' || blocks[t].kind !== 'text') continue;
      const last = p[p.length - 1];
      if (!last || last.slice !== q[0]!.slice) continue;
      const space = blocks[t].space ?? 0;
      pairs.push([space, q[0]!.top - last.top - rowHeight(blocks[t - 1], rules) - space]);
    }
    const count = new Map<number, number>();
    for (const [space] of pairs) count.set(space, (count.get(space) ?? 0) + 1);
    const most = [...count].sort((a, b) => b[1] - a[1])[0];
    if (!most) return [0, 0];
    const less = pairs.filter(([space]) => space === most[0]).map(([, d]) => d);
    if (less.length < 2) return [most[0], 0];
    less.sort((a, b) => a - b);
    return [most[0], less[less.length >> 1]!];
  })();
  /** Whether a slice starting with row `line` of block `b` starts where the build's did. */
  const inStep = (b: number, line: number, s: number) => {
    const at = anchors[b];
    const a = at?.[line];
    if (!at || !a || a.slice !== s) return false;
    const before = line > 0 ? at[line - 1] : null;
    return line === 0 || (!!before && before.slice < s);
  };
  /** The notes at the foot of the slice being filled so far are as the build set them there. */
  const feetAsBuilt = () =>
    foot.feet.every((part) => {
      const at = blocks[part.block].notes?.[part.note]?.slices;
      for (let l = part.from; l < part.to; l++) if (at?.[l] !== k) return false;
      return true;
    });
  /** Whether the first row the build proved from block `b` on is on slice `s` (floats aside). */
  const provenOn = (b: number, s: number) => {
    for (let j = b; j < n; j++) if (!apart[j] && anchors[j]) return anchors[j]![0]!.slice === s;
    return false;
  };
  type FlowSlice = { index: number; carried: boolean; keepHeadSpace: boolean };
  const flowSliceOf = (start: number): FlowSlice => {
    const opening = columns[k];
    const openingAnchors = anchors[opening.block];
    const oldOpening = openingAnchors?.[opening.line];
    const openingCount = blocks[opening.block].built;
    const carried =
      opening.block >= start &&
      (oldOpening
        ? oldOpening.slice < k
        : openingCount !== undefined && opening.line >= openingCount);
    if (!carried) return { index: k, carried, keepHeadSpace: false };

    const head = firstText[k];
    if (head && head.space > FIT && head.top <= openHead(k) + FIT)
      return { index: k, carried, keepHeadSpace: true };

    // A later row of this paragraph was already in this column in the build.
    if (openingAnchors?.some((a, row) => row > opening.line && a?.slice === k))
      return { index: k, carried, keepHeadSpace: false };

    // Editing the first paragraph after the continuation can remove its head anchor. Its space
    // still belongs to the live flow, whose grid cannot be read from the later proved row.
    let following = opening.block + 1;
    while (following < n && outOfFlow(following)) following++;
    const next = blocks[following];
    const keepHeadSpace = next?.kind === 'text' && !!next.changed && (next.space ?? 0) > FIT;
    return { index: k, carried, keepHeadSpace };
  };
  const hasColumnGrid = (start: number) => {
    const { block, line } = columns[k];
    if (line === 0) return true;
    const fixed = places[block].fixed;
    if (fixed === undefined || fixed > line || !inStep(block, line, k)) return false;
    for (let b = block + 1; b < start; b++)
      if (
        blocks[b].kind === 'text' &&
        places[b].fixed === 0 &&
        anchors[b]?.every((row) => row?.slice === k)
      )
        return true;
    return false;
  };
  type ShiftedCrop = { block: number; before: number };
  /** Use the measured gaps around a crop when a deletion leaves room above the pinned foot. */
  const cropBeforeFoot = (b: number, moved?: ShiftedCrop) => {
    if (!moved || moved.block !== b - 1) return;
    const c = moved.block;
    const crop = blocks[c];
    const placed = places[c];
    const old = anchors[c]?.[0];
    const terminalTop = anchors[b]![0]!.top;
    const leading = rules.leading;
    const h = crop.height!;
    if (
      old?.slice !== k ||
      placed.slice !== k ||
      placed.set === undefined ||
      Math.abs(placed.set + leading - old.top) > FIT ||
      crop.notes?.length
    )
      return;
    const below = terminalTop - old.top - h;
    if (below <= (blocks[b].space ?? 0) + FIT) return;

    const prior = blocks[c - 1];
    if (prior?.kind !== 'text') return;
    const live = places[c - 1];
    if (live.slice !== k || live.splits.length || rowHeight(prior, rules) !== leading) return;
    if (prior.changed) return prior.built === rowsOf(prior) + 1 ? placed.set : undefined;

    const at = anchors[c - 1];
    const first = at?.[0];
    const last = at?.at(-1);
    if (
      live.fixed !== undefined ||
      !at ||
      !first ||
      !last ||
      !at.every((row, r) => row?.slice === k && Math.abs(row.top - first.top - r * leading) <= FIT)
    )
      return;
    const builtBottom = last.top + leading;
    if (Math.abs(moved.before + leading - builtBottom) > FIT) return;
    const above = old.top - builtBottom;
    if (above <= (crop.space ?? 0) + FIT) return;
    const low = moved.before + above;
    const high = terminalTop - below - h;
    if (low > high) return;
    const top = (low + high) / 2;
    if (overlapsRoom(reservationsFor(b), k, top, top + h)) return;
    return top;
  };
  /**
   * Lay blocks out by the page builder from row `line` of block `b`, below what is in the slice
   * being filled: up to the end (null), or to a slice that starts in step with the build, its
   * notes held over too (`feetAsBuilt`), whose block and line are returned. A box set apart among
   * them is laid out where it is written, as any box, unless it is `held`; the floats set apart
   * before them, and those held, keep their room (the page builder's column starts below one
   * at the slice's head, and ends above one further down).
   *
   * With `again`, also up to the head of a page that `\onecolumn` or `\twocolumn` starts, past the
   * first block: TeX starts it as it starts a page after `\clearpage`, whatever came before, so
   * the walk goes on from there (the third value returned is then true, and nothing is fixed
   * yet): its blocks are set where the build set them, if they still can be. A heading there has
   * no row the build proved; the paragraph under it does. Only where the build set that page on
   * the slice the walk is at (`provenOn`): when the text before it is shorter now, the page is
   * earlier than the build's, and the walk going on at the build's would leave the slices between
   * blank.
   */
  const flow = (
    b: number,
    line: number,
    again = false,
    after = n,
  ): [number, number, boolean] | null => {
    flowed = true;
    done = done.filter((f) => held[f.b] || f.b < b);
    const start = b;
    let slice = { index: -1, carried: false, keepHeadSpace: false };
    let movedCrop: ShiftedCrop | undefined;
    const atHead = () =>
      inStep(b, line, k) && feetAsBuilt() && fixedFits(b, line, anchors[b]![line]!, { rows: [] });
    for (;;) {
      if (b >= n) return null;
      // A page of one column (after `\onecolumn`) sets nothing in its other columns.
      if (emptyColumn(blocks, shape, k, b, line)) {
        open(k + 1, b, line);
        if (atHead()) return [b, line, false];
        continue;
      }
      if (
        again &&
        b > start &&
        turnsAt(blocks, b, line) &&
        empty &&
        feetAsBuilt() &&
        provenOn(b, k)
      )
        return [b, line, true];
      open(k, b, line);
      if (slice.index !== k) slice = flowSliceOf(start);
      let used = empty ? 0 : y;
      let bottom = used;
      // What is set so far ends in a float's room, or less than a line above one: a block goes
      // on below that float (it says where it is: `stack`). The rows of a block cannot be set
      // apart from each other: one cut here goes on in the next slice (this one is full).
      const clear = clearOf(done, k, used);
      if (clear <= used + FIT) bottom = footOf(done, k, used);
      else if (line === 0 && clear < height(k) - FIT) {
        [y, empty, below, used] = [clear, false, true, clear];
        bottom = footOf(done, k, used);
      }
      // The notes at this slice's foot so far take their room from it too.
      const notes = foot.clone();
      notes.goal -= height(k) - bottom;
      // An empty column starts at the build's baseline. The heading's row can start
      // a little above its usual top because its baseline is lower in its row.
      const columnStart = empty && line === 0 ? blocks[b].columnStart : undefined;
      const next = buildColumn(flowing, b, line, bottom, rules, used, [], notes, columnStart);
      let resume: [number, number] | null = null;
      for (let i = b; i <= next.block && i < n; i++) {
        if (held[i]) continue;
        const from = i === b ? line : 0;
        const back = from === 0 && i > after ? rejoins(i, start, bottom, slice) : -1;
        if (typeof back !== 'number') {
          // Keep the rows through the first legal break, including both lines a heading keeps
          // with the next paragraph. Check their notes and the same float limit as the page
          // builder before setting any of them.
          const rows: Rows = back.fitted?.rows ?? [];
          if (!back.fitted)
            for (let w = i; w < back.b; w++)
              for (let r = 0; r < rowsOf(blocks[w]); r++) rows.push([w, r]);
          const end = rejoinEnd(rows, back.b);
          const position: RowPosition = (w, r, i) =>
            w === back.b && r === 0 ? back : back.fitted?.offsets?.[i];
          const trial = goalWith(rows, empty ? 0 : y, position);
          if (trial.foot.inserts < INF_PENALTY && withinBudget(trial, k, { bottom })) {
            if (back.canKeepFoot) {
              const top = cropBeforeFoot(back.b, movedCrop);
              if (
                top !== undefined &&
                sameFootBreak(back.b, end, trial, bottom) &&
                between([], back.b, 0, anchors[back.b]![0]!, { bottom, whole: true })
              ) {
                places[back.b - 1].set = top;
                y = top + rowHeight(blocks[back.b - 1], rules);
                return [back.b, 0, false];
              }
            }
            const snapped = blocks[back.b];
            if (
              rules.flushBottom === true &&
              rows.length === 1 &&
              isBox(snapped) &&
              snapped.preserveHeight &&
              !snapped.blank &&
              (snapped.height ?? 0) > 0
            )
              movedCrop = { block: back.b, before: y };
            rows.forEach(([block, row], i) => {
              const at = position(block, row, i);
              stack(block, row, at?.top, at?.room);
            });
            // The fitted heading establishes the body's grid below the restored head space.
            if (back.fitted) slice.keepHeadSpace = false;
            resume = end;
            break;
          }
        } else if (back >= 0) return [back, 0, false];
        const to = i === next.block ? next.line : rowsOf(blocks[i]);
        for (let r = from; r < to; r++) {
          const start = i === b && r === 0 ? columnStart : undefined;
          stack(i, r, start, undefined, start !== undefined);
        }
      }
      if (resume) {
        [b, line] = resume;
        continue;
      }
      if (next.block >= n) return null;
      open(k + 1, next.block, next.line);
      [b, line] = [next.block, next.line];
      if (atHead()) return [b, line, false];
    }
  };
  /** Check the live cut from the bottom the shifted rows reach at their first legal break. */
  const sameFootBreak = (
    b: number,
    resume: [number, number],
    trial: { end: number; foot: Foot },
    bottom: number,
  ) => {
    const block = blocks[b];
    if (block.kind !== 'text' || resume[0] !== b || bottom !== height(k)) return false;
    const at = anchors[b]!;
    const h = rowHeight(block, rules);
    const cut = at.findIndex((row) => row?.slice === k + 1);
    const last = at[cut - 1];
    if (
      cut < resume[1] ||
      last?.slice !== k ||
      Math.abs(last.top + h - bottom) > FIT ||
      penaltyAt(flowing, b, cut, rules) >= INF_PENALTY ||
      emptyColumn(blocks, shape, k + 1, b, cut) ||
      trial.foot.feet.length ||
      trial.foot.wait.length ||
      block.notes?.some((note) => note.row < cut) ||
      trial.end + (cut - resume[1]) * h > bottom
    )
      return false;
    if (
      at.some((row, i) => {
        const previous = at[i - 1];
        return (
          !row ||
          row.top < -FIT ||
          row.top + h > height(row.slice) + FIT ||
          (previous?.slice === row.slice && previous.top + h > row.top + FIT)
        );
      })
    )
      return false;
    const next = buildColumn(flowing, ...resume, bottom, rules, trial.end, [], trial.foot);
    return next.block === b && next.line === cut;
  };
  /** The rows of the blocks waiting, in order: [block, row]. */
  type Rows = [number, number][];
  /** Add the rows committed here and those the break penalties keep with them. */
  const rejoinEnd = (
    rows: Rows,
    candidate: number,
    fixed?: readonly (Anchor | null)[],
    from = 0,
    slice = k,
  ): [number, number] => {
    let [b, r] = [candidate, from];
    do {
      const at = b === candidate ? fixed?.[r] : null;
      if (at && at.slice !== slice) return [b, r];
      if (!held[b]) rows.push([b, r]);
      if (++r === rowsOf(blocks[b])) [b, r] = [b + 1, 0];
    } while (
      b < n &&
      ((fixed && b === candidate) || penaltyAt(flowing, b, r, rules) >= INF_PENALTY)
    );
    return [b, r];
  };

  type Waiting = { rows: Rows; offsets?: Offset[]; origin?: number };
  const columnStartOf = (head: boolean, first?: Rows[number]) =>
    head && first?.[1] === 0 ? blocks[first[0]].columnStart : undefined;
  const waitingAt = (rows: Rows, top?: number, origin?: number): Waiting => ({
    rows,
    offsets: top === undefined ? undefined : [{ top }],
    origin,
  });
  const stackRows = ({ rows, offsets, origin }: Waiting) =>
    rows.forEach(([w, r], i) =>
      stack(w, r, offsets?.[i]?.top, offsets?.[i]?.room, i === 0 && origin !== undefined),
    );
  const lastVisibleHeight = (rows: Rows) => {
    const last = rows.findLast(([w]) => rowHeight(blocks[w], rules) > 0);
    return last ? rowHeight(blocks[last[0]], rules) : (originRowHeight ?? lastH);
  };
  const overlapRoom = (h: number, b: number) => SHARE * Math.min(h, rowHeight(blocks[b], rules));

  /** Budget the rows to be fixed using the same note arrivals as `stack` and `fix`. */
  const fixedFits = (
    b: number,
    line: number,
    to: Anchor,
    waiting: Waiting,
    limit?: RejoinLimit,
    turn?: { before: Waiting; start: [number, number]; head: number },
  ) => {
    fixedTurns = undefined;
    const at = anchors[b];
    if (!at) return true;
    const second = at[1];
    let keepSecond = false;
    if (line === 0 && at.length > 1 && (!second || second.slice > to.slice)) {
      let before = b - 1;
      while (before >= 0 && outOfFlow(before)) before--;
      if (blocks[before]?.kind === 'heading' && blocks[before].changed) {
        if (second) return false;
        keepSecond = true;
      }
    }
    const partial = at.includes(null, line);
    const rejoining = limit !== undefined;
    const signedHere = columnAtOrigin || turn?.before.origin !== undefined;
    const signedThere = waiting.origin !== undefined;
    const checkNotes = hasNotes && (flowed || recheckNotes || signedHere || signedThere || partial);
    if (
      !partial &&
      !limit?.whole &&
      !limit?.fitWaiting &&
      !(rejoining && done.length) &&
      !signedHere &&
      !signedThere &&
      !checkNotes
    )
      return true;

    const reservations = reservationsFor(b);
    type Trial = ReturnType<typeof goalWith> & {
      future: Map<number, NotePart[]>;
      printed: ReturnType<typeof printedNoteBaselines>;
    };
    const probe = (
      budget: Budget,
      rows: Rows,
      used: number,
      position: RowPosition,
      waitingCount: number,
      signed: boolean,
      unprovedBlock?: number,
    ): Trial => {
      const future = new Map(budget.later);
      const trial = goalWith(
        rows,
        used,
        position,
        { ...budget, later: future },
        {
          waitingCount,
          checkFloats: rejoining || signed,
          reservations,
          unprovedBlock,
        },
      );
      const printed = checkNotes ? printedNoteBaselines(trial.foot, budget.slice) : undefined;
      return { ...trial, future, printed };
    };
    const belowGoal = (trial: Trial, slice: number, strict: boolean) => {
      const nr = rules.notes;
      if (nr && trial.printed && height(slice) < shape.rest.height)
        return trial.end <= Math.min(height(slice), printedNoteGoal(trial.printed.first, nr)) + FIT;
      if (
        trial.unprovedEnd !== undefined &&
        !withinBudget({ end: trial.unprovedEnd, goal: trial.goal }, slice)
      )
        return false;
      return withinBudget(trial, slice, { allowOverfull: !strict });
    };
    const notesClear = (trial: Trial, slice: number) =>
      !checkNotes || !noteOverlapsFloat(trial, slice, trial.printed, reservations);
    const onward = (
      budget: Budget,
      trial: Trial,
      slice: number,
      start: [number, number],
      head: number,
    ) => {
      const future = trial.future;
      const f = carryNotes(trial.foot, future, slice, emptyColumn(blocks, shape, slice, ...start));
      return { ...budget, slice, foot: f, empty: head === 0, later: future };
    };

    let budget: Budget = { slice: k, foot, empty, later };
    let used = empty ? 0 : y;
    if (to.slice > k) {
      const before: Waiting = turn?.before ?? { rows: [] };
      const trial = probe(
        budget,
        before.rows,
        used,
        (_w, _r, i) => before.offsets?.[i],
        before.rows.length,
        signedHere,
      );
      if (
        (before.rows.length || signedHere || checkNotes) &&
        (trial.foot.inserts >= INF_PENALTY ||
          trial.overlapsFloat ||
          !belowGoal(trial, k, before.rows.length > 0 || signedHere) ||
          !notesClear(trial, k))
      )
        return false;
      used = turn?.head ?? openHead(to.slice);
      budget = onward(budget, trial, to.slice, turn?.start ?? [b, line], used);
    }

    const turns = new Set<number>();
    for (let from = line; ;) {
      const slice = budget.slice;
      const rows = [...waiting.rows];
      const end = rejoinEnd(rows, b, at, from, slice);
      const first = slice === to.slice;
      const signed = first && (signedThere || (slice === k && signedHere));
      const strictRejoin = first && (limit?.whole || limit?.fitWaiting);
      const strict = !!(strictRejoin || signed || (first && keepSecond));
      if (strictRejoin && end[0] === b && penaltyAt(flowing, ...end, rules) >= INF_PENALTY)
        return false;
      const position: RowPosition = (w, r, i) => {
        if (i < waiting.rows.length) return waiting.offsets?.[i];
        const a = w === b ? at[r] : null;
        if (a) return { top: a.top, proven: true };
      };
      const trialOf = (selected: Rows) =>
        probe(budget, selected, used, position, waiting.rows.length, signed, b);
      let trial = trialOf(rows);
      const fits = (trial: Trial) =>
        trial.foot.inserts < INF_PENALTY &&
        !trial.overlapsFloat &&
        !trial.overlapsPin &&
        !(
          first &&
          limit &&
          limit.bottom < height(slice) &&
          trial.waitingEnd !== undefined &&
          !withinBudget({ end: trial.waitingEnd, goal: trial.goal }, slice, {
            bottom: limit.bottom,
          })
        ) &&
        belowGoal(trial, slice, strict) &&
        notesClear(trial, slice);

      let next = end[1];
      if (!fits(trial)) {
        if (
          end[0] !== b ||
          at[next]?.slice !== slice + 1 ||
          (trial.foot.inserts < INF_PENALTY && belowGoal(trial, slice, strict))
        )
          return false;
        // Keep the latest legal cut that fits here. A later conflict sends the block back to
        // flow without retrying every combination of earlier breaks.
        let cut = next - 1;
        for (; cut >= from && at[cut] === null; cut--) {
          if (
            penaltyAt(flowing, b, cut, rules) >= INF_PENALTY ||
            emptyColumn(blocks, shape, slice + 1, b, cut)
          )
            continue;
          const kept = trialOf(rows.slice(0, rows.length - (next - cut)));
          if (!fits(kept)) continue;
          trial = kept;
          break;
        }
        if (cut < from || at[cut] !== null) return false;
        next = cut;
        turns.add(cut);
      }
      if (end[0] !== b) break;
      const nextSlice = at[end[1]]!.slice;
      used = openHead(nextSlice);
      budget = onward(budget, trial, nextSlice, [b, next], used);
      from = next;
      waiting = { rows: [] };
    }
    if (turns.size) fixedTurns = { block: b, from: line, rows: turns };
    return true;
  };
  /** The height of `rows`, set from the head of a slice (`head`) or below a row. */
  const tall = (rows: Rows, head: boolean) => {
    let h = 0;
    rows.forEach(([w, r], i) => {
      if (r === 0 && !(head && i === 0)) h += blocks[w].space ?? 0;
      h += rowHeight(blocks[w], rules);
    });
    return h;
  };
  /** A box that draws nothing (`Block.blank`): it is glue, and gives as glue does, all of it. */
  const blank = (block: Block) => isBox(block) && !!block.blank;
  const canShrink = (block: Block) => isBox(block) && !block.preserveHeight && !block.blank;
  /**
   * Whether `rows` can be fitted into `room` (`fit`). Their lines of text cannot give. A box gives
   * a line at most, and a third of its height at most: a display is drawn in whole lines, so it
   * has up to a line of room that is not ink, but a box given less than that would lose some of
   * what it draws (a place-holder's last rows or a one-line box's only line). A PDF crop can have
   * ink down to its edge and needs its full height. A box that draws nothing can give all of it.
   * Each with `FIT` to spare, as every height here: where a row's baseline is in its box is the
   * face's rounding, so the room the rows above leave a box is known to a pixel, not to the line.
   */
  const fits = (rows: Rows, room: number) => {
    let lines = 0;
    let boxes = 0;
    let most = 0;
    for (const [w] of rows) {
      const h = rowHeight(blocks[w], rules);
      if (blank(blocks[w])) continue;
      if (!canShrink(blocks[w])) lines += h;
      else [boxes, most] = [boxes + h, Math.max(most, h)];
    }
    if (!rows.length || lines > room + FIT) return false;
    if (lines + boxes <= room) return true;
    // What the boxes give, and of it what the tallest gives (each gives the same share).
    const give = lines + boxes - room;
    return give <= GIVE * boxes + FIT && (most / boxes) * give <= rules.leading + FIT;
  };
  /**
   * Fit `rows` in the room the build left for them on the slice being filled, from `from` down to
   * `end` (where the next proven row is, whose glue above is `after`), which is less than they
   * take as they are (`fits` says whether it can be done). The glue gives first, all of it by the
   * same share (the glue above the proven row too, so that a display stays in the middle of its
   * room; a box that draws nothing is glue); then the boxes are given less room than their
   * height, each by the same share. Kept to 1/64: the unit the page is laid out in, so that the
   * rows below add up as they do there.
   */
  const unit = (v: number) => Math.round(v * 64) / 64;
  const fit = (rows: Rows, from: number, end: number, after: number, head: boolean): Waiting => {
    const room = end - from;
    let glue = after;
    let boxes = 0;
    let lines = 0;
    rows.forEach(([w, r], i) => {
      if (r === 0 && !(head && i === 0)) glue += blocks[w].space ?? 0;
      if (blank(blocks[w])) glue += blocks[w].height!;
      else if (canShrink(blocks[w])) boxes += blocks[w].height!;
      else lines += rowHeight(blocks[w], rules);
    });
    const spare = room - lines - boxes;
    const g = spare > 0 && glue > 0 ? Math.min(1, spare / glue) : 0;
    const s = spare >= 0 || boxes <= 0 ? 1 : Math.max(0, room - lines) / boxes;
    let top = from;
    const offsets = rows.map(([w, r], i) => {
      if (r === 0 && !(head && i === 0)) top += g * (blocks[w].space ?? 0);
      const h = rowHeight(blocks[w], rules);
      const share = blank(blocks[w]) ? g : canShrink(blocks[w]) ? s : 1;
      const less = share < 1 && h > 0 ? unit(h * share) : undefined;
      const offset = { top: r === 0 ? unit(top) : undefined, room: less };
      top += less ?? h;
      return offset;
    });
    return { rows, offsets };
  };
  /**
   * Whether the build's place for row `line` of block `b`, on the slice being filled, is under
   * what is set above it there once `rows` are set below that: by more than a SHARE of the smaller
   * row. A block with a height of its own between two proven ones (a heading, a box: a display, a
   * picture, a place-holder) can need more room than the build gave it (G1-F8).
   */
  const over = (rows: Rows, b: number, a: Anchor, from: number, exact: boolean) => {
    // Unprinted blocks at the column head leave the first measured row its baseline.
    if (empty && rows.every(([w]) => outOfFlow(w) && !blocks[w].notes?.length)) return false;
    const bottom = from + tall(rows, empty);
    const last = rows.at(-1);
    const h = exact ? lastVisibleHeight(rows) : last ? rowHeight(blocks[last[0]], rules) : lastH;
    return bottom - a.top > overlapRoom(h, b) + (exact ? 0 : FIT);
  };

  /**
   * Set the blocks waiting between two proven ones (`wait`), before row `line` of block `b`,
   * which the build set at `to`. False, and nothing set, where that cannot be done: the walk is
   * then out of step from the first block waiting (or from `b`), and the page builder lays them
   * out, the proven block after them included.
   *
   * On the same slice: below what is there; fitted into the room up to `to` if they would be set
   * over it (`fit`). False if they cannot be fitted (their lines of text alone are taller), or
   * nothing waits and the proven row before is itself in the way (a picture taller than the room
   * the build gave it: the rows after it are laid out below it, never under it, G1-F8). At the
   * head of a slice where the build set a float (written further down: the first page's `[t]`
   * table, INV-1), they are set below the float, as at the head of a later slice. A zero-shift
   * rejoin keeps the waiting rows and their glue whole. After flow, the waiting and proven rows
   * have to fit with the notes they will set before either is committed.
   *
   * On a later slice: cut where the page builder may cut, as much as fits staying on this slice
   * and the rest at the head of `to`'s, below a float there: under a float they are set down to
   * the proven row (a heading is with its paragraph, not under the float's foot). Where no cut
   * does that, the part that is too tall is fitted into its room (`fit`). False where it cannot
   * be, or where what is kept on this slice would run past its foot by more than a SHARE of a row
   * into the room a picture takes there (a footnote's text, which makes the slice shorter than
   * the column: G1-F16). (Past a whole column's foot, as the page builder itself may set a block
   * that cannot be cut, they are kept as before: nothing is drawn there.)
   */
  const between = (
    wait: number[],
    b: number,
    line: number,
    to: Anchor,
    limit?: RejoinLimit,
  ): boolean => {
    const rows: Rows = [];
    for (const w of wait) for (let r = 0; r < rowsOf(blocks[w]); r++) rows.push([w, r]);
    const after = line === 0 ? (blocks[b].space ?? 0) : 0;
    const used = empty ? 0 : y;
    if (to.slice === k) {
      // Nothing is set on the slice yet, and the build set a float at its head, above the proven
      // row (a `[t]` table written further down the first page: INV-1). What waits is set below
      // the float, as at the head of a later slice: down to the proven row, or fitted into the
      // room between the two.
      const head = empty ? headOf(floats, k, to.top) : 0;
      const origin = columnStartOf(empty && head === 0, rows[0]);
      const from = origin ?? used;
      const exact =
        origin !== undefined ||
        (originRowHeight !== undefined && rows.every(([w]) => rowHeight(blocks[w], rules) === 0));
      let waiting = waitingAt(rows, origin, origin);
      if (limit?.whole) {
        const h = tall(rows, empty);
        const first = head > 0 && rows.length ? Math.max(head, to.top - after - h) : undefined;
        if ((first ?? from) + h + (rows.length || !empty ? after : 0) > to.top + FIT) return false;
        if (first !== undefined) waiting.offsets = [{ top: first }];
      } else if (head > 0 && rows.length) {
        const room = to.top - head;
        if (tall(rows, true) + after <= room + FIT) {
          const first = to.top - after - tall(rows, true);
          waiting = waitingAt(rows, Math.max(head, first));
        } else if (fits(rows, room)) waiting = fit(rows, head, to.top, after, true);
        else return false;
      } else if (limit?.fitWaiting || over(rows, b, to, from, exact)) {
        if (!fits(rows, to.top - from)) return false;
        waiting = { ...fit(rows, from, to.top, after, empty), origin };
      } else if (!limit && !empty && line === 0 && rows.length) {
        // Keep a waiting heading tight above its proven follower (`after`), leaving any extra
        // vertical room above the heading rather than below it.
        let end = rows.length - 1;
        while (end >= 0 && outOfFlow(rows[end][0])) end--;
        if (end >= 0 && blocks[rows[end][0]].kind === 'heading') {
          let first = end;
          for (let i = end - 1; i >= 0; i--) {
            const w = rows[i][0];
            if (blocks[w].kind === 'heading') first = i;
            else if (!outOfFlow(w)) break;
          }
          if (rows[first][1] === 0) {
            const beforeRows = rows.slice(0, first);
            const headRows = rows.slice(first);
            const natural = from + tall(beforeRows, false) + (blocks[rows[first][0]].space ?? 0);
            const headH = tall(headRows, true);
            const target = unit(to.top - after - headH);
            if (
              target > natural + FIT &&
              !overlapsRoom(reservationsFor(b), k, target, target + headH)
            ) {
              const offsets: Offset[] = rows.map(() => ({}));
              offsets[first] = { top: target };
              waiting = { rows, offsets };
            }
          }
        }
      }
      if (!fixedFits(b, line, to, waiting, limit)) return false;
      stackRows(waiting);
      return true;
    }
    if (!rows.length) return fixedFits(b, line, to, { rows });
    // Breakpoint i is before rows[i] (rows.length: before `b` itself).
    const at = (i: number): [number, number] => (i < rows.length ? rows[i] : [b, line]);
    const legal = (i: number) => penaltyAt(blocks, ...at(i), rules) < INF_PENALTY;
    const head = headOf(floats, to.slice, to.top);
    const foot = footOf(floats, k, used);
    const hereAtHead = empty && clearOf(floats, k, used) <= used + FIT;
    /** Whether rows [i, end) can start `to`'s slice: whole blocks only, under a float. */
    const starts = (i: number) => legal(i) && !(head > 0 && at(i)[1] !== 0);
    // TeX sets a slice's first baseline at \topskip, a little higher in its row than a row here
    // has it: rows set from the head reach the build's next row a pixel lower than its own did.
    const tail = (i: number) => {
      const there = rows.slice(i);
      const origin = columnStartOf(head === 0, there[0]);
      const slack =
        origin === undefined
          ? head === 0
            ? SHARE * rules.leading
            : FIT
          : overlapRoom(lastVisibleHeight(there), b);
      return tall(there, head === 0) <= to.top - (origin ?? head) + slack;
    };
    const kept = (i: number) => {
      const here = rows.slice(0, i);
      const from = columnStartOf(hereAtHead, here[0]) ?? used;
      const h = tall(here, empty);
      return h === 0 || from + h <= Math.min(foot, goalWith(here, from).goal) + FIT;
    };
    let cut = -1;
    let fallback = -1;
    let any = -1;
    for (let i = rows.length; i >= 0 && cut < 0; i--) {
      if (!starts(i)) continue;
      if (any < 0) any = i;
      if (!tail(i)) continue;
      if (fallback < 0) fallback = i;
      if (kept(i)) cut = i;
    }
    // No cut leaves both parts their room: the cut that keeps most on this slice with the rest
    // fitting the head of `to`'s, or else the last there is, and the part too tall is fitted.
    if (cut < 0) cut = fallback >= 0 ? fallback : any;
    if (cut < 0) return false;
    const here = rows.slice(0, cut);
    const there = rows.slice(cut);
    const hereOrigin = columnStartOf(hereAtHead, here[0]);
    const thereOrigin = columnStartOf(head === 0, there[0]);
    const from = hereOrigin ?? used;
    // The room on this slice, the notes at its foot left theirs.
    const bottom = Math.min(foot, goalWith(here, from).goal);
    const squeeze = !kept(cut) && fits(here, bottom - from);
    if (!kept(cut) && !squeeze) {
      // Kept here, they would run into the room drawn at this slice's foot (it is shorter than
      // the column: a footnote's picture is there), or into the notes set at its foot (TeX's
      // page would be overfull).
      const end = from + tall(here, empty);
      const past = end - height(k);
      if (height(k) < shape.rest.height - FIT && past > SHARE * rules.leading + FIT) return false;
      if (end > bottom + FIT) return false;
    }
    const before = squeeze
      ? { ...fit(here, from, bottom, 0, empty), origin: hereOrigin }
      : waitingAt(here, hereOrigin, hereOrigin);
    const fitsTail = tail(cut);
    const startsAtTop = there.length > 0 && fitsTail && head === 0;
    let waiting = waitingAt(there, thereOrigin, thereOrigin);
    if (!fitsTail) {
      const start = thereOrigin ?? head;
      if (!fits(there, to.top - start)) return false;
      waiting = { ...fit(there, start, to.top, after, head === 0), origin: thereOrigin };
    } else if (head > 0 && there.length) {
      // Under a float: down to the proven row, and not above the float's foot.
      const first = Math.max(head, to.top - after - tall(there, true));
      waiting = waitingAt(there, first);
    }
    const start = at(cut);
    const turn = { before, start, head: startsAtTop ? 0 : openHead(to.slice) };
    if (!fixedFits(b, line, to, waiting, undefined, turn)) return false;
    stackRows(before);
    open(to.slice, ...start);
    if (startsAtTop) [y, empty, below] = [0, true, false];
    stackRows(waiting);
    return true;
  };

  let b = 0;
  let line = 0;
  let wait: number[] = [];
  /** Whether the build's place for a row can still be had: not above what is set already. */
  const behind = (a: Anchor) =>
    a.slice < k || (!!mark && a.slice === mark.slice && a.top <= mark.top);
  /** Keep a proven list prefix only when it fits in the current column as the build set it. */
  const prefixOf = (b: number) => {
    const block = blocks[b];
    const at = block.atPrefix;
    if (!block.changed || block.kind !== 'text' || !at?.length || at.length >= rowsOf(block))
      return null;
    const first = at[0];
    if (first.slice !== k || !at.every((a) => a.slice === k) || !ordered(at) || behind(first))
      return null;
    if (block.notes?.some((note) => note.row < at.length)) return null;
    if (penaltyAt(blocks, b, at.length, rules) >= INF_PENALTY) return null;
    const bottom = at[at.length - 1].top + rowHeight(block, rules);
    if (bottom > Math.min(height(k), foot.goal + foot.shrink) + FIT) return null;
    if (overlapsRoom(reservationsFor(b), k, first.top, bottom)) return null;
    return !over([], b, first, empty ? 0 : y, originRowHeight !== undefined) ? at : null;
  };
  /**
   * A block the build proved, set out of step a whole number of lines from where the build set
   * its first row (`rejoins`): there, its row's top on the slice being filled.
   */
  type Snap = { b: number; top: number; fitted?: Waiting; canKeepFoot?: boolean };
  /** The blocks typed in since the build, in order: `rejoins` counts these, not every block. */
  const changedAt = blocks.flatMap((block, t) => (block.changed ? [t] : []));
  /**
   * Where the walk, out of step, is in step again from block `i` on (`flow`): at the first block
   * the build proved from `i` on, the blocks before it (from `i`) unchanged ones it did not, if
   * its first row's place is on the slice being filled and not above what is set (`behind`), and
   * those blocks can be set before it there (`between`, which sets them), the notes at the
   * slice's foot so far as the build set them. A proved edit can also rejoin at the next slice's
   * first row when the live rows still fit before the build's break. That block, or -1 (nothing
   * is set). Not where a box after `i` that the build set out of reading order, and that the walk
   * would set apart again once in step, is on this slice above what is set: the rows laid out here
   * are not clear of it.
   *
   * Where the blocks typed in since the walk went out of step (at `start`) have build counts
   * (`Block.built`), the same number of rows or a change on the body grid, and the current slice
   * contains the edit or its continuation:
   *
   * - As many as now: in step again whatever room is left (the difference is the page's guess
   *   at TeX's glue, a display's, a heading's).
   * - More or fewer (a line typed, a sentence deleted): TeX will move what follows by as many
   *   lines, a heading, a display or a picture among it or not. The proven block is set that far
   *   from the build's place, or as many lines further down as what waits needs to be set above
   *   it as it is (the page's glue there is more than TeX's, or the text typed in starts lower
   *   than TeX's did): never fitted into less room, never set over it, and never by less than a
   *   whole line. In step again where that is the build's place (a `Snap` otherwise: the walk
   *   stays out of step, and what follows is set from there). Where the text typed in is on an
   *   earlier slice (what follows has gone on into this one), as many whole lines from the
   *   build's place as the page builder needs, up or down. Nothing where that place is past the
   *   slice's foot, or where the page builder sets it there itself.
   *
   * Where that is not known (a paragraph TeX printed nothing for, one it printed but the page
   * cannot prove, one new since the build), it is said by the room: not in step again where what
   * is laid out is paragraphs only and, set under what is set, they would leave half a row of
   * room or more above it, less what the page's glue lacks against TeX's between them (`lack`).
   */
  const rejoins = (i: number, start: number, bottom: number, slice: FlowSlice): number | Snap => {
    let j = i;
    while (j < n && !anchors[j] && !blocks[j].changed && !apart[j] && !held[j]) j++;
    const at = anchors[j];
    if (!at || apart[j]) return -1;
    const a = at[0]!;
    const set = empty ? 0 : y;
    if (floats.some((f) => f.b > i && !held[f.b] && f.slice === k && f.top < set - FIT)) return -1;
    if (behind(a) || (a.slice > k && (a.slice !== k + 1 || i !== j || slice.carried))) return -1;
    const wait = Array.from({ length: j - i }, (_, w) => i + w);
    const rows: Rows = [];
    for (const w of wait) for (let r = 0; r < rowsOf(blocks[w]); r++) rows.push([w, r]);
    // Where the page builder would set its first row: under what waits, as it is.
    const waitingEnd = set + tall(rows, empty);
    const after = rows.length || !empty ? (blocks[j].space ?? 0) : 0;
    const under = waitingEnd + after;
    // The carried row and the restored paragraph space are already above what waits. A
    // waiting heading can use the build's room when only its glue has to give.
    const onlyHeadings =
      slice.keepHeadSpace &&
      wait.some((w) => blocks[w].kind === 'heading') &&
      wait.every((w) => blocks[w].kind === 'heading' || outOfFlow(w));
    const fitWaiting = slice.keepHeadSpace && under > a.top + FIT;
    if (fitWaiting && !onlyHeadings) return -1;
    // Keep the change on this slice separate from the counts that may have caused a carry.
    const local = { seen: false, complete: true, delta: 0 };
    const earlier = { seen: false, complete: true, delta: 0 };
    let localDirection = 0;
    let mixedLocal = false;
    for (const t of changedAt) {
      if (t < start) continue;
      if (t >= i) break;
      const { built } = blocks[t];
      const onSlice = places[t].slice === k;
      const count = onSlice ? local : earlier;
      count.seen = true;
      const delta = built === undefined ? undefined : rowsOf(blocks[t]) - built;
      if (onSlice && delta) {
        const sign = Math.sign(delta);
        if (localDirection && localDirection !== sign) mixedLocal = true;
        localDirection = sign;
      }
      if (delta === undefined || (delta !== 0 && rowHeight(blocks[t], rules) !== rules.leading))
        count.complete = false;
      else count.delta += delta;
    }
    if (a.slice !== k) {
      // An old continuation may have filled a gap above the first proved row.
      return local.seen &&
        local.complete &&
        !mixedLocal &&
        a.top <= clearOf(done, a.slice, 0) + FIT &&
        penaltyAt(flowing, j, 0, rules) < INF_PENALTY &&
        !emptyColumn(blocks, shape, a.slice, j, 0) &&
        withinBudget({ end: set, goal: foot.goal + foot.shrink }, k, { bottom }) &&
        feetAsBuilt() &&
        fixedFits(j, 0, a, { rows: [] }, { bottom: height(a.slice), whole: true })
        ? j
        : -1;
    }
    if (
      onlyHeadings &&
      local.delta &&
      local.complete &&
      !mixedLocal &&
      earlier.seen &&
      earlier.complete
    ) {
      // If the carried column's heading needs a fit, fit it against the moved body row. The
      // difference between the live paragraph and the build then stays a whole number of rows.
      const top = a.top + local.delta * rules.leading;
      if (waitingEnd > top + FIT && fits(rows, top - set))
        return { b: j, top, fitted: fit(rows, set, top, after, empty) };
    }
    if (fitWaiting && (!local.complete || localDirection)) return -1;
    // After a proved carry, the rows actually set above the candidate give the distance from the
    // old pin. With unknown counts or restored head space the usual flow and fit decide.
    const countedHere =
      local.complete &&
      (slice.carried ? earlier.seen && earlier.complete : local.seen) &&
      !slice.keepHeadSpace;
    if (countedHere && (local.delta !== 0 || (slice.carried && earlier.delta !== 0))) {
      const lh = rules.leading;
      const from = local.delta * lh;
      const by = Math.max(
        !slice.carried && local.delta !== 0 ? from : -Infinity,
        from + lh * Math.ceil((under - a.top - from - FIT) / lh),
      );
      if (Math.abs(by) <= FIT)
        return feetAsBuilt() && between(wait, j, 0, a, { bottom, whole: true }) ? j : -1;
      const top = a.top + by;
      if (Math.abs(top - under) <= FIT) return -1;
      // Live flush-bottom placement may keep the terminal rows if the edited column still
      // breaks there. The preceding text still moves by whole lines.
      const canKeepFoot =
        rules.flushBottom === true &&
        blocks[j].kind === 'text' &&
        local.delta === -1 &&
        by === -lh &&
        i === j &&
        !slice.carried &&
        !earlier.seen &&
        !mixedLocal &&
        hasColumnGrid(start);
      return { b: j, top, canKeepFoot };
    }
    if (!feetAsBuilt()) return -1;
    if (countedHere) return between(wait, j, 0, a, { bottom }) ? j : -1;
    // The room says the text is shorter only where it is paragraphs, one after another (with the
    // page's plain glue between two, `lack` short of TeX's). A box or a heading among them has
    // room around it that TeX sets and the page only guesses at (a title's, a `\begin{center}`'s,
    // a section's): there the build's place is kept. What prints nothing and takes no room (a
    // `\label`, a `% comment`, a float set apart) is not among them.
    let short = 0;
    let known = true;
    let last = start - 1;
    while (last >= 0 && outOfFlow(last)) last--;
    for (let t = start; t <= j && known; t++) {
      if (outOfFlow(t)) continue;
      if (last >= 0) {
        known = blocks[last].kind === 'text' && blocks[t].kind === 'text';
        if ((blocks[t].space ?? 0) === plain) short += lack;
      }
      last = t;
    }
    if (known && a.top - under - short >= rules.leading / 2 - FIT) return -1;
    return between(wait, j, 0, a, { bottom, fitWaiting }) ? j : -1;
  };
  while (b < n) {
    // A float is where the build set it, whatever the walk is doing around it.
    if (apart[b] && line === 0) {
      if (!held[b]) float(b);
      b++;
      continue;
    }
    const at = anchors[b];
    // In step: the blocks waiting are set before it (`between`, which can refuse), then it is
    // set where the build set it.
    const inStep =
      !blocks[b].changed && !!at && !behind(at[line]!) && between(wait, b, line, at[line]!);
    if (inStep) {
      wait = [];
      fix(b, line);
      [b, line] = [b + 1, 0];
    } else if (!blocks[b].changed && !at) {
      wait.push(b);
      b++;
    } else {
      const prefix = line === 0 && wait.length === 0 ? prefixOf(b) : null;
      if (prefix) {
        fix(b, 0, prefix);
        line = prefix.length;
      }
      // Out of step: from the first block waiting (they are as the build saw them, but where
      // they go now is the page builder's), or this one.
      const back = wait.length ? flow(wait[0], 0, true, b) : flow(b, line, true, b);
      wait = [];
      if (!back) break;
      [b, line] = back;
      if (back[2]) continue;
      fix(b, line);
      [b, line] = [b + 1, 0];
    }
  }
  if (wait.length) flow(wait[0], 0);
  // A slice for every float: one on a page of floats after the last of the text has its own.
  for (const f of done)
    while (columns.length <= f.slice) columns.push({ block: n, line: 0, seen: n });
  if (!columns.length) columns.push({ block: 0, line: 0, seen: n });
  // The notes still to set after the text: on the slices the build set them on, or on slices of
  // their own (LaTeX's \clearpage), as many as they take.
  while (foot.wait.length || later.size) {
    const to = foot.wait.length ? k + 1 : Math.max(k + 1, Math.min(...later.keys()));
    while (columns.length <= to) columns.push({ block: n, line: 0, seen: n });
    footDone(to, foot.wait.length > 0 && emptyColumn(blocks, shape, to, n, 0));
    k = to;
  }
  if (foot.feet.length) columns[k].feet = foot.feet;
  return finish(blocks, rules, shape, columns, places, columnHeads);
}

/**
 * The slices and the galley's tops of a settled pagination. Its galley is the view's: slice k
 * starts where the slices before it end (each one a column high), and a row is where the build set
 * it, or where the walk set it (`Place.set`), or below the row before it in its slice (the glue
 * between blocks kept), or at its head. A float (`Place.apart`) is where the build set it, on its
 * own slice, and not among the rows around it.
 */
function finish(
  blocks: readonly Block[],
  rules: Rules,
  shape: Shape,
  columns: ColumnStart[],
  places: Place[],
  columnHeads: number[],
): Pagination {
  const n = blocks.length;
  const tops: number[] = new Array(n).fill(0);
  const slices: Slice[] = [];
  let head = 0;
  const heads: number[] = [];
  columns.forEach((c, k) => {
    heads.push(head);
    const next = columns[k + 1] ?? { block: n, line: 0 };
    let y = columnHeads[k] ?? 0;
    let empty = true;
    for (
      let b = c.block, line = c.line;
      b < next.block || (b === next.block && line < next.line);
    ) {
      const block = blocks[b];
      const p = places[b];
      if (p.apart) {
        b++;
        continue;
      }
      const at =
        p.fixed !== undefined && line >= p.fixed
          ? ((block.changed ? block.atPrefix : block.at)?.[line]?.top ?? null)
          : line === 0
            ? (p.set ?? null)
            : null;
      if (at !== null) y = at;
      else if (line === 0 && !empty) y += block.space ?? 0;
      if (line === 0) tops[b] = head + y;
      y += p.room ?? rowHeight(block, rules);
      empty = false;
      if (++line >= rowsOf(block)) [b, line] = [b + 1, 0];
    }
    const { x, y: sy } = shapeOf(shape, k);
    slices.push({ top: head, bottom: head + y, page: k, x, y: sy });
    head += shapeOf(shape, k).height;
  });
  places.forEach((p, b) => {
    if (p.apart) tops[b] = heads[p.slice] + (p.set ?? blocks[b].at![0]!.top);
  });
  return {
    slices,
    places,
    tops,
    columns,
    ...(columnHeads.length ? { columnHeads } : {}),
    blocks,
    rules,
    shape,
    stats: { from: 0, fresh: columns.length, reused: 0 },
    settled: true,
  };
}
