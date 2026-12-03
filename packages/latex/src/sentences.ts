// Sentences of prose, from the parser's pieces. One implementation for the marker build of the
// "edit in the PDF" spike (scripts/pdf-edit/markers.ts) and for the click resolver (resolve.ts),
// so the two agree on where a sentence ends: a comment or a command after the full stop does not
// carry the sentence on.

import type { Piece } from './parse.ts';

/** Commands that print nothing at the start of a sentence, so a sentence starts after them. */
const SILENT =
  /^\\(?:noindent|indent|label|index|vspace\*?|hspace\*?|medskip|smallskip|bigskip|par|newline|linebreak|nolinebreak|nopagebreak|pagebreak|newpage|clearpage|centering|raggedright|raggedleft|phantomsection|footnotemark|protect|pwmark)(?![a-zA-Z])/;
/** Words ending in a period that do not end a sentence. Compared lower-cased, without the period. */
const ABBREV = new Set([
  ...['e.g', 'i.e', 'cf', 'vs', 'etc', 'et al', 'al', 'resp', 'approx', 'viz', 'ca'],
  ...['fig', 'figs', 'eq', 'eqs', 'sec', 'secs', 'ref', 'refs', 'tab', 'no', 'nos', 'vol'],
  ...['ch', 'chap', 'pp', 'p', 'thm', 'lem', 'def', 'prop', 'alg', 'app', 'mr', 'mrs', 'ms'],
  ...['dr', 'prof', 'st', 'jr', 'sr', 'inc', 'ltd', 'co', 'dept', 'univ'],
]);
const TERMINATOR = /[.!?]["')\]’”]*$/;

const isComment = (text: string) => text.startsWith('%');

/** A piece that prints something a sentence can start or end with. */
function content(p: Piece, text: string): boolean {
  if (p.k === 'text') return text.trim().length > 0;
  if (p.k === 'esc') return text !== '~';
  if (p.k === 'open') return true;
  if (p.k === 'atom') {
    if (p.type === 'math' || p.type === 'cite' || p.type === 'ref') return true;
    if (p.type === 'def') return false;
    return !isComment(text) && !SILENT.test(text);
  }
  return false;
}

function terminates(word: string): boolean {
  if (!TERMINATOR.test(word)) return false;
  const bare = word.replace(/["')\]’”]+$/, '');
  if (!bare.endsWith('.')) return true; // ! or ?
  const stem = bare.slice(0, -1).replace(/^["'([‘“`]+/, '');
  if (/^[A-Z]$/.test(stem)) return false; // an initial: "J. Smith"
  return !ABBREV.has(stem.toLowerCase());
}

/**
 * Sentences in one run of paragraph pieces (a paragraph, a list item), as offsets: `text` is the
 * text the pieces' offsets are into, and `base` is added to every offset returned. A sentence
 * ends at a word ending in . ! or ? (not an abbreviation) followed by white space or the end of
 * the run, when the next word does not start with a lowercase letter; it takes the closing braces
 * right after the word, and never a comment or command after it. Pieces that print nothing before
 * a sentence (white space, \noindent, \label, comments) are not part of it.
 */
export function sentencesOf(
  pieces: Piece[],
  text: string,
  base = 0,
): Array<{ from: number; to: number }> {
  const out: Array<{ from: number; to: number }> = [];
  const t = (p: Piece) => text.slice(p.s, p.e);
  let start = -1;
  let last = -1; // end of the last content piece of the current sentence (not an open)
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i];
    const c = content(p, t(p));
    if (!c) continue;
    if (start < 0) start = p.s;
    if (p.k !== 'open') last = p.e;
    if (p.k !== 'text' || !terminates(t(p))) continue;
    // Look past the closing braces right after the word, and past comments.
    let end = p.e;
    let j = i + 1;
    while (j < pieces.length && pieces[j].k === 'close') end = pieces[j++].e;
    while (j < pieces.length && pieces[j].k === 'atom' && isComment(t(pieces[j]))) j++;
    const q = pieces[j];
    const spaced = !q || q.k === 'ws' || (q.k === 'text' && t(q).trim() === '');
    if (!spaced) continue;
    // The next word must not start lowercase ("e.g. this" style abbreviations not listed).
    let k = j;
    while (k < pieces.length && !content(pieces[k], t(pieces[k]))) k++;
    const next = pieces[k];
    if (next && next.k === 'text' && /^[a-z]/.test(t(next))) continue;
    out.push({ from: base + start, to: base + end });
    start = -1;
    last = -1;
    i = j - 1;
  }
  if (start >= 0 && last > start) out.push({ from: base + start, to: base + last });
  return out;
}
