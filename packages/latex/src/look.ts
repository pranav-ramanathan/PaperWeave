// Pages: a paper's look (DESIGN.md 4.4), learned from its build. Pure: the worker reads the PDF
// with pdf.js and the log and the source from the store (apps/workers/src/pagesjobs.ts), and
// hands this file what they hold. Nothing here reads a class file or knows a class by name.
//
// Two sources, in order of trust where they overlap:
//
// 1. TeX's own numbers, the prelude (prelude.ts): the text block, margins, column width and
//    gap, line spacing, indent, and everything only TeX knows (how it breaks lines).
// 2. The PDF as shipped: the page size, how many columns there are, the body font and size, the
//    fonts, and the headings' styles, found by matching the source's heading titles to the
//    printed lines (the probe's look.mjs is the seed).
//
// Where both give a length and agree to half a point, TeX's exact number is kept. Where they
// disagree, the PDF is what the author sees, so it wins, unless the PDF cannot be read reliably
// (bitmap fonts, too few lines of prose). Every value says where it came from, and the look as a
// whole says whether it can be trusted and why not, so Pages can say "approximate" honestly
// rather than draw a wrong page that looks sure.
//
// Lengths in the look are PDF points (1/72 in); TeX's are TeX points (1/72.27 in) and are
// converted. The PDF's y grows upward from the bottom of the page, as pdf.js gives it.
import { declaredTheorems } from './envs.ts';
import { DEFAULT_TRANSPARENT, parse, THEOREM_LIKE } from './parse.ts';
import type { Prelude } from './prelude.ts';

/** Bumped whenever what learnLook makes from the same input changes: old looks are made again. */
export const LOOK_VERSION = 9;

/** TeX points to PDF points. */
const BP = 72 / 72.27;
/** Two lengths agree when they are this close (PDF points). */
const AGREE = 0.5;

// ---------------------------------------------------------------- input

/** A font of the PDF, as pdf.js describes it once the page that uses it is loaded. */
export type LookFont = {
  name: string;
  /** 'Type1', 'TrueType', 'OpenType', 'Type3' (bitmap or drawn glyphs), ... */
  type: string;
  bold: boolean;
  italic: boolean;
  ascent: number | null;
  descent: number | null;
};

/** One text item of a page, unrotated: its baseline's start, its width and size, its font's id. */
export type LookItem = { str: string; x: number; y: number; w: number; size: number; font: string };

/** One page: its size as shipped and its text, with x and y measured from its lower left corner. */
export type LookPage = { width: number; height: number; rotate: number; items: LookItem[] };

/** A heading of the source: its command (section, subsection, ...) and its title as displayed. */
export type SourceHeading = { cmd: string; title: string };

/**
 * A theorem-like environment of the source (P32): its name, the title its `\newtheorem` gives it
 * ('' where the source does not say: `proof`), its optional name ("Zorn" of `[Zorn]`), and the first
 * words of its body as displayed ('' where it starts with a formula or another atom).
 */
export type SourceTheorem = { env: string; title: string; note: string; words: string };

export type LookInput = {
  /** What the look is of, for people reading it (a file name); not interpreted. */
  name?: string;
  pages: LookPage[];
  /** The fonts the items name, by id. */
  fonts: Record<string, LookFont>;
  /** TeX's numbers from the build's log, when the build ran the prelude. */
  prelude?: Prelude;
  /** The source's headings, in any order; those not found on the page are ignored. */
  headings?: SourceHeading[];
  /** The source's theorems, in reading order; those not found on the page are ignored. */
  theorems?: SourceTheorem[];
};

// ---------------------------------------------------------------- output

/** Where a value came from: TeX and the PDF agreeing, one of them, or neither (a default). */
export type LookFrom = 'both' | 'prelude' | 'pdf' | 'none';

/** Why a look cannot be fully trusted. Fixed words, never text of the paper. */
export type LookReason =
  /** The body text is set in Type 3 fonts (bitmaps): no font to type in, no widths to trust. */
  | 'bitmap-fonts'
  /** Too few lines of body text to measure the columns, spacing or indent from the PDF. */
  | 'few-lines'
  /** Some pages after the first have a different column layout from the rest. */
  | 'columns-change'
  /** No columns could be found that the body text sits in. */
  | 'no-columns'
  /** The build did not print TeX's numbers: line breaking and vertical extent are guesses. */
  | 'no-prelude'
  /** The PDF and TeX's numbers disagree on the geometry; the PDF was used. */
  | 'prelude-disagrees'
  /** Where the text block starts and ends on the page is not known. */
  | 'vertical-unknown';

export type Measured = { value: number | null; agree: number; n: number };
export type ColumnBox = { left: number; right: number; width: number; lines: number };

export type HeadingStyle = {
  found: number;
  font: string;
  fontAgree?: number;
  size: number;
  sizeAgree?: number;
  caps: boolean;
  capsAgree?: number;
  smallCaps: boolean;
  smallCapsAgree?: number;
  align: string;
  alignAgree?: number;
  runIn: boolean;
  runInAgree?: number;
  above: number | null;
  aboveAgree?: number;
  below: number | null;
  belowAgree?: number;
  numberSample: string[];
  /**
   * The space the print leaves between the number and the title, in PDF points: where the number
   * is an item of its own, the white from its end to the title's start (the commonest, to 0.1).
   * Null where no heading of the kind shows it (the number runs on in the title's own item).
   */
  numberGap?: number | null;
  /**
   * Each heading of the kind found, in the source's order, with its own gaps: from the line above
   * it and to the line below, where that line is in its column and inside the text block and the
   * heading's line is in the kind's font (else null). A heading can stand apart from the kind's
   * commonest (`above`, `below`), as the first after an abstract that ends with space of its own.
   */
  each?: HeadingGaps[];
};

/** One heading's own gaps, baseline to baseline in PDF points, by its title (`headingKey`). */
export type HeadingGaps = { key: string; above: number | null; below: number | null };

export type HeadingCmd = 'section' | 'subsection' | 'subsubsection' | 'paragraph';

/**
 * How the build printed the theorems of one environment (P32): the head ("Lemma 2 (Zorn).") and
 * the body after it on the same line. Fonts are the PDF's names, lengths PDF points.
 */
export type TheoremStyle = {
  found: number;
  /** The head's words before its number ("Theorem", "Proof"). */
  word: string;
  /** Whether the head printed a number. */
  numbered: boolean;
  /** What the head ends with ("." in amsthm, '' in LaTeX's own). */
  punct: string;
  /** The head's font and size; whether it is in small capitals. */
  head: string;
  size: number;
  smallCaps: boolean;
  /** The font of the optional name ("(Zorn)"), where a head printed one. */
  note: string | null;
  /** The font the body starts in on the head's line. */
  body: string;
  /** How far right of its column the head starts. */
  indent: number;
  /** From the end of the head to the body's first letter, where the PDF has them apart. */
  gap: number | null;
  /** The first head as printed. */
  sample: string;
};

/**
 * A paper's look. Its first fields are the `Look` of @paperweave/layout (the probe's look.mjs);
 * the rest say where each value came from and how far it can be trusted.
 */
export type PaperLook = {
  pdf: string;
  pages: number;
  page: { width: number; height: number; name: string; rotate: number };
  body: {
    font: string;
    type: string;
    size: number;
    shareOfChars: number;
    ascent: number | null;
    descent: number | null;
  };
  /** The body-sized, flush abstract's typography and column inset, proved in PDF points. */
  abstract: {
    size: number;
    leading: number;
    inset: number;
    /** The heading's type size and its baseline distance to the first body line. */
    title?: { size: number; pitch: number };
  } | null;
  leading: Measured;
  columns: ColumnBox[];
  columnSep: number;
  margins: {
    left: number;
    right: number;
    topToFirstBaseline: number | null;
    bottomFromLastBaseline: number | null;
  };
  textBlock: { width: number; firstToLastBaseline: number | null; linesPerColumn: number | null };
  parIndent: Measured;
  folio: { x: number; y: number; n: number } | null;
  headings: Partial<Record<HeadingCmd, HeadingStyle>>;
  /** How each theorem-like environment's head and body were printed (P32), by name. */
  theorems: Record<string, TheoremStyle>;
  /**
   * The font a caption's head ("Figure 1.", "Table 2:") is printed in, the commonest over the
   * captions found, and how many agreed: ICML's is italic, others bold or the caption's own.
   * Null where no caption was found.
   */
  captionHead: { font: string; agree: number; n: number } | null;
  fonts: { name: string; type: string; chars: number; sizes: number[] }[];
  /** Milliseconds it took, when the caller timed it; 0 otherwise, so a look is reproducible. */
  ms: number;

  v: typeof LOOK_VERSION;
  /** 'high' only when nothing in `reasons`. */
  confidence: 'high' | 'low';
  reasons: LookReason[];
  /**
   * Whether the page can be drawn from this look at all (DESIGN D7): it has one or two columns
   * of a sane width and a line spacing. A look that is not usable is not drawn as pages.
   */
  usable: boolean;
  /** Where each group of values came from. */
  from: {
    columns: LookFrom;
    margins: LookFrom;
    leading: LookFrom;
    parIndent: LookFrom;
    vertical: LookFrom;
  };
  /** Pages (1-based) whose body text does not sit in the columns of the rest. */
  columnChanges: number[];
  /** Two-sided papers: how far right of an odd page's text an even page's is (TeX's numbers). */
  evenShift: number;
  /** TeX's own numbers as the prelude printed them (TeX points), or null without the prelude. */
  tex: Prelude | null;
};

// ---------------------------------------------------------------- helpers

const round = (x: number, to = 0.01) => Math.round(x / to) * to;
/** Rounded for storing: two decimals, and never -0. */
const r2 = (x: number) => Number((Math.round(x * 100) / 100 || 0).toFixed(2));
const r2n = (x: number | null) => (x === null || !Number.isFinite(x) ? null : r2(x));

/** The commonest value, rounded to `to`, and the share of the values that are it. */
function mode(xs: number[], to: number): Measured {
  const m = new Map<number, number>();
  for (const x of xs) {
    const k = round(x, to);
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  let best: [number, number] = [NaN, 0];
  for (const e of m) if (e[1] > best[1] || (e[1] === best[1] && e[0] < best[0])) best = e;
  return {
    value: Number.isFinite(best[0]) ? best[0] : null,
    agree: xs.length ? best[1] / xs.length : 0,
    n: xs.length,
  };
}

/** Peaks of a histogram: values (rounded to `to`) holding at least `min` of the weight. */
function peaks(xs: number[], to: number, min: number): [number, number][] {
  const m = new Map<number, number>();
  for (const x of xs) m.set(round(x, to), (m.get(round(x, to)) ?? 0) + 1);
  return [...m].filter(([, n]) => n / xs.length >= min).sort((a, b) => a[0] - b[0]);
}

/** The most frequent string, its share. Ties go to the first seen. */
function vote<T>(xs: T[]): { v: T; agree: number } {
  const m = new Map<T, number>();
  for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1);
  let best: [T, number] = [xs[0], 0];
  for (const e of m) if (e[1] > best[1]) best = e;
  return { v: best[0], agree: best[1] / xs.length };
}

/** A page size's usual name. */
function pageName(w: number, h: number): string {
  const is = (a: number, b: number) =>
    (Math.abs(w - a) < 1 && Math.abs(h - b) < 1) || (Math.abs(w - b) < 1 && Math.abs(h - a) < 1);
  if (is(612, 792)) return 'Letter';
  if (is(595.28, 841.89)) return 'A4';
  if (is(612, 1008)) return 'Legal';
  if (is(516, 729)) return 'B5';
  return 'other';
}

/** Lowercase letters and digits only: how a title and a printed line are compared. */
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** A heading's title as a printed line is matched by it: its first 40 letters and digits. */
export const headingKey = (title: string) => norm(title).slice(0, 40);

// ---------------------------------------------------------------- the source's headings

const HEADING_CMD = /^\\([a-z]+)\*?/;

/**
 * The headings of one source file, as the parser sees them: the command and the title as it is
 * displayed (text, spaces and escapes; formulas and other atoms left out, as a printed line
 * cannot be compared with them).
 */
export function sourceHeadings(src: string): SourceHeading[] {
  const out: SourceHeading[] = [];
  for (const block of parse(src).blocks) {
    if (block.body.kind !== 'heading') continue;
    const cmd = HEADING_CMD.exec(block.body.text)?.[1];
    if (!cmd) continue;
    let title = '';
    for (const p of block.body.pieces) {
      if (p.k === 'text') title += src.slice(block.start + p.s, block.start + p.e);
      else if (p.k === 'ws') title += ' ';
      else if (p.k === 'esc') title += p.ch ?? '';
    }
    out.push({ cmd, title: title.trim() });
  }
  return out;
}

// ---------------------------------------------------------------- the source's theorems

/** `\newtheorem{name}[shared]{Title}` and `\newtheorem*{name}{Title}`: the title of each name. */
const NEWTHEOREM = /\\newtheorem\*?\s*\{([^{}]+)\}\s*(?:\[[^\]]*\]\s*)?\{([^{}]*)\}/g;

/** The optional name in brackets just after a `\begin{env}` ("Zorn" of `[Zorn]`), or ''. */
export function theoremNote(begin: string): { s: number; e: number; text: string } | null {
  const m = /^\s*\\begin\s*\{[^{}]+\}\s*\[/.exec(begin);
  if (!m) return null;
  let depth = 0;
  for (let i = m[0].length; i < begin.length; i++) {
    const c = begin[i];
    if (c === '\\') i++;
    else if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (c === ']' && depth === 0)
      return { s: m[0].length, e: i, text: begin.slice(m[0].length, i) };
    else if (c === '\n' && begin[i + 1] === '\n') return null;
  }
  return null;
}

/**
 * The theorem-like environments of one source file, in reading order, as the parser reads them
 * (P32): each `\begin` the parser reads through, with the first words of the paragraph after it.
 * The usual names and the file's own `\newtheorem`s.
 */
export function sourceTheorems(src: string): SourceTheorem[] {
  const own = declaredTheorems({ 'main.tex': src });
  const names = new Set([...THEOREM_LIKE, ...own]);
  const titles = new Map<string, string>();
  for (const m of src.matchAll(NEWTHEOREM)) titles.set(m[1].trim(), m[2].trim());
  const blocks = parse(src, new Set([...DEFAULT_TRANSPARENT, ...own])).blocks;
  const out: SourceTheorem[] = [];
  blocks.forEach((b, i) => {
    if (b.body.kind !== 'raw' || !names.has(b.body.label)) return;
    const env = b.body.label;
    if (!b.body.text.startsWith(`\\begin{${env}}`)) return;
    if (b.body.text.trimEnd().endsWith(`\\end{${env}}`)) return;
    // (A `\label` prints nothing: the words start after it.)
    const label = (s: string) => /^\\label\s*\{[^{}]*\}$/.test(s.trim());
    let words = '';
    const next = blocks
      .slice(i + 1)
      .find((n) => n.body.kind !== 'ws' && !(n.body.kind === 'raw' && label(n.body.text)));
    if (next?.body.kind === 'para')
      for (const p of next.body.pieces) {
        if (p.k === 'text') words += src.slice(next.start + p.s, next.start + p.e);
        else if (p.k === 'ws') words += words ? ' ' : '';
        else if (p.k === 'esc') words += p.ch ?? '';
        else if (
          p.k === 'atom' &&
          !(words === '' && label(src.slice(next.start + p.s, next.start + p.e)))
        )
          break;
        if (words.length > 60) break;
      }
    const title = titles.get(env) ?? '';
    out.push({ env, title, note: theoremNote(b.body.text)?.text ?? '', words: words.trim() });
  });
  return out;
}

// ---------------------------------------------------------------- lines of the PDF

type Line = {
  page: number;
  y: number;
  x0: number;
  x1: number;
  items: LookItem[];
  text: string;
  key: string;
  body: boolean;
  used?: boolean;
};

/** A caption's head as classes print it at the start of its line: "Figure 1.", "Fig. 2:", "Table 3.1:". */
const CAPTION_HEAD = /^(?:Figure|Fig\.|Table)\s*[0-9]+(?:\.[0-9]+)*[a-z]?\s*[:.](?:\s|$)/;

const fontKey = (it: LookItem) => `${it.font}@${round(it.size, 0.01).toFixed(2)}`;

/**
 * Printed lines: items that share a baseline, split where the white between two items is wider
 * than any word space (another column, or a tab stop).
 */
function linesOf(pages: LookPage[], bodyKey: string): Line[] {
  const lines: Line[] = [];
  pages.forEach((p, i) => {
    const items = [...p.items].sort((a, b) => b.y - a.y || a.x - b.x);
    const rows: LookItem[][] = [];
    for (const it of items) {
      const row = rows.at(-1);
      if (row && Math.abs(row[0].y - it.y) <= 0.3) row.push(it);
      else rows.push([it]);
    }
    for (const row of rows) {
      row.sort((a, b) => a.x - b.x);
      let cur: Line | null = null;
      for (const it of row) {
        if (cur && it.x - cur.x1 > 9) cur = null;
        if (!cur) {
          cur = {
            page: i + 1,
            y: it.y,
            x0: it.x,
            x1: it.x,
            items: [],
            text: '',
            key: '',
            body: false,
          };
          lines.push(cur);
        }
        cur.items.push(it);
        cur.x1 = Math.max(cur.x1, it.x + it.w);
      }
    }
  });
  for (const l of lines) {
    l.text = l.items
      .map((i) => i.str)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    const by = new Map<string, number>();
    for (const i of l.items) by.set(fontKey(i), (by.get(fontKey(i)) ?? 0) + i.str.length);
    l.key = [...by].sort((a, b) => b[1] - a[1])[0][0];
    l.body = l.key === bodyKey;
  }
  return lines;
}

/** A centered Abstract heading followed by a narrower, justified block at the body pitch. */
function abstractOf(
  lines: Line[],
  columns: ColumnBox[],
  size: number,
  leading: number | null,
  bodyKey: string,
) {
  if (columns.length !== 2 || leading === null || leading <= 0 || size <= 0) return;
  const firstPage = lines.filter((l) => l.page === 1);
  const titles = firstPage.filter((l) => /^abstract$/i.test(l.text));
  const title = titles[0];
  if (titles.length !== 1 || title.body) return;
  const col = columns.find((c) => Math.abs((title.x0 + title.x1 - c.left - c.right) / 2) <= AGREE);
  if (!col) return;
  // Its rows, one a baseline, that print body text: a formula's sub- and superscripts and a
  // radical sit off the baseline, and split a row where they leave a gap.
  const rows: Line[] = [];
  for (const l of firstPage) {
    if (l.y >= title.y || l.x0 < col.left - AGREE || l.x1 > col.right + AGREE) continue;
    const row = rows.at(-1);
    if (row && Math.abs(row.y - l.y) <= 0.3) {
      row.x0 = Math.min(row.x0, l.x0);
      row.x1 = Math.max(row.x1, l.x1);
      row.text = `${row.text} ${l.text}`;
      row.body ||= l.items.some((it) => fontKey(it) === bodyKey);
    } else rows.push({ ...l, body: l.items.some((it) => fontKey(it) === bodyKey) });
  }
  const prose = rows.filter((r) => r.body).slice(0, 3);
  const [first, second, third] = prose;
  if (!third || title.y - first.y > 2 * leading || prose.some((l) => l.text.length < 20)) return;
  if (
    Math.abs(first.y - second.y - leading) > AGREE ||
    Math.abs(second.y - third.y - leading) > AGREE
  )
    return;
  const inset = second.x0 - col.left;
  if (inset < size / 2 || prose.some((l) => Math.abs(l.x0 - second.x0) > AGREE)) return;
  if (Math.abs(col.right - Math.max(...prose.map((l) => l.x1)) - inset) > 2 * AGREE) return;
  return {
    size,
    leading: r2((first.y - third.y) / 2),
    inset: r2(inset),
    title: {
      size: Number(title.key.slice(title.key.lastIndexOf('@') + 1)),
      pitch: r2(title.y - first.y),
    },
  };
}

/** The columns full body lines sit in (`columnsIn`). */
function columnsOf(body: Line[], bodySize: number): ColumnBox[] {
  const cols = columnsIn(body, bodySize);
  // A paper of two columns that ends in one across the whole text (ICML's appendix, after
  // `\onecolumn`), longer than its two columns: the whole text's right edge is the strongest
  // peak, its left edge the strongest of the lines that end there, and the two columns, inside
  // it, were not columns. They are still there in the lines narrower than it, side by side
  // across its width: the paper's columns, its one-column pages a change (`columnChanges`).
  if (cols.length !== 1) return cols;
  const [all] = cols;
  const two = columnsIn(
    body.filter((l) => l.x1 - l.x0 < 0.75 * all.width),
    bodySize,
  );
  if (
    two.length !== 2 ||
    Math.abs(two[0].left - all.left) > 1.5 ||
    Math.abs(two[1].right - all.right) > 1.5
  )
    return cols;
  // Only where the pages run so: in two columns from the first, then across the whole text to
  // the end. A one-column paper with a part in two columns (multicols, a table of two columns of
  // text, wrapfigures on both sides) has pages across the whole text before that part.
  const pages = [...new Set(body.map((l) => l.page))].sort((a, b) => a - b);
  const fits = pages.map((n) => {
    const ls = body.filter((l) => l.page === n);
    const inTwo = ls.filter((l) => two.some((c) => l.x0 >= c.left - 1 && l.x1 <= c.right + 1.5));
    return inTwo.length >= 0.5 * ls.length;
  });
  const turn = fits.indexOf(false);
  return fits[0] && (turn < 0 || !fits.slice(turn).some(Boolean)) ? two : cols;
}

/**
 * The columns full body lines sit in. A justified column gives one sharp peak of right edges and
 * one of left edges (and a weaker one a paragraph indent to the right). Peaks that overlap a
 * column already found, or are too narrow to be a column of prose, are not columns.
 */
function columnsIn(body: Line[], bodySize: number): ColumnBox[] {
  const cols: ColumnBox[] = [];
  // The strongest peak first: the column's own edge is where most lines end. A short last line
  // of a paragraph that recurs (a list's item, a closing line) can make a peak of its own, left
  // of the edge; taken first, it made a column of it and the real one then overlapped it.
  const ends = peaks(
    body.map((l) => l.x1),
    1,
    0.08,
  ).sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  for (const [r] of ends) {
    const mine = body.filter((l) => Math.abs(l.x1 - r) <= 1.0);
    // An edge two lines share is a coincidence of two lines, not a column.
    if (mine.length < 3) continue;
    const lefts = peaks(
      mine.map((l) => l.x0),
      0.25,
      0.25,
    );
    if (!lefts.length) continue;
    const left = lefts[0][0];
    const right = mode(
      mine.map((l) => l.x1),
      0.05,
    ).value!;
    if (right - left < 8 * bodySize) continue;
    if (cols.some((c) => left < c.right && right > c.left)) continue;
    cols.push({ left, right, width: right - left, lines: mine.length });
  }
  cols.sort((a, b) => a.left - b.left);
  // Columns of prose are of one width: keep those within 3% of the widest.
  const widest = Math.max(0, ...cols.map((c) => c.width));
  return cols.filter((c) => c.width > 0.97 * widest);
}

// ---------------------------------------------------------------- the look

/** Lines of body text a look wants before it trusts what it measured from them. */
const ENOUGH_LINES = 15;

/** Learn a paper's look from its PDF, TeX's numbers and its source. */
export function learnLook(input: LookInput): PaperLook {
  const { pages, fonts } = input;
  const tex = input.prelude ?? null;
  const reasons = new Set<LookReason>();
  if (!tex) reasons.add('no-prelude');

  // ---- the page as shipped: the commonest size (a landscape page of tables does not count)
  const sizes = vote(pages.map((p) => `${r2(p.width)}x${r2(p.height)}x${p.rotate}`));
  const [pw, ph, rot] = (sizes.v ?? '0x0x0').split('x').map(Number);
  const shaped = pages.map((p) => r2(p.width) === pw && r2(p.height) === ph && p.rotate === rot);

  // ---- body font: the (font, size) pair that sets the most characters
  const pairs = new Map<string, number>();
  const usage = new Map<string, { chars: number; sizes: Map<number, number> }>();
  for (const p of pages)
    for (const it of p.items) {
      const n = it.str.length;
      pairs.set(fontKey(it), (pairs.get(fontKey(it)) ?? 0) + n);
      const u = usage.get(it.font) ?? { chars: 0, sizes: new Map() };
      u.chars += n;
      u.sizes.set(round(it.size, 0.01), (u.sizes.get(round(it.size, 0.01)) ?? 0) + n);
      usage.set(it.font, u);
    }
  const ranked = [...pairs].sort((a, b) => b[1] - a[1]);
  const total = ranked.reduce((s, [, n]) => s + n, 0);
  const [bodyKey, bodyChars] = ranked[0] ?? ['?@0', 0];
  const bodyId = bodyKey.slice(0, bodyKey.lastIndexOf('@'));
  const bodySize = Number(bodyKey.slice(bodyKey.lastIndexOf('@') + 1));
  const bf: LookFont = fonts[bodyId] ?? {
    name: bodyId,
    type: '?',
    bold: false,
    italic: false,
    ascent: null,
    descent: null,
  };
  if (bf.type === 'Type3') reasons.add('bitmap-fonts');

  // ---- lines, and the body lines long enough to show where a column starts and ends
  const lines = linesOf(pages, bodyKey);

  // ---- the font of a caption's head: a line that starts "Figure 1." or "Table 2:"
  const heads = lines
    .filter((l) => CAPTION_HEAD.test(l.text))
    .map((l) => fonts[l.items[0].font]?.name ?? l.items[0].font);
  const headVote = heads.length ? vote(heads) : null;
  const twoSided =
    !!tex?.twoside &&
    tex.oddsidemargin !== undefined &&
    tex.evensidemargin !== undefined &&
    Math.abs(tex.evensidemargin - tex.oddsidemargin) * BP > AGREE;
  const evenShift = twoSided ? (tex!.evensidemargin! - tex!.oddsidemargin!) * BP : 0;
  // On a two-sided paper whose sides differ, columns are measured on odd pages only.
  const measured = (l: Line) => shaped[l.page - 1] && (!twoSided || l.page % 2 === 1);
  const body = lines.filter((l) => l.body && l.text.length > 20 && measured(l));
  const bitmap = reasons.has('bitmap-fonts');
  const thin = body.length < ENOUGH_LINES;
  // The PDF's geometry is trusted over TeX's numbers where it was read from enough lines of
  // real fonts. Read from a few lines, it can still confirm them.
  const pdfTrusted = !bitmap && !thin;

  const pdfCols = columnsOf(body, bodySize || 10);
  const inCol = (l: Line, cols: ColumnBox[]) =>
    cols.findIndex((c) => l.x0 >= c.left - 1 && l.x1 <= c.right + 1.5);

  // ---- line spacing and paragraph indent, inside each column of each page
  const gaps: number[] = [];
  const indents: number[] = [];
  const byCol = new Map<string, Line[]>();
  for (const l of body) {
    const c = inCol(l, pdfCols);
    if (c < 0) continue;
    const k = `${l.page}:${c}`;
    (byCol.get(k) ?? byCol.set(k, []).get(k)!).push(l);
  }
  const joined = (a: { y: number }, b: { y: number }) =>
    a.y - b.y > 0.5 * bodySize && a.y - b.y < 2.2 * bodySize;
  for (const [k, ls] of byCol) {
    ls.sort((a, b) => b.y - a.y);
    for (let i = 1; i < ls.length; i++)
      if (joined(ls[i - 1], ls[i])) gaps.push(ls[i - 1].y - ls[i].y);
    // The indent, read where a paragraph starts: a line after one that ended short of the
    // column's edge, followed by one back at the column's left, with nothing between them (a
    // display, a heading, a float). An unindented class votes 0. After such a gap the line may
    // go on a paragraph (after a display) or be flush by rule (after a heading): it counts only
    // if indented. Lines that are only indented (a list's items, a hanging reference, an
    // algorithm) are not paragraphs: voted among, they gave a class with no indent (ICML:
    // \parindent 0pt, \parskip 6pt) its list's 20pt, and the look "a class new to PaperWeave".
    // A printed line is every piece on its baseline (a sub- or superscript splits it).
    const col = pdfCols[Number(k.slice(k.indexOf(':') + 1))];
    const near = lines.filter(
      (m) => m.page === ls[0].page && m.x1 > col.left - 1 && m.x0 < col.right + 1.5,
    );
    const prose = near.filter((m) => m.body).sort((a, b) => b.y - a.y);
    const rows = prose
      .filter((l, i) => i === 0 || prose[i - 1].y - l.y > 0.3)
      .map(({ y }) => {
        const on = near
          .filter((m) => Math.abs(m.y - y) <= 0.45 * bodySize)
          .sort((a, b) => a.x0 - b.x0);
        return {
          y,
          dx: on[0].x0 - col.left,
          x1: Math.max(...on.map((m) => m.x1)),
          // A line that opens in another font (a theorem's or a proof's head, a bold run-in
          // heading, a list's bullet) is not a paragraph of prose.
          prose: fontKey(on[0].items[0]) === bodyKey,
        };
      });
    for (let i = 0; i + 1 < rows.length; i++) {
      const [before, row, after] = [rows[i - 1], rows[i], rows[i + 1]];
      if (!row.prose || !joined(row, after) || after.dx > 1 || row.dx >= 30) continue;
      if (before && joined(before, row) ? before.x1 < col.right - bodySize : row.dx > 3)
        indents.push(Math.max(0, row.dx));
    }
  }
  const pdfLeading = mode(gaps, 0.05);
  const pdfIndent = mode(indents, 0.1);

  // ---- the text block's top and bottom from the PDF: the highest first line and the lowest
  // last line over the pages after the first (which starts with a title block). Known only when
  // several pages agree; a short paper cannot show it.
  const tops: number[] = [];
  const bottoms: number[] = [];
  for (let n = 2; n <= pages.length; n++) {
    const ls = lines.filter((l) => l.page === n && l.body && measured(l) && inCol(l, pdfCols) >= 0);
    if (ls.length < 10) continue;
    tops.push(Math.max(...ls.map((l) => l.y)));
    bottoms.push(Math.min(...ls.map((l) => l.y)));
  }
  // The highest top (lowest bottom) that recurs on several pages: one page with a stray line
  // beyond the rest (a raised footnote mark, a float's caption) proves nothing.
  const settled = (xs: number[], higher: boolean) => {
    if (xs.length < 3) return null;
    const need = Math.max(2, Math.ceil(0.2 * xs.length));
    const recur = xs.filter((x) => xs.filter((y) => Math.abs(y - x) <= 0.25).length >= need);
    return recur.length ? (higher ? Math.max(...recur) : Math.min(...recur)) : null;
  };
  const pdfTop = settled(tops, true);
  const pdfBottom = settled(bottoms, false);

  // ---- columns that change: a page after the first whose body lines mostly fit no column
  const columnChanges: number[] = [];
  if (pdfCols.length)
    for (let n = 2; n <= pages.length; n++) {
      if (!shaped[n - 1]) continue;
      const ls = lines.filter((l) => l.page === n && l.body && l.text.length > 20);
      if (ls.length < 8) continue;
      // An even page of a two-sided paper sits `evenShift` to the right of an odd one.
      const dx = twoSided && n % 2 === 0 ? evenShift : 0;
      const fit = ls.filter(
        (l) => inCol({ ...l, x0: l.x0 - dx, x1: l.x1 - dx }, pdfCols) >= 0,
      ).length;
      if (fit < 0.5 * ls.length) columnChanges.push(n);
    }
  if (columnChanges.length) reasons.add('columns-change');

  // ---- TeX's numbers, in PDF points
  const t = (v: number | undefined) => (v === undefined ? null : v * BP);
  const g = (v: { width: number } | undefined) => (v === undefined ? null : v.width * BP);
  const texLeft =
    tex?.oddsidemargin !== undefined ? 72 + (t(tex.hoffset) ?? 0) + t(tex.oddsidemargin)! : null;
  const texTextWidth = t(tex?.textwidth);
  const texSep = t(tex?.columnsep);
  const texLeading = g(tex?.baselineskip);
  const texIndent = t(tex?.parindent);
  const texTopskip = g(tex?.topskip);
  const texTop =
    tex &&
    tex.topmargin !== undefined &&
    tex.headheight !== undefined &&
    tex.headsep !== undefined &&
    texTopskip !== null
      ? 72 +
        (t(tex.voffset) ?? 0) +
        t(tex.topmargin)! +
        t(tex.headheight)! +
        t(tex.headsep)! +
        texTopskip
      : null;
  const texSpan =
    tex?.textheight !== undefined && texTopskip !== null ? t(tex.textheight)! - texTopskip : null;

  /** TeX's value where it agrees with the PDF's (or the PDF cannot be trusted), else the PDF's. */
  let disagree = false;
  const pick = (texV: number | null, pdfV: number | null, tol = AGREE) => {
    if (texV === null) return { v: pdfV, from: (pdfV === null ? 'none' : 'pdf') as LookFrom };
    if (pdfV === null || !Number.isFinite(pdfV)) return { v: texV, from: 'prelude' as LookFrom };
    if (Math.abs(texV - pdfV) <= tol) return { v: texV, from: 'both' as LookFrom };
    if (!pdfTrusted) return { v: texV, from: 'prelude' as LookFrom };
    disagree = true;
    return { v: pdfV, from: 'pdf' as LookFrom };
  };

  // ---- columns: how many from the PDF (TeX's flag at \begin{document} can be wrong: a class
  // can switch to two columns after the title); their geometry from TeX where it agrees.
  let columns: ColumnBox[] = [];
  let fromColumns: LookFrom = 'none';
  /** TeX's text block, in as many columns as the PDF shows, or as TeX's flag says. */
  const texColumns = (n: number) => {
    const sep = n > 1 ? (texSep ?? 0) : 0;
    const w = (texTextWidth! - sep) / n;
    return Array.from({ length: n }, (_, i) => ({
      left: texLeft! + i * (w + sep),
      right: texLeft! + i * (w + sep) + w,
      width: w,
      lines: 0,
    }));
  };
  const texKnows = texLeft !== null && texTextWidth !== null;
  if (!bitmap && pdfCols.length >= 1 && pdfCols.length <= 2) {
    const n = pdfCols.length;
    const pdfSep = n > 1 ? pdfCols[1].left - pdfCols[0].right : 0;
    const left = pick(texLeft, pdfCols[0].left);
    const width = pick(texTextWidth, pdfCols[n - 1].right - pdfCols[0].left);
    const sep = n > 1 ? pick(texSep, pdfSep) : { v: 0, from: 'both' as LookFrom };
    const colWidth = (width.v! - sep.v!) / n;
    // Each column must still be where the PDF has it.
    const exact = pdfCols.every(
      (c, i) =>
        Math.abs(left.v! + i * (colWidth + sep.v!) - c.left) <= AGREE &&
        Math.abs(left.v! + i * (colWidth + sep.v!) + colWidth - c.right) <= AGREE,
    );
    const froms = [left.from, width.from, sep.from];
    if (exact) {
      columns = pdfCols.map((c, i) => ({
        left: left.v! + i * (colWidth + sep.v!),
        right: left.v! + i * (colWidth + sep.v!) + colWidth,
        width: colWidth,
        lines: c.lines,
      }));
      fromColumns = froms.every((f) => f === 'both')
        ? 'both'
        : froms.includes('pdf')
          ? 'pdf'
          : 'prelude';
    } else if (pdfTrusted || !texKnows) {
      if (texKnows) disagree = true;
      columns = pdfCols;
      fromColumns = 'pdf';
    } else {
      // A few lines that do not fit TeX's numbers: TeX's numbers.
      columns = texColumns(tex?.twocolumn ? 2 : 1);
      fromColumns = 'prelude';
    }
  } else if (texKnows) {
    // The PDF cannot say (bitmap fonts, no columns of prose): TeX's text block.
    columns = texColumns(tex?.twocolumn ? 2 : 1);
    fromColumns = 'prelude';
  }
  const fromMargins = fromColumns;
  // Too few lines to measure or to confirm: the columns are TeX's word or a guess.
  if (thin && fromColumns !== 'both') reasons.add('few-lines');
  if (!columns.length) reasons.add('no-columns');

  const leading = pick(texLeading, pdfLeading.value, 0.1);
  const indent = pick(texIndent, pdfIndent.value, 0.3);
  if (disagree) reasons.add('prelude-disagrees');

  // ---- vertical: TeX's own numbers; the PDF's only without them, and only from many pages
  let top: number | null;
  let span: number | null;
  let fromVertical: LookFrom;
  if (texTop !== null && texSpan !== null) {
    top = texTop;
    span = texSpan;
    const pdfAgrees =
      pdfTop !== null &&
      pdfBottom !== null &&
      Math.abs(ph - pdfTop - texTop) <= AGREE &&
      Math.abs(pdfTop - pdfBottom - texSpan) <= AGREE;
    fromVertical = pdfAgrees ? 'both' : 'prelude';
  } else if (pdfTop !== null && pdfBottom !== null && pdfTrusted) {
    top = ph - pdfTop;
    span = pdfTop - pdfBottom;
    fromVertical = 'pdf';
  } else {
    top = null;
    span = null;
    fromVertical = 'none';
    reasons.add('vertical-unknown');
  }
  const lead = leading.v;
  const linesPerColumn = span !== null && lead ? Math.floor(span / lead + 0.01) + 1 : null;

  // ---- page numbers: short numerals outside the text block that recur
  const blockTopY = top !== null ? ph - top : null;
  const blockBottomY = top !== null && span !== null ? ph - top - span : null;
  const folioLines = lines.filter(
    (l) =>
      /^\d{1,3}$/.test(l.text) &&
      blockTopY !== null &&
      blockBottomY !== null &&
      (l.y < blockBottomY - 4 || l.y > blockTopY + 4),
  );
  const folio =
    folioLines.length >= 1
      ? {
          y: mode(
            folioLines.map((l) => l.y),
            0.1,
          ).value!,
          x: mode(
            folioLines.map((l) => (l.x0 + l.x1) / 2),
            1,
          ).value!,
          n: folioLines.length,
        }
      : null;

  // ---- headings: the printed lines that match the source's heading titles
  const headings = matchHeadings(input.headings ?? [], lines, columns, fonts, blockTopY);
  const abstract = bitmap ? null : (abstractOf(lines, columns, bodySize, lead, bodyKey) ?? null);
  // ---- theorems: the printed lines that start with a head and go on with a theorem's body
  const theorems = matchTheorems(input.theorems ?? [], lines, columns, fonts);

  // ---- usable at all (D7): one or two columns of prose width, and a line spacing
  const usable =
    columns.length >= 1 &&
    columns.length <= 2 &&
    columns.every((c) => c.width > 100) &&
    lead !== null &&
    lead > 0;

  const out: PaperLook = {
    pdf: input.name ?? '',
    pages: pages.length,
    page: { width: r2(pw), height: r2(ph), name: pageName(pw, ph), rotate: rot },
    body: {
      font: bf.name,
      type: bf.type,
      size: r2(bodySize),
      shareOfChars: total ? r2(bodyChars / total) : 0,
      ascent: r2n(bf.ascent),
      descent: r2n(bf.descent),
    },
    abstract,
    leading: { value: r2n(lead), agree: r2(pdfLeading.agree), n: pdfLeading.n },
    columns: columns.map((c) => ({
      left: r2(c.left),
      right: r2(c.right),
      width: r2(c.width),
      lines: c.lines,
    })),
    columnSep: columns.length > 1 ? r2(columns[1].left - columns[0].right) : 0,
    margins: {
      left: columns.length ? r2(columns[0].left) : 0,
      right: columns.length ? r2(pw - columns.at(-1)!.right) : 0,
      topToFirstBaseline: r2n(top),
      bottomFromLastBaseline: top !== null && span !== null ? r2(ph - top - span) : null,
    },
    textBlock: {
      width: columns.length ? r2(columns.at(-1)!.right - columns[0].left) : 0,
      firstToLastBaseline: r2n(span),
      linesPerColumn,
    },
    parIndent: { value: r2n(indent.v), agree: r2(pdfIndent.agree), n: pdfIndent.n },
    folio: folio && { x: r2(folio.x), y: r2(folio.y), n: folio.n },
    headings,
    theorems,
    captionHead: headVote && { font: headVote.v, agree: r2(headVote.agree), n: heads.length },
    fonts: [...usage]
      .sort((a, b) => b[1].chars - a[1].chars)
      .map(([id, u]) => ({
        name: fonts[id]?.name ?? id,
        type: fonts[id]?.type ?? '?',
        chars: u.chars,
        sizes: [...u.sizes]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 4)
          .map(([s]) => r2(s)),
      })),
    ms: 0,
    v: LOOK_VERSION,
    confidence: 'high',
    reasons: [],
    usable,
    from: {
      columns: fromColumns,
      margins: fromMargins,
      leading: leading.from,
      parIndent: indent.from,
      vertical: fromVertical,
    },
    columnChanges,
    evenShift: r2(evenShift),
    tex,
  };
  const order: LookReason[] = [
    'bitmap-fonts',
    'few-lines',
    'columns-change',
    'no-columns',
    'no-prelude',
    'prelude-disagrees',
    'vertical-unknown',
  ];
  out.reasons = order.filter((r) => reasons.has(r));
  out.confidence = out.reasons.length ? 'low' : 'high';
  return out;
}

/**
 * Each source heading is looked for, in page order, as the first unused printed line that starts
 * with its title once a number ("1.", "IV.", "A.", "4.1") is taken off. From the lines found: the
 * font and size, capitals, small capitals (capitals in two sizes), alignment, whether the text
 * runs on after it on the same line, its number, and the space to the lines above and below.
 * Each kind of heading gets the commonest of each, and how many of its headings agreed.
 */
function matchHeadings(
  wanted: SourceHeading[],
  lines: Line[],
  cols: ColumnBox[],
  fonts: Record<string, LookFont>,
  blockTopY: number | null,
): Partial<Record<HeadingCmd, HeadingStyle>> {
  const kinds: HeadingCmd[] = ['section', 'subsection', 'subsubsection', 'paragraph'];
  const sorted = [...lines].sort((a, b) => a.page - b.page || b.y - a.y);
  const inCol = (l: Line) => cols.findIndex((c) => l.x0 >= c.left - 1 && l.x1 <= c.right + 1.5);
  type Found = Omit<HeadingStyle, 'found' | 'numberSample' | 'numberGap' | 'each'> & {
    cmd: string;
    number: string;
    numberGap: number | null;
    own: HeadingGaps;
  };
  const found: Found[] = [];
  for (const w of wanted) {
    if (!(kinds as string[]).includes(w.cmd)) continue;
    const key = headingKey(w.title);
    if (key.length < 3) continue;
    const hit = sorted.find(
      (l) => !l.used && norm(l.text.replace(/^[\dIVXA-Z.]+\s+/, '')).startsWith(key),
    );
    if (!hit) continue;
    hit.used = true;
    const at = hit.key.lastIndexOf('@');
    const c = inCol(hit);
    const width = cols[0]?.width ?? 300;
    const same = sorted.filter(
      (l) =>
        l.page === hit.page &&
        (c < 0 || inCol(l) === c || inCol(l) < 0) &&
        Math.abs((l.x0 + l.x1) / 2 - (hit.x0 + hit.x1) / 2) < width,
    );
    const above = same.filter((l) => l.y > hit.y + 1).sort((a, b) => a.y - b.y)[0];
    const below = same.filter((l) => l.y < hit.y - 1).sort((a, b) => b.y - a.y)[0];
    const number = /^([\dIVX]+(?:\.\d+)*\.?|[A-Z]\.)\s/.exec(hit.text)?.[1] ?? '';
    const runIn = hit.text.length > w.title.length + number.length + 12;
    const centred =
      c >= 0 &&
      Math.abs((hit.x0 + hit.x1) / 2 - (cols[c].left + cols[c].right) / 2) < 3 &&
      hit.x0 - cols[c].left > 6;
    const letters = hit.text.replace(/[^A-Za-z]/g, '');
    const gap = (l: Line | undefined) => (l ? r2(round(Math.abs(l.y - hit.y), 0.1)) : null);
    // Its own: a line of its column inside the text block, not one across the columns (a title)
    // nor a running head above the block.
    const ownLine = (l: Line | undefined) =>
      l && c >= 0 && inCol(l) === c && (blockTopY === null || l.y <= blockTopY + 1) ? l : undefined;
    // Small capitals: capitals in two sizes on the line (the initials at the nominal size, the
    // rest 0.6 to 0.95 of it: Times has no small-capital face), or a small-capital font (cmcsc).
    // The kind's size is then the nominal one, not that of the commonest run.
    const capSizes = hit.items
      .filter((i) => /[A-Z]/.test(i.str) && !/[a-z]/.test(i.str))
      .map((i) => i.size);
    const [capMax, capMin] = [Math.max(...capSizes), Math.min(...capSizes)];
    const sized =
      !runIn && capSizes.length > 1 && capMin >= 0.6 * capMax && capMin <= 0.95 * capMax;
    const font = fonts[hit.key.slice(0, at)]?.name ?? hit.key.slice(0, at);
    // The white between the heading number and its title: where the number is its own PDF item
    // (a wide \quad, say), measure the gap to the next non-empty item; where pdf.js joined them
    // into one item separated by a single word space (`\@svsec.~`), the gap is one word space
    // (~0.25em of the item's size).
    const at1 = number ? hit.items.findIndex((i) => i.str.trim() === number) : -1;
    const next = at1 >= 0 ? hit.items.slice(at1 + 1).find((i) => i.str.trim() !== '') : undefined;
    const joined =
      at1 < 0 && number
        ? hit.items.find((i) => i.str.trimStart().startsWith(`${number} `))
        : undefined;
    const numberGap =
      at1 >= 0 && next && next.x >= hit.items[at1].x + hit.items[at1].w
        ? r2(round(next.x - hit.items[at1].x - hit.items[at1].w, 0.1))
        : joined
          ? r2(round(0.25 * joined.size, 0.1))
          : null;
    found.push({
      cmd: w.cmd,
      font,
      size: sized ? r2(round(capMax, 0.01)) : Number(hit.key.slice(at + 1)),
      caps: letters.length > 0 && letters === letters.toUpperCase(),
      smallCaps: sized || /csc|smallcap|[-]sc$/i.test(font),
      number,
      numberGap,
      align: centred ? 'centre' : 'left',
      runIn,
      above: gap(above),
      below: runIn ? null : gap(below),
      own: { key, above: gap(ownLine(above)), below: runIn ? null : gap(ownLine(below)) },
    });
  }
  const out: Partial<Record<HeadingCmd, HeadingStyle>> = {};
  for (const cmd of kinds) {
    const hs = found.filter((h) => h.cmd === cmd);
    if (!hs.length) continue;
    const style: HeadingStyle = {
      found: hs.length,
      font: '',
      size: 0,
      caps: false,
      smallCaps: false,
      align: 'left',
      runIn: false,
      above: null,
      below: null,
      numberSample: hs
        .map((h) => h.number)
        .filter(Boolean)
        .slice(0, 3),
    };
    const set = <
      K extends 'font' | 'size' | 'caps' | 'smallCaps' | 'align' | 'runIn' | 'above' | 'below',
    >(
      k: K,
    ) => {
      const { v, agree } = vote(hs.map((h) => h[k]));
      (style as Record<string, unknown>)[k] = v;
      if (agree < 1) (style as Record<string, unknown>)[`${k}Agree`] = r2(agree);
    };
    for (const k of [
      'font',
      'size',
      'caps',
      'smallCaps',
      'align',
      'runIn',
      'above',
      'below',
    ] as const)
      set(k);
    const gaps = hs.map((h) => h.numberGap).filter((g) => g !== null);
    style.numberGap = gaps.length ? vote(gaps).v : null;
    // A line in another font only starts with the title (a list item's "Experiments on ..."): its
    // gaps are not the heading's.
    style.each = hs.map((h) =>
      h.font === style.font ? h.own : { key: h.own.key, above: null, below: null },
    );
    out[cmd] = style;
  }
  return out;
}

/**
 * Each source theorem is looked for, in page order, as the first unused printed line that starts
 * with a head (a capital, its `\newtheorem` title where the source gives one, at most 80
 * characters) and goes on with the theorem's first words. From the lines found: the head's font,
 * size and small capitals, the optional name's font, the font the body starts in, the head's
 * words before its number, whether it has a number, what it ends with, and where it starts and
 * ends. Each environment gets the commonest of each.
 */
function matchTheorems(
  wanted: SourceTheorem[],
  lines: Line[],
  cols: ColumnBox[],
  fonts: Record<string, LookFont>,
): Record<string, TheoremStyle> {
  const sorted = [...lines].sort((a, b) => a.page - b.page || b.y - a.y);
  const nameOf = (id: string) => fonts[id]?.name ?? id;
  type Found = Omit<TheoremStyle, 'found' | 'sample'> & { env: string; text: string };
  const found: Found[] = [];
  for (const w of wanted) {
    const key = norm(w.words).slice(0, 24);
    if (key.length < 6) continue;
    for (const line of sorted) {
      if (line.used) continue;
      // The line's characters as printed, a space where items stand apart, and whose item each is.
      let text = '';
      const owner: number[] = [];
      line.items.forEach((it, k) => {
        const prev = line.items[k - 1];
        if (prev && it.x - (prev.x + prev.w) > 1 && !/\s$/.test(text) && !/^\s/.test(it.str)) {
          text += ' ';
          owner.push(k - 1);
        }
        text += it.str;
        for (let c = 0; c < it.str.length; c++) owner.push(k);
      });
      let at = -1;
      for (let p = 1; p < text.length && p <= 80; p++)
        if (text[p - 1] === ' ' && text[p] !== ' ' && norm(text.slice(p)).startsWith(key)) {
          at = p;
          break;
        }
      if (at < 0) continue;
      const head = text.slice(0, at).trim();
      if (!/^\p{Lu}/u.test(head) || (w.title && !norm(head).startsWith(norm(w.title)))) continue;
      line.used = true;
      const items = line.items.filter((_, k) => k < owner[at]);
      const first = line.items[0];
      const bodyItem = line.items[owner[at]];
      // The head as printed: its words, its number, its name in parentheses, its punctuation.
      const punct = /[.:]$/.test(head) ? head.slice(-1) : '';
      let rest = head.slice(0, head.length - punct.length).trim();
      const note = w.note ? rest.lastIndexOf('(') : -1;
      if (note > 0) rest = rest.slice(0, note).trim();
      const number = /\s(\S*\d\S*)$/.exec(rest)?.[1] ?? '';
      const word = number ? rest.slice(0, -number.length).trim() : rest;
      const noteItem =
        note > 0 ? line.items[owner[text.indexOf('(', text.slice(0, at).lastIndexOf('('))]] : null;
      const last = [...items].reverse().find((it) => it.str.trim());
      const c = cols.findIndex((col) => first.x >= col.left - 1 && first.x <= col.right);
      const startsItem = owner[at - 1] !== owner[at];
      found.push({
        env: w.env,
        text: head,
        word,
        numbered: !!number,
        punct,
        head: nameOf(first.font),
        size: r2(first.size),
        smallCaps:
          new Set(items.filter((i) => /[A-Z]{2}/.test(i.str)).map((i) => round(i.size, 0.1))).size >
          1,
        note: noteItem ? nameOf(noteItem.font) : null,
        body: nameOf(bodyItem.font),
        indent: c >= 0 ? r2(first.x - cols[c].left) : 0,
        gap: startsItem && last ? r2(bodyItem.x - (last.x + last.w)) : null,
      });
      break;
    }
  }
  const out: Record<string, TheoremStyle> = {};
  for (const env of new Set(found.map((f) => f.env))) {
    const hs = found.filter((h) => h.env === env);
    const pick = <K extends keyof Found>(k: K) => vote(hs.map((h) => h[k])).v;
    const gaps = hs.map((h) => h.gap).filter((g): g is number => g !== null);
    out[env] = {
      found: hs.length,
      word: pick('word'),
      numbered: pick('numbered'),
      punct: pick('punct'),
      head: pick('head'),
      size: pick('size'),
      smallCaps: pick('smallCaps'),
      note: vote(hs.map((h) => h.note).filter((n) => n !== null)).v ?? null,
      body: pick('body'),
      indent: pick('indent'),
      // The least: a head's line is justified, and the space after the head stretches with it.
      gap: gaps.length ? Math.min(...gaps) : null,
      sample: hs[0].text,
    };
  }
  return out;
}
