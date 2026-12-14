// The line map (Pages, DESIGN 4.5): for every prose block of a built paper, the lines TeX made of
// it, each with the source offset where it ends. The page view pins a paragraph to these lines,
// so that what it shows breaks where the PDF breaks.
//
// The rule above all: never a wrong line end in a block called `exact`. A line end is said only
// when it is proven from both sides (the PDF's characters and the source's), and a block with any
// line end that is not proven is `partial` and gives no lines: it is not pinned.
//
// Pure: no I/O, no Node-only API. Inputs are what a build leaves (its SyncTeX, read with
// parseSyncTeX(); the text of its pages as pdf.js reads it; the revision's source files). Made in
// the spike P02 (docs/pages-spike-linemap.md), which measured it on six papers: 84% of blocks
// exact, and 0 wrong among 480 lines checked by hand and 6,594 checked against TeX's own marks.
import { declaredTheorems } from './envs.ts';
import { DEFAULT_TRANSPARENT, parse, textblocks, type Piece } from './parse.ts';
import { QUIET_LINE } from './quiet.ts';
import type { SyncBox, SyncTeX } from './synctex.ts';

/** A text item of a page as pdf.js gives it: `transform[4]`, `transform[5]` is its origin. */
export type LineMapItem = { str: string; transform: number[]; width: number; height: number };
/** A page of the PDF: its view box (pdf.js `page.view`, PDF points) and its text. */
export type LineMapPage = { view: number[]; items: LineMapItem[] };

/** How a line end was proven (see `proveEnds`); `end` is the block's last line. */
export type LineProof = 'text' | 'hyphen' | 'after-atom' | 'before-atom' | 'end';
export type MapLine = {
  page: number;
  /** The line's box: left edge, baseline and width, PDF points from the page's top-left. */
  x: number;
  y: number;
  width: number;
  /**
   * How far right of the box's left edge its first character is drawn, in points: a paragraph's
   * indent is inside its first line's box (G1-F27). Absent in maps made before it was read.
   */
  lead?: number;
  /** Source offset where what is on the line ends. */
  to: number;
  /** Source offset where the next line begins (after the space the break ate); null on the last. */
  next: number | null;
  /** TeX broke a word here and set a hyphen that is not in the source. */
  hyphen: boolean;
  how: LineProof;
};
/** The source extent of a citation, when its print crosses this line end. */
type CitationLine = Omit<MapLine, 'how'> & { how: LineProof | 'inside-cite' };
export type BlockLines = {
  file: string;
  /** The block, as UTF-16 offsets into the file as it was built. */
  from: number;
  to: number;
  /** blockHash() of the block's source text, to find it again in the text as it is now. */
  hash: string;
  /** A paragraph, or an item of a list. */
  kind: 'para' | 'item';
  /** Every line of the block if it is `exact`; none otherwise. */
  lines: MapLine[];
  /** Line boxes for a paragraph that can be set with a citation continuation at its break. */
  citationLines?: CitationLine[];
  confidence: 'exact' | 'partial' | 'none';
  /** Why it is not exact: the first reason found. */
  why?: string;
  /** Printed characters before the block's own on its first line (a run-in heading, a label). */
  lead?: number;
};
export type LineMapPageBox = { page: number; width: number; height: number };
/** The map of one build. Its shape is `LineMap` of `@paperweave/layout`, with a little more. */
export type LineMap = {
  v: 1;
  revision: string;
  blocks: BlockLines[];
  pages: LineMapPageBox[];
  /** Exact heading source from the build's revision, separate from the prose pins. */
  headings?: { file: string; from: number; hash: string }[];
};

/**
 * A hash of a block's source text: 16 hex digits (two 32-bit halves), the same in the browser and
 * in Node. Not cryptographic; it only has to tell an edited block from the one that was built.
 */
export function blockHash(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, '0');
  return hex(b) + hex(a);
}

/** How many blocks of a map are of each confidence: what the status line can say. */
export function lineMapCounts(map: LineMap) {
  const count = (c: BlockLines['confidence']) =>
    map.blocks.filter((b) => b.confidence === c).length;
  return { blocks: map.blocks.length, exact: count('exact'), partial: count('partial') };
}

// ---------------------------------------------------------------------------------------------
// The PDF's lines

/** One line of the PDF: a line box of SyncTeX with the characters pdf.js found on it. */
type TextBox = Pick<SyncBox, 'page' | 'x' | 'y' | 'w' | 'h' | 'd'> & {
  /** Its text, white space left out, in the spelling of canon(). */
  chars: string;
  /** A text item begins on it and runs past its end: its text cannot be trusted. */
  dirty: boolean;
  /** How far right of `x` its first text item starts (Infinity: it has none). */
  lead: number;
};

type PdfLine = TextBox & {
  /** Its place in SyncTeX's order, which is the order of the page's content. */
  order: number;
  /** The source lines of what TeX put on it: [index into `inputs`, line]. */
  recs: [number, number][];
};

/** Text may stick out of its line box by this much (margin kerning, an overfull line). */
const OVERHANG = 3;

/**
 * One spelling for what TeX and the PDF write differently: ligatures apart, no accents, every
 * quote a straight one, a dash as the hyphens that make it, no white space.
 */
export function canon(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[‘’‚′´`]/g, "'")
    .replace(/[“”„"]/g, "''")
    .replace(/–/g, '--')
    .replace(/—/g, '---')
    .replace(/[‐‑­]/g, '-')
    .replace(/\s+/g, '');
}

/**
 * The lines of the PDF, in the order TeX made them, and which lines hold something of each
 * source line. A line is the outermost horizontal box with text of the paper set directly in it:
 * a column or a wrapper holds only boxes; a sub- or superscript is a box with text inside a line
 * that has its own. (Picking lines by their size took scripts for lines, and merged some two-line
 * wrappers into one.)
 */
function pdfLines(sync: SyncTeX, pages: LineMapPage[]) {
  const boxes = sync.boxes;
  if (!boxes) throw new Error('the line map needs SyncTeX read by parseSyncTeX()');
  const lines: PdfLine[] = [];
  const made = new Map<number, PdfLine>();
  const lineOf = (inside: number) => {
    let line = -1;
    for (let n = inside; n >= 0; n = boxes[n].up)
      if (boxes[n].kind === '(' && boxes[n].text) line = n;
    return line;
  };
  for (const r of sync.records) {
    // A box's own record says where the box is, not what is in it; and what is stale says only
    // where a paragraph ended.
    if (r.kind === '(' || r.kind === '[' || r.stale || r.in === undefined) continue;
    const n = lineOf(r.in);
    if (n < 0) continue;
    let line = made.get(n);
    if (!line) {
      const { x, y, w, h, d } = boxes[n];
      line = {
        page: r.page,
        x,
        y,
        w,
        h,
        d,
        order: n,
        recs: [],
        chars: '',
        dirty: false,
        lead: Infinity,
      };
      made.set(n, line);
      lines.push(line);
    }
    line.recs.push([r.file, r.line]);
  }
  lines.sort((a, b) => a.order - b.order);
  assignPdfText(lines, pages);
  // Which lines hold something of a source line, by file index and line.
  const bySource = new Map<string, PdfLine[]>();
  for (const l of lines)
    for (const [file, n] of l.recs) {
      const key = `${file}:${n}`;
      const list = bySource.get(key);
      if (!list) bySource.set(key, [l]);
      else if (list.at(-1) !== l) list.push(l);
    }
  return bySource;
}

/** The text of a line: the items whose baseline is in its box, left to right. */
export function assignPdfText(lines: TextBox[], pages: LineMapPage[]) {
  const onPage = new Map<number, TextBox[]>();
  for (const l of lines) {
    const list = onPage.get(l.page);
    if (list) list.push(l);
    else onPage.set(l.page, [l]);
  }
  const parts = new Map<TextBox, { x: number; str: string; i: number }[]>();
  pages.forEach((page, n) => {
    const here = onPage.get(n + 1);
    if (!here) return;
    page.items.forEach((it, i) => {
      // Turned text (a rotated table, a margin note) is on no line.
      const [, b, c, , e, f] = it.transform;
      if (!it.str.trim() || Math.abs(b) > 1e-3 || Math.abs(c) > 1e-3) return;
      // From the PDF's space (y up from the view's bottom) to SyncTeX's (y down from its top).
      const x = e - page.view[0];
      const y = page.view[3] - f;
      let best: TextBox | null = null;
      for (const l of here)
        if (
          // Starting in the line's box; or left of it and reaching into it: a list item's label
          // set in the same font as its text, which the PDF's text gives as one piece with it.
          (x >= l.x - OVERHANG || x + it.width > l.x + OVERHANG) &&
          x <= l.x + l.w + OVERHANG &&
          y >= l.y - l.h - 1 &&
          y <= l.y + l.d + 1 &&
          (!best || Math.abs(y - l.y) < Math.abs(y - best.y))
        )
          best = l;
      if (!best) return;
      if (x + it.width > best.x + best.w + 2 * OVERHANG) best.dirty = true;
      const list = parts.get(best);
      if (list) list.push({ x, str: it.str, i });
      else parts.set(best, [{ x, str: it.str, i }]);
    });
  });
  for (const [l, list] of parts) {
    l.chars = canon(
      list
        .sort((p, q) => p.x - q.x || p.i - q.i)
        .map((v) => v.str)
        .join(''),
    );
    l.lead = list[0]!.x - l.x;
  }
}

// ---------------------------------------------------------------------------------------------
// The block as the source says it: literal characters and atoms

/** A printed character of the source with its place in the file, or an atom (anything may print). */
type Unit = {
  /** '' for an atom. */
  c: string;
  from: number;
  to: number;
  /** White space (a space, a line end, a tie) lies between the unit before and this one. */
  space: boolean;
  /** An atom that always prints something: a formula, a citation, a reference. */
  prints: boolean;
  /** A citation or a reference: what it prints may be broken across a line end. */
  cite?: boolean;
};

/**
 * The block's pieces as units. Text and escapes are literal characters with their offsets; every
 * atom (a formula, a citation, a reference, any other command or group, an item's label) may
 * print anything, so it is matched to nothing.
 */
function units(text: string, pieces: Piece[], start: number): Unit[] {
  const out: Unit[] = [];
  let space = false;
  const push = (c: string, from: number, to: number, type?: Piece['type']) => {
    out.push({
      c,
      from: start + from,
      to: start + to,
      space,
      prints: type === 'math' || type === 'cite' || type === 'ref',
      ...(type === 'cite' || type === 'ref' ? { cite: true } : {}),
    });
    space = false;
  };
  for (const q of pieces) {
    if (q.k === 'ws') space = true;
    else if (q.k === 'atom' || q.k === 'pre') {
      // A pre piece is an \item and its label, or a heading's command: something else prints.
      if (q.k === 'atom' || /\\/.test(text.slice(q.s, q.e)))
        push('', q.s, q.e, q.k === 'atom' ? q.type : undefined);
    } else if (q.k === 'esc') {
      const c = canon(q.ch ?? '');
      if (!c) space = true;
      for (const ch of c) push(ch, q.s, q.e);
    } else if (q.k === 'text') {
      for (let i = q.s; i < q.e; i++) {
        const c = text[i] === '~' ? '' : canon(text[i]);
        if (!c) space = true;
        for (const ch of c) push(ch, i, i + 1);
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// One block: find its lines, then prove each line end

/** A printed character of the block's lines, and the line (of the block's) it is on. */
type PChar = { c: string; line: number };

/**
 * Where units lo..hi can be read in `P` from `pos` on, character for character. A hyphen that
 * ends a line and is not in the source is stepped over: TeX put it there. Gives where the reading
 * ends and where each unit was read.
 */
function matchAt(U: Unit[], lo: number, hi: number, P: PChar[], pos: number) {
  const at: number[] = [];
  let p = pos;
  for (let u = lo; u < hi; u++) {
    if (p < P.length && P[p].c !== U[u].c && u > lo) {
      const lineEnd = p + 1 < P.length && P[p + 1].line !== P[p].line;
      if (P[p].c === '-' && lineEnd) p++;
    }
    if (p >= P.length || P[p].c !== U[u].c) return null;
    at.push(p++);
  }
  return { end: p, at };
}

/** A run of literal units between atoms, and where its two readings put it in the PDF's text. */
type Seg = {
  lo: number;
  hi: number;
  /** As early as it can be read, and as late; pinned if the two are the same. */
  left: number;
  right: number;
  /** The early reading: where each unit was read, and where it ends. */
  at: number[];
  end: number;
};

type File = {
  path: string;
  src: string;
  index: number;
  /** The 1-based source line of an offset. */
  lineOf: (offset: number) => number;
};

function mapBlock(
  file: File,
  bySource: Map<string, PdfLine[]>,
  text: string,
  start: number,
  pieces: Piece[],
  kind: 'para' | 'item',
): BlockLines | null {
  const U = units(text, pieces, start);
  // Nothing printed at all (a paragraph of comments): no block, as the page has none to find.
  if (!U.length) return null;
  const from = U[0].from;
  const to = U.at(-1)!.to;
  const block: BlockLines = {
    file: file.path,
    from,
    to,
    hash: blockHash(file.src.slice(from, to)),
    kind,
    lines: [],
    confidence: 'none',
  };
  const fail = (why: string, confidence: 'partial' | 'none' = 'partial') => {
    block.why = why;
    block.confidence = confidence;
    block.lines = [];
    return block;
  };

  // Prose: something to read. A block of commands only (\verb|...| as a paragraph of its own,
  // \printAffiliationsAndNotice{}, \nocite{...}) has no text to prove a line end by, so it is
  // given no lines. It is still a block of the map, with its hash: that is how the page knows
  // the build saw it as it is now (carry.ts `asBuilt`). Left out, every such block read as edited
  // since the build on a paper no one had touched.
  if (U.filter((u) => /\p{L}/u.test(u.c)).length < 2) return fail('nothing to read', 'none');

  // The lines TeX made of the block's source lines. SyncTeX names a word by the source line TeX
  // was reading when it finished with it, so the block's last words carry the line after its
  // last, and so may the page's head and foot set while TeX read it: those are cut below.
  const first = file.lineOf(from);
  const last = file.lineOf(to - 1);
  const found = new Set<PdfLine>();
  for (let n = first; n <= last + 1; n++)
    for (const l of bySource.get(`${file.index}:${n}`) ?? []) found.add(l);
  let lines = [...found].sort((a, b) => a.order - b.order);
  if (!lines.length) return fail('no line in the PDF', 'none');

  let P: PChar[] = [];
  let lineStart: number[] = [];
  const read = () => {
    P = [];
    lineStart = [];
    lines.forEach((l, i) => {
      lineStart.push(P.length);
      for (const c of l.chars) P.push({ c, line: i });
    });
    lineStart.push(P.length);
  };
  read();
  const endsLine = (p: number) => p === P.length || P[p].line !== P[p - 1].line;

  // A footnote's note is set at the foot of the page, but TeX read its words on the block's
  // source lines, so SyncTeX names its lines with the block's and they are found with them. They
  // are the note's, not the block's: the lines whose text is a mark and then the note's own text,
  // and nothing else, are taken out. Below, the mark must be what the footnote printed in the
  // block, or the block is not exact.
  const notes = footnotes(text, pieces, start, U).map((n) => ({
    at: n.at,
    run: noteLines(n.units, P, lineStart),
  }));
  // A line two notes could be is neither's.
  const claims = new Map<number, number>();
  for (const { run } of notes)
    for (let j = run?.from ?? 0; run && j <= run.to; j++) claims.set(j, (claims.get(j) ?? 0) + 1);
  const marks: { at: number; marks: Set<string> }[] = [];
  const theirs = new Set<PdfLine>();
  for (const { at, run } of notes) {
    if (!run) continue;
    const here = lines.slice(run.from, run.to + 1);
    if (here.some((_, k) => claims.get(run.from + k) !== 1)) continue;
    marks.push({ at, marks: run.marks });
    for (const l of here) theirs.add(l);
  }
  if (theirs.size) {
    lines = lines.filter((l) => !theirs.has(l));
    if (!lines.length) return fail('no line in the PDF', 'none');
    read();
  }

  const segs: Seg[] = [];
  for (let i = 0; i < U.length;) {
    if (!U[i].c) {
      i++;
      continue;
    }
    let j = i;
    while (j < U.length && U[j].c) j++;
    segs.push({ lo: i, hi: j, left: -1, right: -1, at: [], end: -1 });
    i = j;
  }
  if (!segs.length) return fail('no text in the block', 'none');

  // Cut the lines that are not the block's. First: a line that carries only the line after the
  // block's last, and comes before one that carries a line of the block, was set when the block
  // was over (a page's head and foot).
  const own = (l: PdfLine) => l.recs.some(([f, n]) => f === file.index && n >= first && n <= last);
  const lastOwn = lines.findLastIndex(own);
  if (lastOwn < 0) return fail('no line in the PDF', 'none');
  if (lines.some((l, i) => i < lastOwn && !own(l))) {
    lines = lines.filter((l, i) => i > lastOwn || own(l));
    read();
  }
  // Then: what was set while TeX read the block's first source line (the end of the block before,
  // a heading, a page's head and foot) comes before its first text. Cut at the earliest place the
  // first text can be read. If a formula, citation or reference comes first, it must print on
  // that same line.
  // An item's label (its \item, and what opens the list before the first) prints on the line its
  // first text does, or left of it: the same cut.
  const head0 = segs[0];
  const label = kind === 'item' && U.slice(0, head0.lo).every((u) => !u.prints);
  if (head0.lo === 0 || label || U.slice(0, head0.lo).every((u) => u.prints)) {
    let at = -1;
    for (let p = 0; p < P.length && at < 0; p++) if (matchAt(U, head0.lo, head0.hi, P, p)) at = p;
    if (at >= 0 && P[at].line > 0 && (head0.lo === 0 || label || at > lineStart[P[at].line])) {
      lines = lines.slice(P[at].line);
      read();
    }
  }
  // Last: what carries the line after the block's last comes after its last text. Cut only among
  // lines that carry no line of the block, and only if the block's last text ends exactly one of
  // the lines left.
  const tail0 = segs.at(-1)!;
  if (tail0.hi === U.length) {
    const core = lines.findLastIndex(own);
    const ends: number[] = [];
    for (let p = 0; p < P.length; p++) {
      const m = matchAt(U, tail0.lo, tail0.hi, P, p);
      if (m && endsLine(m.end) && P[m.end - 1].line >= core) ends.push(P[m.end - 1].line);
    }
    if (ends.length === 1 && ends[0] < lines.length - 1) {
      lines = lines.slice(0, ends[0] + 1);
      read();
    }
  }

  // Each run of text read as early as it can be after the one before...
  let pos = 0;
  for (const [i, s] of segs.entries()) {
    // The first may start anywhere on the first line (after a run-in heading or a label).
    const limit = i === 0 && s.lo === 0 ? lineStart[1] - 1 : P.length - 1;
    for (let p = pos; p <= limit; p++) {
      const m = matchAt(U, s.lo, s.hi, P, p);
      if (m) {
        [s.left, s.at, s.end] = [p, m.at, m.end];
        break;
      }
    }
    if (s.left < 0) return fail(i === 0 ? 'start not found' : 'text not found in the PDF');
    pos = s.end;
  }
  // ...and as late as it can be before the one after.
  let bound = P.length;
  for (let i = segs.length - 1; i >= 0; i--) {
    const s = segs[i];
    for (let p = Math.min(bound - 1, P.length - 1); p >= s.left; p--) {
      const m = matchAt(U, s.lo, s.hi, P, p);
      if (m && m.end <= bound) {
        s.right = p;
        break;
      }
    }
    if (s.right < 0) return fail('text not found in the PDF');
    bound = s.right;
  }
  // A run is pinned if both readings put it in the same place. The block's first text at the
  // very start of its first line, and its last text at the very end of its last line, are where
  // they must be: pinned there.
  const head = segs[0];
  const tail = segs.at(-1)!;
  if (head.lo === 0 && head.left === 0) head.right = 0;
  if (tail.hi === U.length) {
    const m = matchAt(U, tail.lo, tail.hi, P, tail.right);
    if (m?.end === P.length) [tail.left, tail.at, tail.end] = [tail.right, m.at, m.end];
  }
  const pinned = (s: Seg | undefined) => !!s && s.left === s.right;
  const lead = head.lo === 0 || label ? head.left : 0;
  if (!pinned(tail) || P[tail.end - 1].line !== lines.length - 1)
    return fail(
      tail.hi === U.length
        ? 'end of the block is not on its last line'
        : 'an atom ends the block on another line',
    );
  if (head.lo > 0 && (!pinned(head) || P[head.left].line !== 0))
    return fail('an atom starts the block on another line');
  if (head.lo === 0 && !pinned(head)) return fail('start can be read in two places');
  // Each note taken out is the footnote's: what the footnote printed in the block, between the
  // pinned text on its two sides, is the mark its note begins with.
  for (const { at, marks: printed } of marks) {
    const before = segs.find((s) => s.hi === at);
    const after = segs.find((s) => s.lo === at + 1);
    const mark =
      pinned(before) && (pinned(after) || at === U.length - 1)
        ? P.slice(before!.end, after ? after.left : P.length)
            .map((p) => p.c)
            .join('')
        : null;
    if (mark === null || !printed.has(mark)) return fail('a footnote’s mark is not proven');
  }

  const out = proveEnds(U, segs, P, lineStart, lines.length);
  if (lines.some((l) => l.dirty)) return fail('a text item runs past its line');
  if (!out) return fail('a line end is not proven');
  // SyncTeX's own word on each line: the source lines it names there must be the ones the map
  // puts there, give or take one (a word is named by the line TeX read when it finished it).
  const odd = lines.some((l, j) => {
    const lo = file.lineOf(out[j - 1]?.next ?? from) - 1;
    const hi = file.lineOf((out[j]?.to ?? to) - 1) + 1;
    return l.recs.some(
      ([f, n]) => f === file.index && n >= first && n <= last && (n < lo || n > hi),
    );
  });
  if (odd) return fail('SyncTeX names another source line');
  const boxOf = (l: PdfLine) => ({
    page: l.page,
    x: round(l.x),
    y: round(l.y),
    width: round(l.w),
    ...(Number.isFinite(l.lead) ? { lead: round(l.lead) || 0 } : {}),
  });
  if (lead) block.lead = lead;
  if (!out.every((l) => l.how !== 'inside-cite')) {
    block.citationLines = lines.map((l, j) => ({
      ...boxOf(l),
      ...(out[j] ?? { to, next: null, hyphen: false, how: 'end' }),
    }));
    return fail('a line end falls inside a citation');
  }
  block.lines = lines.map((l, j) => ({
    ...boxOf(l),
    ...(out[j] ?? { to, next: null, hyphen: false, how: 'end' }),
  }));
  block.confidence = 'exact';
  return block;
}

const round = (n: number) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------------------------------------
// Footnotes: the note is not the block's text

/** The most characters a footnote's mark prints at the foot before its note: `1`, `12`, `*`. */
const MARK = 3;

/**
 * The block's footnotes whose words the parser read (P27: an atom with `note`): the unit of each
 * in the block, and its note's words as units. A note that starts with an atom is left out: its
 * mark could not be told from what the atom printed.
 */
function footnotes(text: string, pieces: Piece[], start: number, U: Unit[]) {
  const out: { at: number; units: Unit[] }[] = [];
  for (const q of pieces) {
    if (q.k !== 'atom' || !q.note) continue;
    const note = units(text, q.note.slice(1, -1), start);
    const at = U.findIndex((u) => !u.c && u.from === start + q.s && u.to === start + q.e);
    if (at < 0 || !note[0]?.c || note.filter((u) => /\p{L}/u.test(u.c)).length < 2) continue;
    out.push({ at, units: note });
  }
  return out;
}

/**
 * The lines that are a note, and the marks it may begin with: a run of whole lines that read as
 * a mark of minMark to maxMark characters and then the note's units, its text character for
 * character and what an atom in it printed as anything, ending where the run's last line ends.
 * Null unless exactly one run of lines reads so.
 */
function noteLines(N: Unit[], P: PChar[], lineStart: number[], minMark = 1, maxMark = MARK) {
  let run: { from: number; to: number; marks: Set<string> } | null = null;
  for (let j = 0; j < lineStart.length - 1; j++)
    for (let k = minMark; k <= maxMark && lineStart[j] + k < lineStart[j + 1]; k++) {
      const end = readNote(N, P, lineStart[j] + k);
      if (end === null || !(end === P.length || P[end].line !== P[end - 1].line)) continue;
      const to = P[end - 1].line;
      if (run && (run.from !== j || run.to !== to)) return null;
      run ??= { from: j, to, marks: new Set() };
      run.marks.add(
        P.slice(lineStart[j], lineStart[j] + k)
          .map((p) => p.c)
          .join(''),
      );
    }
  return run;
}

/** Prove the crop of a literal note even when its printed mark is suppressed. */
export function literalNoteRun(
  text: string,
  surrounding: string,
  lines: { chars: string; dirty: boolean }[],
) {
  if (lines.some(({ chars, dirty }) => !chars || dirty)) return null;
  const prose = parse(text).blocks.filter(({ body }) => body.kind !== 'ws');
  const body = prose[0]?.body;
  if (prose.length !== 1 || body?.kind !== 'para') return null;
  const note = units(body.text, body.pieces, 0);
  if (note.some((u) => !u.c) || note.filter((u) => /\p{L}/u.test(u.c)).length < 2) return null;
  // A PDF match cannot prove ownership if the surrounding source could also have printed it.
  const words = note.map((u) => u.c).join('');
  for (const { body } of parse(surrounding).blocks) {
    if (QUIET_LINE.test(body.text)) continue;
    const parts = textblocks(body);
    if (!parts.length) return null;
    for (const part of parts) {
      const visible = units(body.text, part, 0);
      if (visible.some(({ c, from, to }) => !c && !QUIET_LINE.test(body.text.slice(from, to))))
        return null;
      if (
        visible
          .map((u) => u.c)
          .join('')
          .includes(words)
      )
        return null;
    }
  }
  const P: PChar[] = [];
  const starts = lines.map(({ chars }, line) => {
    const start = P.length;
    for (const c of chars) P.push({ c, line });
    return start;
  });
  starts.push(P.length);
  // A longer prefix can hide a competing match even though it cannot prove a note on its own.
  const run = noteLines(note, P, starts, 0, Infinity);
  return run && [...run.marks].some((mark) => [...mark].length <= MARK) ? run : null;
}

/**
 * Read a note's units in `P` from `pos`: its text where it is, an atom as what lies before the
 * text after it (read as early as it can be), an atom at its end as the rest of that line. Gives
 * where the reading ends, or null.
 */
function readNote(N: Unit[], P: PChar[], pos: number): number | null {
  let p = pos;
  for (let u = 0; u < N.length;) {
    let j = u;
    if (N[u].c) {
      while (j < N.length && N[j].c) j++;
      const m = matchAt(N, u, j, P, p);
      if (!m) return null;
      p = m.end;
    } else {
      while (j < N.length && !N[j].c) j++;
      if (j === N.length) {
        const line = P[p - 1].line;
        while (p < P.length && P[p].line === line) p++;
      } else {
        let hi = j;
        while (hi < N.length && N[hi].c) hi++;
        let m: ReturnType<typeof matchAt> = null;
        for (let q = p; q < P.length && !m; q++) m = matchAt(N, j, hi, P, q);
        if (!m) return null;
        p = m.end;
        j = hi;
      }
    }
    u = j;
  }
  return p;
}

type End = { to: number; next: number } & (
  Pick<MapLine, 'how' | 'hyphen'> | { how: 'inside-cite'; hyphen: false }
);

/**
 * Prove the end of every line but the last, or give null if one cannot be:
 * - `text`: the characters on both sides are pinned and next to each other in the source;
 * - `hyphen`: the same, with TeX's hyphen between and no space in the source;
 * - `after-atom`: the line ends with what atoms printed, the print began on this same line after
 *   pinned text, and the next line begins with the pinned text that follows the atoms;
 * - `before-atom`: the mirror of it.
 * - inside one citation, with pinned text on both lines: only the citation's extent is known.
 * The "same line" condition keeps a foreign line (a footnote, a page number) from being taken for
 * an atom's print.
 */
function proveEnds(
  U: Unit[],
  segs: Seg[],
  P: PChar[],
  lineStart: number[],
  count: number,
): End[] | null {
  const pinned = (s: Seg | undefined) => !!s && s.left === s.right;
  // Which unit each printed character is (-1: not known), and which pinned run it is in.
  const unit = new Array<number>(P.length).fill(-1);
  const segOf = new Array<number>(P.length).fill(-1);
  segs.forEach((s, i) => {
    if (!pinned(s)) return;
    s.at.forEach((p, k) => {
      unit[p] = s.lo + k;
      segOf[p] = i;
    });
    // A hyphen stepped over inside the run belongs to it.
    for (let k = 1; k < s.at.length; k++) if (s.at[k] === s.at[k - 1] + 2) segOf[s.at[k] - 1] = i;
  });
  const ends: End[] = [];
  for (let j = 0; j + 1 < count; j++) {
    const p = lineStart[j + 1];
    // A line with no text of its own, or before one: nothing to prove it by.
    if (p === lineStart[j] || p === lineStart[j + 2]) return null;
    const a = unit[p - 1];
    const b = unit[p];
    let end: End | null = null;
    if (a >= 0 && b === a + 1) {
      end = { to: U[a].to, next: U[b].from, hyphen: false, how: 'text' };
    } else if (a < 0 && b >= 0 && segOf[p - 1] === segOf[p] && p >= 2 && unit[p - 2] === b - 1) {
      if (!U[b].space) end = { to: U[b - 1].to, next: U[b].from, hyphen: true, how: 'hyphen' };
    } else if (b >= 0 && a < 0 && segOf[p - 1] < 0) {
      const s = segs[segOf[p]];
      const before = segs[segOf[p] - 1];
      if (
        b === s.lo &&
        pinned(before) &&
        before.end < p &&
        P[before.end].line === j &&
        P[before.end - 1].line === j
      )
        end = { to: U[b - 1].to, next: U[b].from, hyphen: false, how: 'after-atom' };
    } else if (a >= 0 && b < 0 && segOf[p] < 0) {
      const s = segs[segOf[p - 1]];
      const after = segs[segOf[p - 1] + 1];
      if (
        a === s.hi - 1 &&
        pinned(after) &&
        after.left > p &&
        P[after.left - 1].line === j + 1 &&
        P[after.left].line === j + 1
      )
        end = { to: U[a].to, next: U[a + 1].from, hyphen: false, how: 'before-atom' };
    } else if (segOf[p - 1] < 0 && segOf[p] < 0) {
      const right = segs.findIndex((s) => s.left > p);
      const before = segs[right - 1];
      const after = segs[right];
      if (
        pinned(before) &&
        pinned(after) &&
        before.hi + 1 === after.lo &&
        U[before.hi].cite &&
        before.end < p &&
        P[before.end - 1].line === j &&
        P[after.left].line === j + 1
      ) {
        const cite = U[before.hi];
        end = { to: cite.to, next: cite.from, hyphen: false, how: 'inside-cite' };
      }
    }
    if (!end) return null;
    ends.push(end);
  }
  return ends;
}

// ---------------------------------------------------------------------------------------------
// The whole build

/**
 * The line map of a build. `texts` are the revision's source files that can be read as text, by
 * path; `sync` is its SyncTeX read with parseSyncTeX(); `pages` the text of its PDF's pages.
 */
export function lineMap(input: {
  revision: string;
  sync: SyncTeX;
  pages: LineMapPage[];
  texts: Record<string, string>;
}): LineMap {
  const { sync, pages, texts } = input;
  const bySource = pdfLines(sync, pages);
  // The paper's own theorems (\newtheorem{assumption}) are prose, as they are in the editor
  // (server import.ts and labels.ts `proseEnvs`): their bodies are paragraphs, which the page asks
  // the map for. Parsed with the defaults alone, such a body was inside one raw block and had no
  // block here, so the page called it edited. Declared anywhere in the files rather than only in
  // the root's preamble (the worker is not told the root, as blockrects.ts is not): a name the
  // editor does not take as prose only adds a block the page never asks for.
  const prose = new Set([...DEFAULT_TRANSPARENT, ...declaredTheorems(texts)]);
  const blocks: BlockLines[] = [];
  const headings: NonNullable<LineMap['headings']> = [];
  sync.inputs.forEach((path, index) => {
    const src = Object.hasOwn(texts, path) ? texts[path] : undefined;
    if (!path.endsWith('.tex') || src === undefined) return;
    const starts = [0];
    for (let i = src.indexOf('\n'); i >= 0; i = src.indexOf('\n', i + 1)) starts.push(i + 1);
    const lineOf = (offset: number) => {
      let lo = 0;
      let hi = starts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (starts[mid] <= offset) lo = mid;
        else hi = mid - 1;
      }
      return lo + 1;
    };
    const file: File = { path, src, index, lineOf };
    for (const b of parse(src, prose).blocks) {
      if (b.body.kind === 'heading') {
        headings.push({ file: path, from: b.start, hash: blockHash(b.body.text) });
        continue;
      }
      if (b.body.kind !== 'para' && b.body.kind !== 'list') continue;
      const kind = b.body.kind === 'para' ? 'para' : 'item';
      for (const pieces of textblocks(b.body)) {
        const block = mapBlock(file, bySource, b.body.text, b.start, pieces, kind);
        if (block) blocks.push(block);
      }
    }
  });
  return {
    v: 1,
    revision: input.revision,
    blocks,
    ...(headings.length ? { headings } : {}),
    pages: pages.map((p, i) => ({
      page: i + 1,
      width: round(p.view[2] - p.view[0]),
      height: round(p.view[3] - p.view[1]),
    })),
  };
}
