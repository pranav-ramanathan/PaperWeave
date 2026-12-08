// Lossless LaTeX block parser. Every character of the source belongs to exactly one piece of
// exactly one block, so a wrong parse can change what is displayed but never what is stored.

import { accented, LIGATURES } from './bib.ts';
import { ligatures as ligaturesIn, quoteShown, straightQuote, T1_FONTENC } from './ligature.ts';
import { floatParts } from './floats.ts';
import { CITES, MULTICITES, REFS } from './labels.ts';
import { QUIET_BARE } from './quiet.ts';
import { frontCommands } from './title.ts';

export type Mark = 'emph' | 'textbf' | 'textit' | 'texttt';

/** A contiguous source range inside a block. Offsets are relative to the block start. */
export type Piece = {
  /**
   * text, ws, esc and atom are displayed; open, close, pre and post take no room in the visual
   * document. A ws piece is a line break plus indentation, shown as one space.
   */
  k: 'text' | 'ws' | 'esc' | 'atom' | 'open' | 'close' | 'pre' | 'post';
  s: number;
  e: number;
  marks: Mark[];
  /** esc: the one UTF-16 unit shown, so an esc is always one display position. */
  ch?: string;
  /** atom: what it is. A def is a macro definition: shown, but never touched by a visual edit. */
  type?: 'math' | 'ref' | 'cite' | 'raw' | 'def';
  /** open/close: which style. */
  mark?: Mark;
  /**
   * atom, a footnote whose words are running text (P27): those words as pieces, at offsets from
   * the block start as every piece's, so that the page can edit them in place. They tile the
   * atom: a `pre` (`\\footnote{`, with its `[n]`), the words, a `post` (the closing brace).
   */
  note?: Piece[];
};

/**
 * One item of a list. A list in an item is not a block of its own: its items follow that item in
 * the same flat run, one deeper. Its `\\begin` line is the `pre` of its first item and its
 * `\\end` line a `post` of its last, so the pieces still tile the list's text.
 */
export type Item = {
  pieces: Piece[];
  /** 0 for the items of the list itself, 1 for those of a list in one of them, and so on. */
  depth: number;
  /** The environment the item is in: itemize, enumerate or description. */
  env: string;
  /** What `\\item[...]` has between its brackets, as written: part of the item's `pre`. */
  label?: string;
};

export type Body =
  | { kind: 'para'; text: string; pieces: Piece[] }
  | { kind: 'heading'; text: string; level: number; pieces: Piece[] }
  | { kind: 'list'; text: string; ordered: boolean; items: Item[] }
  | { kind: 'math'; text: string }
  | {
      kind: 'raw';
      text: string;
      label: string;
      /**
       * A figure or table (P29a): its caption's words as pieces, at offsets from the block start,
       * so that the page can edit them in place. They tile the inside of the caption's braces with
       * the braces themselves: a `pre` (`{`), the words, a `post` (`}`).
       */
      caption?: Piece[];
      /**
       * A table float whose tabular is a plain grid (P29a): each cell's words as pieces, by row and
       * column. A cell's `pre` and `post` take no characters: they mark where its words start
       * (after the space before them) and end (after the spaces on their line, not a line break),
       * so that its `&` and `\\` are never part of it.
       */
      cells?: Piece[][][];
      /**
       * The title, authors and keywords written in this block (P20a): the preamble, a command
       * alone on its line, or `\\twocolumn[…]` (ICML). Present only where there is one.
       */
      front?: Field[];
    }
  | { kind: 'ws'; text: string }
  | { kind: 'error'; text: string; message: string };

/**
 * A title, author or keywords command of the front matter (P20a), as `frontCommands` (title.ts)
 * finds it, at offsets from the block start.
 */
export type Field = {
  name: 'title' | 'author' | 'keywords';
  /** The command as written, without its backslash: `title`, `icmltitle`, `author`, ... */
  command: string;
  /** The whole command, from its backslash to its last closing brace. */
  s: number;
  e: number;
  /**
   * Its words as pieces, so that the page can edit them in place. They tile the inside of its
   * braces with the braces themselves: a `pre` (`{`), the words, a `post` (`}`), as a caption's.
   * Absent where the parser does not read them: the command is then one raw piece, `s` to `e`.
   */
  pieces?: Piece[];
};

/** A raw block: shown as its source, with the parts the page edits as words (P29a, P20a). */
export type RawBody = Extract<Body, { kind: 'raw' }>;

export type Block = { start: number; body: Body };
export type Parsed = {
  src: string;
  blocks: Block[];
  transparent: ReadonlySet<string>;
  /** TeX's ligatures (`--`, `` `` ``, `\"`...) are shown as the one character they print (Pages). */
  ligatures?: boolean;
};

/** What a parse may be asked for; the visual view asks for none of it. */
export type ParseOptions = { ligatures?: boolean };

const HEAD: Record<string, number> = {
  part: 1,
  chapter: 1,
  section: 1,
  subsection: 2,
  subsubsection: 3,
  paragraph: 4,
  subparagraph: 5,
};
const STYLE = new Set(['emph', 'textbf', 'textit', 'texttt']);
/** Font switches written inside a group, `{\em word}`, and the style each one gives its group. */
const SWITCH: Record<string, Mark> = {
  em: 'emph',
  it: 'textit',
  itshape: 'textit',
  bf: 'textbf',
  bfseries: 'textbf',
  tt: 'texttt',
  ttfamily: 'texttt',
};
// The same commands labels.ts indexes, so that every reference it counts is a ref or cite atom here.
// \hyperref[key]{text} is left out: its key is in the brackets and its braces hold prose.
const REF = new Set([...REFS].filter((n) => n !== 'hyperref'));
const CITE = CITES;
/** Commands whose first brace group is verbatim: a % in it is part of the address. */
const VERB_ARG = new Set(['url', 'nolinkurl', 'path', 'href']);
/** Commands whose argument is written between delimiters, as \verb|x| or \lstinline{x}. */
const CODE_INLINE = new Set(['verb', 'lstinline', 'mintinline']);
/** Commands that define something: their arguments include bare names and mid-way brackets. */
const DEFS = new Set([
  ...['newcommand', 'renewcommand', 'providecommand', 'DeclareRobustCommand', 'newenvironment'],
  ...['renewenvironment', 'def', 'gdef', 'edef', 'xdef', 'let', 'newtheorem'],
  ...['DeclareMathOperator'],
]);
const TEXT_ESC: Record<string, string> = {
  textbackslash: '\\',
  textasciitilde: '~',
  textasciicircum: '^',
  textless: '<',
  textgreater: '>',
  textbar: '|',
};
const ACCENT_SYM = /\\([`'^"~=.])(?:([a-zA-Z])|\{([a-zA-Z]|\\[ij])\})/y;
const ACCENT_LET = /\\([cvHkur])\{([a-zA-Z]|\\[ij])\}/y;
/**
 * Commands that print one character and take nothing from the text around them: the national
 * letters and a few symbols. Each is one display position.
 */
export const TEXT_WORDS = [
  ...['ss', 'ae', 'AE', 'oe', 'OE', 'aa', 'AA', 'o', 'O', 'l', 'L'],
  ...['ldots', 'dots', 'textellipsis', 'textendash', 'textemdash', 'slash', 'thinspace'],
  ...['copyright', 'textcopyright', 'textregistered', 'texttrademark', 'textdegree'],
  ...['texteuro', 'pounds', 'textsterling'],
];
/** The name, then `{}` or the spaces and tabs on the same line that TeX skips after a name. */
const NATIONAL = new RegExp(`\\\\(${TEXT_WORDS.join('|')})(?![a-zA-Z])(?:\\{\\}|[ \\t]+)?`, 'y');
/** What \, prints. */
export const THIN = '\u2009';
const ESC_SYM = new Set(['%', '&', '$', '#', '_', '{', '}', ' ']);
const SPECIAL = new Set(['\\', '{', '}', '$', '%', '~', '&', '#', '^', '_', ' ', '\t', '\n']);
export const MATH_ENV: ReadonlySet<string> = new Set(
  ['equation', 'align', 'gather', 'multline', 'eqnarray', 'displaymath', 'flalign', 'alignat']
    .flatMap((n) => [n, n + '*'])
    .concat('math'),
);
export const VERBATIM: ReadonlySet<string> = new Set([
  'verbatim',
  'verbatim*',
  'lstlisting',
  'minted',
  'Verbatim',
  'comment',
]);
const SIZED_VERBATIM =
  /\{\s*\\(?:tiny|scriptsize|footnotesize|small|normalsize|large|Large|LARGE|huge|Huge)\s*\\begin\{([^{}]+)\}/y;

/** An outer font-size group used to size a verbatim environment. */
export function sizedVerbatimAt(src: string, at = 0) {
  SIZED_VERBATIM.lastIndex = at;
  const m = SIZED_VERBATIM.exec(src);
  return m && VERBATIM.has(m[1]) ? { name: m[1], end: SIZED_VERBATIM.lastIndex } : null;
}
/** Environments whose body is ordinary prose: only their \begin and \end lines are raw. */
export const DEFAULT_TRANSPARENT: ReadonlySet<string> = new Set([
  ...['abstract', 'quote', 'quotation', 'center', 'flushleft', 'flushright', 'appendices'],
  ...['IEEEkeywords', 'keywords', 'proof', 'theorem', 'lemma', 'corollary', 'proposition'],
  ...['definition', 'remark', 'example', 'sloppypar', 'multicols', 'multicols*'],
  // Publisher front matter and acknowledgments (elsarticle, IEEEtran).
  ...['frontmatter', 'keyword', 'acknowledgments', 'acknowledgements', 'acknowledgment'],
  ...['acknowledgement', 'acks', 'IEEEproof'],
  // Theorem-like environments llncs predefines (acmart adds conjecture).
  ...['claim', 'conjecture', 'property', 'problem', 'exercise', 'question', 'solution'],
  ...['note', 'case'],
]);

/**
 * The environments of DEFAULT_TRANSPARENT that print a block with a look of their own: a theorem's
 * head and number, a proof's end mark. The parser reads their bodies as prose; Pages, until it
 * draws them itself (P32), shows each whole environment as the build printed it (G1-F8). A paper's
 * own `\newtheorem` names are theorems too (envs.ts `declaredTheorems`).
 */
export const THEOREM_LIKE: ReadonlySet<string> = new Set([
  ...['proof', 'theorem', 'lemma', 'corollary', 'proposition', 'definition', 'remark'],
  ...['example', 'IEEEproof', 'claim', 'conjecture', 'property', 'problem', 'exercise'],
  ...['question', 'solution', 'note', 'case'],
]);

export const HARD =
  /\\(?:part|chapter|(?:sub){0,2}section|(?:sub)?paragraph)(?![a-zA-Z])|\\end\{document\}/g;
export const BRK = /\n[ \t]*\n/g;
const BRK_AT = /\n[ \t]*\n/;
const LEN_NAME = String.raw`\\(?:itemsep|parskip|parsep|topsep|partopsep|itemindent|leftmargin|labelsep|labelwidth)`;
const LIST_LENGTH = new RegExp(
  String.raw`(?:\\setlength\s*(?:\{${LEN_NAME}\}|${LEN_NAME})\s*\{[^{}%\n]*\}|${LEN_NAME}\s*=?\s*-?[\d.]+\s*(?:pt|em|ex|mm|cm|in|bp|sp|pc))`,
  'y',
);
/** A command with nothing after its name: it may be a declaration, which lasts to the end of its group. */
const BARE = /^\\[a-zA-Z@]+\*?$/;
const ENV = /\{([^{}\\%\n]+)\}/y;
const DOC = '\\begin{document}';
/** The environments read as lists, at the top and nested in an item. */
const LISTS: ReadonlySet<string> = new Set(['itemize', 'enumerate', 'description']);
/**
 * The commands alone on their line whose words are read as front matter (P20a, `frontCommands`).
 * The preamble's and `\\twocolumn[…]`'s are read too.
 */
const FRONT: ReadonlySet<string> = new Set([
  'title',
  'icmltitle',
  'author',
  'icmlauthor',
  'keywords',
]);
/**
 * The atom an author's words may have, and still be read: `\\and`, between two names. Any other
 * (`\\thanks`, `\\inst`, `\\\\`, a class's own block) leaves the author one raw piece.
 */
const AND = '\\and';
/** The floats whose caption and table cells are read as words (P29a). */
const FLOATS: ReadonlySet<string> = new Set(['figure', 'figure*', 'table', 'table*']);
/**
 * What makes a table's body more than a grid of cells, beyond what `floatParts` already calls not
 * simple: a row end with a space after it (`\\[2pt]`) or a `[` or `*` that it would read as
 * one (it looks past spaces and a line break for them), another way to end a row, or an argument
 * that is not read as LaTeX.
 */
const NOT_GRID =
  /\\\\\s*\*?\s*\[|\\\\\s+\*|\\(?:tabularnewline|cr|crcr|noalign|omit|span|multispan|verb|lstinline|mintinline)(?![a-zA-Z])/;
/** An `&` that is not written `\\&`. */
const AMP = /(?:^|[^\\])(?:\\\\)*&/;
/** The characters a cell may follow: typing at its start must not run into what is before it. */
const CELL_AFTER = new Set([' ', '\t', '\n', '&', '}']);
/** How a tie (~) is shown: a non-breaking space. */
export const NBSP = String.fromCharCode(0xa0);

class Unbalanced extends Error {
  /** para: the damage ends at the next blank line. hard: it may run to the next heading. */
  scope: 'para' | 'hard';
  constructor(scope: 'para' | 'hard', message: string) {
    super(message);
    this.scope = scope;
  }
}
/** Thrown inside a style group or list item that turns out to hold block-level content. */
const ABORT = Symbol('abort');

const isL = (c: string | undefined) => !!c && ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z'));
const isW = (c: string | undefined) => c === ' ' || c === '\t' || c === '\n';
const isS = (c: string | undefined) => c === ' ' || c === '\t';
/** Length in UTF-16 units of the character at i: 2 for a surrogate pair, so no boundary splits one. */
const cpLen = (s: string, i: number) => {
  const c = s.charCodeAt(i);
  const d = s.charCodeAt(i + 1);
  return c >= 0xd800 && c < 0xdc00 && d >= 0xdc00 && d < 0xe000 ? 2 : 1;
};

export function parse(
  src: string,
  transparent: ReadonlySet<string> = DEFAULT_TRANSPARENT,
  options: ParseOptions = {},
): Parsed {
  const blocks: Block[] = [];
  let i = 0;
  const d = src.indexOf(DOC);
  if (d >= 0) {
    i = d + DOC.length;
    blocks.push({ start: 0, body: { kind: 'raw', text: src.slice(0, i), label: 'preamble' } });
  }
  const out: Parsed = options.ligatures
    ? { src, blocks, transparent, ligatures: true }
    : { src, blocks, transparent };
  parseInto(
    blocks,
    src,
    i,
    transparent,
    !!options.ligatures,
    () => false,
    () => quoteOf(out).straight,
    d >= 0,
  );
  return out;
}

/**
 * Whether a bare `"` is straight in a text (`straightQuote`: the file loads the T1 encoding), and
 * what an edit must leave alone for that to stay so. `straightQuote` reads the whole file, and a
 * reparse asked it on every key (two scans of a 540 kB paper that has "T1" in a table).
 *
 * - `straight`: `[from, to)` is a place the rule matches. The match reads those characters, the
 *   one before (it starts a line) and the one after (the word ends): while an edit touches none of
 *   them, the rule still matches there.
 * - not `straight`: a match starts on the line of a `\usepackage`, and from that word it is
 *   `[`, text with no `]`, `]`, `{`, text with no `}`, `fontenc`. So it cannot end after the first
 *   `}` that follows that `{`, and none of this reads past it: `to` is the last such place of any
 *   `\usepackage` in the text (the end of the text for one whose bracket or brace never closes,
 *   which an edit anywhere after it could close). An edit after `to` that writes no
 *   `\usepackage` can make no match: one would have to reach the edit from a `\usepackage`
 *   before it.
 */
type Quote = { straight: boolean; from: number; to: number };
const quotes = new WeakMap<Parsed, Quote>();
const PACKAGE = '\\usepackage';

function quoteIn(src: string): Quote {
  if (straightQuote(src)) {
    const m = T1_FONTENC.exec(src)!;
    return { straight: true, from: m.index, to: m.index + m[0].length };
  }
  let to = -1;
  for (let u = src.indexOf(PACKAGE); u >= 0 && to < src.length; u = src.indexOf(PACKAGE, u + 1)) {
    let i = u + PACKAGE.length;
    while (/\s/.test(src[i] ?? '')) i++;
    let end = i;
    if (src[i] === '[') {
      const close = src.indexOf(']', i);
      if (close < 0) end = src.length;
      else {
        i = close + 1;
        while (/\s/.test(src[i] ?? '')) i++;
        end = i;
        if (src[i] === '{') {
          const brace = src.indexOf('}', i);
          end = brace < 0 ? src.length : brace;
        }
      }
    }
    to = Math.max(to, end);
  }
  return { straight: false, from: 0, to };
}

function quoteOf(parsed: Parsed): Quote {
  let q = quotes.get(parsed);
  if (!q) quotes.set(parsed, (q = quoteIn(parsed.src)));
  return q;
}

/**
 * The quote rule of a text made from `prev`'s by replacing `[p, end)` with `put` characters, if
 * the edit cannot have changed it; null where it has to be read again.
 */
function quoteAfter(prev: Parsed, src: string, p: number, end: number, put: number): Quote | null {
  const q = quoteOf(prev);
  const delta = put - (end - p);
  if (q.straight) {
    if (end < q.from) return { straight: true, from: q.from + delta, to: q.to + delta };
    return p > q.to + 1 ? q : null;
  }
  if (p <= q.to + 1) return null;
  const near = src.slice(Math.max(0, p - PACKAGE.length), p + put + PACKAGE.length);
  return near.includes(PACKAGE) ? null : q;
}

/** A file the visual editor shows as one untouchable block, such as a file of definitions. */
export function sourceOnly(src: string): Parsed {
  const body: Body = { kind: 'raw', text: src, label: 'source only' };
  return { src, blocks: src ? [{ start: 0, body }] : [], transparent: DEFAULT_TRANSPARENT };
}

/**
 * What the caller knows of an edit: the old and the new text are the same for their first `same`
 * characters and for their last `tail`. It may know less than is so (the edit wrote back a letter
 * that was there), never more.
 */
export type Unchanged = { same: number; tail: number };

/**
 * Reparse after an edit, reusing every block the edit could not have affected. Parsing a block is a
 * pure function of the text from its start onward, so once a new block boundary lines up with an
 * old one past the edit, the rest of the old blocks are reused.
 *
 * The edit is found by comparing the two texts from each end. `known` says how far each end is
 * already known to be the same (a shared text's change event says where the change is), and the
 * comparison starts there: on a long paper it was most of the cost of a key, and the answer is
 * the same either way.
 */
export function reparse(prev: Parsed, src: string, known?: Unchanged): Parsed {
  const old = prev.src;
  if (old === src) return prev;
  const max = Math.min(old.length, src.length);
  let p = Math.max(0, Math.min(known?.same ?? 0, max));
  while (p < max && old.charCodeAt(p) === src.charCodeAt(p)) p++;
  let s = Math.max(0, Math.min(known?.tail ?? 0, max - p));
  while (s < max - p && old.charCodeAt(old.length - 1 - s) === src.charCodeAt(src.length - 1 - s))
    s++;
  // The preamble is the one block decided by text before it: where it ends is where the first
  // `\begin{document}` is. An edit that could have made or unmade one, or moved the first, is
  // read from scratch; so is an edit inside the preamble, which is one block whatever is typed.
  const near = (t: string) => t.slice(Math.max(0, p - 20), t.length - s + 20).includes('document}');
  const full = () => parse(src, prev.transparent, { ligatures: prev.ligatures });
  if (near(old) || near(src)) return full();
  const ob = prev.blocks;
  const head = ob.length > 0 && ob[0].body.kind === 'raw' && ob[0].body.label === 'preamble';
  if (head && p < ob[0].body.text.length) return full();
  /**
   * The first block a restart may be: the one after the preamble, which is as it was (the edit is
   * past it, and made no `\begin{document}`). Parsing went on from the preamble's end the first
   * time, so parsing on from there again is what a parse of the whole text does. Before, a key in
   * the abstract or the first section backed up into the preamble and parsed the whole paper
   * again (14 ms of a key on a 540 kB paper, in each editor).
   */
  const first = head ? 1 : 0;

  /** The first block that ends after `at`, or how many there are (blocks are in order). */
  const endsAfter = (at: number) => {
    let lo = 0;
    let hi = ob.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (ob[mid].start + ob[mid].body.text.length > at) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  };
  let k = endsAfter(p);
  // A block's end can depend on the first token of what follows it, so back up past that reach.
  k = Math.max(0, k - 3);
  // Inline math that is unclosed or has braces that never balance is decided by scanning ahead
  // as far as the next blank line or heading, which can be past the end of its own block. So an
  // edit can change any block back to there: restart at the last such boundary before the edit.
  // The margin keeps a boundary that the edit itself touches from counting.
  const cut = Math.max(0, p - 24);
  let bb = -1;
  for (let j = old.lastIndexOf('\n', cut); j > 0 && bb < 0; j = old.lastIndexOf('\n', j - 1)) {
    let q = j - 1;
    while (old[q] === ' ' || old[q] === '\t') q--;
    if (old[q] === '\n') bb = q;
  }
  let reach = Math.max(bb, 0);
  HARD.lastIndex = reach;
  for (let h = HARD.exec(old); h && h.index + h[0].length <= cut; h = HARD.exec(old))
    reach = h.index;
  k = Math.min(k, endsAfter(reach));
  // A `\twocolumn[` whose bracket does not close (ICML's title block, P20a) was decided by a
  // look-ahead that runs past blank lines to the next heading: an edit up to there can close it.
  for (let j = k - 1; j >= first && ob[j].body.kind !== 'heading'; j--) {
    const t = ob[j].body.text;
    if (t.startsWith('\\twocolumn') && !t.endsWith(']')) k = j;
  }
  // A frozen block was decided by scanning to the end of the file, so any edit can change it.
  const err = errorIn(prev);
  if (err >= 0) k = Math.min(k, err);
  k = Math.max(k, first);

  const delta = src.length - old.length;
  const oldEnd = old.length - s;
  const blocks = ob.slice(0, k);
  let m = k;
  const out: Parsed = prev.ligatures
    ? { src, blocks, transparent: prev.transparent, ligatures: true }
    : { src, blocks, transparent: prev.transparent };
  if (prev.ligatures) {
    // How a bare `"` reads is the one thing every block takes from the whole text. Where the
    // edit changed it (it wrote the T1 line, or broke it), every block is read again.
    const quote = quoteAfter(prev, src, p, oldEnd, src.length - s - p) ?? quoteIn(src);
    if (quote.straight !== quoteOf(prev).straight) return full();
    quotes.set(out, quote);
  }
  // Every block before the restart ends at or before it, so the restart is where the old text
  // had a block boundary: the start of block `k`, or the end of the text.
  const from = k < ob.length ? ob[k].start : old.length;
  /** Where the old blocks took over again: their index in the new list, and in the old. */
  let joined: { at: number; old: number } | null = null;
  parseInto(
    blocks,
    src,
    from,
    prev.transparent,
    !!prev.ligatures,
    (at) => {
      const q = at - delta;
      if (q <= oldEnd) return false;
      while (m < ob.length && ob[m].start < q) m++;
      if (m >= ob.length || ob[m].start !== q) return false;
      joined = { at: blocks.length, old: m };
      for (let j = m; j < ob.length; j++)
        blocks.push({ start: ob[j].start + delta, body: ob[j].body });
      return true;
    },
    () => quoteOf(out).straight,
  );
  // The first frozen block of the new list, from the old one's: the blocks before the restart
  // have none (the restart is at or before the old one's), so it is among those parsed now, or
  // it is the old one, further along.
  const met = joined as { at: number; old: number } | null;
  let frozen = -1;
  for (let j = k; j < (met ? met.at : blocks.length) && frozen < 0; j++)
    if (blocks[j].body.kind === 'error') frozen = j;
  if (frozen < 0 && met && err >= met.old) frozen = err - met.old + met.at;
  errors.set(out, frozen);
  return out;
}

/**
 * The first frozen block of a parse (-1: none). A reparse works it out from the parse before
 * (above); only a parse of the whole text is searched, once.
 */
const errors = new WeakMap<Parsed, number>();
function errorIn(parsed: Parsed): number {
  let at = errors.get(parsed);
  if (at === undefined) {
    at = parsed.blocks.findIndex((b) => b.body.kind === 'error');
    errors.set(parsed, at);
  }
  return at;
}

function parseInto(
  blocks: Block[],
  src: string,
  from: number,
  transparent: ReadonlySet<string>,
  ligatures: boolean,
  /** Called at each block boundary; returning true means the caller finished the list itself. */
  done: (at: number) => boolean,
  /** Whether a bare `"` is straight (T1): asked the first time one is met. */
  quote: () => boolean,
  /**
   * `blocks[0]` is the preamble, just made: its title, authors and keywords are read (P20a). A
   * reparse never asks: an edit in the preamble is parsed from scratch, and the preamble of one
   * after it is the one it was.
   */
  preamble = false,
) {
  const n = src.length;
  let straight: boolean | undefined;

  /** End of the control sequence starting at the backslash at i. */
  const word = (i: number) => {
    let j = i + 1;
    if (j >= n) return j;
    if (!isL(src[j])) return j + cpLen(src, j);
    while (isL(src[j])) j++;
    return j;
  };
  /**
   * A TeX accent, national letter or text symbol at the backslash at i that is exactly one
   * displayed character: \'e, \"{o}, \c{c}, \ss{}, \ldots. A name takes the {} or same-line
   * spaces after it, as TeX does. Purely local; no accent with a space in it, and no pair without
   * a single precomposed character.
   */
  const accentAt = (i: number): { end: number; ch: string } | null => {
    for (const re of [ACCENT_SYM, ACCENT_LET]) {
      re.lastIndex = i;
      const m = re.exec(src);
      if (m) {
        const ch = accented(m[1], m[2] ?? m[3]);
        return ch.length === 1 ? { end: re.lastIndex, ch } : null;
      }
    }
    NATIONAL.lastIndex = i;
    const m = NATIONAL.exec(src);
    if (m && Object.hasOwn(LIGATURES, m[1])) {
      const ch = LIGATURES[m[1]];
      return ch.length === 1 ? { end: NATIONAL.lastIndex, ch } : null;
    }
    return null;
  };
  const wsEnd = (i: number) => {
    while (isW(src[i])) i++;
    return i;
  };
  // Every scan below is a pure function of `src` and its arguments, so a repeated look-ahead can
  // be answered from an earlier one. Each memo carries the argument for why it is exact; the
  // result is always the one the unmemoized scan would give, only found without scanning again.
  //
  // A scan shorter than this is not recorded: recording it would cost more than it saves, and
  // text that is not hostile never has a longer one.
  const SHORT = 24;
  /**
   * Memo of the last newline search. The newline found at `at` for a search from `from` is the
   * first one at or after every position in [from, at], so those positions have the same answer.
   * With no newline, `at` is n, and every position from `from` on has no newline either.
   */
  let eolFrom = 0;
  let eolAt = -1;
  /** Index of the newline ending the line at i, or n. */
  const eol = (i: number) => {
    if (i >= eolFrom && i <= eolAt) return eolAt;
    const j = src.indexOf('\n', i);
    eolFrom = i;
    eolAt = j < 0 ? n : j;
    return eolAt;
  };
  /** Index after the newline ending the line at i, or n. */
  const lineEnd = (i: number) => {
    const j = eol(i);
    return j < n ? j + 1 : n;
  };
  /**
   * `src.indexOf(needle, from)`, remembering the last answer for each needle. By the argument for
   * `eol`: the first occurrence at or after `from` is also the first at or after any position in
   * [from, answer], and an answer of -1 holds for every later start.
   */
  const found = new Map<string, [number, number]>();
  const find = (needle: string, from: number) => {
    const c = found.get(needle);
    if (c && from >= c[0] && (c[1] < 0 || from <= c[1])) return c[1];
    const at = src.indexOf(needle, from);
    found.set(needle, [from, at]);
    return at;
  };
  /**
   * The first match of the global regex `re` that starts at or after q, with the same memo (one per
   * searcher): no match starts in [from, at), so the leftmost one from any q in [from, at] is the
   * one at `at`, of the same length because neither pattern looks behind itself. No match from
   * `from` is none from any q after it.
   */
  const searcher = (re: RegExp) => {
    let from = -1;
    let hit: { at: number; end: number } | null = null;
    return (q: number) => {
      if (from >= 0 && q >= from && (!hit || q <= hit.at)) return hit;
      re.lastIndex = q;
      const m = re.exec(src);
      from = q;
      hit = m ? { at: m.index, end: m.index + m[0].length } : null;
      return hit;
    };
  };
  const nextHard = searcher(HARD);
  const nextBreak = searcher(BRK);
  const nextBreakCite = searcher(BRK);
  /** A whitespace run [i, j) holds a blank line, which ends a paragraph. */
  const isBreak = (i: number, j: number) => {
    let nl = 0;
    for (let k = i; k < j; k++) if (src[k] === '\n') nl++;
    return nl >= 2 || (nl === 1 && (i === 0 || src[i - 1] === '\n'));
  };
  const blankAt = (j: number) => {
    let k = j + 1;
    while (isS(src[k])) k++;
    return src[k] === '\n';
  };
  /** A heading or the end of the document: no inline construct may reach across one. */
  const hardAt = (i: number) =>
    src.slice(i + 1, word(i)) in HEAD || src.startsWith('\\end{document}', i);
  /** Where damage that starts at i must stop: the next blank line or hard boundary. */
  const limit = (i: number, scope: 'para' | 'hard') => {
    let end = n;
    const h = nextHard(i + 1);
    if (h) end = h.at;
    if (scope === 'para') {
      const b = nextBreak(i);
      if (b && b.at < end) end = b.at;
    }
    return end;
  };
  /**
   * Where the brace group opening at i ends when it is taken as it is (no comments) and stops only
   * at a blank line or the end of the text: the index after its closing brace, or -1.
   *
   * Memo, exact: this walks every character, so what follows a `{` is the same whichever brace
   * began the walk. The walk from i therefore passes every `{` inside its group as a start of its
   * own, and a group that is closed by the time the walk reaches its `}` has that `}` as its end.
   * Each one is recorded as it closes, and when a walk reaches one already known it jumps to its
   * end (the depth is the same on both sides) or, if it is known to fail, fails too: the blank line
   * or the end of the text that stopped the inner walk stops the outer one as well. At a stop,
   * every group still open fails.
   */
  const rawEnds = new Map<number, number>();
  const rawEnd = (i: number) => {
    const known = rawEnds.get(i);
    if (known !== undefined) return known;
    const open = [i];
    for (let j = i + 1; j < n;) {
      const c = src[j];
      if (c === '{') {
        const m = rawEnds.get(j);
        if (m === undefined) open.push(j++);
        else if (m < 0) break;
        else j = m;
      } else if (c === '}') {
        rawEnds.set(open.pop()!, ++j);
        if (!open.length) return j;
      } else if (c === '\n' && blankAt(j)) break;
      else j++;
    }
    for (const o of open) rawEnds.set(o, -1);
    return -1;
  };
  /**
   * Index after the brace group opening at i, taken as it is (no comments), or -1. It does not
   * cross a blank line or `lim`, so what it decides never depends on text far past where it is.
   * `lim` only cuts a walk short: the first closing brace it would reach is the one `rawEnd`
   * finds, so the group fits in `lim` exactly when that brace is before it.
   */
  const rawGroup = (i: number, lim = n) => {
    const e = rawEnd(i);
    return e >= 0 && e <= lim ? e : -1;
  };
  /**
   * Index after the argument of \verb, \lstinline or \mintinline whose name ends at j: written
   * between two equal characters (to the end of the line if the second never comes), or for the
   * last two in braces. -1 if there is none here.
   */
  const codeEnd = (name: string, j: number, lim = n) => {
    let k = j;
    if (name === 'verb') {
      if (src[k] === '*') k++;
    } else {
      if (src[k] === '[') {
        const b = bracket(k);
        if (b < 0) return -1;
        k = b;
      }
      if (name === 'mintinline') {
        const g = src[k] === '{' ? rawGroup(k, lim) : -1;
        if (g < 0) return -1;
        k = g;
      }
      if (k >= n || isW(src[k]) || isL(src[k])) return -1;
      if (src[k] === '{') return rawGroup(k, lim);
    }
    const nl = eol(k);
    const w = cpLen(src, k);
    const close = k < n ? find(src.slice(k, k + w), k + w) : -1;
    return close >= 0 && close < nl ? close + w : nl;
  };
  /** End of the control sequence at i, with the verbatim argument of one that has such. */
  const cmdEnd = (i: number, lim = n) => {
    const j = word(i);
    if (!isL(src[i + 1])) return j;
    const name = src.slice(i + 1, j);
    if (CODE_INLINE.has(name)) {
      const e = codeEnd(name, j, lim);
      if (e >= 0) return e;
    } else if (VERB_ARG.has(name) && src[j] === '{') {
      const g = rawGroup(j, lim);
      if (g >= 0) return g;
    }
    return j;
  };
  /**
   * Index after the brace group opening at i, or -1.
   *
   * Memo, exact: the walk takes the same steps (a command with its verbatim argument, a comment,
   * a character) wherever it begins, and nothing but the depth carries over from one step to the
   * next. So the walk from i passes every `{` inside its group as the start of a walk of its own,
   * and a group that is closed by the time the walk reaches its `}` has that `}` as its end. Each
   * is recorded as it closes. A walk that reaches a `{` already known jumps to its end (the depth
   * is the same on both sides) or, if that group is known never to close, never closes either,
   * since it would first have to close that one. At the end of the text every group still open
   * fails, and the walk stops at no other place, so those are all the failures.
   */
  const groupEnds = new Map<number, number>();
  const group = (i: number) => {
    const known = groupEnds.get(i);
    if (known !== undefined) return known;
    const open = [i];
    for (let j = i + 1; j < n;) {
      const c = src[j];
      if (c === '\\') j = cmdEnd(j);
      else if (c === '%') j = lineEnd(j);
      else if (c === '{') {
        const m = groupEnds.get(j);
        if (m === undefined) open.push(j++);
        else if (m < 0) break;
        else j = m;
      } else if (c === '}') {
        groupEnds.set(open.pop()!, ++j);
        if (!open.length) return j;
      } else j++;
    }
    for (const o of open) groupEnds.set(o, -1);
    return -1;
  };
  /**
   * Index after the [optional argument] opening at i, or -1 if it is not one.
   *
   * Memo, exact: the walk has no state but its position (a brace group is skipped whole by
   * `group`, so no depth is carried), so the answer from a position is the same whichever walk
   * reached it, including one that began at an earlier `[`. A walk records its start with its own
   * answer and, when it is longer than SHORT steps, every position it stood on; a later walk that
   * stands on one stops there. A `]` inside a braced group, a comment or a verbatim argument is skipped by the same
   * steps as before, so it does not count now either.
   */
  const bracketAt = new Map<number, number>();
  let multilineBracketAt: Map<number, number> | undefined;
  const bracket = (i: number, multiline = false) => {
    const cache = multiline ? (multilineBracketAt ??= new Map()) : bracketAt;
    let j = i + 1;
    let steps = 0;
    let trail: number[] | undefined;
    let r = -1;
    while (j < n) {
      if (cache.size) {
        const m = cache.get(j);
        if (m !== undefined) {
          r = m;
          break;
        }
      }
      if (++steps > SHORT) (trail ??= []).push(j);
      const c = src[j];
      if (c === '\\') {
        if (hardAt(j)) break;
        j = cmdEnd(j);
      } else if (c === '%') j = eol(j);
      else if (c === '{') {
        const g = group(j);
        if (g < 0) break;
        j = g;
      } else if (c === ']') {
        r = j + 1;
        break;
      } else if (!multiline && c === '\n' && blankAt(j)) break;
      else j++;
    }
    // The start is always recorded, so that a walk that has just asked for the same thing (a
    // command with a bracket argument inside a bracket) is not asked again.
    cache.set(i + 1, r);
    if (trail) for (const p of trail) cache.set(p, r);
    return r;
  };
  /**
   * Inline math: the walk that finds where it closes. It takes the same steps wherever it begins
   * (a command, a comment to its end of line, a character) and stops at a heading, a blank line or
   * the end of the text. `dollar` says what closes it: `$`, or `\)`.
   */
  const closesAt = (k: number, dollar: boolean) =>
    dollar ? src[k] === '$' : src[k] === '\\' && src[k + 1] === ')';
  /**
   * The first place on the walk from i where the math closes, ignoring braces, or -1.
   *
   * Memo, exact: the walk has no state but its position, so the answer from a position is the same
   * whichever walk reached it. A walk records its start with its own answer and, when it is longer
   * than SHORT steps, every position it stood on (one table for each kind of closer); a later walk
   * that stands on one stops there.
   */
  const firstCloses = [new Map<number, number>(), new Map<number, number>()];
  const firstClose = (i: number, dollar: boolean) => {
    const memo = firstCloses[dollar ? 0 : 1];
    let k = i;
    let steps = 0;
    let trail: number[] | undefined;
    let r = -1;
    while (k < n) {
      if (memo.size) {
        const m = memo.get(k);
        if (m !== undefined) {
          r = m;
          break;
        }
      }
      if (++steps > SHORT) (trail ??= []).push(k);
      if (closesAt(k, dollar)) {
        r = k;
        break;
      }
      const c = src[k];
      if (c === '\\') {
        if (hardAt(k)) break;
        k = cmdEnd(k);
      } else if (c === '%') k = eol(k);
      else if (c === '\n' && blankAt(k)) break;
      else k++;
    }
    memo.set(i, r);
    if (trail) for (const p of trail) memo.set(p, r);
    return r;
  };
  /**
   * Index after the brace group opening at k when the walk of inline math skips it, or -1 if the
   * walk stops (a heading, a blank line, the end of the text) before the group closes.
   *
   * Memo, exact, by the argument for `group` with this walk's steps: the group's end does not
   * depend on where the walk began, so every group inside is recorded as it closes, a walk that
   * reaches one known jumps over it or fails with it, and at a stop every open group fails.
   */
  const mathGroupEnds = new Map<number, number>();
  const mathGroup = (k0: number) => {
    const known = mathGroupEnds.get(k0);
    if (known !== undefined) return known;
    const open = [k0];
    for (let k = k0 + 1; k < n;) {
      const c = src[k];
      if (c === '\\') {
        if (hardAt(k)) break;
        k = cmdEnd(k);
      } else if (c === '%') k = eol(k);
      else if (c === '\n' && blankAt(k)) break;
      else if (c === '{') {
        const m = mathGroupEnds.get(k);
        if (m === undefined) open.push(k++);
        else if (m < 0) break;
        else k = m;
      } else if (c === '}') {
        mathGroupEnds.set(open.pop()!, ++k);
        if (!open.length) return k;
      } else k++;
    }
    for (const o of open) mathGroupEnds.set(o, -1);
    return -1;
  };
  /**
   * Index where inline math starting before i closes, or -1 if it does not close in time. A
   * brace group is skipped whole, so the $ in $x \text{ if $y$ holds}$ do not end the formula.
   * Braces that never balance before the paragraph ends are taken as plain characters.
   *
   * Memo, exact. The first pass (braces counted) walks at depth 0 until a closer, or until it
   * meets a `{` that never closes before the walk stops. From a position at depth 0 the rest of
   * the pass is the same whichever walk stood there, so a pass records what it found (a closer,
   * none, or the unclosed brace) at its start and, when longer than SHORT steps, at every depth-0
   * position it stood on, and a later pass that stands on one stops there. A brace group that does close is skipped by
   * `mathGroup` in one step: inside it the depth is above 0, so no closer there counts and the
   * pass takes the same steps, in the same order, as before. Only the unclosed brace needs the
   * second pass (braces taken as characters), which is `firstClose`, from the pass's own start.
   */
  const mathPass = [new Map<number, number>(), new Map<number, number>()];
  const mathEnd = (i: number, dollar: boolean): number => {
    const memo = mathPass[dollar ? 0 : 1];
    let k = i;
    let steps = 0;
    let trail: number[] | undefined;
    // A closer, -1 when the pass stops at depth 0 without one, -2 when it stops inside a brace.
    let r = -1;
    while (k < n) {
      if (memo.size) {
        const m = memo.get(k);
        if (m !== undefined) {
          r = m;
          break;
        }
      }
      if (++steps > SHORT) (trail ??= []).push(k);
      if (closesAt(k, dollar)) {
        r = k;
        break;
      }
      const c = src[k];
      if (c === '\\') {
        if (hardAt(k)) break;
        k = cmdEnd(k);
      } else if (c === '%') k = eol(k);
      else if (c === '\n' && blankAt(k)) break;
      else if (c === '{') {
        const g = mathGroup(k);
        if (g < 0) {
          r = -2;
          break;
        }
        k = g;
      } else k++;
    }
    memo.set(i, r);
    if (trail) for (const p of trail) memo.set(p, r);
    return r === -2 ? firstClose(i, dollar) : r;
  };
  const envName = (j: number) => {
    ENV.lastIndex = j;
    const m = ENV.exec(src);
    return m ? { name: m[1], end: ENV.lastIndex } : null;
  };
  const cmdAt = (i: number, name: string) =>
    src.startsWith(name, i + 1) && src[i] === '\\' && !isL(src[i + 1 + name.length]);
  const envAt = (i: number, which: 'begin' | 'end') =>
    cmdAt(i, which) ? envName(i + 1 + which.length) : null;
  /** A list environment begins at i. */
  const listAt = (i: number) => LISTS.has(envAt(i, 'begin')?.name ?? '');
  /** Something that always starts its own block. */
  const blockStartAt = (i: number) => {
    if (src[i] === '$') return src[i + 1] === '$';
    if (src[i] !== '\\') return false;
    if (src[i + 1] === '[') return true;
    const name = src.slice(i + 1, word(i));
    return name in HEAD || !!envAt(i, 'begin') || !!envAt(i, 'end');
  };
  /** An unknown command with the arguments written directly after it. */
  const unit = (i: number) => {
    let j = word(i);
    const sym = !isL(src[i + 1]);
    if (sym && src[i + 1] !== '\\') return j;
    const name = src.slice(i + 1, word(i));
    if (CODE_INLINE.has(name)) {
      const e = codeEnd(name, j);
      if (e >= 0) return e;
    }
    if (src[j] === '*') j++;
    if (DEFS.has(name)) {
      // \newcommand{\x}[1]{...}, \def\x#1{...}, \let\a=\b: take the whole definition.
      for (let body = false; ;) {
        const c = src[j];
        if (c === '{') {
          const g = group(j);
          if (g < 0) throw new Unbalanced('hard', 'unclosed {');
          j = g;
          body = true;
        } else if (c === '[' && bracket(j) > 0) j = bracket(j);
        else if (c === '#' && src[j + 1] >= '1' && src[j + 1] <= '9') j += 2;
        else if (c === '\\' && !body && isL(src[j + 1])) j = word(j);
        else if (c === '=' && !body) j++;
        else return j;
      }
    }
    while (src[j] === '[') {
      const b = bracket(j);
      if (b < 0) break;
      j = b;
    }
    // The address of \url{..} and \href{..}{..} is taken as it is: a % in it is not a comment.
    for (let first = VERB_ARG.has(name); !sym && src[j] === '{'; first = false) {
      const g = first ? rawGroup(j) : group(j);
      if (g < 0) throw new Unbalanced('hard', 'unclosed {');
      j = g;
    }
    return j;
  };
  /**
   * Index after the `\end{name}` that closes an environment whose `\begin{name}` ends at `from`, or
   * -1. Only `\begin{name}` and `\end{name}` of the same name count; comments are skipped.
   *
   * Memo, exact, by the argument for `group`, with `\begin{name}` as the opening and `\end{name}`
   * as the closing: the walk takes the same steps wherever it begins (a comment, a command with
   * its verbatim argument cut at the end of its line, a character) and carries only the depth, so
   * every nested `\begin{name}` the walk passes is a start of a walk of its own, keyed by where it
   * ends, and each is recorded as it closes. A walk that reaches a known one jumps over it, or
   * fails with it. At the end of the text every environment still open fails. One table per name.
   */
  const envEnds = new Map<string, Map<number, number>>();
  const findEnd = (from: number, name: string) => {
    let memo = envEnds.get(name);
    if (!memo) envEnds.set(name, (memo = new Map()));
    const known = memo.get(from);
    if (known !== undefined) return known;
    const open = `\\begin{${name}}`;
    const shut = `\\end{${name}}`;
    const pending = [from];
    let j = from;
    while (j < n) {
      const c = src[j];
      if (c === '%') j = lineEnd(j);
      else if (c !== '\\') j++;
      else if (src.startsWith(open, j)) {
        j += open.length;
        const m = memo.get(j);
        if (m === undefined) pending.push(j);
        else if (m < 0) break;
        else j = m;
      } else if (src.startsWith(shut, j)) {
        j += shut.length;
        memo.set(pending.pop()!, j);
        if (!pending.length) return j;
      } else j = cmdEnd(j, eol(j));
    }
    for (const p of pending) memo.set(p, -1);
    return -1;
  };

  /** Index after spaces, and one line break if no blank line follows it: where TeX looks next. */
  const skipWs = (k: number) => {
    while (isS(src[k])) k++;
    if (src[k] === '\n') {
      let m = k + 1;
      while (isS(src[m])) m++;
      if (m < n && src[m] !== '\n') return m;
    }
    return k;
  };
  /**
   * Index after one `[pre][post]{keys}` of a citation, with an `<pre>` note and, first in a
   * multicite, `(pre)(post)` notes, and whitespace between all of them; -1 if it is not whole.
   */
  const citeUnit = (from: number, parens: boolean) => {
    // Whether a blank line lies wholly inside [q, close): the first one that starts at or after q
    // is the leftmost in that range too, and it lies inside when it ends by `close`. (Any other
    // would start after it, so end after it.) `find` and `searcher` are exact by their arguments.
    const blankBetween = (q: number, close: number) => {
      const b = nextBreakCite(q);
      return !!b && b.end <= close;
    };
    let k = from;
    if (parens)
      for (;;) {
        const q = skipWs(k);
        const close = src[q] === '(' ? find(')', q) : -1;
        if (close < 0 || blankBetween(q, close)) break;
        k = close + 1;
      }
    k = skipWs(k);
    if (src[k] === '<') {
      const close = find('>', k);
      if (close < 0 || blankBetween(k, close)) return -1;
      k = close + 1;
    }
    for (let b = 0; b < 2; b++) {
      k = skipWs(k);
      if (src[k] !== '[') break;
      const end = bracket(k);
      if (end < 0) return -1;
      k = end;
    }
    k = skipWs(k);
    return src[k] === '{' ? group(k) : -1;
  };

  /**
   * A group that opens with a font switch, `{\em `, at the brace at i: its style and where its
   * text starts, after the spaces and the one line break TeX skips behind a command name.
   */
  const switchAt = (i: number): { mark: Mark; end: number } | null => {
    if (src[i + 1] !== '\\' || !isL(src[i + 2])) return null;
    const j = word(i + 1);
    const name = src.slice(i + 2, j);
    if (!Object.hasOwn(SWITCH, name)) return null;
    // `{\em{}` is how the bridge keeps a typed letter out of the name.
    if (src.startsWith('{}', j)) return { mark: SWITCH[name], end: j + 2 };
    let k = j;
    while (isS(src[k])) k++;
    if (src[k] === '\n' && !blankAt(k)) {
      k++;
      while (isS(src[k])) k++;
    }
    return { mark: SWITCH[name], end: k };
  };

  /**
   * Parse inline content from i. Returns where it stopped; b0 is the block start. In a table cell
   * (`cell`, P29a) it also stops at the `&` or `\\\\` that ends the cell.
   */
  const inline = (
    i: number,
    b0: number,
    depth: number,
    marks: Mark[],
    out: Piece[],
    list: boolean,
    cell = false,
  ): number => {
    const push = (k: Piece['k'], s: number, e: number, extra?: Partial<Piece>) =>
      out.push({ k, s: s - b0, e: e - b0, marks, ...extra });
    /** Block-level content ends a paragraph, but cannot sit inside a style group or list item. */
    const stopBlock = () => {
      if (depth > 0 || list) throw ABORT;
    };
    while (i < n) {
      const c = src[i];
      if (isW(c)) {
        const j = wsEnd(i);
        // Spaces are shown one for one. A line break with its indentation is shown as one space.
        let k = i;
        while (isS(src[k])) k++;
        if (k > i) push('text', i, k);
        if (k === j) {
          i = j;
          continue;
        }
        const brk = isBreak(i, j);
        if (depth > 0) {
          if (brk) throw ABORT;
        } else {
          const nextItem = list && (cmdAt(j, 'item') || !!envAt(j, 'end') || listAt(j));
          if (list ? nextItem : brk || j === n || blockStartAt(j)) {
            if (!list) return k;
            push('post', k, j);
            return j;
          }
          if (list && brk) throw ABORT;
        }
        push('ws', k, j);
        i = j;
      } else if (c === '%') {
        // The newline stays outside the comment so it still separates words and paragraphs.
        // Comment lines that follow one another are one note, as they are between paragraphs.
        let j = eol(i);
        for (;;) {
          let k = j + 1;
          while (isS(src[k])) k++;
          if (k >= n || src[k] !== '%') break;
          j = eol(k);
        }
        push('atom', i, j, { type: 'raw' });
        i = j;
      } else if (c === '\\') {
        const j = word(i);
        const name = src.slice(i + 1, j);
        if (!isL(name[0])) {
          if (cell && name === '\\') return i;
          if (ESC_SYM.has(name)) push('esc', i, j, { ch: name });
          else if (name === ',') push('esc', i, j, { ch: THIN });
          // A backslash at the end of a line is the space `\ ` is.
          else if (name === '\n') push('esc', i, j, { ch: ' ' });
          else if (name === '(') {
            const k = mathEnd(j, false);
            if (k < 0) throw new Unbalanced('para', 'unclosed \\(');
            push('atom', i, k + 2, { type: 'math' });
            i = k + 2;
            continue;
          } else if (name === '[') {
            stopBlock();
            return i;
          } else {
            const a = accentAt(i);
            if (a) {
              push('esc', i, a.end, { ch: a.ch });
              i = a.end;
              continue;
            }
            const e = unit(i);
            push('atom', i, e, { type: 'raw' });
            i = e;
            continue;
          }
          i = j;
          continue;
        }
        if (name in HEAD || (envAt(i, 'begin') && !(list && listAt(i)))) {
          stopBlock();
          return i;
        }
        // In a list item, a list of its own ends the item's text, as the next \item does.
        if (envAt(i, 'end') || (list && (name === 'item' || listAt(i)))) {
          if (depth > 0) throw ABORT;
          return i;
        }
        if (STYLE.has(name) && src[j] === '{') {
          const mark = name as Mark;
          const inner: Piece[] = [];
          try {
            const close = inline(j + 1, b0, depth + 1, [...marks, mark], inner, list);
            push('open', i, j + 1, { mark });
            out.push(...inner);
            push('close', close, close + 1, { mark });
            i = close + 1;
          } catch (err) {
            if (err !== ABORT) throw err;
            const g = group(j);
            if (g < 0) throw new Unbalanced('hard', `unclosed \\${name}{`);
            push('atom', i, g, { type: 'raw' });
            i = g;
          }
          continue;
        }
        // A footnote whose words are running text (P27) is one atom, as every footnote was, that
        // carries its words as pieces (`note`). No style carries into them: LaTeX sets a note in
        // the footnote's own type. A list, a display, a heading or a blank line in it, or an atom
        // that takes more than the note's own braces (`\\footnote{a}{b}`), leaves it one raw
        // atom with no note.
        let note: Piece[] | undefined;
        if (name === 'footnote') {
          const k = src[j] === '[' ? bracket(j) : j;
          if (k >= 0 && src[k] === '{') {
            const inner: Piece[] = [{ k: 'pre', s: i - b0, e: k + 1 - b0, marks: [] }];
            try {
              const close = inline(k + 1, b0, depth + 1, [], inner, false);
              inner.push({ k: 'post', s: close - b0, e: close + 1 - b0, marks: [] });
              note = inner;
            } catch (err) {
              if (err !== ABORT && !(err instanceof Unbalanced)) throw err;
            }
          }
        }
        let e = -1;
        let type: Piece['type'] = 'raw';
        if (REF.has(name)) {
          let k = src[j] === '*' ? j + 1 : j;
          for (let b = 0; b < 2; b++) {
            const q = skipWs(k);
            if (src[q] !== '[') break;
            const end = bracket(q);
            if (end < 0) break;
            k = end;
          }
          // \crefrange{first}{last} names two labels, in two groups.
          for (let g = 0; g < (name.endsWith('range') ? 2 : 1); g++) {
            const q = skipWs(k);
            if (src[q] !== '{') break;
            const end = group(q);
            if (end < 0) {
              e = -1;
              break;
            }
            k = e = end;
          }
          type = 'ref';
        } else if (CITE.has(name)) {
          // \cite [p] {k}, \cite<pre>{k}, and a multicite's `(pre)(post)` and repeated units.
          const multi = MULTICITES.has(name);
          let k = src[j] === '*' ? j + 1 : j;
          for (let unit = 0; unit === 0 || multi; unit++) {
            const end = citeUnit(k, multi && unit === 0);
            if (end < 0) break;
            k = e = end;
          }
          type = 'cite';
        } else if (name in TEXT_ESC && src.startsWith('{}', j)) {
          push('esc', i, j + 2, { ch: TEXT_ESC[name] });
          i = j + 2;
          continue;
        } else if (name === 'symbol' && src.startsWith('{34}', j)) {
          push('esc', i, j + 4, {
            ch: ligatures ? quoteShown((straight ??= quote())) : '"',
          });
          i = j + 4;
          continue;
        } else {
          const a = accentAt(i);
          if (a) {
            push('esc', i, a.end, { ch: a.ch });
            i = a.end;
            continue;
          }
        }
        if (e < 0) {
          // \noindent takes nothing: the braces after it are a group of their own.
          e = QUIET_BARE.has(name) ? (src.startsWith('{}', j) ? j + 2 : j) : unit(i);
          type = DEFS.has(name) ? 'def' : 'raw';
        }
        if (note && note[note.length - 1].e === e - b0) push('atom', i, e, { type, note });
        else push('atom', i, e, { type });
        i = e;
      } else if (c === '{') {
        const a = src[i + 1] === '\\' ? accentAt(i + 1) : null;
        if (a && src[a.end] === '}') {
          push('esc', i, a.end + 1, { ch: a.ch });
          i = a.end + 1;
          continue;
        }
        const sw = switchAt(i);
        if (sw) {
          const inner: Piece[] = [];
          let close = -1;
          try {
            close = inline(sw.end, b0, depth + 1, [...marks, sw.mark], inner, list);
          } catch (err) {
            // Whatever is wrong inside, the group is what it was before: one piece of LaTeX.
            if (err !== ABORT && !(err instanceof Unbalanced)) throw err;
          }
          // A bare command inside may be a declaration (\small) that the braces keep in: such a
          // group stays whole, so no visual edit can take its braces away and let it out.
          const plain =
            close >= 0 &&
            inner.some((q) => q.k === 'text' || q.k === 'esc') &&
            !inner.some(
              (q) =>
                q.k === 'atom' &&
                q.type !== 'math' &&
                q.type !== 'ref' &&
                q.type !== 'cite' &&
                BARE.test(src.slice(q.s + b0, q.e + b0)),
            );
          if (plain) {
            push('open', i, sw.end, { mark: sw.mark });
            out.push(...inner);
            push('close', close, close + 1, { mark: sw.mark });
            i = close + 1;
            continue;
          }
        }
        const g = group(i);
        if (g < 0) throw new Unbalanced('hard', 'unclosed {');
        push('atom', i, g, { type: 'raw' });
        i = g;
      } else if (c === '}') {
        if (depth > 0) return i;
        throw new Unbalanced('para', 'unexpected }');
      } else if (c === '$') {
        if (src[i + 1] === '$') {
          stopBlock();
          return i;
        }
        const k = mathEnd(i + 1, true);
        if (k < 0) throw new Unbalanced('para', 'unclosed $');
        push('atom', i, k + 1, { type: 'math' });
        i = k + 1;
      } else if (c === '~') {
        push('esc', i, i + 1, { ch: NBSP });
        i++;
      } else if (c === '&' || c === '#' || c === '^' || c === '_') {
        if (cell && c === '&') return i;
        push('atom', i, i + 1, { type: 'raw' });
        i++;
      } else {
        let j = i + 1;
        while (j < n && !SPECIAL.has(src[j])) j++;
        // TeX's ligatures (`--`, ``` `` ```, `"`) are shown as the one character the PDF has,
        // but not in a typewriter face, which has none.
        if (!ligatures || marks.includes('texttt')) push('text', i, j);
        else
          for (const [s, e, ch] of ligaturesIn(src, i, j, (straight ??= quote())))
            if (ch) push('esc', s, e, { ch });
            else push('text', s, e);
        i = j;
      }
    }
    if (depth > 0) throw new Unbalanced('hard', 'unclosed {');
    if (list) throw new Unbalanced('hard', 'unclosed list');
    return n;
  };

  const raw = (i: number, j: number, label: string): RawBody => ({
    kind: 'raw',
    text: src.slice(i, j),
    label,
  });

  /**
   * What may stand between \\begin{itemize} and the first \\item and prints nothing: an option on
   * the same line (`[noitemsep]`, `[label=(\\alph*)]`), comment lines, and a length set for the
   * list (`\\setlength\\itemsep{0pt}`, `\\itemsep 0pt`). The index after it, or `from`.
   */
  const listHead = (from: number) => {
    let j = from;
    let o = j;
    while (isS(src[o])) o++;
    if (src[o] === '[') {
      let depth = 0;
      let c = o + 1;
      for (; c < n && c - o <= 300; c++) {
        const ch = src[c];
        if (ch === '\\') c++;
        else if (ch === '{') depth++;
        else if (ch === '}') depth--;
        else if (ch === '%' || ch === '\n' || depth < 0) return from;
        else if (ch === ']' && !depth) break;
      }
      if (src[c] !== ']' || depth) return from;
      j = c + 1;
    }
    for (;;) {
      const k = wsEnd(j);
      if (BRK_AT.test(src.slice(j, k))) return j;
      if (src[k] === '%') j = lineEnd(k);
      else {
        LIST_LENGTH.lastIndex = k;
        const m = LIST_LENGTH.exec(src);
        if (!m) return j;
        j = k + m[0].length;
      }
    }
  };

  /**
   * A list, with the lists in its items read as items one deeper (see Item). Null if it is not
   * one the visual editor can take: text after a list in an item, a list in an item that is not
   * on its own after the item's text, or anything between items but spaces.
   */
  const list = (i: number, bodyStart: number, close: number, name: string): Body | null => {
    const shut = `\\end{${name}}`.length;
    try {
      let k = wsEnd(listHead(bodyStart));
      if (!cmdAt(k, 'item')) return null;
      const items: Item[] = [];
      /** The lists open at the item being read, the list itself first. */
      const open = [name];
      let pre = i;
      for (;;) {
        // \item[label]: TeX looks for the bracket past spaces and one line break.
        let s = k + 5;
        let label: string | undefined;
        const b = skipWs(s);
        if (src[b] === '[') {
          s = bracket(b);
          if (s < 0) return null;
          label = src.slice(b + 1, s - 1);
        }
        const t = wsEnd(s);
        const pieces: Piece[] = [];
        // An empty item keeps only the spaces on its own line in `pre`; the line break and the
        // indentation of the next \item are `post`, so text typed in it lands before them.
        const empty = cmdAt(t, 'item') || !!envAt(t, 'end') || listAt(t);
        let sp = s;
        while (isS(src[sp])) sp++;
        const e = empty ? sp : t;
        pieces.push({ k: 'pre', s: pre - i, e: e - i, marks: [] });
        let stop: number;
        if (empty) {
          if (t > e) pieces.push({ k: 'post', s: e - i, e: t - i, marks: [] });
          stop = t;
        } else stop = inline(t, i, 0, [], pieces, true);
        const item: Item = { pieces, depth: open.length - 1, env: open[open.length - 1] };
        if (label !== undefined) item.label = label;
        items.push(item);
        // The nested lists that end here: each \end and the spaces after it are `post`.
        let closed = false;
        for (let end = envAt(stop, 'end'); end && open.length > 1; end = envAt(stop, 'end')) {
          if (end.name !== open.pop()) return null;
          const next = wsEnd(end.end);
          pieces.push({ k: 'post', s: stop - i, e: next - i, marks: [] });
          stop = next;
          closed = true;
        }
        if (cmdAt(stop, 'item')) {
          k = pre = stop;
          continue;
        }
        // A list in this item: its \begin line opens its first item. Two lists in one item, one
        // after the other, would read as one; they stay LaTeX.
        const sub = closed ? null : envAt(stop, 'begin');
        if (sub && LISTS.has(sub.name)) {
          k = wsEnd(listHead(sub.end));
          if (!cmdAt(k, 'item')) return null;
          open.push(sub.name);
          pre = stop;
          continue;
        }
        if (open.length > 1 || stop + shut !== close) return null;
        pieces.push({ k: 'post', s: stop - i, e: close - i, marks: [] });
        return { kind: 'list', text: src.slice(i, close), ordered: name === 'enumerate', items };
      }
    } catch (err) {
      if (err === ABORT || err instanceof Unbalanced) return null;
      throw err;
    }
  };

  /**
   * The words inside the braces `[at, end)` (offsets from the block start `i`) as pieces: a `pre`
   * (`{`), the words, a `post` (`}`). `inline` reads them to the closing brace; null if that is not
   * where the reading ends, or it cannot read them (a blank line, a display, braces that do not
   * close). A float's caption (P29a), and a title's, an author's or keywords' words (P20a).
   */
  const braced = (i: number, at: number, end: number): Piece[] | null => {
    const pieces: Piece[] = [{ k: 'pre', s: at - 1, e: at, marks: [] }];
    try {
      if (inline(i + at, i, 1, [], pieces, false) !== i + end) return null;
    } catch (err) {
      if (err === ABORT || err instanceof Unbalanced) return null;
      throw err;
    }
    pieces.push({ k: 'post', s: end, e: end + 1, marks: [] });
    return pieces;
  };

  /**
   * The title, authors and keywords of a raw block (P20a), where `frontCommands` finds them: the
   * block is the one it always was, over the same text, and it carries each command as a field.
   * A title's or keywords' words are read as a caption's are. An author's are read only where
   * it is written the plain way (`\\author{…}`) and its words are words and `\\and`: anything
   * else is a class's own markup, which the page cannot show as words, and the author stays one
   * raw piece. So does a title that is not running text.
   */
  const front = (i: number, body: RawBody): Body => {
    const found = frontCommands(body.text);
    if (!found.length) return body;
    body.front = found.map((f) => {
      const field: Field = { name: f.name, command: f.command, s: f.s, e: f.e };
      const author = f.name === 'author';
      const pieces = author && !f.plain ? null : braced(i, f.at, f.end);
      const words =
        !author ||
        pieces?.every(
          (p) => p.k !== 'atom' || (p.type === 'raw' && body.text.slice(p.s, p.e) === AND),
        );
      if (pieces && words) field.pieces = pieces;
      return field;
    });
    return body;
  };

  /**
   * A figure or table (P29a). It is the raw block it always was, over the same text, and it
   * carries the parts a person edits as words, where `floatParts` finds them: the caption's
   * (`caption`) and, in a table that is a plain grid, each cell's (`cells`). A part is read as
   * running text is, and only where that reading ends exactly where `floatParts` says the part
   * does: anything else in it (a blank line, a display, braces that do not close, a cell that a
   * formula or a group runs across) leaves that part out. A table with one cell left out has no
   * cells at all, so the page never shows a grid that is not the table's.
   */
  const float = (i: number, close: number, env: string): Body => {
    const body: Extract<Body, { kind: 'raw' }> = {
      kind: 'raw',
      text: src.slice(i, close),
      label: env,
    };
    const f = floatParts(body.text);
    if (!f) return body;
    /**
     * The pieces of the part `[at, end)` (offsets from the block start): a caption's words inside
     * its braces, which `inline` reads to its closing brace, or a cell's, which it reads to the
     * `&`, `\\\\` or `\\end` after them. Null if that is not where the reading ends.
     */
    const part = (at: number, end: number, cell: boolean): Piece[] | null => {
      if (!cell) return braced(i, at, end);
      const pieces: Piece[] = [{ k: 'pre', s: at, e: at, marks: [] }];
      try {
        const stop = inline(i + at, i, 0, [], pieces, false, cell);
        // The cell's words end where `floatParts` says, before the spaces and line breaks
        // `inline` reads after them. The spaces on the same line are the cell's still, as a
        // paragraph's last spaces are its own, so that a space typed at its end stays there.
        const blank = (p: Piece) =>
          p.k === 'ws' || (p.k === 'text' && /^[ \t]*$/.test(src.slice(i + p.s, i + p.e)));
        let last = pieces.length - 1;
        while (last > 0 && blank(pieces[last])) last--;
        let keep = last + 1;
        while (keep < pieces.length && pieces[keep].k === 'text') keep++;
        const q = wsEnd(stop);
        const next = src[q] === '&' || src.startsWith('\\\\', q) || src.startsWith('\\end{', q);
        // An `&` in a group or a formula is not the end of the cell, nor any cell's own.
        const amp = pieces.some((p) => p.k === 'atom' && AMP.test(src.slice(i + p.s, i + p.e)));
        if (pieces[last].e !== end || !next || amp) return null;
        pieces.length = keep;
        const e = pieces[keep - 1].e;
        pieces.push({ k: 'post', s: e, e, marks: [] });
        return pieces;
      } catch (err) {
        if (err === ABORT || err instanceof Unbalanced) return null;
        throw err;
      }
    };
    const caption = f.caption ? part(f.caption.at, f.caption.end, false) : null;
    let cells: Piece[][][] | undefined;
    const t = f.table;
    if (
      t?.simple &&
      t.rows.length &&
      !NOT_GRID.test(body.text.slice(t.spec.end, t.lines[t.lines.length - 1].end))
    ) {
      cells = [];
      for (const row of t.rows) {
        const read: Piece[][] = [];
        for (const c of row) {
          const pieces = CELL_AFTER.has(src[i + c.at - 1]) ? part(c.at, c.end, true) : null;
          // A cell inside the caption's braces, or the caption in a cell, is not a grid's.
          const cap = f.caption;
          const apart = !cap || c.end <= cap.at - 1 || c.at >= cap.end + 1;
          if (!pieces || !apart) break;
          read.push(pieces);
        }
        if (read.length !== row.length) {
          cells = undefined;
          break;
        }
        cells.push(read);
      }
    }
    if (caption) body.caption = caption;
    if (cells) body.cells = cells;
    return body;
  };

  const block = (i: number): Body => {
    const c = src[i];
    if (c === '{') {
      const wrapped = sizedVerbatimAt(src, i);
      if (wrapped) {
        const close = '\\end{' + wrapped.name + '}';
        const end = find(close, wrapped.end);
        if (end >= 0) {
          let brace = end + close.length;
          while (isW(src[brace])) brace++;
          if (src[brace] === '}') return raw(i, brace + 1, wrapped.name);
        }
      }
    }
    if (c === '%') {
      // Whole-line comments standing on their own are a block; inside a paragraph they are inline.
      let j = eol(i);
      for (;;) {
        let k = j + 1;
        while (isS(src[k])) k++;
        if (src[k] !== '%') break;
        j = eol(k);
      }
      let k = j + 1;
      while (isS(src[k])) k++;
      if (k >= n || src[k] === '\n' || blockStartAt(k)) return raw(i, j, 'comment');
    }
    if (c === '$' && src[i + 1] === '$') {
      const k = find('$$', i + 2);
      if (k < 0 || k >= limit(i, 'para')) throw new Unbalanced('para', 'unclosed $$');
      return { kind: 'math', text: src.slice(i, k + 2) };
    }
    if (c === '\\') {
      const j = word(i);
      const name = src.slice(i + 1, j);
      if (name === '[') {
        const k = find('\\]', j);
        if (k < 0 || k >= limit(i, 'para')) throw new Unbalanced('para', 'unclosed \\[');
        return { kind: 'math', text: src.slice(i, k + 2) };
      }
      if (name in HEAD) {
        let k = j;
        if (src[k] === '*') k++;
        if (src[k] === '[') {
          const b = bracket(k);
          if (b > 0) k = b;
        }
        if (src[k] !== '{') return raw(i, unit(i), name);
        const pieces: Piece[] = [{ k: 'pre', s: 0, e: k + 1 - i, marks: [] }];
        let close: number;
        try {
          close = inline(k + 1, i, 1, [], pieces, false);
        } catch (err) {
          if (err === ABORT) throw new Unbalanced('hard', `unclosed \\${name}{`);
          throw err;
        }
        pieces.push({ k: 'post', s: close - i, e: close + 1 - i, marks: [] });
        return { kind: 'heading', level: HEAD[name], text: src.slice(i, close + 1), pieces };
      }
      if (name === 'twocolumn') {
        let k = j;
        while (isW(src[k])) k++;
        // The optional body spans both columns and may contain whole paragraphs.
        const close = src[k] === '[' ? bracket(k, true) : -1;
        if (close >= 0) return front(i, raw(i, close, name));
      }
      const begin = envAt(i, 'begin');
      if (begin) {
        const { name: env, end } = begin;
        if (transparent.has(env) || env === 'document') {
          // Its arguments belong to the \begin line: \begin{theorem}[Name], \begin{multicols}{2}.
          let k = end;
          for (;;) {
            const e = src[k] === '[' ? bracket(k) : src[k] === '{' ? group(k) : -1;
            if (e < 0) break;
            k = e;
          }
          return raw(i, k, env);
        }
        if (VERBATIM.has(env)) {
          const k = find(`\\end{${env}}`, end);
          if (k < 0) throw new Unbalanced('hard', `\\begin{${env}} without \\end`);
          return raw(i, k + env.length + 6, env);
        }
        const close = findEnd(end, env);
        if (close < 0) throw new Unbalanced('hard', `\\begin{${env}} without \\end`);
        if (MATH_ENV.has(env)) return { kind: 'math', text: src.slice(i, close) };
        if (LISTS.has(env)) {
          const l = list(i, end, close, env);
          if (l) return l;
        }
        if (FLOATS.has(env)) return float(i, close, env);
        return raw(i, close, env);
      }
      const end = envAt(i, 'end');
      if (end) {
        if (end.name === 'document') return raw(i, n, 'end document');
        if (transparent.has(end.name)) return raw(i, end.end, 'end');
        throw new Unbalanced('para', `\\end{${end.name}} without \\begin`);
      }
      const inlineCmd =
        STYLE.has(name) ||
        REF.has(name) ||
        CITE.has(name) ||
        name in TEXT_ESC ||
        (name === 'symbol' && src.startsWith('{34}', j));
      if (isL(name[0]) && !inlineCmd && !CODE_INLINE.has(name)) {
        // A command alone on its line (\maketitle, \input{x}, \label{y}) is its own block.
        const e = unit(i);
        let k = e;
        while (isS(src[k])) k++;
        const alone = (j: number) => {
          const body = raw(i, j, name);
          return FRONT.has(name) ? front(i, body) : body;
        };
        if (k >= n || src[k] === '\n') return alone(e);
        if (src[k] === '%') {
          const le = lineEnd(k);
          return alone(src[le - 1] === '\n' ? le - 1 : le);
        }
      }
    }
    const pieces: Piece[] = [];
    const end = inline(i, i, 0, [], pieces, false);
    return { kind: 'para', text: src.slice(i, end), pieces };
  };

  if (preamble) front(0, blocks[0].body as RawBody);
  let i = from;
  while (i < n) {
    if (done(i)) return;
    let body: Body;
    if (isW(src[i])) body = { kind: 'ws', text: src.slice(i, wsEnd(i)) };
    else {
      try {
        body = block(i);
      } catch (err) {
        if (!(err instanceof Unbalanced)) throw err;
        // Freeze from here to the nearest boundary the damage cannot cross.
        let end = limit(i, err.scope);
        while (end > i + 1 && isW(src[end - 1])) end--;
        body = { kind: 'error', text: src.slice(i, end), message: err.message };
      }
    }
    blocks.push({ start: i, body });
    i += body.text.length;
  }
}

/** Every text block inside a block: one for a paragraph or heading, one per list item. */
export function textblocks(body: Body): Piece[][] {
  if (body.kind === 'para' || body.kind === 'heading') return [body.pieces];
  if (body.kind === 'list') return body.items.map((it) => it.pieces);
  return [];
}
