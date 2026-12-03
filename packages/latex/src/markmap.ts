// Marker map lookup for "edit in the PDF": the second, background, marked build.
//
// The user sees the plain PDF. A second build of the same source with position markers
// (markers.ts) gives, for every marked piece, the PDF position of its start and end. That map is
// only trusted on a page whose text is laid out exactly as in the plain PDF (pageMatches), and
// only answers clicks on three kinds of piece: \cite, inline math and display math (lookup).
// Everything else is refused, so the caller can fall back to jump-to-source.
//
// Coordinates: PDF points, origin at the lower-left corner of the page, the same space as the
// marker positions (readMarks) and as pdf.js getTextContent() transforms (transform[4] is x,
// transform[5] is the baseline y).
import type { MarkBox, PieceKind } from './markers.ts';

/** The part of a pdf.js TextItem that is used here. */
export type TextItem = {
  str: string;
  transform: number[];
  width: number;
  height: number;
};

/** A marker box together with the piece it marks: source file and offsets. */
export type Mark = MarkBox & { file: string; from: number; to: number };

export type EditKind = 'cite' | 'math' | 'display';
export type Hit = { file: string; from: number; to: number; kind: EditKind };
export type Refusal = { refused: true; why: string };

/**
 * Largest difference in x, y or width between a plain and a marked text item that still matches.
 */
export const TOLERANCE = 0.05;

export type PageComparison = {
  matches: boolean;
  /** Items compared (the plain page's count). */
  items: number;
  /** Largest |dx| or |dy| between paired items, in points (over the pairs that were compared). */
  maxShift: number;
  /** Largest |width difference| between paired items with the same text, in points. */
  maxWidthDiff: number;
  /** First difference found, if any. */
  why?: string;
};

/** Compare one page of the plain PDF with the same page of the marked PDF, item by item. */
export function comparePage(
  plain: ReadonlyArray<TextItem>,
  marked: ReadonlyArray<TextItem>,
): PageComparison {
  let maxShift = 0;
  let maxWidthDiff = 0;
  let why: string | undefined;
  if (plain.length !== marked.length)
    why = `item count differs: ${plain.length} plain, ${marked.length} marked`;
  const n = Math.min(plain.length, marked.length);
  for (let i = 0; i < n; i++) {
    const a = plain[i];
    const b = marked[i];
    if (a.str !== b.str) {
      why ??= `item ${i}: text differs: ${JSON.stringify(a.str)} vs ${JSON.stringify(b.str)}`;
      continue;
    }
    const dx = Math.abs(a.transform[4] - b.transform[4]);
    const dy = Math.abs(a.transform[5] - b.transform[5]);
    const d = Math.max(dx, dy);
    if (!(d <= TOLERANCE)) why ??= `item ${i} ${JSON.stringify(a.str)} moved ${d.toFixed(3)} pt`;
    if (d > maxShift || Number.isNaN(d)) maxShift = Number.isNaN(d) ? Infinity : d;
    // x and y are those of the item's first glyph only. pdf.js merges a run of text into one item,
    // so words inside a long item can move (other interword glue) while its start stays put; the
    // width catches that, as the item's end moves with them.
    const dw = Math.abs(a.width - b.width);
    if (!(dw <= TOLERANCE))
      why ??= `item ${i} ${JSON.stringify(a.str)} width differs by ${dw.toFixed(3)} pt`;
    if (dw > maxWidthDiff || Number.isNaN(dw)) maxWidthDiff = Number.isNaN(dw) ? Infinity : dw;
  }
  return { matches: why === undefined, items: plain.length, maxShift, maxWidthDiff, why };
}

/**
 * True only when every text item on the page has the same text, in the same order, and its x, y
 * and width within 0.05 pt in both builds.
 */
export function pageMatches(
  plainItems: ReadonlyArray<TextItem>,
  markedItems: ReadonlyArray<TextItem>,
): boolean {
  return comparePage(plainItems, markedItems).matches;
}

// ---------------------------------------------------------------------------------------------
// Lookup

const EDITABLE: ReadonlySet<PieceKind> = new Set<PieceKind>(['cite', 'math', 'display']);

/** Same line: baselines closer than this, in points. */
const SAME_LINE = 0.5;

/**
 * Sub- and superscripts, fraction parts and accents of a line sit off its baseline. A glyph whose
 * baseline is within this fraction of the line's font size of the piece's baseline, and whose box
 * overlaps the piece's x-range, counts as on the piece's line. Why 0.5: TeX shifts inline
 * scripts and fraction parts by about 0.15 to 0.45 em (sub1, sub2, sup1, num2, denom2 of cmsy),
 * and lines are set 1.1 to 1.2 em apart, so a script of the line above or below is 0.65 em or
 * more from this baseline. 0.5 em lies between the two; a glyph that is further off, such as a
 * display's limits or a \dfrac numerator, is not counted and its click is refused.
 */
const SCRIPT = 0.5;

/** An equation number: (3), (2.1), (4a). */
const EQUATION_NUMBER = /^\(\d+(?:\.\d+)*[a-z]?\)[.,;:]?$/;
/** A section, theorem or list number: 1.2, 1.2., 3., 2.1.4 */
const SECTION_NUMBER = /^\d+(?:\.\d+)+\.?$|^\d+\.$/;
/**
 * A tag from \tag, \theequation with a prefix, or an appendix: (S13), (D.15), (N.2), (A1), (3'),
 * (2.1b), (*), (**), (†).
 */
const TAG =
  /^\((?:[A-Za-z]{1,3}\.?\d+(?:\.\d+)*[a-z]?|\d+(?:\.\d+)*[a-z]?'+|\*{1,3}|[†‡§¶])\)[.,;:]?$/;

const horizontal = (t: TextItem) =>
  Math.abs(t.transform[1]) < 1e-6 && Math.abs(t.transform[2]) < 1e-6;
const sizeOf = (t: TextItem) => (t.height > 0 ? t.height : Math.abs(t.transform[3]) || 10);
const usable = (t: TextItem) => !!t.str.trim() && horizontal(t) && t.width > 0;

/** The glyph box of an item: [x0, x1] and the vertical band around its baseline. */
function itemBox(t: TextItem) {
  const h = sizeOf(t);
  const x0 = t.transform[4];
  const base = t.transform[5];
  return { x0, x1: x0 + t.width, y0: base - 0.25 * h, y1: base + 0.85 * h, base, h };
}

/** Every text item whose glyph box contains (x, y), the one with the nearest baseline first. */
function itemsAt(items: ReadonlyArray<TextItem>, x: number, y: number): TextItem[] {
  const out: TextItem[] = [];
  for (const t of items) {
    if (!usable(t)) continue;
    const b = itemBox(t);
    if (x < b.x0 || x > b.x1 || y < b.y0 || y > b.y1) continue;
    out.push(t);
  }
  return out.sort((a, b) => Math.abs(y - a.transform[5]) - Math.abs(y - b.transform[5]));
}

/** The word (run of non-space characters) of `t` under x and its character range. */
function wordSpan(t: TextItem, x: number): { word: string; a: number; b: number } {
  const chars = [...t.str];
  if (!chars.length) return { word: '', a: 0, b: 0 };
  const i = Math.min(
    chars.length - 1,
    Math.max(0, Math.floor(((x - t.transform[4]) / t.width) * chars.length)),
  );
  if (/\s/.test(chars[i])) return { word: '', a: i, b: i };
  let a = i;
  let b = i + 1;
  while (a > 0 && !/\s/.test(chars[a - 1])) a--;
  while (b < chars.length && !/\s/.test(chars[b])) b++;
  return { word: chars.slice(a, b).join(''), a, b };
}

/**
 * The word (run of non-space characters) of `t` under x. pdf.js does not give glyph positions,
 * so the character is found by spreading the item's width evenly over its characters.
 */
export function wordAt(t: TextItem, x: number): string {
  return wordSpan(t, x).word;
}

/** A section, theorem or list number: 1.2, 1.2., 3. */
export function sectionNumber(word: string): boolean {
  return SECTION_NUMBER.test(word.trim());
}

/** An equation number or tag: (3), (2.1), (4a), (S13), (D.15), (N.2), (A1), (*). */
export function equationTag(word: string): boolean {
  const w = word.trim();
  return EQUATION_NUMBER.test(w) || TAG.test(w);
}

/** A number TeX generated (equation, tag, section, theorem or item number). */
export function generatedNumber(word: string): boolean {
  return equationTag(word) || sectionNumber(word);
}

/**
 * The word under x in `t` is the first or the last text on its line: nothing but white space
 * beside it in its item, and no other item on the same baseline on that side. An equation number
 * sits at the right margin (left with leqno).
 */
function atMargin(t: TextItem, x: number, items: ReadonlyArray<TextItem>): boolean {
  const { a, b } = wordSpan(t, x);
  const chars = [...t.str];
  const base = t.transform[5];
  const sameLine = items.filter(
    (u) => u !== t && usable(u) && Math.abs(u.transform[5] - base) <= SAME_LINE,
  );
  const last =
    !chars.slice(b).join('').trim() && !sameLine.some((u) => u.transform[4] > t.transform[4]);
  const first =
    !chars.slice(0, a).join('').trim() && !sameLine.some((u) => u.transform[4] < t.transform[4]);
  return last || first;
}

/** Font size of the line with baseline `base` near [x0, x1]: the largest item on it. */
function lineSize(items: ReadonlyArray<TextItem>, base: number, x0: number, x1: number): number {
  let h = 0;
  for (const t of items) {
    if (!t.str.trim() || !horizontal(t)) continue;
    if (Math.abs(t.transform[5] - base) > SAME_LINE) continue;
    const b = itemBox(t);
    if (b.x1 < x0 - 2 || b.x0 > x1 + 2) continue;
    h = Math.max(h, b.h);
  }
  return h || 10;
}

/**
 * Where a click counts as inside the piece. [x0, x1] × [y0, y1] is the click band; baselines of
 * the piece's own line(s) run from bLo to bHi, and glyphs within sLo below or sHi above them
 * (scripts) belong to it too.
 */
type Region = {
  mark: Mark;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  bLo: number;
  bHi: number;
  sLo: number;
  sHi: number;
};

/** The glyph `t` is on the piece's line (or, for a display over rows, on one of its rows). */
function onLine(r: Region, t: TextItem): boolean {
  const b = itemBox(t);
  if (b.x1 < r.x0 || b.x0 > r.x1) return false;
  return (
    b.base >= r.bLo - Math.max(SAME_LINE, r.sLo) && b.base <= r.bHi + Math.max(SAME_LINE, r.sHi)
  );
}

/** Where a click counts as inside the piece, or null for a piece that has no usable region. */
function regionOf(m: Mark, page: number, items: ReadonlyArray<TextItem>): Region | null {
  if (m.start.page !== page || m.end.page !== page) return null;
  const x0 = Math.min(m.start.x, m.end.x);
  const x1 = Math.max(m.start.x, m.end.x);
  let r: Region;
  if (!m.multiline) {
    // One line: between the two markers, within the line's glyph band.
    const base = m.start.y;
    const h = lineSize(items, base, x0, x1);
    r = {
      mark: m,
      x0,
      x1,
      y0: base - 0.3 * h,
      y1: base + 0.9 * h,
      bLo: base,
      bHi: base,
      sLo: SCRIPT * h,
      sHi: SCRIPT * h,
    };
  } else {
    if (m.kind !== 'display') return null;
    // A display over several rows: from the first row's start to the last row's end. The start
    // is the upper point (PDF y grows upwards).
    if (m.start.y < m.end.y) return null;
    const hTop = lineSize(items, m.start.y, x0, x1);
    const hBottom = lineSize(items, m.end.y, x0, x1);
    r = {
      mark: m,
      x0,
      x1,
      y0: m.end.y - 0.3 * hBottom,
      y1: m.start.y + 0.9 * hTop,
      bLo: m.end.y,
      bHi: m.start.y,
      sLo: SCRIPT * hBottom,
      sHi: SCRIPT * hTop,
    };
  }
  // The band 0.3 below to 0.9 above the baseline is 1.2 em, as tall as or taller than the line
  // spacing. Cut it where the glyph boxes of the neighbouring lines (any glyph over the piece's
  // x-range that is not on its line, scripts included) begin, so that no point of the band is
  // also on a neighbouring line, and the band is no taller than the space between them.
  for (const t of items) {
    if (!usable(t) || onLine(r, t)) continue;
    const b = itemBox(t);
    if (b.x1 < x0 || b.x0 > x1) continue;
    if (b.base > r.bHi) r.y1 = Math.min(r.y1, b.y0);
    else if (b.base < r.bLo) r.y0 = Math.max(r.y0, b.y1);
  }
  return r;
}

const inside = (r: Region, x: number, y: number) =>
  x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1;

/** `a` lies within `b` in the source. */
const nested = (a: Mark, b: Mark) => a.file === b.file && a.from >= b.from && a.to <= b.to;

/**
 * The editable piece under a click on `page` at (x, y), from the marked build's marks and the
 * page's pdf.js text items (of the marked build; on a matching page they are the plain ones).
 *
 * Answers only \cite, inline math and display math, and only when
 * - there is text under the click, and every glyph under it is on one line: the piece's own
 *   (its baseline, or a script of it over the piece's x-range); a click where a glyph of another
 *   line also lies (a subscript hanging down from the line above, the top of a tall letter of the
 *   line below) is refused,
 * - the click is between one piece's start and end markers on one line, within that line's band
 *   cut so as not to reach a neighbouring line's glyphs (a display: inside the box from its first
 *   row's start to its last row's end),
 * - the innermost piece around the click is of one of those kinds, and every other piece around
 *   it contains it in the source,
 * - the word under the click is not a generated number: for a \cite an equation, tag or section
 *   number; for inline math a section or theorem number only, so that $(2)$ is answered; for a
 *   display a section number, or an equation number or tag at the left or right end of its line.
 * Everything else is refused with a reason.
 */
export function lookup(
  marks: ReadonlyArray<Mark>,
  page: number,
  x: number,
  y: number,
  items: ReadonlyArray<TextItem>,
): Hit | Refusal {
  const under = itemsAt(items, x, y);
  if (!under.length) return { refused: true, why: 'no text under the click' };
  const around: Region[] = [];
  let offLine = false;
  for (const m of marks) {
    const r = regionOf(m, page, items);
    if (!r || !inside(r, x, y)) continue;
    if (under.every((t) => onLine(r, t))) around.push(r);
    else offLine = true;
  }
  if (!around.length)
    return {
      refused: true,
      why: offLine
        ? 'the glyph under the click is not on the line of the piece around it'
        : 'not inside a marked piece on one line',
    };
  // Innermost: contained in the source by every other piece around the click.
  around.sort(
    (a, b) => a.mark.to - a.mark.from - (b.mark.to - b.mark.from) || b.mark.id - a.mark.id,
  );
  const inner = around[0].mark;
  for (const r of around.slice(1))
    if (!nested(inner, r.mark))
      return { refused: true, why: `pieces ${inner.id} and ${r.mark.id} overlap at the click` };
  if (!EDITABLE.has(inner.kind))
    return { refused: true, why: `${inner.kind} is not edited in the PDF` };
  const kind = inner.kind as EditKind;
  const word = wordAt(under[0], x);
  const generated =
    kind === 'cite'
      ? generatedNumber(word)
      : kind === 'math'
        ? sectionNumber(word)
        : sectionNumber(word) || (equationTag(word) && atMargin(under[0], x, items));
  if (generated) return { refused: true, why: `generated number ${JSON.stringify(word)}` };
  return { file: inner.file, from: inner.from, to: inner.to, kind };
}

/** The edit map of one build, made by the worker (apps/workers/src/editmap.ts) and read by the server (packages/server/src/pieces.ts). Offsets are UTF-16 offsets in the decoded text of each file of the built revision (decodeFile(bytes).text), the same space as the file's Yjs text. */
export type EditMap = {
  v: 1;
  /** Every mark of the marked build, all kinds (lookup() needs the others to check nesting). `file` is the revision path. */
  marks: Mark[];
  /** Only pages whose text matched the plain PDF (pageMatches). Key: 1-based page number. `view` is pdf.js page.view [x0, y0, x1, y1]; `items` are the plain PDF's getTextContent() items reduced to {str, transform, width, height}. */
  pages: Record<string, { view: [number, number, number, number]; items: TextItem[] }>;
};
