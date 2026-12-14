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
// Footnotes (P15c) are TeX's insertions (tex.web §1008–§1010, LaTeX's `\footins`): a note comes
// right after the row its mark is on, before the breakpoint after that row, and is set at the
// foot of the column that row is in. The first note of a column takes `\skip\footins` from the
// column (its stretch and shrink join the page's), and each note its own height. A note that does
// not fit is split: as many of its lines as fit stay (at least one), and the rest is held over to
// the foot of the next column, before anything else there; a note that comes after a split one
// on the same column waits for the next column whole, and the page then ends before its mark's
// row if it can (`\floatingpenalty`). If the reserved room no longer leaves the mark's row on the
// page, the page ends before it and the row goes on with its note: the usual two-step.
//
// Several columns a page (`Shape.cols`): slice k is column k % cols of page ⌊k / cols⌋. A block
// set across the whole text (`Block.whole`, after `\onecolumn`) is on a page of one column, its
// first: the page's other columns stay empty. `\onecolumn` and `\twocolumn` start a page, so a
// block that starts or ends a run of such blocks starts a page, in its first column.
//
// Not here yet: floats, stretching the gaps of a `\flushbottom` page. Only the notes' glue
// shrinks.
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
  /**
   * A box that draws nothing: it only holds room in the live flow (a `\begin{center}`, for the
   * room TeX leaves around what it centres). Between two rows a build set, it takes only the room
   * they leave it, as glue does, down to none (settled.ts).
   */
  blank?: boolean;
  /** Columns a box proven by a build spans, starting at its anchor. */
  span?: number;
  /** A box written as a LaTeX float (a figure or a table): a build may set it out of reading
   * order (settled.ts `floatsOf`). */
  float?: boolean;
  /**
   * A box open for editing, taller than the build set it (a picture with its LaTeX under it). It
   * keeps the build's place only where the build set it apart, as a float (settled.ts); set in
   * reading order, it is laid out from the block before it, as a block the build did not prove.
   */
  open?: boolean;
  /** The glue above the block. It is in the galley, but dropped at the top of a page. */
  space?: number;
  /** Where a heading's row starts if it flows to an empty column in a settled paper. */
  columnStart?: number;
  /** How far that glue may stretch (TeX's `plus`). Only used to judge breaks. */
  stretch?: number;
  /** Penalty for ending a page just before this block: −300 before a section, 10000 before a
   * display, −10000 or less to force a new page. */
  penalty?: number;
  /** Where a build set each of the block's rows (one per row; null for a row it did not prove),
   * when it proved them: read only by `paginateSettled` (settled.ts). */
  at?: readonly (Anchor | null)[];
  /** A changed block's proven first rows, all on one slice. The rest are laid out live. */
  atPrefix?: readonly Anchor[];
  /** The block is not as the build that set the others saw it (edited, or new): the pages after
   * it are the page builder's again, until one starts where the build's did (settled.ts). */
  changed?: boolean;
  /** Of a block that `changed`, where it is known: how many rows that build set it in (a
   * paragraph typed in, from its lines before the first key). Says whether it is shorter or
   * taller now than TeX's: read only by `paginateSettled` (settled.ts `rejoins`). */
  built?: number;
  /** Its footnotes, in the order of their marks: set at the foot of a column (`Rules.notes`). */
  notes?: readonly Note[];
  /** Set across the whole text, on a page of one column (after `\onecolumn`; see the top). */
  whole?: boolean;
};

/**
 * A footnote: the row of its block its mark is on, and how many lines its text has. `slices`:
 * where a build set each of its lines, when it proved them. The baselines are relative to the
 * top of their slices. Read only by `paginateSettled` (settled.ts).
 */
export type Note = {
  row: number;
  lines: number;
  slices?: readonly number[];
  baselines?: readonly number[];
};

/** How footnotes are set (LaTeX's, from its size file). Lengths are the galley's. */
export type NoteRules = {
  /** `\skip\footins`: above the notes of a column, with its stretch and shrink. */
  skip: number;
  stretch: number;
  shrink: number;
  /** `\footnotesep`: from the top of a note, or of its part on a later column, to its first
   * baseline. */
  sep: number;
  /** The notes' `\baselineskip`. */
  leading: number;
  /** Below a note's last baseline: the depth of the notes' strut. */
  depth: number;
  /** `\interfootnotelinepenalty`: for splitting a note between two of its lines. */
  split: number;
};

/** Lines `[from, to)` of note `note` of block `block`: the part of it at the foot of a column. */
export type NotePart = { block: number; note: number; from: number; to: number };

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
  /** Keep a fully measured column foot when an edit leaves the live break there. */
  flushBottom?: boolean;
  /** How footnotes are set; the blocks' notes are not placed without it. */
  notes?: NoteRules;
};

/** Where a page's column sits on the sheet (`x`, `y` of its top-left corner, PDF points from
 * the sheet's top-left) and how much of the galley it takes (`height`, galley points). */
export type PageShape = { x: number; y: number; height: number };

/** Page `i` has the shape `first[i]` if there is one, else `rest` (a first page under a title
 * block is the usual case of `first`). `cols`: how many of those pages (columns) a sheet has, 1
 * if not given. */
export type Shape = { first: PageShape[]; rest: PageShape; cols?: number };

/** Where a page (a column, in v1) starts: the block and its line. `seen` is the last block whose
 * breakpoint the choice of this page's end looked at; nothing after it can change this page. */
export type ColumnStart = {
  block: number;
  line: number;
  seen: number;
  /** The parts of notes held over from the column before, set first at this one's foot. */
  held?: NotePart[];
  /** The notes at this column's foot, in order: the held parts, then those of its rows. */
  feet?: NotePart[];
};

/** The slices a block lies in: from `slice`, and `splits[k]` is the line that starts slice
 * `slice + k + 1`. A block on one page has no splits. */
export type Place = {
  slice: number;
  splits: number[];
  /** The rows from this one through the end of `Block.at` or `Block.atPrefix` are set. */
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
/** LaTeX's `\floatingpenalty` for a footnote (`\@MM`): a note that has to wait for the next
 * column, because one before it on this column was split. */
const FLOATING = 20000;

/** TeX's badness of stretching glue that can stretch `stretch` by `short`: about 100 r³. */
export function badness(short: number, stretch: number): number {
  if (short <= EPS) return 0;
  if (stretch <= 0) return INF_BAD;
  return Math.min(INF_BAD, Math.round(100 * (short / stretch) ** 3));
}

/**
 * What a page that breaks here costs (tex.web §1005). `natural` is the content's height; only the
 * notes' glue shrinks (`shrink`); `inserts` is TeX's `insert_penalties`, what splitting a note and
 * holding one back cost.
 */
export function pageCost(
  natural: number,
  height: number,
  stretch: number,
  penalty: number,
  shrink = 0,
  inserts = 0,
) {
  if (natural > height + shrink + EPS) return AWFUL_BAD;
  if (inserts >= INF_PENALTY) return AWFUL_BAD;
  const b =
    natural > height + EPS ? badness(natural - height, shrink) : badness(height - natural, stretch);
  if (penalty <= -INF_PENALTY) return penalty;
  if (b < INF_BAD) return b + penalty + inserts;
  return DEPLORABLE;
}

/** The height of `lines` lines of a note, from the top of its first to the foot of its last. */
export const noteHeight = (r: NoteRules, lines: number) =>
  r.sep + (lines - 1) * r.leading + r.depth;

/**
 * The notes at the foot of one column as they come (TeX's insertions, tex.web §1008–§1010): the
 * room they leave the column's rows (`goal`), the glue they add above them, what splitting a note
 * and holding one back cost (`inserts`, TeX's insert_penalties), the parts set at this column's
 * foot (`feet`) and the parts held over to the next (`wait`).
 */
export class Foot {
  goal: number;
  stretch = 0;
  shrink = 0;
  inserts = 0;
  /** A note was split here: every note after it waits for the next column, whole. */
  split = false;
  feet: NotePart[] = [];
  wait: NotePart[] = [];
  private readonly blocks: readonly Block[];
  private readonly rules: Rules;
  constructor(blocks: readonly Block[], rules: Rules, height: number) {
    [this.blocks, this.rules, this.goal] = [blocks, rules, height];
  }

  clone(): Foot {
    const f = new Foot(this.blocks, this.rules, this.goal);
    [f.stretch, f.shrink, f.inserts, f.split] = [
      this.stretch,
      this.shrink,
      this.inserts,
      this.split,
    ];
    [f.feet, f.wait] = [[...this.feet], [...this.wait]];
    return f;
  }

  /** The first note of a column takes `\skip\footins` from it, with its stretch and shrink. */
  private first(nr: NoteRules) {
    if (this.feet.length) return;
    this.goal -= nr.skip;
    this.stretch += nr.stretch;
    this.shrink += nr.shrink;
  }

  /** A part a build set at this foot (settled.ts): its room is taken, whatever it costs. */
  put(part: NotePart) {
    const nr = this.rules.notes;
    if (!nr) return;
    this.first(nr);
    this.goal -= noteHeight(nr, part.to - part.from);
    this.feet.push(part);
  }

  /** A part arrives below rows `natural` high: set here whole, split, or held for the next. */
  arrive(part: NotePart, natural: number) {
    const nr = this.rules.notes;
    if (!nr) return;
    if (this.split) {
      // One before it on this page was split: it waits for the next page, whole.
      this.wait.push(part);
      this.inserts += FLOATING;
      return;
    }
    this.first(nr);
    const lines = part.to - part.from;
    const h = noteHeight(nr, lines);
    if (h <= this.goal - natural + this.shrink + EPS) {
      this.goal -= h;
      this.feet.push(part);
      return;
    }
    // Split it (§1010, vert_break): as many lines as fit the room left to their last baseline,
    // at least one. All of them: it goes whole after all (its depth was what did not fit).
    let k = 1;
    while (k < lines && nr.sep + k * nr.leading <= this.goal - natural + EPS) k++;
    if (k >= lines) {
      this.goal -= h;
      this.feet.push(part);
      return;
    }
    this.feet.push({ ...part, to: part.from + k });
    this.wait.push({ ...part, from: part.from + k });
    this.goal -= noteHeight(nr, k);
    this.split = true;
    const at = part.from + k; // the note's line the next page starts with
    const total = this.blocks[part.block].notes![part.note].lines;
    this.inserts +=
      nr.split + (at === 1 ? this.rules.club : 0) + (at === total - 1 ? this.rules.widow : 0);
  }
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
    let row = 0;
    for (const n of b.notes ?? []) {
      if (!(Number.isInteger(n.row) && n.row >= row && n.row < rowsOf(b)))
        throw new RangeError(`block ${i} (${b.id}): a note's mark is on no row, or out of order`);
      if (!(Number.isInteger(n.lines) && n.lines >= 1))
        throw new RangeError(`block ${i} (${b.id}): a note needs a whole number of lines`);
      row = n.row;
    }
  }
}

/** The penalty for a page break just before line `line` of block `b` (`INF_PENALTY` or more:
 * not a breakpoint). Reads block `b` and the block before it (and the blocks that print nothing
 * between that one and `b`), nothing else. */
export function penaltyAt(blocks: readonly Block[], b: number, line: number, rules: Rules) {
  const block = blocks[b];
  if (turnsAt(blocks, b, line)) return -INF_PENALTY;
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
 * blocks.length` at the end), the last block it looked at, the notes at the page's foot (`feet`)
 * and the parts of notes it holds over to the next page (`held`).
 *
 * `used`: the page already holds this much above (rows a build set, settled.ts), so `start` is
 * not at its head: the glue above `start` is kept, and ending the page before `start`, with
 * nothing more on it, is a breakpoint too. `held`: parts of notes the page before held over.
 */
export function buildColumn(
  blocks: readonly Block[],
  start: number,
  line: number,
  height: number,
  rules: Rules,
  used = 0,
  held: readonly NotePart[] = [],
  /** The notes already at this page's foot (settled.ts): their room is taken; `height` is not read. */
  from?: Foot,
  /** Where the first row starts in an empty column (settled.ts), relative to its usual top. */
  columnStart = 0,
) {
  const n = blocks.length;
  let best: [number, number] | null = null;
  let least = AWFUL_BAD;
  let natural = used;
  let stretch = 0;
  // The notes (TeX's insertions, tex.web §1008–§1010): the page's goal, less the notes' room.
  const nr = rules.notes;
  const foot = from ? from.clone() : new Foot(blocks, rules, height);
  /** How many of the foot's `feet` and `wait` the best breakpoint keeps (they only grow). */
  let kept: [number, number] = [foot.feet.length, foot.wait.length];
  const cost = (p: number) =>
    pageCost(natural, foot.goal, stretch + foot.stretch, p, foot.shrink, foot.inserts);
  const at = (block: number, l: number, seen: number) => ({
    block,
    line: l,
    seen,
    feet: foot.feet.slice(0, kept[0]),
    held: foot.wait.slice(0, kept[1]),
  });
  for (const part of held) foot.arrive(part, natural);
  // Past the end: a page of notes held over, and nothing else (LaTeX's \clearpage).
  if (start >= n) return { block: n, line: 0, seen: n, feet: foot.feet, held: foot.wait };

  if (used > 0) {
    const p = penaltyAt(blocks, start, line, rules);
    if (p < INF_PENALTY) {
      [best, least] = [[start, line], cost(p)];
      kept = [foot.feet.length, foot.wait.length];
      // Already full, or a page must start at `start` (`\onecolumn` or `\twocolumn` is before it):
      // nothing more goes on this page.
      if (least === AWFUL_BAD || p <= -INF_PENALTY) return at(start, line, start);
    }
    if (line === 0) natural += blocks[start].space ?? 0;
  } else natural += columnStart;
  let b = start;
  let l = line;
  for (;;) {
    const block = blocks[b];
    natural += isBox(block) ? block.height! : (block.lineHeight ?? rules.leading);
    // The notes marked on this row come after it, before the breakpoint after it.
    if (nr && block.notes)
      for (const [k, note] of block.notes.entries())
        if (note.row === l) foot.arrive({ block: b, note: k, from: 0, to: note.lines }, natural);
    // The breakpoint after this row.
    if (++l >= rowsOf(block)) {
      b++;
      l = 0;
    }
    // The end of the document is a forced break; if the page is overfull there, the best
    // breakpoint before it still wins.
    const p = b === n ? -INF_PENALTY : penaltyAt(blocks, b, l, rules);
    if (p < INF_PENALTY) {
      const c = cost(p);
      if (c <= least) {
        best = [b, l];
        least = c;
        kept = [foot.feet.length, foot.wait.length];
      }
      if (c === AWFUL_BAD || p <= -INF_PENALTY) return at(best![0], best![1], b);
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
  a === b ||
  (a >= shape.first.length &&
    b >= shape.first.length &&
    a % (shape.cols ?? 1) === b % (shape.cols ?? 1));

/** Whether row `line` of block `b` starts a page: `\onecolumn` or `\twocolumn` is before it. */
export const turnsAt = (blocks: readonly Block[], b: number, line: number) =>
  line === 0 && b > 0 && !!blocks[b].whole !== !!blocks[b - 1].whole;

/**
 * The blocks as the page builder takes them: those that print nothing after the last one that
 * prints something (comments, `\end{document}`) go with it, across the whole text or not. A
 * `\onecolumn` with nothing printed after it starts no page: LaTeX's `\clearpage` ships no empty
 * one. The same array when there are none to change.
 */
export function quietEnd(blocks: readonly Block[]): readonly Block[] {
  let i = blocks.length - 1;
  while (i > 0 && isNothing(blocks[i])) i--;
  const whole = !!blocks[i]?.whole;
  for (let j = i + 1; j < blocks.length; j++)
    if (!!blocks[j].whole !== whole)
      return blocks.map((b, k) => (k <= i || !!b.whole === whole ? b : { ...b, whole }));
  return blocks;
}

/** Whether the text ends across the whole text: its last block that prints something does. */
export function endsWhole(blocks: readonly Block[]) {
  let i = blocks.length - 1;
  while (i > 0 && isNothing(blocks[i])) i--;
  return !!blocks[i]?.whole;
}

/**
 * Whether column `k` is left empty where it would start with row `line` of block `b`: it is not
 * a sheet's first, and that row is of a block set across the whole text, or is the first of a
 * block that ends a run of them (`\twocolumn` starts a page). Reads block `b` and the one before.
 * Past the end (notes held over), where the text ends across the whole text: LaTeX's `\clearpage`
 * sets them on the next sheet, not beside it (`endsWhole`).
 */
export function emptyColumn(
  blocks: readonly Block[],
  shape: Shape,
  k: number,
  b: number,
  line: number,
) {
  if (k % (shape.cols ?? 1) === 0) return false;
  if (b >= blocks.length) return endsWhole(blocks);
  return !!blocks[b].whole || turnsAt(blocks, b, line);
}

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
      a.penalty === b.penalty &&
      !!a.whole === !!b.whole &&
      sameNotes(a.notes, b.notes))
  );
}

const sameNotes = (a: readonly Note[] = [], b: readonly Note[] = []) =>
  a === b ||
  (a.length === b.length && a.every((x, i) => x.row === b[i].row && x.lines === b[i].lines));

const sameRules = (a: Rules, b: Rules) =>
  a === b ||
  (a.leading === b.leading &&
    a.club === b.club &&
    a.widow === b.widow &&
    JSON.stringify(a.notes) === JSON.stringify(b.notes));

/** Parts of notes with their blocks moved by `d`. */
const moved = (parts: readonly NotePart[] | undefined, d: number) =>
  parts?.map((p) => ({ ...p, block: p.block + d }));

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
  blocks = quietEnd(blocks);
  const n = blocks.length;
  const columns: ColumnStart[] = [];
  let from = 0;
  let fresh = 0;
  let reused = 0;
  let b = 0;
  let line = 0;
  /** Parts of notes the column before held over to the next. */
  let held: NotePart[] = [];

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
    if (from < prev.columns.length) {
      ({ block: b, line } = prev.columns[from]);
      held = prev.columns[from].held ?? [];
    } else if (prev.columns.length) b = n;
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

  while (b < n || held.length) {
    if (old && b >= n - s) {
      // This page starts on a block and line where an old page started, after the change. The
      // pages from here are decided by the blocks from `b`, which are the old ones, and by the
      // shapes of the pages; if those are the same, the old pages from here are the answer.
      // (The block before `b` matters only to the breaks at lines 0 and 1 of `b`, and to those
      // after the boxes that print nothing from `b` on (`keeps`). A page can start at line 1
      // only when that block is not a heading, in either version; at line 0 it can after one too,
      // where `\onecolumn` or `\twocolumn` forces it: there the two must agree on it.)
      // The notes it holds over must be the same too: parts of the same notes of the tail.
      const k = oldStart(b, line);
      const m = old.blocks.length;
      const was = k === undefined ? undefined : old.columns[k].held;
      // Whether a page starting there is empty reads the block before it too (`emptyColumn`).
      const before =
        line > 0 ||
        ((b === 0 || !!blocks[b - 1].whole === !!old.blocks[b - 1 - n + m]?.whole) &&
          keeps(blocks, b) === keeps(old.blocks, b - n + m) &&
          (b < n || endsWhole(blocks) === endsWhole(old.blocks)));
      if (
        k !== undefined &&
        before &&
        sameShape(shape, columns.length, k) &&
        JSON.stringify(moved(was, n - m) ?? []) === JSON.stringify(held) &&
        held.every((p) => p.block >= n - s)
      ) {
        for (const c of old.columns.slice(k))
          columns.push({
            block: c.block + n - m,
            line: c.line,
            seen: c.seen + n - m,
            ...(c.held && { held: moved(c.held, n - m) }),
            ...(c.feet && { feet: moved(c.feet, n - m) }),
          });
        reused = old.columns.length - k;
        break;
      }
    }
    if (emptyColumn(blocks, shape, columns.length, b, line)) {
      // Nothing is set in it; the notes held over go on to the next.
      columns.push({ block: b, line, seen: b, ...(held.length && { held }) });
      fresh++;
      continue;
    }
    const height = shapeOf(shape, columns.length).height;
    const next = buildColumn(blocks, b, line, height, rules, 0, held);
    columns.push({
      block: b,
      line,
      seen: next.seen,
      ...(held.length && { held }),
      ...(next.feet.length && { feet: next.feet }),
    });
    fresh++;
    ({ block: b, line, held } = next);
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
    b >= n ? y : l === 0 ? tops[b] : tops[b] + l * (blocks[b].lineHeight ?? rules.leading);
  const places: Place[] = new Array(n);
  const slices: Slice[] = columns.map((c, i) => {
    const next = columns[i + 1];
    const top = rowTop(c.block, c.line);
    // The bottom is the end of the page's last row: the next page's top, less the glue dropped
    // at the break when it falls between blocks. A page with no rows (`emptyColumn`) ends where
    // it starts.
    const bottom =
      next && next.block === c.block && next.line === c.line
        ? top
        : !next || next.block >= n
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
