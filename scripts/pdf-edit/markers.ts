// Marker truth build for the "edit in the PDF" spike.
//
// markSource() finds the pieces a click on the PDF may resolve to (inline math, display math,
// \cite, \ref, captions, prose sentences) with the same parser the editor uses, and
// wraps each one in position markers: \pwmark{<id>}{s} before it and \pwmark{<id>}{e} after it.
// Compiled with MARKER_PREAMBLE, every marker writes a line to the .aux at shipout:
//
//   \pwpos{<id>}{<s|e>}{<absolute page>}{<\thepage>}{<x sp>}{<y sp>}
//
// with x and y measured by \pdfsavepos from the lower-left corner of the page. readMarks() pairs
// those lines back into one box per piece, in PDF points.
//
// Where each marker goes:
// - Inline math, \cite, \ref: around the atom, in the paragraph (horizontal mode). The start of a
//   \cite goes before the space or tie in front of it (`hour\pwmark{3}{s}~\cite{k}`), together
//   with any other start marker at the same place: cite.sty, biblatex and others read
//   \lastskip/\lastpenalty to replace that space, and a whatsit after the space hides it from
//   them (spike 1: `hour~\cite{knuth1984}` in ieee-multifile was respaced by 2.9 pt). Moved across
//   comment lines (`text.\n% note\n\cite{k}` gets it after `text.`), never across a blank line
//   or the space after a control word (TeX skips that one, and a marker in front of it would turn
//   it into a real space).
// - Sentences: from the first printed piece to the terminating punctuation (and any closing
//   braces of a style group right after it). Never inside math, \footnote, \url or a comment.
// - Headings: not marked. In spike 1 a heading's start marker in front of `\section` at the top of
//   an \input file landed at the end of the previous file's last paragraph, after its final
//   space; \section's \par could no longer remove that space, and the paragraph got an extra,
//   empty last line (ams-multifile: everything below `\section{Main result}` 12 pt lower). Its two
//   markers never gave a box either (both at the heading's left edge), and headings are not
//   edited in the PDF, so they are left out rather than patched.
// - Captions: inside the braces of \caption{...}, the start after leading and the end before
//   trailing white space (a line break after `\caption{` is skipped by \caption; a marker in front
//   of it made it a real space and respaced the line: spike 2, iclr-main 40 of 107 pages moved);
//   inline math, \cite and \ref inside the caption are marked too. Sentences inside a caption are
//   not: the caption is the prose unit there.
// - No marker right after a defining command (`\def`, `\newcommand`, `\let`, ...): it would be
//   the name being defined.
// - Display math: inside the display (after `\[`, `$$` or `\begin{env}` and its argument; before
//   the closing delimiter and before a trailing `\\`), so the two points are the formula's
//   left and right ends rather than the surrounding vertical space.
// - Nothing in the preamble, nor in a file read before \begin{document} (markProject() finds them
//   with preambleFiles() and leaves them as they are), in verbatim/lstlisting/minted/comment environments, in \verb, in
//   tabular cells or in any raw block the parser does not read as prose.
//
// How the TeX side avoids changing the layout, and what is left over (residual risk):
// - A marker is \pdfsavepos plus a non-immediate \write: two zero-width whatsits. No \leavevmode,
//   no box, no glue, no penalty in horizontal mode. A whatsit is not a legal breakpoint and does
//   not change the space factor, so line breaking is unchanged, with two exceptions: a whatsit
//   between two characters stops a kern or ligature between them (markers sit next to spaces,
//   `$`, braces and punctuation, so this is rare: e.g. a letter directly followed by \cite), and
//   a glue right after a whatsit is a legal breakpoint where glue after glue would not be.
// - A start marker met in vertical mode (a sentence, math or a \cite that opens a paragraph) is
//   not placed there, as that would record the previous baseline. It is queued and placed when
//   the next paragraph starts (LaTeX 2021-06 and later), after everything \everypar puts there:
//   the indent box, an \item's label, a theorem head, a run-in heading. The para/begin hook runs
//   before those, so it does not place the marker itself: it appends a placing macro to
//   \everypar for this one paragraph, and that macro puts \everypar back unless the old
//   \everypar changed it. Placing the marker before the indent box would also be layout-neutral
//   (\item's \everypar still finds the indent box with \lastbox), but then math at the start of
//   a theorem would get a box that covers "Lemma 2.1." too. Without the hook the marker is placed
//   at once in vertical mode.
// - microtype makes the first character after an \item (and in footnotes, equation numbers)
//   protrude past the label by looking ahead at the next tokens; a marker token there stopped it
//   (spike 1: real-acm's item lines moved 0.31 pt; reproduced on a synthetic acmart list,
//   `\item A third...`, 0.314 pt). The preamble registers \pwmark with microtype as a command
//   with two arguments, which its look-ahead steps over; the marker is then placed in horizontal
//   mode, after microtype's margin kern. Other packages that look ahead for a character after
//   a position where a marker can go are not handled.
// - pdfTeX's character protrusion itself skips whatsits at both line ends, so a marker at a line
//   break or at the start of a paragraph does not change protrusion.
// - Captions are moving arguments: \pwmark is \protected, and \@starttoc is patched so markers
//   read back from the .lof/.lot do nothing. A \nameref to a figure would still run them: the
//   reader keeps the first s and e of each id and counts the rest in `dupes`.
// - \MakeUppercase in a caption style turns {s} into {S}; the reader accepts either case.
// - Engines: pdfTeX and XeTeX (>= 0.99992) have \pdfsavepos/\pdflastxpos/\pdflastypos; LuaTeX's
//   \savepos/\lastxpos/\lastypos are used when those are missing. XeTeX measures y from the
//   bottom of \pdfpageheight, which is the paper height unless a package sets it otherwise.
// - The absolute page is \ReadonlyShipoutCounter (LaTeX 2020-10 and later), else \c@page.
import { posix } from 'node:path';
import { floatParts, parse, type Piece } from '../../packages/latex/src/index.ts';
import { sentencesOf } from '../../packages/latex/src/sentences.ts';

export type PieceKind = 'math' | 'display' | 'cite' | 'ref' | 'heading' | 'caption' | 'sentence';
export type MarkedPiece = { id: number; kind: PieceKind; from: number; to: number };
export type Point = { page: number; x: number; y: number };
export type MarkBox = {
  id: number;
  kind: PieceKind;
  /** Absolute (1-based) page of the start point. */
  page: number;
  /** PDF points, origin at the lower-left corner of the page. For a one-line piece y0 = y1 is
   * the baseline: the two markers give the left and right ends, not the height. */
  box: { x0: number; y0: number; x1: number; y1: number };
  /** The piece starts and ends on different lines or pages: box only spans its two end points. */
  multiline: boolean;
  start: Point;
  end: Point;
  /** \thepage at the start point, as printed. */
  thepage: string;
  /** How many extra s/e lines were found for this id (e.g. a caption read back by \nameref). */
  dupes: number;
};

/** Inserted right after the \documentclass line. Works on pdfLaTeX, XeLaTeX and LuaLaTeX. */
export const MARKER_PREAMBLE = String.raw`\makeatletter
\ifdefined\pdfsavepos
  \let\pw@savepos\pdfsavepos \let\pw@lastx\pdflastxpos \let\pw@lasty\pdflastypos
\else\ifdefined\savepos
  \let\pw@savepos\savepos \let\pw@lastx\lastxpos \let\pw@lasty\lastypos
\else
  \PackageWarningNoLine{pwmark}{No \string\pdfsavepos: markers record nothing}%
  \def\pw@savepos{}\def\pw@lastx{\m@ne}\def\pw@lasty{\m@ne}
\fi\fi
\ifdefined\ReadonlyShipoutCounter
  \def\pw@abs{\the\ReadonlyShipoutCounter}
\else
  \def\pw@abs{\the\c@page}
\fi
\def\pwpos#1#2#3#4#5#6{}
\newskip\pw@skip
\gdef\pw@pending{}
% One position: a \pdfsavepos whatsit, then a \write whatsit that reads it back at shipout.
\def\pw@put#1#2{\pw@savepos
  \protected@write\@auxout{}{\string\pwpos{#1}{#2}{\noexpand\pw@abs}{\thepage}%
    {\noexpand\the\noexpand\pw@lastx}{\noexpand\the\noexpand\pw@lasty}}}
% In vertical mode: keep \lastskip where it was, so \addvspace still sees it.
\def\pw@vput#1#2{\pw@skip\lastskip
  \ifdim\pw@skip=\z@ \pw@put{#1}{#2}\else
    \vskip-\pw@skip \pw@put{#1}{#2}\vskip\pw@skip \fi}
\def\pw@flush{\ifx\pw@pending\@empty\else
  \let\pw@do\pw@pending \global\let\pw@pending\@empty \pw@do\fi}
% At the start of a paragraph with markers waiting: place them after the rest of \everypar.
\newtoks\pw@ep
\def\pw@hook{\ifx\pw@pending\@empty\else
  \pw@ep\everypar \everypar\expandafter{\the\everypar\pw@late}\fi}
\def\pw@late{\edef\pw@a{\the\everypar}\edef\pw@b{\the\pw@ep\noexpand\pw@late}%
  \ifx\pw@a\pw@b \everypar\pw@ep \fi \pw@flush}
\def\pw@s{s}\def\pw@S{S}
\let\pw@one\pw@put
% A start in vertical mode waits for the next paragraph (para/begin hook).
\def\pw@start#1#2{\ifdefined\pw@hooked
  \g@addto@macro\pw@pending{\pw@one{#1}{#2}}\else \pw@vput{#1}{#2}\fi}
% An end in vertical mode is placed now, after any start still waiting.
\def\pw@end#1#2{\begingroup\let\pw@one\pw@vput \pw@flush\endgroup \pw@vput{#1}{#2}}
\protected\def\pw@mark#1#2{%
  \ifvmode
    \def\pw@arg{#2}%
    \ifx\pw@arg\pw@s \pw@start{#1}{#2}\else
    \ifx\pw@arg\pw@S \pw@start{#1}{#2}\else
    \pw@end{#1}{#2}\fi\fi
  \else
    \pw@put{#1}{#2}%
  \fi}
% Before the document starts there is no .aux to write to: a marker that still reaches the preamble
% (a file read there that the caller marked anyway) does nothing instead of stopping the build.
\let\pwmark\@gobbletwo
\AtBeginDocument{\let\pwmark\pw@mark}
\@ifl@t@r\fmtversion{2021/06/01}{\AddToHook{para/begin}{\pw@hook}\let\pw@hooked\relax}{}
% microtype looks ahead past an \item for the first character, to make it protrude: let it read
% a marker there as a command with two arguments, as it does \fontsize.
\AtBeginDocument{\ifdefined\MT@prot@check@cmds \g@addto@macro\MT@prot@check@cmds{{T\pwmark}}\fi}
\AtBeginDocument{%
  \let\pw@starttoc\@starttoc
  \def\@starttoc#1{\begingroup\let\pwmark\@gobbletwo\pw@starttoc{#1}\endgroup}}
\makeatother
`;

// ---------------------------------------------------------------------------------------------
// Finding the pieces

type Found = MarkedPiece & { s: number; e: number };

/** Blank out comments, keeping offsets, so a search from the end never lands inside one. */
function live(text: string): string {
  return text.replace(/(?<!\\)(?:\\\\)*%[^\n]*/g, (m) => {
    const k = m.indexOf('%');
    return m.slice(0, k) + ' '.repeat(m.length - k);
  });
}

/** Where to put the two markers of a display: just inside its delimiters. Null if unknown. */
function displayInside(text: string): { s: number; e: number } | null {
  const lv = live(text);
  let s: number;
  let close: number;
  if (lv.startsWith('\\[')) {
    s = 2;
    close = lv.lastIndexOf('\\]');
  } else if (lv.startsWith('$$')) {
    s = 2;
    close = lv.lastIndexOf('$$');
  } else {
    const m = /^\\begin\{([a-zA-Z]+\*?)\}/.exec(lv);
    if (!m) return null;
    s = m[0].length;
    if (/^alignat\*?$|^xalignat|^xxalignat/.test(m[1])) {
      const arg = /^\s*\{[^{}]*\}/.exec(lv.slice(s));
      if (arg) s += arg[0].length;
    }
    close = lv.lastIndexOf(`\\end{${m[1]}}`);
  }
  if (close < s) return null;
  // Back up over white space and a trailing row break (`\\` or `\\[2pt]`): a marker after it
  // would make an empty row.
  let e = close;
  for (;;) {
    while (e > s && /\s/.test(lv[e - 1])) e--;
    const tail = /\\\\\*?(?:\s*\[[^\]]*\])?$/.exec(lv.slice(s, e));
    if (!tail) break;
    e -= tail[0].length;
  }
  // `\label` right after the opening delimiter is fine where it is; the start goes after
  // leading white space only, so it is next to the formula.
  while (s < e && /\s/.test(lv[s])) s++;
  return e > s ? { s, e } : null;
}

function inlineAtoms(pieces: Piece[], base: number, out: Found[]) {
  for (const p of pieces) {
    if (p.k !== 'atom') continue;
    if (p.type === 'math' || p.type === 'cite' || p.type === 'ref') {
      const from = base + p.s;
      const to = base + p.e;
      out.push({ id: -1, kind: p.type, from, to, s: from, e: to });
    }
  }
}

function prosePieces(pieces: Piece[], text: string, base: number, out: Found[]) {
  inlineAtoms(pieces, base, out);
  for (const r of sentencesOf(pieces, text, base))
    out.push({ id: -1, kind: 'sentence', from: r.from, to: r.to, s: r.from, e: r.to });
}

/** Control words whose next token is the name being defined: a marker there would be defined. */
const DEFINERS =
  /\\(?:[egx]?def|let|futurelet|(?:re)?newcommand\*?|providecommand\*?|DeclareRobustCommand\*?|DeclareMathOperator\*?|(?:new|renew)environment\*?|[a-z]*chardef|(?:count|dimen|skip|muskip|toks)def|newcount|newdimen|newskip|newtoks|newif|newlength|newbox|newsavebox|NewDocumentCommand|RenewDocumentCommand|ProvideDocumentCommand|DeclareDocumentCommand|csname)\s*$/;

/** True if a marker inserted at `at` would follow a defining command (`\def` + marker + `\x`). */
function afterDefiner(lv: string, at: number): boolean {
  return DEFINERS.test(lv.slice(Math.max(0, at - 40), at));
}

/**
 * Where the two markers of an argument `{from..to}` go: the start after leading white space
 * (spaces, line ends, comment lines) and the end before trailing white space. The code that reads
 * the argument (\caption's \ignorespaces, an \unskip at its end) skips that white space; a marker
 * in front of it makes it a real space (spike 2: iclr-main's `\caption{\pwmark{..}{s}\n\textbf..`
 * respaced the first caption line by up to 2.4 pt). The end stays put if the white space follows a
 * control word or an escaped space (TeX skips the first, the second is printed). Null if the
 * argument is white space only.
 */
function trimInside(text: string, from: number, to: number): { s: number; e: number } | null {
  const lv = live(text);
  let s = from;
  while (s < to && /\s/.test(lv[s])) s++;
  let e = to;
  while (e > s && /\s/.test(lv[e - 1])) e--;
  if (e < to) {
    const head = text.slice(Math.max(0, e - 80), e);
    if (/\\[a-zA-Z@]+$/.test(head) || /(?<!\\)(?:\\\\)*\\$/.test(head)) e = to;
  }
  return e > s ? { s, e } : null;
}

function find(text: string): Found[] {
  const out: Found[] = [];
  for (const block of parse(text).blocks) {
    const b = block.body;
    const at = block.start;
    if (b.kind === 'para') prosePieces(b.pieces, b.text, at, out);
    else if (b.kind === 'list') for (const it of b.items) prosePieces(it.pieces, b.text, at, out);
    else if (b.kind === 'math') {
      const inside = displayInside(b.text);
      if (inside)
        out.push({
          id: -1,
          kind: 'display',
          from: at,
          to: at + b.text.length,
          s: at + inside.s,
          e: at + inside.e,
        });
    } else if (b.kind === 'raw' && b.label !== 'preamble') {
      const f = floatParts(b.text);
      const cap = f?.caption;
      if (!cap || cap.end <= cap.at) continue;
      const from = at + cap.at;
      const to = at + cap.end;
      const inner = trimInside(text, from, to);
      if (inner) out.push({ id: -1, kind: 'caption', from, to, ...inner });
      // Inline math, \cite and \ref inside the caption.
      for (const cb of parse(cap.text).blocks)
        if (cb.body.kind === 'para') inlineAtoms(cb.body.pieces, from + cb.start, out);
    }
  }
  return out;
}

/** End of the \documentclass line (offset after its newline), or -1 if there is none. */
function afterDocumentclass(text: string): number {
  const lv = live(text);
  const m = /\\documentclass(?![a-zA-Z])/.exec(lv);
  if (!m) return -1;
  let i = m.index + m[0].length;
  const skip = (open: string, close: string) => {
    let j = i;
    while (/\s/.test(lv[j] ?? '')) j++;
    if (lv[j] !== open) return;
    i = j;
    let depth = 0;
    for (; i < lv.length; i++) {
      if (lv[i] === open) depth++;
      else if (lv[i] === close && --depth === 0) {
        i++;
        return;
      }
    }
  };
  skip('[', ']');
  skip('{', '}');
  skip('[', ']'); // \documentclass{x}[date]
  const nl = text.indexOf('\n', i);
  return nl < 0 ? text.length : nl + 1;
}

/**
 * Where a start marker in front of `at` goes so that it is not between `at` and the space or tie
 * before it: the start of that run of spaces, tabs, `~`, comment lines and at most one line end.
 * `at` itself when there is no such run, or when moving would cross a blank line or the (skipped)
 * space after a control word, or would split an escape such as `\ `.
 */
function beforeSpace(text: string, lv: string, at: number): number {
  let i = at;
  let lineEnds = 0;
  while (i > 0 && /[ \t\n~]/.test(lv[i - 1])) {
    if (lv[i - 1] === '\n') {
      // A comment eats its line end; any other line end is a space, and two make a paragraph.
      const ls = text.lastIndexOf('\n', i - 2) + 1;
      const comment = lv.slice(ls, i - 1) !== text.slice(ls, i - 1);
      if (!comment && ++lineEnds > 1) return at;
    }
    i--;
  }
  if (i === at || i === 0) return at;
  const head = text.slice(Math.max(0, i - 80), i);
  if (text[i - 1] === '\\' || /\\[a-zA-Z@]+$/.test(head)) return at;
  // Nor after the end of a display or an environment: LaTeX ignores the space after `\]`, `$$`,
  // `\end{equation}` and others (\ignorespaces, \@ignoretrue); a marker in front of that space
  // makes it a real one (spike 2: amortized-evidence `\]\n\citet` started 4.66 pt to the right).
  if (/(?:\\\]|\$\$|\\end\s*\{[^{}]*\})$/.test(head)) return at;
  return i;
}

export function markSource(text: string): { marked: string; pieces: MarkedPiece[] } {
  const lv = live(text);
  // A marker right after `\def`, `\newcommand` and the like would be the name being defined
  // (`\def\pwmark{0}{s}\1{...}` redefines \pwmark): leave such a piece out.
  const found = find(text).filter((p) => !afterDefiner(lv, p.s) && !afterDefiner(lv, p.e));
  // Outer pieces first: by start, then the longer one.
  found.sort((a, b) => a.from - b.from || b.to - a.to || order(a.kind) - order(b.kind));
  found.forEach((p, i) => (p.id = i));
  // Every start marker in front of a \cite goes before the space or tie in front of the \cite.
  for (const c of found) {
    if (c.kind !== 'cite') continue;
    let to = beforeSpace(text, lv, c.from);
    // Not back into the leading white space of a caption: \caption skips it (see trimInside).
    for (const p of found)
      if (p.kind === 'caption' && p.from <= to && to < p.s && p.s <= c.from) to = c.from;
    if (to !== c.from) for (const p of found) if (p.s === c.from) p.s = to;
  }

  type Ins = { at: number; rank: number; tie: number; text: string };
  const ins: Ins[] = [];
  const pre = afterDocumentclass(text);
  if (pre >= 0) ins.push({ at: pre, rank: 0, tie: 0, text: MARKER_PREAMBLE });
  for (const p of found) {
    // At one offset: ends before starts; inner ends first; outer starts first.
    ins.push({ at: p.e, rank: 1, tie: -p.id, text: `\\pwmark{${p.id}}{e}` });
    ins.push({ at: p.s, rank: 2, tie: p.id, text: `\\pwmark{${p.id}}{s}` });
  }
  ins.sort((a, b) => a.at - b.at || a.rank - b.rank || a.tie - b.tie);
  let marked = '';
  let k = 0;
  for (const x of ins) {
    marked += text.slice(k, x.at) + x.text;
    k = x.at;
  }
  marked += text.slice(k);
  return { marked, pieces: found.map(({ id, kind, from, to }) => ({ id, kind, from, to })) };
}

// ---------------------------------------------------------------------------------------------
// A whole project

/** One file name as TeX would look it up: `x`, then `x.tex` (or `x.<ext>`), from the root's folder. */
function lookupFile(files: Record<string, string>, dir: string, name: string, ext: string) {
  const n = name.trim().replace(/^"(.*)"$/, '$1');
  if (!n) return null;
  for (const base of dir ? [posix.join(dir, n), n] : [n])
    for (const f of [base, `${base}${ext}`]) {
      const k = posix.normalize(f).replace(/^\.\//, '');
      if (k in files) return k;
    }
  return null;
}

/** Files a text reads: \input, \include, \import, \InputIfFileExists, and local packages/classes. */
function readsOf(files: Record<string, string>, dir: string, text: string): string[] {
  const out: string[] = [];
  const add = (name: string, ext: string) => {
    const f = lookupFile(files, dir, name, ext);
    if (f) out.push(f);
  };
  const lv = live(text);
  for (const m of lv.matchAll(
    /\\(input|include|InputIfFileExists|usepackage|RequirePackage|documentclass|LoadClass|(?:sub)?import)(?![a-zA-Z@])\s*(?:\[[^\]]*\]\s*)?(?:\{([^{}]*)\}(?:\s*\{([^{}]*)\})?|([^\s{}\\%]+))/g,
  )) {
    const [, cmd, arg, arg2, bare] = m;
    if (cmd === 'usepackage' || cmd === 'RequirePackage') {
      for (const n of (arg ?? '').split(',')) add(n, '.sty');
    } else if (cmd === 'documentclass' || cmd === 'LoadClass') add(arg ?? '', '.cls');
    else if (cmd === 'import' || cmd === 'subimport') {
      if (arg !== undefined && arg2 !== undefined) add(posix.join(arg.trim(), arg2), '.tex');
    } else add(arg ?? bare ?? '', '.tex');
  }
  return out;
}

/**
 * The files of a project that TeX reads before the root's \begin{document}: what the root's
 * preamble \input's, \include's, \import's or loads as a local package or class, and everything
 * those read in turn. markProject() leaves them unmarked: a marker in a macro file is either part
 * of a definition (`\def\1{...}`) or runs before the .aux is open, and in spike 2 one such file
 * stopped a paper's marked build. Paths are keys of `files`, relative to the project; TeX looks
 * names up from the root's folder (latexmk -cd), then from the project folder.
 */
export function preambleFiles(files: Record<string, string>, root: string): string[] {
  const text = files[root];
  if (text === undefined) return [];
  const begin = live(text).search(/\\begin\s*\{document\}/);
  if (begin < 0) return [];
  const dir = posix.dirname(root) === '.' ? '' : posix.dirname(root);
  const seen = new Set<string>();
  const queue = readsOf(files, dir, text.slice(0, begin));
  while (queue.length) {
    const f = queue.shift()!;
    if (f === root || seen.has(f)) continue;
    seen.add(f);
    queue.push(...readsOf(files, dir, files[f]));
  }
  return [...seen].sort();
}

export type ProjectPiece = MarkedPiece & { file: string };

/**
 * Mark every .tex file of a project, with one id space over all files and MARKER_PREAMBLE in the
 * root only. Files read before the root's \begin{document} (preambleFiles) are left as they are
 * and listed in `unmarked`. `files` maps project-relative paths to source text; only .tex files
 * are changed.
 */
export function markProject(
  files: Record<string, string>,
  root: string,
): { files: Record<string, string>; pieces: ProjectPiece[]; unmarked: string[] } {
  const unmarked = preambleFiles(files, root);
  const skip = new Set(unmarked);
  const out: Record<string, string> = {};
  const pieces: ProjectPiece[] = [];
  let next = 0;
  for (const [name, text] of Object.entries(files)) {
    if (!name.endsWith('.tex') || skip.has(name)) {
      out[name] = text;
      continue;
    }
    const m = markSource(text);
    const ids = new Map(m.pieces.map((q) => [q.id, next++]));
    pieces.push(...m.pieces.map((q) => ({ ...q, id: ids.get(q.id)!, file: name })));
    let marked = m.marked.replace(
      /\\pwmark\{(\d+)\}/g,
      (_, n) => `\\pwmark{${ids.get(Number(n))}}`,
    );
    if (name !== root) marked = marked.replace(MARKER_PREAMBLE, '');
    out[name] = marked;
  }
  return { files: out, pieces, unmarked };
}

const ORDER: PieceKind[] = ['heading', 'display', 'caption', 'sentence', 'math', 'cite', 'ref'];
const order = (k: PieceKind) => ORDER.indexOf(k);

// ---------------------------------------------------------------------------------------------
// Reading positions back

/** sp to PDF points (big points). */
export const spToBp = (sp: number) => ((sp / 65536) * 72) / 72.27;

const POS = /\\pwpos\{(\d+)\}\{([sSeE])\}\{(-?\d+)\}\{(.*?)\}\{(-?\d+)\}\{(-?\d+)\}/g;

/**
 * The marked build gave no positions although pieces were marked: it failed, it was not the
 * marked source that was built, or the engine records no positions. Thrown by readMarks() so a
 * caller can report it ("edit in the PDF is off for this paper: ...") instead of showing nothing.
 */
export class MarkedBuildError extends Error {
  readonly expected: number;
  constructor(message: string, expected: number) {
    super(message);
    this.name = 'MarkedBuildError';
    this.expected = expected;
  }
}

/**
 * Pair the \pwpos lines of a marked build's .aux (all .aux files joined) into one box per piece.
 * Throws MarkedBuildError if pieces were marked and the .aux holds no position at all (a missing
 * or empty .aux included); a piece with only some of its marks is left out, as before.
 */
export function readMarks(
  aux: string | null | undefined,
  pieces: ReadonlyArray<Pick<MarkedPiece, 'id' | 'kind'>>,
): MarkBox[] {
  if (pieces.length > 0 && !(aux ?? '').includes('\\pwpos{'))
    throw new MarkedBuildError(
      aux
        ? `marked build recorded no positions for ${pieces.length} marked pieces`
        : `marked build left no .aux for ${pieces.length} marked pieces`,
      pieces.length,
    );
  type Hit = Point & { thepage: string };
  const starts = new Map<number, Hit[]>();
  const ends = new Map<number, Hit[]>();
  for (const m of (aux ?? '').matchAll(POS)) {
    const id = Number(m[1]);
    const into = m[2].toLowerCase() === 's' ? starts : ends;
    const hit: Hit = {
      page: Number(m[3]),
      thepage: m[4],
      x: spToBp(Number(m[5])),
      y: spToBp(Number(m[6])),
    };
    const list = into.get(id);
    if (list) list.push(hit);
    else into.set(id, [hit]);
  }
  const out: MarkBox[] = [];
  for (const p of pieces) {
    const ss = starts.get(p.id);
    const es = ends.get(p.id);
    if (!ss || !es) continue;
    const s = ss[0];
    const e = es[0];
    const multiline = s.page !== e.page || Math.abs(s.y - e.y) > 0.5;
    out.push({
      id: p.id,
      kind: p.kind,
      page: s.page,
      box: {
        x0: Math.min(s.x, e.x),
        y0: Math.min(s.y, e.y),
        x1: Math.max(s.x, e.x),
        y1: Math.max(s.y, e.y),
      },
      multiline,
      start: { page: s.page, x: s.x, y: s.y },
      end: { page: e.page, x: e.x, y: e.y },
      thepage: s.thepage,
      dupes: ss.length - 1 + es.length - 1,
    });
  }
  return out;
}
