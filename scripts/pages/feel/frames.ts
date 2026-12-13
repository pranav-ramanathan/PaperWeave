// The feel check's numbers from recorded frames (record.ts): what a person would see go wrong while
// they type and when the build lands. Pure: tests/e2e/pages-feel.spec.ts records, these count.
// The criteria are those of the plan the check was made for (docs/pages-feel.md lists them).
//
// Every count is of things a person would see, so lower is better and 0 is the goal:
//
//  1 overlap   two drawn text lines cross by more than 0.5 pt both ways (a line's band is its
//              type, from 0.7 of its size above the baseline to 0.2 below), or text is drawn over
//              a picture of another block;
//  2 hidden    a line has something else on top at one of three points, or an ancestor clips it;
//  3 outside   a line ends more than 1.5 pt outside its column (the text block, for a block set
//              across the page), or starts in the gutter; a line drawn from the PDF's own runs
//              (a reference list) more than 1.5 pt outside where the PDF prints it, if that is
//              past its column (TeX hangs a hyphen or a comma into the margin);
//  4 spaces    a word space drawn narrower than 2/3 of the face's space, or wider than twice it;
//  7 foreign   something on a sheet that a PDF does not print (record.ts `Foreign`).
//
// Each is counted in every frame; a moment (the paper at rest, typing in one edit, one build
// landing) counts as its worst frame, and the paper's number is the sum over its moments. Typing
// (9 to 12) and landing (14, 15, 17) compare frames with the one before the first key, or before
// the build was let through.
import type { Caret, Frame, Row } from './record.ts';

/** The page's geometry, from the build's look: columns and the text block, in points. */
export type Geometry = {
  columns: { left: number; right: number }[];
  /** Pages the build reports as set across the usual columns, numbered from 1. */
  columnChanges?: number[];
  /** The line spacing (\baselineskip) and the space between paragraphs beyond it. */
  lineH: number;
  paraGap: number;
  /** Known nominal baselines of an unobstructed column in the view. */
  columnBaselines?: { first: number; last: number };
};

type FrameGeometry = Geometry & { byBuild?: ReadonlyMap<string, Geometry> };

/** A held or landing frame uses the build that drew its lines, even if it knows a newer one. */
const geometryFor = (f: Frame, g: FrameGeometry) => g.byBuild?.get(f.marks.settled) ?? g;

export function geometryOnPage(g: Geometry, page: number): Geometry {
  if (g.columns.length < 2 || !g.columnChanges?.includes(page)) return g;
  const left = Math.min(...g.columns.map((c) => c.left));
  const right = Math.max(...g.columns.map((c) => c.right));
  return { ...g, columns: [{ left, right }] };
}

export const OVERLAP_PT = 0.5;
export const OUTSIDE_PT = 1.5;
export const SPACE_MIN = 2 / 3;
export const SPACE_MAX = 2;
export const MOVE_PT = 0.5;
/** Word spaces are read from the drawn word-spacing to three places: a share this close to a
 * limit is at it (TeX's own shrink for Times and Computer Modern is exactly 1/3 of the space). */
export const SPACE_ROUNDING = 0.005;

const isText = (r: Row) => r.kind === 'line' || r.kind === 'box' || r.kind === 'field';
const band = (r: Row) =>
  r.size > 0
    ? { top: r.base - 0.7 * r.size, bottom: r.base + 0.2 * r.size }
    : { top: r.top, bottom: r.bottom };

/** The letters and digits of a text, in one spelling (the PDF's and the page's). */
export const norm = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]/gu, '')
    .toLowerCase();

/** Pairs of rows that cross: text over text, or text over another block's picture. */
export function overlaps(f: Frame): string[] {
  const out: string[] = [];
  const rows = f.rows.filter((r) => isText(r) || r.kind === 'picture');
  for (let i = 0; i < rows.length; i++)
    for (let j = i + 1; j < rows.length; j++) {
      const a = rows[i]!;
      const b = rows[j]!;
      if (a.sheet !== b.sheet) continue;
      if (a.kind === 'picture' && b.kind === 'picture') continue;
      // A block's own picture under its own fields is how a title is drawn.
      if (a.block === b.block && (a.kind === 'picture' || b.kind === 'picture')) continue;
      const A = band(a);
      const B = band(b);
      const h = Math.min(A.bottom, B.bottom) - Math.max(A.top, B.top);
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      if (h > OVERLAP_PT && w > OVERLAP_PT)
        out.push(`p${a.sheet}: "${a.text.slice(0, 40)}" / "${b.text.slice(0, 40)}"`);
    }
  return out;
}

export function hidden(f: Frame): string[] {
  return f.rows
    .filter((r) => isText(r) && ((r.covered ?? 0) > 0 || r.clipped))
    .map(
      (r) =>
        `p${r.sheet} ${r.clipped ? 'clipped' : `covered${r.coveredBy ? ` by ${r.coveredBy}` : ''}`}: "${r.text.slice(0, 50)}"`,
    );
}

/** The column a row is in by its left edge (-1: none, in the gutter or a margin). */
export function columnOf(r: Row, g: Geometry): number {
  return geometryOnPage(g, r.sheet).columns.findIndex(
    (c) => r.left >= c.left - OUTSIDE_PT && r.left <= c.right,
  );
}

/** Whether a row is set across the page (into the next column: the title, a wide table). By the
 * row, not its block: a paragraph that runs on into the next column has a box around both. A line
 * only a little past its column (less than half the gutter) is in its column, and past it (3). */
export const across = (r: Row, g: Geometry) => {
  const { columns } = geometryOnPage(g, r.sheet);
  if (columns.length < 2) return false;
  // A title's words (a field over its picture) belong to the title block, which spans the page.
  if (r.kind === 'field') return true;
  const gutter = columns[1]!.left - columns[0]!.right;
  return r.right - r.left > Math.max(...columns.map((c) => c.right - c.left)) + gutter / 2;
};

export function outside(f: Frame, g: FrameGeometry): string[] {
  const out: string[] = [];
  const build = geometryFor(f, g);
  const left = Math.min(...build.columns.map((c) => c.left));
  const right = Math.max(...build.columns.map((c) => c.right));
  for (const r of f.rows) {
    if (r.kind !== 'line' && r.kind !== 'box') continue;
    if (!r.text.trim()) continue;
    const page = geometryOnPage(build, r.sheet);
    const c = across(r, page) ? { left, right } : page.columns[columnOf(r, page)];
    if (!c) out.push(`p${r.sheet} in the gutter: "${r.text.slice(0, 50)}" at ${r.left}`);
    else if (
      r.left < Math.min(c.left, r.printed?.left ?? Infinity) - OUTSIDE_PT ||
      r.right > Math.max(c.right, r.printed?.right ?? -Infinity) + OUTSIDE_PT
    )
      out.push(
        `p${r.sheet} past its column by ${Math.max(c.left - r.left, r.right - c.right).toFixed(1)} pt: "${r.text.slice(0, 50)}"`,
      );
  }
  return out;
}

export function spaces(f: Frame): string[] {
  return f.rows
    .filter(
      (r) =>
        r.kind === 'line' &&
        r.space !== undefined &&
        (r.space < SPACE_MIN - SPACE_ROUNDING || (r.spaceMax ?? 0) > SPACE_MAX + SPACE_ROUNDING),
    )
    .map(
      (r) => `p${r.sheet} spaces ${r.space}-${r.spaceMax} of the face's: "${r.text.slice(0, 50)}"`,
    );
}

export function foreign(f: Frame): string[] {
  return f.foreign.map((x) => `p${x.sheet} ${x.what}: "${x.text}"`);
}

export type FrameCounts = { 1: string[]; 2: string[]; 3: string[]; 4: string[]; 7: string[] };

export function frameCounts(f: Frame, g: FrameGeometry): FrameCounts {
  return { 1: overlaps(f), 2: hidden(f), 3: outside(f, g), 4: spaces(f), 7: foreign(f) };
}

/** A moment's number for each frame criterion: its worst frame, with what that frame showed. */
export function worst(
  frames: Frame[],
  g: FrameGeometry,
): Record<1 | 2 | 3 | 4 | 7, { n: number; what: string[] }> {
  const out = {
    1: { n: 0, what: [] },
    2: { n: 0, what: [] },
    3: { n: 0, what: [] },
    4: { n: 0, what: [] },
    7: { n: 0, what: [] },
  } as Record<1 | 2 | 3 | 4 | 7, { n: number; what: string[] }>;
  for (const f of frames) {
    const c = frameCounts(f, g);
    for (const k of [1, 2, 3, 4, 7] as const)
      if (c[k].length > out[k].n) out[k] = { n: c[k].length, what: c[k] };
  }
  return out;
}

// ---------------------------------------------------------------- following a line across frames

/** Rows in reading order: by sheet, then column (a block across the page first), then baseline. */
function order(r: Row, g: Geometry) {
  const c = across(r, g) ? -1 : columnOf(r, g);
  return [r.sheet, c, r.base] as const;
}
const before = (a: Row, b: Row, geometryA: Geometry, geometryB = geometryA) => {
  const [s1, c1, y1] = order(a, geometryA);
  const [s2, c2, y2] = order(b, geometryB);
  return s1 !== s2 ? s1 < s2 : c1 !== c2 ? c1 < c2 : y1 < y2 - 1;
};

const distance = (a: Row, b: Row) =>
  Math.abs(a.sheet - b.sheet) * 1e4 + Math.abs(a.base - b.base) + Math.abs(a.left - b.left);

function byText(rows: Row[]) {
  const by = new Map<string, Row[]>();
  for (const r of rows) {
    if (!isText(r)) continue;
    const k = norm(r.text);
    if (!k) continue;
    const group = by.get(k);
    if (group) group.push(r);
    else by.set(k, [r]);
  }
  return by;
}

type CanMatch = (was: Row, now: Row) => boolean;

/** Pair individual occurrences one to one, taking the closest allowed pairs first within each
 * priority. */
function matchOccurrences(
  then: Row[],
  now: Row[],
  { canMatch, preferSameBlock = false }: { canMatch?: CanMatch; preferSameBlock?: boolean } = {},
) {
  const by = byText(then);
  const matches = new Map<Row, Row>();
  const matched = new Map<Row, Row>();
  for (const [text, rows] of byText(now)) {
    const earlier = by.get(text);
    if (!earlier) continue;
    if (rows.length === 1 && earlier.length === 1) {
      if (canMatch && !canMatch(earlier[0]!, rows[0]!)) continue;
      matches.set(rows[0]!, earlier[0]!);
      matched.set(earlier[0]!, rows[0]!);
      continue;
    }
    const pairs = rows.flatMap((r) =>
      earlier
        .filter((was) => !canMatch || canMatch(was, r))
        .map((was) => ({
          r,
          was,
          d: distance(was, r),
          differentBlock: preferSameBlock && was.block !== r.block ? 1 : 0,
        })),
    );
    pairs.sort((a, b) => a.differentBlock - b.differentBlock || a.d - b.d);
    for (const { r, was } of pairs) {
      if (matches.has(r) || matched.has(was)) continue;
      matches.set(r, was);
      matched.set(was, r);
    }
  }
  return { matches, matched };
}

/** The row the caret is on, if it is drawn. */
export function caretRow(f: Frame): Row | null {
  const c = f.caret;
  if (!c) return null;
  const mid = (c.top + c.bottom) / 2;
  return (
    f.rows.find(
      (r) =>
        isText(r) &&
        r.sheet === c.sheet &&
        mid >= r.top - 0.5 &&
        mid <= r.bottom + 0.5 &&
        c.x >= r.left - 2 &&
        c.x <= r.right + 2,
    ) ?? null
  );
}

/** A shift by whole lines, and paragraph gaps (a split or a joined paragraph opens or closes one). */
export function wholeLines(dy: number, g: Geometry) {
  for (let b = -2; b <= 2; b++) {
    const rest = dy - b * g.paraGap;
    const k = Math.round(rest / g.lineH);
    if (Math.abs(rest - k * g.lineH) <= MOVE_PT) return true;
  }
  return false;
}

// ---------------------------------------------------------------- typing (9, 10, 11, 12)

export type Typing = {
  /** 9: lines above the caret's line that moved, in the worst frame. */
  above: { n: number; what: string[] };
  /** 10: lines below that moved by other than whole lines (or at all, where the edited block
   * kept its number of lines), in the worst frame. */
  below: { n: number; what: string[] };
  /** 11: caret places (as typed) where the caret was not at the character just typed, or was
   * out of the window, once laid out. */
  caret: { n: number; what: string[] };
};

/** The sheets two frames both read. A frame that reads none (the view torn down, or no sheet
 * where the window is) shows the earlier frame's sheets with nothing on them. */
const shownIn = (then: Frame, now: Frame) =>
  new Set(now.sheets.length ? then.sheets.filter((n) => now.sheets.includes(n)) : then.sheets);

/** Growth can displace a suffix of the last shared sheet, at most one row per new line. */
function pushedPastLast(
  rows: Row[],
  matched: ReadonlyMap<Row, Row>,
  last: number,
  growth: number,
  after: Row,
  g: Geometry,
  afterGeometry = g,
): Set<Row> {
  const pushed = new Set<Row>();
  if (growth <= 0) return pushed;
  const tail = rows
    .filter((r) => r.sheet === last && !before(r, after, g, afterGeometry))
    .sort((a, b) => order(b, g)[1] - order(a, g)[1] || b.base - a.base);
  for (const r of tail.slice(0, growth)) {
    if (matched.has(r)) break;
    pushed.add(r);
  }
  return pushed;
}

/**
 * The unmatched lines of a block, `anew` from the current frame and `gone` from the earlier
 * frame. A paragraph broken into other lines has both: it counts as many lines as the larger.
 */
function rebroken(anew: Map<number, string[]>, gone: Map<number, string[]>): string[] {
  const out: string[] = [];
  for (const b of new Set([...anew.keys(), ...gone.keys()])) {
    const a = anew.get(b) ?? [];
    const o = gone.get(b) ?? [];
    out.push(...(a.length >= o.length ? a : o));
  }
  return out;
}
const put = (m: Map<number, string[]>, b: number, s: string) => m.set(b, [...(m.get(b) ?? []), s]);

/** The observed transfer of one tail row to the next column when Enter only adds paragraph glue. */
function splitColumnTransfer(
  rest: Frame,
  frame: Frame,
  origin: Row,
  caret: Row,
  g: Geometry,
  matches: ReadonlyMap<Row, Row>,
): Set<Row> | undefined {
  const { columnBaselines: bounds, lineH, paraGap } = g;
  if (!bounds || origin.sheet !== caret.sheet || !rest.marks.settled) return;
  if (origin.block !== rest.caret?.block || caret.block !== frame.caret?.block) return;
  if (rest.marks.settled !== frame.marks.settled) return;
  if ([rest, frame].some(({ marks }) => marks.notes || marks.crops.length)) return;

  const sheet = caret.sheet;
  const source = columnOf(origin, g);
  const destination = source + 1;
  const columns = geometryOnPage(g, sheet).columns;
  if (source < 0 || source !== columnOf(caret, g) || !columns[destination]) return;
  const onSheet = (f: Frame) => f.rows.filter((r) => r.sheet === sheet && r.kind !== 'folio');
  const earlier = onSheet(rest);
  const current = onSheet(frame);
  if ([...earlier, ...current].some((r) => r.kind !== 'line' || across(r, g) || columnOf(r, g) < 0))
    return;
  const inColumn = (rows: Row[], col: number) =>
    rows.filter((r) => columnOf(r, g) === col).sort((a, b) => a.base - b.base);
  const oldSource = inColumn(earlier, source);
  const newSource = inColumn(current, source);
  const rightBefore = inColumn(earlier, destination);
  const rightAfter = inColumn(current, destination);
  const tail = oldSource.at(-1);
  const preceding = oldSource.at(-2);
  const lastLeft = newSource.at(-1);
  const head = rightBefore[0];
  const arrival = rightAfter[0];
  if (!tail || !preceding || !lastLeft || !head || !arrival) return;
  if (oldSource.length !== newSource.length + 1 || tail.block <= origin.block) return;
  if (matches.get(arrival) !== tail || matches.get(lastLeft) !== preceding) return;

  const near = (a: number, b: number) => Math.abs(a - b) <= MOVE_PT;
  const splitStart = newSource.findIndex((r) => r.block === caret.block);
  const firstHalfEnd = newSource[splitStart - 1];
  if (!firstHalfEnd || firstHalfEnd.block !== origin.block) return;
  if (!near(newSource[splitStart]!.base - firstHalfEnd.base, lineH + paraGap)) return;
  const pitch = lineH + (tail.block === preceding.block ? 0 : paraGap);
  if (!near(tail.base - preceding.base, pitch)) return;
  if (!near(lastLeft.base - preceding.base, paraGap)) return;
  if (tail.base > bounds.last + MOVE_PT || tail.base + paraGap <= bounds.last + MOVE_PT) return;
  if (!near(head.base, bounds.first) || !near(arrival.base, head.base)) return;
  if (!near(tail.left - columns[source]!.left, arrival.left - columns[destination]!.left)) return;

  const moved = new Set([arrival]);
  const advance = lineH + (tail.block === head.block ? 0 : paraGap);
  for (const [i, was] of rightBefore.entries()) {
    const row = rightAfter[i + 1];
    if (!row || matches.get(row) !== was) break;
    if (row.base > bounds.last + MOVE_PT) break;
    if (!near(row.left, was.left) || !near(row.base - was.base, advance)) break;
    moved.add(row);
  }
  return moved;
}

export type TypingEvidence = {
  /** The observed caret after Enter in a scripted split and join. */
  split?: Pick<Frame, 't' | 'caret'>;
  /** The settled frame after a scripted second click and before typing there. */
  secondTarget?: Frame;
};

const rowsAbove = (f: Frame, at: Row, g: Geometry, atGeometry = g) =>
  f.rows.filter((r) => isText(r) && norm(r.text) && r !== at && before(r, at, g, atGeometry));

/**
 * Typing: `rest` is the frame before the first key, `frames` every frame from the first key on.
 * Rows are followed by their text; the caret's block is the edited one. `all` is the page at rest
 * on every sheet (a snapshot): where a line now drawn was, when it was on a sheet out of the window.
 */
export function typing(
  rest: Frame,
  frames: Frame[],
  g: FrameGeometry,
  all?: Frame,
  evidence?: TypingEvidence,
): Typing {
  const out: Typing = {
    above: { n: 0, what: [] },
    below: { n: 0, what: [] },
    caret: { n: 0, what: [] },
  };
  // Where the person types: the caret's line before the first key (after it, where a selection
  // was deleted). Every line before it stays as it was: its words, its place.
  const first = frames.find((f) => caretRow(f));
  const restGeometry = geometryFor(rest, g);
  const allGeometry = all ? geometryFor(all, g) : restGeometry;
  const restCaret = caretRow(rest);
  const at0 = restCaret ?? (first ? caretRow(first) : null);
  const at0Geometry = !restCaret && first ? geometryFor(first, g) : restGeometry;
  const edited0 = rest.caret?.block ?? first?.caret?.block ?? -1;
  const split = evidence?.split;
  const splitBlock =
    rest.caret && split && split.t >= rest.t && split.caret?.block === edited0 + 1
      ? edited0 + 1
      : undefined;
  const target = evidence?.secondTarget;
  const secondTarget = target && target.t >= rest.t ? target : undefined;
  const secondEdit = secondTarget?.caret?.block;
  const above0 = at0 ? rowsAbove(rest, at0, restGeometry, at0Geometry) : [];
  const at1 = secondTarget && caretRow(secondTarget);
  const secondAbove =
    secondTarget && at1
      ? { frame: secondTarget, rows: rowsAbove(secondTarget, at1, geometryFor(secondTarget, g)) }
      : undefined;
  const kept = new Set(above0);
  const restLines = (block: number) =>
    rest.rows.filter((r) => isText(r) && r.block === block).length;
  const restCount = restLines(edited0);
  const additionalRestCount =
    secondEdit === undefined || secondEdit === edited0 ? 0 : restLines(secondEdit);
  const restText = rest.rows.filter((r) => isText(r) && norm(r.text));
  const outsideWindow = all?.rows.filter((r) => !rest.sheets.includes(r.sheet));
  // Where the caret is in a frame that does not draw it: where it was last drawn.
  let at: Row | null = at0;
  let atGeometry = at0Geometry;
  let block = edited0;
  for (const f of frames) {
    const current = geometryFor(f, g);
    const now = caretRow(f);
    if (now) {
      at = now;
      atGeometry = current;
    }
    if (f.caret) block = f.caret.block;
    else if (
      splitBlock !== undefined &&
      block === splitBlock &&
      rest.blockCount !== undefined &&
      f.blockCount === rest.blockCount
    ) {
      // Backspace restored the original block indices before the caret was drawn again.
      block = edited0;
      if (at0) {
        at = at0;
        atGeometry = at0Geometry;
      }
    }
    // Enter adds one galley child right after the old caret block. While it is split, the new
    // child is the second half of the edit, and the following children's indices are one higher.
    const activeSplit = splitBlock !== undefined && block === splitBlock ? splitBlock : undefined;
    const referenceBlock = (r: Row) =>
      activeSplit !== undefined && r.block >= activeSplit ? r.block - 1 : r.block;
    const secondBlock =
      secondTarget && secondEdit === block && f.t >= secondTarget.t ? block : undefined;
    const edited = (b: number) => b === edited0 || b === secondBlock;
    // When the active edit is known, its text cannot stand in for an unrelated line with the
    // same words. A proved split has the stronger correspondence of individual paragraphs.
    const canMatch: CanMatch | undefined =
      activeSplit !== undefined
        ? (was, now) => was.block === referenceBlock(now)
        : block >= 0 && (block === edited0 || secondBlock !== undefined)
          ? (was, now) => edited(was.block) === edited(now.block)
          : undefined;
    // Both split children contribute to the edited paragraph's line count.
    const editedBlock = activeSplit === undefined ? block : edited0;
    const mine = f.rows.filter((r) => {
      const original = referenceBlock(r);
      return (
        isText(r) &&
        (original === editedBlock || (secondBlock !== undefined && original === edited0))
      );
    }).length;
    const growth = mine - restCount - (secondBlock === undefined ? 0 : additionalRestCount);
    const same = growth === 0 || mine === 0;
    const addsGap = activeSplit !== undefined && growth === 0 && mine > 0 && current.paraGap > 0;
    const above: string[] = [];
    const below: string[] = [];
    const shown = shownIn(rest, f);
    const later = secondAbove && f.t >= secondAbove.frame.t ? secondAbove : undefined;
    const shownAbove = later ? shownIn(later.frame, f) : shown;
    let currentText: ReturnType<typeof byText> | undefined;
    for (const was of later?.rows ?? above0) {
      if (!shownAbove.has(was.sheet)) continue;
      const now = (currentText ??= byText(f.rows)).get(norm(was.text));
      if (!now) {
        above.push(`p${was.sheet} broken anew above the caret: "${was.text.slice(0, 40)}"`);
        continue;
      }
      const near = now.reduce((a, b) => (distance(b, was) < distance(a, was) ? b : a));
      if (
        near.sheet !== was.sheet ||
        Math.abs(near.base - was.base) > 0.05 ||
        Math.abs(near.left - was.left) > 0.05
      )
        above.push(
          `p${was.sheet} moved ${(near.base - was.base).toFixed(2)} pt: "${was.text.slice(0, 40)}"`,
        );
    }
    const anew = new Map<number, string[]>();
    const gone = new Map<number, string[]>();
    const { matches, matched } = matchOccurrences(restText, f.rows, { canMatch });
    const transferred =
      addsGap && at0 && now ? splitColumnTransfer(rest, f, at0, now, current, matches) : undefined;
    const known = outsideWindow?.length
      ? matchOccurrences(
          outsideWindow,
          f.rows.filter((r) => !matches.has(r)),
          { canMatch },
        ).matches
      : null;
    for (const now of f.rows) {
      if (!isText(now) || !norm(now.text)) continue;
      if (!shown.has(now.sheet) || !at) continue;
      // Lines above the caret are counted above; the edited block's own lines are the edit.
      if (before(now, at, current, atGeometry) || now === at) continue;
      if (now.block === block || (secondBlock !== undefined && referenceBlock(now) === edited0))
        continue;
      if (transferred?.has(now)) continue;
      const earlier = matches.get(now);
      const was = earlier ?? known?.get(now);
      if (!was) {
        put(
          anew,
          referenceBlock(now),
          `p${now.sheet} broken anew below the caret: "${now.text.slice(0, 40)}"`,
        );
        continue;
      }
      if (
        Math.abs(was.base - now.base) <= MOVE_PT &&
        Math.abs(was.left - now.left) <= MOVE_PT &&
        was.sheet === now.sheet
      )
        continue;
      if (
        was.sheet !== now.sheet ||
        columnOf(was, earlier ? restGeometry : allGeometry) !== columnOf(now, current)
      ) {
        if (same)
          below.push(`p${was.sheet}->p${now.sheet} changed column: "${now.text.slice(0, 40)}"`);
        continue;
      }
      const dy = now.base - was.base;
      const followsEdit = same
        ? addsGap && Math.abs(dy - current.paraGap) <= MOVE_PT
        : wholeLines(dy, current);
      if (Math.abs(was.left - now.left) > MOVE_PT || !followsEdit)
        below.push(`p${now.sheet} moved ${dy.toFixed(2)} pt: "${now.text.slice(0, 40)}"`);
    }
    // Lost lines below the edit, allowing new lines to push the tail out of the window.
    if (at) {
      const belowEdit = restText.filter(
        (r) => !kept.has(r) && r !== at0 && r.block !== edited0 && r.block !== secondBlock,
      );
      const pushed = pushedPastLast(
        belowEdit,
        matched,
        Math.max(...shown),
        growth,
        at0 ?? at,
        restGeometry,
        at0 ? at0Geometry : atGeometry,
      );
      for (const was of belowEdit) {
        if (!shown.has(was.sheet) || matched.has(was) || pushed.has(was)) continue;
        put(gone, was.block, `p${was.sheet} gone below the caret: "${was.text.slice(0, 40)}"`);
      }
    }
    below.push(...rebroken(anew, gone));
    if (above.length > out.above.n) out.above = { n: above.length, what: above };
    if (below.length > out.below.n) out.below = { n: below.length, what: below };
  }
  // The caret, in the last frame of each place it was in as the keys came.
  const lastAt = new Map<string, Caret>();
  for (const f of frames) if (f.caret) lastAt.set(`${f.caret.block}:${f.caret.before}`, f.caret);
  for (const [k, c] of lastAt) {
    if (!c.inWindow) out.caret.what.push(`out of the window after "${k.slice(-20)}"`);
    else if (
      c.charRight !== null &&
      (Math.abs(c.x - c.charRight) > 1 || c.charMid! < c.top || c.charMid! > c.bottom)
    )
      out.caret.what.push(
        `${(c.x - c.charRight).toFixed(2)} pt from the character after "${k.slice(-20)}"`,
      );
  }
  out.caret.n = out.caret.what.length;
  return out;
}

/**
 * 12: the space a new paragraph opens. `split` is the frame once laid out after Enter, with the
 * caret at the start of the new paragraph: the baseline of its first line against the last line of
 * the paragraph before it. Returns how far it is from the paper's own gap (lineH + paraGap), in
 * points, or null if the two lines are not in one column.
 */
export function newParagraphGap(split: Frame, geometry: FrameGeometry): number | null {
  const at = caretRow(split);
  if (!at || !split.caret) return null;
  const g = geometryFor(split, geometry);
  const prev = split.rows
    .filter(
      (r) =>
        isText(r) &&
        r.block === split.caret!.block - 1 &&
        r.sheet === at.sheet &&
        columnOf(r, g) === columnOf(at, g),
    )
    .sort((a, b) => b.base - a.base)[0];
  if (!prev) return null;
  return +(at.base - prev.base - (g.lineH + g.paraGap)).toFixed(2);
}

// ---------------------------------------------------------------- landing (14, 15, 17)

export type Landing = {
  /** 14: lines outside the edited block that moved (other than by whole lines below it, where
   * TeX's line count for it differs from the page's), in the worst frame. */
  moved: { n: number; what: string[] };
  /** 15: lines that are in another column or on another page once it has landed. */
  jumped: { n: number; what: string[] };
  /** 17: frames in which the page shows parts of two builds (its lines, its pictures, its notes)
   * that look different from what it shows once they are of one build. */
  mixed: { n: number; what: string[] };
};

/** What a frame draws, to compare two frames by. */
const drawn = (f: Frame) =>
  JSON.stringify(f.rows.map((r) => [r.kind, r.sheet, r.text, r.base, r.left, r.right]));

/** The builds a frame draws from: its lines', its citations', its notes', its pictures'. */
const buildsOf = (f: Frame) => {
  const by = new Map<string, string[]>();
  const add = (what: string, b: string) => b && by.set(b, [...(by.get(b) ?? []), what]);
  add('lines', f.marks.settled);
  add('citations', f.marks.printed);
  add('notes', f.marks.notes);
  for (const c of f.marks.crops) add('pictures', c);
  return by;
};

/**
 * The blocks an edit changed: those of `after` with a line whose text `before` has nowhere (a
 * paragraph typed in, rebroken, split or joined; every block an undo restored).
 */
export function editedBlocks(before: Frame, after: Frame): Set<number> {
  const had = new Set(before.rows.filter(isText).map((r) => norm(r.text)));
  return new Set(
    after.rows
      .filter((r) => isText(r) && norm(r.text) && !had.has(norm(r.text)))
      .map((r) => r.block),
  );
}

/**
 * The blocks a typed edit changed: the caret's block just before the first key, and where it ends
 * (after a citation in one paragraph, then after maths in the next). The first typing frame may
 * already have drawn a new paragraph brought up by Enter, then taken back by Backspace. A paragraph
 * the page rebroke while the person typed elsewhere is what 10 and 14 count.
 */
export function typedBlocks(frames: Frame[], aim?: Frame): Set<number> {
  const at = frames.filter((f) => f.caret);
  return new Set(
    [aim?.caret ?? at[0]?.caret, at.at(-1)?.caret].flatMap((c) => (c ? [c.block] : [])),
  );
}

/**
 * The build landing: `held` is the last frame before it was let through, `frames` every frame
 * after, the last at rest. `edited` are the blocks the edit changed (`typedBlocks`, or for an
 * undo `editedBlocks`).
 */
export function landing(
  held: Frame,
  frames: Frame[],
  edited: Set<number>,
  g: FrameGeometry,
): Landing {
  const out: Landing = {
    moved: { n: 0, what: [] },
    jumped: { n: 0, what: [] },
    mixed: { n: 0, what: [] },
  };
  const heldLines = held.rows.filter((r) => isText(r) && edited.has(r.block));
  const heldLast = heldLines.sort((a, b) => b.sheet - a.sheet || b.base - a.base)[0];
  const heldText = held.rows.filter((r) => isText(r) && norm(r.text));
  const outsideEdit = heldText.filter((r) => !edited.has(r.block));
  const heldGeometry = geometryFor(held, g);
  // Landing lays out the same source. A repeat that moves into another's old position must still
  // be paired with its own galley child first. A row in the edit can rebreak into the words of a
  // row outside it, so pair those groups separately. Require the same child beyond held sheets.
  const heldSheets = new Set(held.sheets);
  const last = frames.at(-1);
  let landedByHeld: ReadonlyMap<Row, Row> | undefined;
  for (const f of frames) {
    const current = geometryFor(f, g);
    const mine = f.rows.filter((r) => isText(r) && edited.has(r.block)).length;
    const growth = mine - heldLines.length;
    const sameCount = growth === 0 || mine === 0;
    const what: string[] = [];
    const anew = new Map<number, string[]>();
    const gone = new Map<number, string[]>();
    const shown = shownIn(held, f);
    const { matches, matched } = matchOccurrences(heldText, f.rows, {
      preferSameBlock: true,
      canMatch: (was, now) =>
        edited.has(was.block) === edited.has(now.block) &&
        (!f.allSheets || heldSheets.has(now.sheet) || was.block === now.block),
    });
    if (f === last) landedByHeld = matched;
    for (const now of f.rows) {
      if (!isText(now) || !norm(now.text)) continue;
      const was = matches.get(now);
      if (!shown.has(now.sheet) || (was && !shown.has(was.sheet))) continue;
      if (edited.has(now.block)) continue;
      if (!was) {
        put(anew, now.block, `p${now.sheet} drawn anew: "${now.text.slice(0, 40)}"`);
        continue;
      }
      const dy = now.base - was.base;
      if (
        Math.abs(dy) <= MOVE_PT &&
        Math.abs(now.left - was.left) <= MOVE_PT &&
        now.sheet === was.sheet
      )
        continue;
      const below =
        heldLast && was.sheet === heldLast.sheet && !before(was, heldLast, heldGeometry);
      if (
        !sameCount &&
        below &&
        now.sheet === was.sheet &&
        Math.abs(now.left - was.left) <= MOVE_PT &&
        wholeLines(dy, current)
      )
        continue;
      what.push(
        `p${was.sheet}->p${now.sheet} moved ${dy.toFixed(2)} pt: "${now.text.slice(0, 40)}"`,
      );
    }
    // The tail may move past the window, but a snapshot can look for it on every sheet.
    const pushed =
      heldLast && !f.allSheets
        ? pushedPastLast(outsideEdit, matched, Math.max(...shown), growth, heldLast, heldGeometry)
        : null;
    for (const was of outsideEdit) {
      if ((!f.allSheets && !shown.has(was.sheet)) || matched.has(was) || pushed?.has(was)) continue;
      put(gone, was.block, `p${was.sheet} gone: "${was.text.slice(0, 40)}"`);
    }
    what.push(...rebroken(anew, gone));
    if (what.length > out.moved.n) out.moved = { n: what.length, what };
    const b = buildsOf(f);
    // Seen: what the page draws changes when the part that lagged catches up (a citation drawn
    // the same from both builds is not two builds to the eye).
    const caught =
      frames.slice(frames.indexOf(f) + 1).find((x) => buildsOf(x).size <= 1) ?? frames.at(-1)!;
    if (b.size > 1 && drawn(f) !== drawn(caught))
      out.mixed.what.push(
        `${(f.t - frames[0]!.t).toFixed(0)} ms: ${[...b].map(([id, what]) => `${what.join(', ')} of ${id.slice(0, 8)}`).join('; ')}`,
      );
  }
  out.mixed.n = out.mixed.what.length ? 1 : 0;
  // 15 uses the same occurrence pairs as 14, in held reading order.
  if (last && landedByHeld) {
    const settled = geometryFor(last, g);
    for (const was of heldText) {
      const now = landedByHeld.get(was);
      if (!now) continue;
      const from = columnOf(was, heldGeometry);
      const to = columnOf(now, settled);
      if (was.sheet !== now.sheet || from !== to)
        out.jumped.what.push(
          `p${was.sheet} col ${from} -> p${now.sheet} col ${to}: "${now.text.slice(0, 40)}"`,
        );
    }
  }
  out.jumped.n = out.jumped.what.length;
  return out;
}
