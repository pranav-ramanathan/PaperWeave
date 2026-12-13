// Pages: the inline commands the page sets itself, from their LaTeX alone (PRINTED-INLINE). The
// owner, 9 December: editing the page must feel like editing the PDF, and the PDF has no LaTeX in
// it. A command the build has not printed yet, or whose print the line map cannot read (a raised
// mark is off its line; an address with a full stop in it is matched in two places), was drawn as
// its LaTeX: `\textsuperscript{*}` as nineteen characters of typewriter where TeX set one small
// raised star. The line was then far wider than TeX's: pinned, it ran on past its column into the
// next one; broken by the page, the paragraph took a row more than TeX's and its last row was
// drawn over the paragraph below it (the owner's conference paper, sheet 3).
//
// These are set here as LaTeX sets them, without a build:
//
// - an address without whitespace, `\url{..}`, `\nolinkurl{..}`, `\path{..}`: its characters, in
//   the typewriter face (url.sty's default style, `\urlstyle{tt}`); `\href{..}{words}`: the words;
// - `\verb|..|` (`\verb*` shows its spaces as ␣) and `\mintinline{lang}{..}` in the typewriter
//   face; `\lstinline|..|` in the text's face, as listings' default style sets it;
// - `\textsuperscript{..}` raised and small, `\textsubscript{..}` lowered and small;
// - TeX's logos (`\LaTeX`, drawn as the kernel sets it: logo.ts);
// - a few text symbols that are commands of their own (`\dag`, `\S`, `\P`, ...);
// - nothing at all for a command that prints nothing where it stands (`\newpage`, `\appendix`,
//   `\onecolumn`), which takes no room;
// - the face commands (`\textsf{..}`, `\emph{..}`, ...) around any of these or plain words;
// - a paper's own macro, written with its arguments in braces, read through its body (its face is
//   told by macroface.ts, as for a built one).
//
// Each gives the characters TeX prints for it, and how they are set. Anything else gives null:
// the build's print stands in where there is one (printed.ts), and otherwise the LaTeX, as before.
//
// And `citationOf`: a paper's macro that stands for one citation command (`\yrcite{k}`, defined by
// a style as `\citeyearpar{#1}`) is that citation, drawn from the citation data as one is.
//
// Pure: no DOM.
import { CITES, logoOf } from '@paperweave/latex';
import { citeParts } from '../citeform';
import { type MacroFace, textFace } from '../macroface';

/** What the page sets for a command: its characters, and how they are set. */
export type Typeset = {
  text: string;
  /** The punctuation shaped by the roman font, for Find and the accessible name. */
  printedText?: string;
  /** Keep each literal ASCII space when drawing and measuring unstarred verbatim. */
  preserveSpaces?: boolean;
  /** The face set around all the inferred text. */
  face?: MacroFace;
  /** In the typewriter face. */
  mono?: boolean;
  /** Raised and small (`\textsuperscript`). */
  sup?: boolean;
  /** Lowered and small (`\textsubscript`). */
  sub?: boolean;
  /** One of TeX's logos, drawn as the kernel sets it (logo.ts). */
  logo?: boolean;
};

/** Text symbols written as a command of their own, and what each prints. */
const SYMBOLS: Record<string, string> = {
  dag: '†',
  ddag: '‡',
  textdagger: '†',
  textdaggerdbl: '‡',
  S: '§',
  textsection: '§',
  P: '¶',
  textparagraph: '¶',
  textbullet: '•',
  textasteriskcentered: '∗',
  textperiodcentered: '·',
  textbar: '|',
  textbackslash: '\\',
  textasciitilde: '~',
  textasciicircum: '^',
  textunderscore: '_',
  textbraceleft: '{',
  textbraceright: '}',
  textquotesingle: "'",
  textquotedbl: '"',
  textonehalf: '½',
  textmu: 'µ',
  textordfeminine: 'ª',
  textordmasculine: 'º',
  checkmark: '✓',
  textless: '<',
  textgreater: '>',
  ldots: '…',
  dots: '…',
  textellipsis: '…',
  textendash: '–',
  textemdash: '—',
  textquoteleft: '‘',
  textquoteright: '’',
  textquotedblleft: '“',
  textquotedblright: '”',
  textregistered: '®',
  texttrademark: '™',
  textcopyright: '©',
  copyright: '©',
  textdegree: '°',
  pounds: '£',
  textsterling: '£',
  ss: 'ß',
  ae: 'æ',
  AE: 'Æ',
  oe: 'œ',
  OE: 'Œ',
  aa: 'å',
  AA: 'Å',
  o: 'ø',
  O: 'Ø',
  l: 'ł',
  L: 'Ł',
};

/**
 * Commands that print nothing where they stand: they start a page or a column, turn the columns,
 * or set how the paragraphs after them are set (a conference kit's appendix: `\newpage
 * \appendix \onecolumn` as a paragraph of their own). The layout reads what they do (sheets.ts
 * `columnSwitch`).
 */
const NOTHING = new Set([
  ...['newpage', 'clearpage', 'cleardoublepage', 'pagebreak', 'nopagebreak', 'appendix'],
  ...['onecolumn', 'twocolumn', 'centering', 'raggedright', 'raggedleft', 'par', 'vfill'],
  ...['smallskip', 'medskip', 'bigskip', 'null', 'relax', 'FloatBarrier', 'balance', 'sloppy'],
  ...['fussy', 'frenchspacing', 'nonfrenchspacing'],
]);

/** How deep a paper's macros are read through one another. */
const DEPTH = 8;

/** The end of the brace group that opens at `at` (just after its `}`), or -1. */
function groupEnd(tex: string, at: number): number {
  let depth = 0;
  for (let i = at; i < tex.length; i++) {
    const c = tex[i];
    if (c === '\\') i++;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i + 1;
  }
  return -1;
}

/** The brace groups that follow a command's name, up to `n` of them, and what is left after. */
function groupsOf(after: string, n: number): { args: string[]; rest: string } | null {
  const args: string[] = [];
  let rest = after;
  for (let i = 0; i < n; i++) {
    rest = rest.trimStart();
    const end = rest.startsWith('{') ? groupEnd(rest, 0) : -1;
    if (end < 0) return null;
    args.push(rest.slice(1, end - 1));
    rest = rest.slice(end);
  }
  return { args, rest };
}

/** A paper's macro written alone with its arguments in braces: its body with them put in. */
function expand(src: string, macros: Readonly<Record<string, string>>): string | null {
  const m = /^\\([a-zA-Z]+)\s*/.exec(src);
  if (!m) return null;
  const body = macros[`\\${m[1]}`];
  if (body === undefined) return null;
  const params = Math.max(0, ...[...body.matchAll(/#(\d)/g)].map((p) => Number(p[1])));
  const got = groupsOf(src.slice(m[0].length), params);
  if (!got || got.rest.replace(/^\{\}/, '').trim()) return null;
  return body.replace(/#(\d)/g, (_, k: string) => got.args[Number(k) - 1] ?? '').trim();
}

/**
 * Plain words as TeX prints them: groups are only grouping, a tie is a space; null for anything
 * else that is special (a command, maths, an alignment mark).
 */
function words(tex: string, roman: boolean, trim = false): Typeset | null {
  if (/[\\$&#^_%]/.test(tex)) return null;
  const plain = (s: string) => {
    const text = s.replace(/[{}]/g, '').replace(/~/g, ' ').replace(/\s+/g, ' ');
    return trim ? text.trim() : text;
  };
  const text = plain(tex);
  // Read the dashes inside their TeX groups before dropping the grouping braces.
  const printed =
    roman && /--/.test(tex)
      ? plain(tex.replace(/---|--/g, (d) => (d === '---' ? '—' : '–')))
      : text;
  return printed === text ? { text } : { text, printedText: printed };
}

/** The characters of a command's argument: plain words, or one command the page sets. */
function inner(
  tex: string,
  macros: Readonly<Record<string, string>>,
  depth: number,
  roman: boolean,
  opaqueMacros?: ReadonlySet<string>,
) {
  return words(tex, roman) ?? set(tex.trim(), macros, depth + 1, roman, opaqueMacros);
}

/** An argument written between two equal characters (`\verb|x|`), or null. */
function delimited(rest: string): string | null {
  const d = rest[0];
  if (!d || /[\sa-zA-Z*{]/.test(d)) return null;
  const end = rest.indexOf(d, 1);
  return end === rest.length - 1 ? rest.slice(1, -1) : null;
}

function set(
  src: string,
  macros: Readonly<Record<string, string>>,
  depth: number,
  roman: boolean,
  opaqueMacros?: ReadonlySet<string>,
): Typeset | null {
  if (depth > DEPTH) return null;
  const m = /^\\([a-zA-Z]+)(\*?)/.exec(src);
  if (!m) return null;
  const [, name, star] = m;
  const command = `\\${name}`;
  if (opaqueMacros?.has(command)) return null;
  if (Object.hasOwn(macros, command)) {
    const expanded = expand(src, macros);
    if (expanded === null) return null;
    // A terminal \xspace decides spacing outside the atom, whose text has no trailing space.
    const body =
      Object.hasOwn(macros, '\\xspace') || opaqueMacros?.has('\\xspace')
        ? expanded
        : expanded.replace(/(?<!\\)\\xspace$/, '').trimEnd();
    const plain = words(body, roman, true);
    if (plain !== null) return plain.text ? plain : null;
    return set(body, macros, depth + 1, roman, opaqueMacros);
  }
  const logo = logoOf(src);
  if (logo) return { text: logo.replace(/2e$/, '2ε'), logo: true };
  const rest = src.slice(m[0].length);
  if (name === 'verb') {
    const body = delimited(rest);
    if (body === null || /\n/.test(body)) return null;
    return star
      ? { text: body.replace(/ /g, '␣'), mono: true }
      : { text: body, mono: true, preserveSpaces: true };
  }
  if (star) return null;
  if (name === 'url' || name === 'nolinkurl' || name === 'path') {
    const got = groupsOf(rest, 1);
    // url.sty discards spaces by default. The `obeyspaces` option makes them visible.
    if (!got || got.rest || /[\\{}\s]/.test(got.args[0]!)) return null;
    return { text: got.args[0]!, mono: true };
  }
  if (name === 'href') {
    const got = groupsOf(rest, 2);
    if (!got || got.rest) return null;
    return inner(got.args[1]!, macros, depth, roman, opaqueMacros);
  }
  if (name === 'lstinline' || name === 'mintinline') {
    let r = rest;
    if (r.startsWith('[')) {
      const close = r.indexOf(']');
      if (close < 0) return null;
      r = r.slice(close + 1);
    }
    if (name === 'mintinline') {
      const lang = groupsOf(r, 1);
      if (!lang) return null;
      r = lang.rest;
    }
    const body = r.startsWith('{') ? (groupsOf(r, 1)?.args[0] ?? null) : delimited(r);
    if (body === null || /\n/.test(body)) return null;
    if (r.startsWith('{') && groupsOf(r, 1)?.rest) return null;
    return { text: body, mono: name === 'mintinline' };
  }
  if (name === 'textsuperscript' || name === 'textsubscript') {
    const got = groupsOf(rest, 1);
    if (!got || got.rest) return null;
    const got1 = inner(got.args[0]!, macros, depth, roman, opaqueMacros);
    if (!got1 || got1.sup || got1.sub || got1.logo) return null;
    return { ...got1, ...(name === 'textsuperscript' ? { sup: true } : { sub: true }) };
  }
  const face = textFace(name);
  if (face) {
    const got = groupsOf(rest, 1);
    if (!got || got.rest) return null;
    const inRoman =
      name === 'textrm' ||
      name === 'textnormal' ||
      (roman && name !== 'texttt' && name !== 'textsf');
    const got1 = inner(got.args[0]!, macros, depth, inRoman, opaqueMacros);
    return (
      got1 && {
        ...got1,
        ...(name === 'texttt' ? { mono: true } : {}),
        face: { ...face, ...got1.face },
      }
    );
  }
  if (NOTHING.has(name)) {
    // `\pagebreak[4]` takes how much it asks for; nothing else may follow.
    return rest.replace(/^(?:\[[0-4]\]|\{\})/, '').trim() ? null : { text: '' };
  }
  if (Object.hasOwn(SYMBOLS, name)) {
    if (rest.replace(/^\{\}/, '').trim()) return null;
    return { text: SYMBOLS[name] };
  }
  return null;
}

/**
 * What the page sets for an inline command written as `src`, from its LaTeX alone (`macros`: the
 * paper's definitions, by name with its backslash), or null where it does not set it.
 */
export function typeset(
  src: string,
  macros: Readonly<Record<string, string>> = {},
  roman = true,
  opaqueMacros?: ReadonlySet<string>,
): Typeset | null {
  return set(src.trim(), macros, 0, roman, opaqueMacros);
}

/**
 * The citation a paper's macro stands for (`\yrcite{k}` for `\citeyearpar{k}`, where the paper or
 * its style defines `\yrcite[1]{\citeyearpar{#1}}`), read through its body as written; null where
 * it is not one citation command.
 */
export function citationOf(
  src: string,
  macros: Readonly<Record<string, string>> = {},
  opaqueMacros?: ReadonlySet<string>,
): string | null {
  let at = src.trim();
  for (let depth = 0; depth < DEPTH; depth++) {
    const name = /^\\([a-zA-Z]+)/.exec(at)?.[1];
    if (!name) return null;
    if (opaqueMacros?.has('\\' + name)) return null;
    // A citation command itself, unless the paper has made it a macro of its own (`\cite` as
    // `\citep`, which is read on).
    if (CITES.has(name) && !Object.hasOwn(macros, `\\${name}`))
      return depth && citeParts(at) ? at : null;
    const next = expand(at, macros);
    if (next === null) return null;
    at = next;
  }
  return null;
}
