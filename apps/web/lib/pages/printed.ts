// Pages: what a build printed for the citations and references of its text blocks (P26; DESIGN
// 2.3). `\cite{k}` is "[1]" or "(Knuth, 1984)" in the PDF, `\ref{l}` is "2" or "Section 2": the
// page draws that, not the command, and its breaker measures exactly those characters.
//
// The same reading holds for any other inline command (G1: a paper's own `\newcommand{\method}`
// used as `\method{}`, `\lstinline|x|`, `\LaTeX`, `\url{..}`): where one stands alone between two
// proven runs, what lies between them is what it printed. It is said only if it is one line of the
// PDF (a command TeX broke across lines is not one box), has no stray glyphs of a font the text
// layer cannot spell, and is the same each time the command is written. Whether the characters
// are set in a fixed-pitch face is said too, where the text layer says so (`PageItem.mono`).
//
// The source of truth is the PDF itself: the characters TeX set where the command stands. The
// line map (packages/latex/src/linemap.ts) proves, for each paragraph it calls `exact`, which of
// the PDF's characters on its lines are the block's own literal text. What lies between two such
// runs, with one citation or reference in the source between them, is what that command printed.
// The map can also prove those anchors when a citation crosses from the end of one line into
// the start of the next, where there is no editor position for the line break.
// That is true for every package (plain LaTeX, natbib, biblatex, cleveref, hyperref's \autoref),
// where an .aux file's \bibcite and \newlabel hold the raw material and not the printing. The
// .aux is the fallback for references (`refShown`, nodes/ref.ts), and for citations as below.
//
// CITE-AUX: a citation without PDF anchors is never read that way. The
// build's .aux gives each key its label (`\bibcite{key}{2}`, or natbib's number, year and authors;
// the worker carries them on the map as `cites`), and the PDF says how a command prints them: a
// `\cite{key}` it proved printed "[1]" for the label "1", a `\cite{a,b}` "[1, 3]", a
// `\cite[p.~3]{c}` "[2, p. 3]". From those, a citation of the same command in a paragraph the
// build saw is drawn as the build printed it, with several keys or a note too (citeform.ts).
// No proven citation of its command, or two that disagree, and the .aux says nothing.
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
import { type LineMap, type MapLine, type Piece, quietOf } from '@paperweave/latex';
// Not in the package's index; the spelling the line map compares the PDF and the source in.
import { canon } from '../../../../packages/latex/src/linemap.ts';
import { asBuilt, contentOffset, type End, endsOf, matchBlocks, type Here } from './carry';
import {
  type AuxCite,
  citeByForm,
  citeForms,
  citeParts,
  drawableCites,
  natbibForms,
} from './citeform';
import { citationOf } from './nodes/macro';

/** A text item of a page as pdf.js gives it: `transform[4]`, `transform[5]` is its origin. */
export type PageItem = {
  str: string;
  transform: number[];
  width: number;
  height: number;
  /** The font is fixed-pitch (pdf.js's `styles[fontName].fontFamily` is "monospace"). */
  mono?: boolean;
};
/** A page of the PDF: its view box (pdf.js `page.view`, PDF points) and its text. */
export type PageText = { view: number[]; items: PageItem[] };

/** What the build printed, by the LaTeX of the command (`\cite{k}`, `\ref{l}`, `\method{}`). */
export type Printed = ReadonlyMap<string, string>;

/**
 * What a command printed, whether the PDF set it in a fixed-pitch face, and how wide the PDF set
 * it, in ems of its size (G1-F18): known where its first glyph starts a text item of the page and
 * its last ends one, as they do where TeX changed fonts for it (`\textsc{..}`, `\textsf{..}`).
 */
export type Run = { text: string; mono: boolean; em?: number };
export type CitationPieces = { text: string; head: string; tail: string };
export type CitationBlock = { ends: End[]; splits: Map<number, CitationPieces>; width?: number };

/** How far apart two widths of one command may be (TeX's sizes of a face differ a little). */
const SAME_WIDTH = 0.03;

/**
 * Commands that are not read as text however they print: a footnote's mark is raised and its text
 * is at the page's foot, `\thanks` likewise, `\label` and `\index` print nothing.
 */
const NOT_TEXT = new Set([
  'footnote',
  'footnotemark',
  'footnotetext',
  'thanks',
  'label',
  'index',
  'glossary',
  'marginpar',
]);

/**
 * Whether `src`, the LaTeX of a raw atom in a text block, is a command whose printing can be read
 * from the PDF: a control word (`\method{}`, `\lstinline|x|`), not a quiet one (`\noindent`,
 * `\\`), not a footnote, not a comment, a group, `&`, `#`, `^` or `_`.
 */
export function isCommand(src: string): boolean {
  const m = /^\\([a-zA-Z]+)/.exec(src);
  return !!m && !NOT_TEXT.has(m[1]) && !quietOf(src);
}

/** The pages (1-based) whose text `printedRuns` reads: the blocks that have a citation, a reference or a command. */
export function pagesNeeded(map: LineMap, here: readonly Here<unknown>[], file?: string | null) {
  const pages = new Set<number>();
  for (const { lines } of readableBlocks(map, here, file)) for (const l of lines) pages.add(l.page);
  return pages;
}

const isCite = (p: Piece) => p.k === 'atom' && (p.type === 'cite' || p.type === 'ref');
const isCmd = (p: Piece, text: string) =>
  p.k === 'atom' && p.type === 'raw' && isCommand(text.slice(p.s, p.e));

function* readableBlocks(map: LineMap, here: readonly Here<unknown>[], file?: string | null) {
  const readable = new Set(
    map.blocks
      .filter((b) => (b.confidence === 'exact' && b.lines.length > 0) || b.citationLines?.length)
      .map((b) => b.hash),
  );
  // A copy with unreadable lines still counts when pairing identical paragraphs.
  for (const { h, block, from } of matchBlocks(
    map.blocks,
    here,
    (b) => readable.has(b.hash),
    file,
  )) {
    if (block.confidence === 'partial' && block.citationLines?.length) {
      const lines = block.citationLines;
      const ends = endsOf(block, from - block.from, h, lines);
      yield { h, lines, lead: block.lead ?? 0, splitOnly: true, ends };
    } else if (
      block.confidence === 'exact' &&
      block.lines.length > 0 &&
      h.pieces.some((p) => isCite(p) || isCmd(p, h.text)) &&
      endsOf(block, from - block.from, h)
    ) {
      yield { h, lines: block.lines, lead: block.lead ?? 0, splitOnly: false, ends: null };
    }
  }
}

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
 * that start inside it, in the order the page gives them (pdf.js writes the spaces itself); and,
 * for each character, whether its item is fixed-pitch.
 */
function lineText(page: PageText | undefined, line: { x: number; y: number; width: number }) {
  if (!page) return null;
  const top = page.view[3];
  let text = '';
  const mono: boolean[] = [];
  /** Each character's item, and its place in the item's text. */
  const from: Glyph[] = [];
  for (const item of page.items) {
    const [x, y] = [item.transform[4], top - item.transform[5]];
    if (Math.abs(y - line.y) > 1.5 || x < line.x - 2 || x > line.x + line.width + 2) continue;
    text += item.str;
    for (let i = 0; i < item.str.length; i++) {
      mono.push(!!item.mono);
      from.push({ item, at: i });
    }
  }
  return text ? composed(text, mono, from) : null;
}

/**
 * The accents TeX sets as glyphs of their own (an OT1 font has no "ü": `\"u` is a "¨" kerned over
 * a "u"), as pdf.js spells them, and the mark each is. All come before their letter but the
 * cedilla and ogonek, which TeX sets after it.
 */
const BEFORE: Record<string, string> = {
  '¨': '\u0308',
  '´': '\u0301',
  '`': '\u0300',
  ˆ: '\u0302',
  '˜': '\u0303',
  '¯': '\u0304',
  '˙': '\u0307',
  '˘': '\u0306',
  ˇ: '\u030c',
  '˝': '\u030b',
  '˚': '\u030a',
};
const AFTER: Record<string, string> = { '¸': '\u0327', '˛': '\u0328' };

/**
 * A line's text with each accent glyph put on its letter, as the reader sees it: "W¨ust" is
 * "Wüst", "c¸" is "ç", "´ı" is "í". Only where the pair is one character; the letter keeps its
 * own glyph. A backtick in a fixed-pitch face is a backtick.
 */
function composed(text: string, mono: boolean[], from: Glyph[]) {
  let out = '';
  const m: boolean[] = [];
  const f: Glyph[] = [];
  for (let i = 0; i < text.length; i++) {
    const [a, b] = [text[i], text[i + 1] ?? ''];
    // Where the letter is: after an accent that comes before it, else before one that follows.
    const at = BEFORE[a] && !(a === '`' && mono[i]) ? i + 1 : AFTER[b] ? i : -1;
    const letter = text[at] ?? '';
    if (at >= 0 && /\p{L}/u.test(letter)) {
      const mark = at > i ? BEFORE[a] : AFTER[b];
      const one = ((letter === 'ı' ? 'i' : letter === 'ȷ' ? 'j' : letter) + mark).normalize('NFC');
      if (one.length === 1) {
        out += one;
        m.push(mono[at]);
        f.push(from[at]);
        i++;
        continue;
      }
    }
    out += a;
    m.push(mono[i]);
    f.push(from[i]);
  }
  return { text: out, mono: m, from: f };
}

/** A character of a line of the PDF: its text item, and where in the item's text it is. */
type Glyph = { item: PageItem; at: number };

/**
 * How wide the PDF set the characters from `a` to `b` (inclusive), in ems of their size: where
 * `a` starts its item and `b` ends its own (but for spaces), and the two are one size. An item's
 * width is shared out among its characters by count, which is exact for a space at its end only
 * as near as a space is to an average letter, so only spaces may be left out of an item.
 */
function emsOf(a: Glyph, b: Glyph): number | undefined {
  const size = (g: Glyph) => Math.hypot(g.item.transform[0], g.item.transform[1]);
  if (a.at > 0 || b.item.str.slice(b.at + 1).trim() || Math.abs(size(a) - size(b)) > 0.01)
    return undefined;
  const right = b.item.transform[4] + (b.item.width * (b.at + 1)) / b.item.str.length;
  const em = (right - a.item.transform[4]) / size(a);
  return em > 0 && Number.isFinite(em) ? Math.round(em * 1e4) / 1e4 : undefined;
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
 * text as it is now, by the LaTeX of the command. See `printedRuns`.
 */
export function printedAtoms(
  map: LineMap,
  pages: readonly (PageText | undefined)[],
  here: readonly Here<unknown>[],
  file?: string | null,
): Map<string, string> {
  return new Map([...printedRuns(map, pages, here, file)].map(([k, r]) => [k, r.text]));
}

/**
 * What the build printed for the citations, references and other inline commands of the blocks of
 * `map` that are in the text as it is now. `here` are the text blocks as the view has them,
 * `pages` the PDF's text by page (1-based: `pages[0]` is page 1; a page not given is not read).
 * A citation or reference printed twice with different results keeps the first: the page cannot
 * tell which one a copy of it is. Any other command printed twice with different results is not
 * said at all. A citation of one key that no proven run reads prints its label from the .aux
 * (`citedByLabel`); `paper`, the file's LaTeX, says which keys may be (citeform.ts `drawableCites`).
 */
export function printedRuns(
  map: LabelledMap,
  pages: readonly (PageText | undefined)[],
  here: readonly Here<unknown>[],
  file?: string | null,
  paper?: string,
  macros?: Readonly<Record<string, string>>,
  opaqueMacros?: ReadonlySet<string>,
): Map<string, Run> {
  return printedReading(map, pages, here, file, paper, macros, opaqueMacros).runs;
}

/** The build's runs and a citation typer learned once from its direct PDF readings. */
export function printedReading(
  map: LabelledMap,
  pages: readonly (PageText | undefined)[],
  here: readonly Here<unknown>[],
  file?: string | null,
  paper?: string,
  macros?: Readonly<Record<string, string>>,
  opaqueMacros?: ReadonlySet<string>,
): { runs: Map<string, Run>; cite: CiteTyper | null; blocks?: Map<unknown, CitationBlock> } {
  const out = new Map<string, Run>();
  if (!pages.length) return { runs: out, cite: null };
  const unsure = new Set<string>();
  const unsized = new Set<string>();
  const splitCites = new Map<string, Run>();
  const blocks = new Map<unknown, CitationBlock>();
  for (const { h, lines, lead, splitOnly, ends } of readableBlocks(map, here, file)) {
    const splits = new Map<number, CitationPieces>();
    for (const [src, run, cmd, split] of printedIn(lines, lead, h, pages, splitOnly)) {
      if (splitOnly) {
        if (!splitCites.has(src)) splitCites.set(src, run);
        if (split) {
          const { offset, ...pieces } = split;
          splits.set(offset, pieces);
        }
        continue;
      }
      const had = out.get(src);
      if (!had) out.set(src, run);
      else if (cmd && (had.text !== run.text || had.mono !== run.mono)) unsure.add(src);
      else if (
        had.em !== undefined &&
        (run.em === undefined || Math.abs(run.em - had.em) >= SAME_WIDTH * had.em)
      )
        unsized.add(src);
    }
    if (
      ends?.some((end) => end.citation) &&
      ends.every((end) => !end.citation || splits.has(end.to))
    )
      blocks.set(h.node, { ends, splits, width: lines[0].width });
  }
  for (const src of unsized) {
    const run = out.get(src)!;
    out.set(src, { text: run.text, mono: run.mono });
  }
  for (const src of unsure) out.delete(src);
  for (const [src, run] of splitCites) if (!out.has(src)) out.set(src, run);
  const cite = citeTyper(map, out, paper, macros, opaqueMacros);
  if (cite) addCitedByLabel(map, here, out, cite, file);
  return { runs: out, cite, blocks };
}

/** A line map as the worker stores it: with the label of each citation key, from the .aux. */
export type LabelledMap = LineMap & { cites?: Readonly<Record<string, AuxCite>> };

/**
 * Fill gaps in the PDF readings for citations in the blocks the build saw, using its labels
 * and the citation forms the direct readings proved.
 */
function addCitedByLabel(
  map: LabelledMap,
  here: readonly Here<unknown>[],
  runs: Map<string, Run>,
  cite: CiteTyper,
  file?: string | null,
) {
  const seen = asBuilt(map.blocks, here, file);
  for (const h of here) {
    if (!seen.has(h.node)) continue;
    for (const p of h.pieces) {
      if (p.k !== 'atom' || p.type !== 'cite') continue;
      const src = h.text.slice(p.s, p.e);
      if (runs.has(src)) continue;
      const text = cite(src);
      if (text !== undefined) runs.set(src, { text, mono: false });
    }
  }
}

/** What a citation prints, by its LaTeX as written (`\citep{k}`), where it can be said. */
export type CiteTyper = (src: string) => string | undefined;

/**
 * What any citation prints by the labels of a build's .aux and the forms of the citations its PDF
 * proved (`printedReading`), and by natbib's rules where the paper's citations are natbib's
 * (citeform.ts `natbibForms`). PRINTED-INLINE: also a citation written since that build, of keys it
 * gave labels to: it is drawn as that build would have printed it, where until now it was its
 * key, muted, until the next build. `macros`, the paper's definitions by name: a macro that stands
 * for one citation command (`\yrcite{k}` for `\citeyearpar{k}`, or `\cite` redefined as
 * `\citep`) prints as that command does (macro.ts `citationOf`). Null where the map has no labels
 * or no form is known.
 */
export function citeTyper(
  map: LabelledMap,
  proven: ReadonlyMap<string, Run>,
  paper?: string,
  macros: Readonly<Record<string, string>> = {},
  opaqueMacros?: ReadonlySet<string>,
): CiteTyper | null {
  if (!map.cites || typeof map.cites !== 'object') return null;
  const cites = drawableCites(map.cites, paper);
  const direct = new Map([...proven].map(([src, run]) => [src, run.text] as const));
  const effectiveName = (cmd: string) => {
    const name = '\\' + cmd.replace(/\*$/, '');
    if (opaqueMacros?.has(name)) return undefined;
    if (!Object.hasOwn(macros, name)) return cmd;
    // Only this simple forwarding shape says that the observed marks are the target's own.
    const as = citationOf('\\' + cmd + '{k}', macros, opaqueMacros);
    return as ? /^\\([a-zA-Z]+\*?)\{k\}$/.exec(as)?.[1] : undefined;
  };
  const forms = citeForms(direct, cites, effectiveName);
  if (!forms.size) return null;
  const inferred = natbibForms(forms, effectiveName);
  const conflicts = (src: string) => {
    const parts = citeParts(src);
    if (!parts) return false;
    const form = forms.get(parts.cmd);
    return (
      form?.base === false ||
      (parts.keys.length > 1 && form?.between === false) ||
      (parts.pre !== undefined && form?.beforeKeys === false) ||
      (parts.post !== undefined && form?.afterKeys === false)
    );
  };
  return (src) => {
    const text = citeByForm(src, forms, cites);
    if (text !== undefined || conflicts(src)) return text;
    const name = /^\\[a-zA-Z]+/.exec(src)?.[0];
    if (!name || opaqueMacros?.has(name)) return undefined;
    if (!Object.hasOwn(macros, name)) return citeByForm(src, inferred, cites);
    const target = citationOf(src, macros, opaqueMacros);
    if (!target) return undefined;
    const exact = direct.get(target);
    if (exact !== undefined || conflicts(target)) return exact;
    return citeByForm(target, forms, cites) ?? citeByForm(target, inferred, cites);
  };
}

/** The characters TeX cannot have meant as text: controls, private use, the replacement char. */
const STRAY = /[\p{Cc}\p{Co}\p{Cs}\uFFFD]/u;

/** The citations, references and commands of one block, with what the PDF has between its literal runs. */
function printedIn(
  lines: readonly Pick<MapLine, 'page' | 'x' | 'y' | 'width'>[],
  lead: number,
  h: Here<unknown>,
  pages: readonly (PageText | undefined)[],
  splitOnly: boolean,
): [string, Run, boolean, (CitationPieces & { offset: number })?][] {
  // The PDF's characters on the block's lines: the line's text, one space between lines.
  let raw = '';
  const P: PChar[] = [];
  // For each character of `raw`: its line (-1 for the space between lines) and whether it is mono.
  const lineOf: number[] = [];
  const monoOf: boolean[] = [];
  const glyphOf: (Glyph | null)[] = [];
  for (const [li, l] of lines.entries()) {
    const got = lineText(pages[l.page - 1], l);
    if (got === null) return [];
    const { text } = got;
    if (li > 0) {
      raw += ' ';
      lineOf.push(-1);
      monoOf.push(false);
      glyphOf.push(null);
    }
    for (let i = 0; i < text.length; i++) {
      for (const ch of canon(text[i])) P.push({ c: ch, line: li, at: raw.length + i });
      lineOf.push(li);
      monoOf.push(got.mono[i]);
      glyphOf.push(got.from[i]);
    }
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
  // The block's last text, read late at the very end of its last line, is there (as linemap.ts
  // pins it): a full stop after a citation is not the one in its "et al.".
  const tail = segs.at(-1)!;
  if (tail.hi === U.length && tail.right !== tail.left) {
    const end = matchAt(U, tail.lo, tail.hi, P, tail.right);
    if (end === P.length) [tail.left, tail.end] = [tail.right, end];
  }
  const pinned = (i: number) => segs[i].left === segs[i].right;
  const out: ReturnType<typeof printedIn> = [];
  const say = (between: Unit[], from: number, to: number) => {
    // One citation, reference or command alone between two anchors; nothing else printed there.
    if (between.length !== 1 || !between[0].piece) return;
    const piece = between[0].piece;
    const src = h.text.slice(piece.s, piece.e);
    let a = from;
    let b = to;
    while (a < b && /\s/.test(raw[a])) a++;
    while (b > a && /\s/.test(raw[b - 1])) b--;
    if (a >= b) return;
    const text = raw.slice(a, b);
    if (splitOnly) {
      if (!isCite(piece) || lineOf[b - 1] !== lineOf[a] + 1 || STRAY.test(text)) return;
      const boundary = lineOf.indexOf(-1, a);
      const head = raw.slice(a, boundary).trimEnd();
      const tail = raw.slice(boundary + 1, b).trimStart();
      // A hyphen at the break could belong to a citation's name or have been added by TeX. A
      // reference prints a counter's name ("Algorithm", "Section") and its number: TeX's.
      const hyphen = /[-\u00ad\u2010\u2011]$/.test(head);
      if (hyphen && piece.type !== 'ref') return;
      const label = hyphen ? head.slice(0, -1) + tail : head + ' ' + tail;
      out.push([
        src,
        { text: label, mono: false },
        false,
        { offset: contentOffset(h.pieces, piece.s), text: label, head, tail },
      ]);
      return;
    }
    if (isCite(piece)) {
      out.push([src, { text, mono: false }, false]);
    } else if (isCmd(piece, h.text)) {
      if (STRAY.test(text) || lineOf[a] < 0 || lineOf[a] !== lineOf[b - 1]) return;
      let mono = true;
      for (let i = a; i < b; i++) if (raw[i] !== ' ' && !monoOf[i]) mono = false;
      const em = emsOf(glyphOf[a]!, glyphOf[b - 1]!);
      out.push([src, em === undefined ? { text, mono } : { text, mono, em }, true]);
    }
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
