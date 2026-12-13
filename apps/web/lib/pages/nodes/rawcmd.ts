// Pages: any inline command that prints text, drawn as what TeX prints (G1; DESIGN 2.3;
// PRINTED-INLINE). A paper's own `\newcommand{\method}{...}` used as `\method{}`, `\lstinline|x|`,
// `\LaTeX`, `\url{..}`, `\textsuperscript{*}`: each is a `raw_inline` atom of the parse. Once a
// build has printed it (printed.ts proves where), the page draws those characters and the breaker
// measures exactly them (command.ts). Before that, or where the line map could not prove it, the
// page sets it itself where it knows how (macro.ts: an address and `\verb` in the typewriter face,
// a raised mark raised, a logo, a paper's macro through its body), and a paper's macro that stands
// for a citation (`\yrcite{k}` for `\citeyearpar{k}`) is drawn as that citation is (cite.ts). Only
// a command the page can do none of that for is drawn as its LaTeX, as it always was.
//
// Which atoms: control words only (printed.ts `isCommand`). A comment, a group, `&`, a quiet
// command and a footnote are drawn as they were. Math, citations, references, emphasis and hard
// blocks are drawn by their own code and are not here.
//
// The face: the monospaced one where the PDF set the characters in a fixed-pitch face
// (`\newcommand{\code}[1]{\texttt{#1}}` used as `\code{x}`). Bold, italic, sans and small caps are
// not told by the PDF's text layer (pdf.js says only serif, sans-serif or monospace), so they are
// read from the command's LaTeX and the paper's definitions (macroface.ts, G1-F27): `\sys` =
// `\textsf{Ward}` is drawn in sans, `\textsc{Weave}` in small capitals. One whose LaTeX sets a
// face the page cannot draw (a size, `\fontfamily`) is drawn in the body face and said not to be
// as in the PDF. (`\lstinline` is set in the body's face by the listings package's default style,
// and so is drawn in it.) Where the PDF tells how wide it set them (printed.ts `Run.em`), they are
// one box that wide (G1-F18, command.ts), so that the paragraph breaks where TeX's did.

import { logoOf } from '@paperweave/latex';
import type { Node as PMNode } from '@tiptap/pm/model';
import { commandFace } from '../macroface';
import { isFootnoteText } from '../pageone';
import type { Run } from '../printed';
import { isCommand } from '../printed';
import { type Kind, type Shown, oneAtom } from './command';
import { citationOf, typeset } from './macro';

/** Whether this raw atom is one the page draws as what it printed. */
export const isCommandNode = (node: PMNode) =>
  node.type.name === 'raw_inline' &&
  !isFootnoteText(node) &&
  typeof node.attrs.src === 'string' &&
  isCommand(node.attrs.src);

/**
 * How wide the paper's typewriter face sets one character, in ems of the body's size, where the
 * build proved how wide it set a command in it (`Run.em`: `\verb|--draft|`, 4.2 em for seven
 * characters): a fixed-pitch face sets every character as wide. The middle of those it proved.
 */
export function monoAdvance(runs: ReadonlyMap<string, Run>): number | undefined {
  const each: number[] = [];
  for (const { text, mono, em } of runs.values()) {
    if (!mono || em === undefined) continue;
    const count = [...text].length;
    if (count >= 3) each.push(em / count);
  }
  each.sort((a, b) => a - b);
  return each.length ? each[Math.floor((each.length - 1) / 2)] : undefined;
}

/**
 * What a command shows: what the build printed, in the face its LaTeX names (`macros`: the
 * paper's definitions); else what the page sets for it (macro.ts); else, for a paper's macro that
 * stands for a citation, what `cite` draws for that citation (cite.ts); else its LaTeX.
 */
export function commandShown(
  src: string,
  runs: ReadonlyMap<string, Run>,
  macros: Readonly<Record<string, string>> = {},
  cite?: (source: string, citation: string) => Shown,
  inTypewriter = false,
  opaqueMacros?: ReadonlySet<string>,
): Shown {
  const run = runs.get(src);
  const set = typeset(src, macros, !inTypewriter, opaqueMacros);
  const face = set?.face ?? commandFace(src, macros, opaqueMacros);
  const citation = (cite || run) && citationOf(src, macros, opaqueMacros);
  if (!run) {
    // A command that prints nothing where it stands: no room (`\newpage`).
    if (set && !set.text) return { text: '', how: 'quiet', says: src };
    if (set) {
      // Set by the page, not proven by a build: no width the PDF said, the face its LaTeX names.
      const shown: Shown = { text: set.text, how: 'typeset', says: src };
      if (set.mono) shown.mono = true;
      if (set.printedText !== undefined && !set.mono) shown.printedText = set.printedText;
      if (set.preserveSpaces) shown.preserveSpaces = true;
      // In the typewriter face, as wide as the paper's sets it, where a build has shown how wide
      // that is (an address of 26 characters is 15.6 em in Courier; the page's own monospaced face
      // is wider, and the line it was on, full in the PDF, was too wide for its column).
      const advance = set.mono && !set.sup && !set.sub ? monoAdvance(runs) : undefined;
      if (advance) shown.em = Math.round(advance * [...set.text].length * 1e4) / 1e4;
      if (set.sup) shown.sup = true;
      if (set.sub) shown.sub = true;
      if (set.logo) shown.logo = true;
      if (face !== undefined) shown.face = face;
      return shown;
    }
    if (cite && (citation || (opaqueMacros?.size && citationOf(src, macros)))) {
      // A possible citation can still use evidence for its own spelling when a target is opaque.
      return { ...cite(src, citation ?? src), says: src, ...(citation && { citation: true }) };
    }
    return { text: src, how: 'source', says: src };
  }
  // A logo's raised and lowered letters are off its line, so the PDF's line has "LTEX" for
  // `\LaTeX`: its spelling is known, and it is drawn as the kernel sets it (logo.ts).
  const stockLogo = logoOf(src)?.replace(/2e$/, '2ε');
  const logo = set?.logo && set.text === stockLogo ? stockLogo : undefined;
  const literal =
    set?.preserveSpaces &&
    set.text !== run.text &&
    set.text.replace(/\s/g, '') === run.text.replace(/\s/g, '')
      ? set.text
      : undefined;
  const shown: Shown = {
    text: logo ?? literal ?? run.text,
    how: 'build',
    says: src,
    mono: run.mono,
  };
  if (citation) shown.citation = true;
  if (logo) shown.logo = true;
  if (set?.preserveSpaces) shown.preserveSpaces = true;
  // Raised or lowered by its LaTeX (the PDF's line holds it only where TeX left it on the line).
  if (set?.sup) shown.sup = true;
  else if (set?.sub) shown.sub = true;
  else if (literal === undefined) {
    if (run.em !== undefined) shown.em = run.em;
  } else if (run.mono) {
    // The PDF width stops at the outermost visible glyphs. Count the verb's edge cells too.
    const advance = run.em === undefined ? monoAdvance(runs) : run.em / [...literal.trim()].length;
    if (advance !== undefined) shown.em = Math.round(advance * [...literal].length * 1e4) / 1e4;
  }
  if (face !== undefined) shown.face = face;
  return shown;
}

/** The command as a kind of atom the page draws (`cite`: how a citation is drawn, cite.ts). */
export const commandKind = (
  runs: () => ReadonlyMap<string, Run>,
  macros: () => Readonly<Record<string, string>> | undefined = () => undefined,
  cite?: (source: string, citation: string) => Shown,
  opaqueMacros?: () => ReadonlySet<string> | undefined,
): Kind => ({
  type: 'raw_inline',
  noun: 'command',
  shown: (src, node) =>
    commandShown(
      src,
      runs(),
      macros(),
      cite,
      node?.marks.some((m) => m.type.name === 'texttt'),
      opaqueMacros?.(),
    ),
  draws: isCommandNode,
  accepts: (next) => isCommand(next) && oneAtom(next, (type) => type === 'raw', true),
  one: 'one command',
});
