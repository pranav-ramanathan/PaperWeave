// Pages: what a build printed for the citations and references of its text blocks (P26; DESIGN
// 2.3). `\cite{k}` is "[1]" or "(Knuth, 1984)" in the PDF, `\ref{l}` is "2" or "Section 2": the
// page draws that, not the command, and its breaker measures exactly those characters.
//
// The source of truth is the PDF itself: the characters TeX set where the command stands. The
// line map (packages/latex/src/linemap.ts) proves, for each paragraph it calls `exact`, which of
// the PDF's characters on its lines are the block's own literal text. What lies between two such
// runs, with one citation or reference in the source between them, is what that command printed.
// That is true for every package (plain LaTeX, natbib, biblatex, cleveref, hyperref's \autoref),
// where an .aux file's \bibcite and \newlabel hold the raw material and not the printing. The
// .aux is the fallback for references only (`refShown`, nodes/ref.ts).
//
// The rule above all, as the line map's: a text is said only when it is proven. A run of literal
// text is found in the PDF's characters as early as it can be and as late as it can be; only a run
// the two readings put in the same place is an anchor, and only a citation or reference that sits
// alone between two anchors (or after the last, or before the first on a line of its own) is read.
// A block whose text changed since the build is not looked at (carry.ts), so nothing here is
// ever said of text the build did not see.
//
// Pure: no DOM, no network. The text of the PDF's pages, the line map and the text blocks as they
// are now go in; the printed texts, by the LaTeX of the command, come out.
import type { LineMap, Piece } from '@paperweave/latex';
// Not in the package's index; the spelling the line map compares the PDF and the source in.
import { canon } from '../../../../packages/latex/src/linemap.ts';
import { carry, type Here } from './carry';

/** A text item of a page as pdf.js gives it: `transform[4]`, `transform[5]` is its origin. */
export type PageItem = { str: string; transform: number[]; width: number; height: number };
/** A page of the PDF: its view box (pdf.js `page.view`, PDF points) and its text. */
export type PageText = { view: number[]; items: PageItem[] };

/** What the build printed, by the LaTeX of the command (`\cite{k}`, `\ref{l}`). */
export type Printed = ReadonlyMap<string, string>;

/** The pages (1-based) whose text `printedAtoms` reads: the blocks that have a citation or reference. */
export function pagesNeeded(map: LineMap, here: readonly Here<unknown>[], file?: string | null) {
  const pages = new Set<number>();
  const byNode = new Map<unknown, Here<unknown>>();
  for (const h of here) byNode.set(h.node, h);
  for (const c of carry(map.blocks, here, file))
    if (hasPrintedAtom(byNode.get(c.node))) for (const l of c.block.lines) pages.add(l.page);
  return pages;
}

const isPrinted = (p: Piece) => p.k === 'atom' && (p.type === 'cite' || p.type === 'ref');
const hasPrintedAtom = (h: Here<unknown> | undefined) => !!h && h.pieces.some(isPrinted);

/** A character of the block's lines in the spelling of `canon`, and where its text is in the line. */
type PChar = { c: string; line: number; at: number };
/** A printed character of the source with its piece, or an atom (anything may print). */
type Unit = { c: string; piece: Piece | null };

/**
 * The block's pieces as the line map reads them (`units` in linemap.ts): text and escapes are
 * literal characters, every other piece that prints something is an atom, matched to nothing.
 */
function unitsOf(text: string, pieces: readonly Piece[]): Unit[] {
  const out: Unit[] = [];
  for (const q of pieces) {
    if (q.k === 'ws') continue;
    if (q.k === 'atom' || q.k === 'pre') {
      if (q.k === 'atom' || /\\/.test(text.slice(q.s, q.e))) out.push({ c: '', piece: q });
    } else if (q.k === 'esc') {
      for (const ch of canon(q.ch ?? '')) out.push({ c: ch, piece: null });
    } else if (q.k === 'text') {
      for (let i = q.s; i < q.e; i++) {
        const c = text[i] === '~' ? '' : canon(text[i]);
        for (const ch of c) out.push({ c: ch, piece: null });
      }
    }
  }
  return out;
}

/**
 * The text the PDF has on one line of the map: the page's items whose baseline is the line's, and
 * that start inside it, in the order the page gives them (pdf.js writes the spaces itself).
 */
function lineText(page: PageText | undefined, line: { x: number; y: number; width: number }) {
  if (!page) return null;
  const top = page.view[3];
  let text = '';
  let any = false;
  for (const item of page.items) {
    const [x, y] = [item.transform[4], top - item.transform[5]];
    if (Math.abs(y - line.y) > 1.5 || x < line.x - 2 || x > line.x + line.width + 2) continue;
    text += item.str;
    any = true;
  }
  return any ? text : null;
}

/** Where units lo..hi can be read in `P` from `pos` on, character for character (a hyphen at a line's end is TeX's). */
function matchAt(U: Unit[], lo: number, hi: number, P: PChar[], pos: number) {
  let p = pos;
  for (let u = lo; u < hi; u++) {
    if (p < P.length && P[p].c !== U[u].c && u > lo) {
      const lineEnd = p + 1 < P.length && P[p + 1].line !== P[p].line;
      if (P[p].c === '-' && lineEnd) p++;
    }
    if (p >= P.length || P[p].c !== U[u].c) return null;
    p++;
  }
  return p;
}

/**
 * What the build printed for the citations and references of the blocks of `map` that are in the
 * text as it is now. `here` are the text blocks as the view has them, `pages` the PDF's text by
 * page (1-based: `pages[0]` is page 1; a page not given is not read). A command printed twice
 * with different results keeps the first: the page cannot tell which one a copy of it is.
 */
export function printedAtoms(
  map: LineMap,
  pages: readonly (PageText | undefined)[],
  here: readonly Here<unknown>[],
  file?: string | null,
): Map<string, string> {
  const out = new Map<string, string>();
  const byNode = new Map<unknown, Here<unknown>>();
  for (const h of here) byNode.set(h.node, h);
  for (const c of carry(map.blocks, here, file)) {
    const h = byNode.get(c.node);
    if (!h || !hasPrintedAtom(h)) continue;
    for (const [src, text] of printedIn(c.block.lines, c.block.lead ?? 0, h, pages))
      if (!out.has(src)) out.set(src, text);
  }
  return out;
}

/** The citations and references of one block, with what the PDF has between its literal runs. */
function printedIn(
  lines: LineMap['blocks'][number]['lines'],
  lead: number,
  h: Here<unknown>,
  pages: readonly (PageText | undefined)[],
): [string, string][] {
  // The PDF's characters on the block's lines: the line's text, one space between lines.
  let raw = '';
  const P: PChar[] = [];
  for (const [li, l] of lines.entries()) {
    const text = lineText(pages[l.page - 1], l);
    if (text === null) return [];
    if (li > 0) raw += ' ';
    for (let i = 0; i < text.length; i++)
      for (const ch of canon(text[i])) P.push({ c: ch, line: li, at: raw.length + i });
    raw += text;
  }
  const U = unitsOf(h.text, h.pieces);
  // Runs of literal units between the atoms.
  const segs: { lo: number; hi: number; left: number; right: number; end: number }[] = [];
  for (let i = 0; i < U.length;) {
    if (!U[i].c) {
      i++;
      continue;
    }
    let j = i;
    while (j < U.length && U[j].c) j++;
    segs.push({ lo: i, hi: j, left: -1, right: -1, end: -1 });
    i = j;
  }
  if (!segs.length) return [];
  // Each run read as early as it can be after the one before...
  let pos = 0;
  for (const [i, s] of segs.entries()) {
    // The first may start anywhere on the first line (after a run-in heading or a label).
    const first = P.findIndex((p) => p.line > 0);
    const limit = i === 0 && s.lo === 0 ? (first < 0 ? P.length : first) - 1 : P.length - 1;
    for (let p = pos; p <= limit; p++) {
      const end = matchAt(U, s.lo, s.hi, P, p);
      if (end !== null) {
        [s.left, s.end] = [p, end];
        break;
      }
    }
    if (s.left < 0) return [];
    pos = s.end;
  }
  // ...and as late as it can be before the one after.
  let bound = P.length;
  for (let i = segs.length - 1; i >= 0; i--) {
    const s = segs[i];
    for (let p = Math.min(bound - 1, P.length - 1); p >= s.left; p--) {
      const end = matchAt(U, s.lo, s.hi, P, p);
      if (end !== null && end <= bound) {
        s.right = p;
        break;
      }
    }
    if (s.right < 0) return [];
    bound = s.right;
  }
  const pinned = (i: number) => segs[i].left === segs[i].right;
  const out: [string, string][] = [];
  const say = (between: Unit[], from: number, to: number) => {
    // One citation or reference alone between two anchors; nothing else printed there.
    if (between.length !== 1 || !between[0].piece || !isPrinted(between[0].piece)) return;
    const text = raw.slice(from, to).trim();
    const src = h.text.slice(between[0].piece.s, between[0].piece.e);
    if (text) out.push([src, text]);
  };
  const start = (i: number) => P[segs[i].left].at;
  const stop = (i: number) => (segs[i].end < P.length ? P[segs[i].end].at : raw.length);
  for (let i = 0; i + 1 < segs.length; i++) {
    if (!pinned(i) || !pinned(i + 1)) continue;
    say(U.slice(segs[i].hi, segs[i + 1].lo), stop(i), start(i + 1));
  }
  // After the last run: to the end of the block's last line.
  const last = segs.length - 1;
  if (pinned(last) && segs[last].hi < U.length) say(U.slice(segs[last].hi), stop(last), raw.length);
  // Before the first, when the block starts with it on its first line: nothing else is before it.
  if (pinned(0) && segs[0].lo > 0 && lead === 0 && P[segs[0].left].line === 0)
    say(U.slice(0, segs[0].lo), 0, start(0));
  return out;
}
