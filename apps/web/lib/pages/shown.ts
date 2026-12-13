// Pages: Find searches the text as the page shows it (G1-F31; overleaf-power NF5). A citation, a
// reference or a paper's own command is one atom of the text, and Find read each as one
// placeholder character: "Ward", printed seven times by `\sys`, and "[2]", printed by
// `\cite{danezis2004}`, were "No matches" while the page showed them. Here an atom is read as what
// the page draws for it (the build's print, or its key or LaTeX until a build has printed it), and
// a match that takes in any of an atom's characters takes in the whole atom: the atom is one place
// in the text, and that is what is selected.
//
// The page says what an atom shows (`pageShows`, from features/cites.ts while a view is mounted);
// Find asks (`shownOnPage`). Without a view, or for an atom the page draws in no words (a formula,
// a comment), the atom is one placeholder character, as before.
import type { Node as PMNode } from '@tiptap/pm/model';

/** What the page shows for an inline atom, by its type and LaTeX; null where it is not words. */
type Lookup = (type: string, src: string, node: PMNode) => string | null;

let lookup: Lookup | null = null;

/** The mounted view says what its atoms show. Returns how to stop. */
export function pageShows(f: Lookup): () => void {
  lookup = f;
  return () => {
    if (lookup === f) lookup = null;
  };
}

/** What the page shows for an atom now, or null. */
export const shownOnPage = (type: string, src: string, node: PMNode): string | null =>
  lookup?.(type, src, node) ?? null;

/** One piece of a text block's text: a run of text, or an atom (one place) shown as `text`. */
export type Piece = { text: string; atom: boolean };

/**
 * Where `query` is found in a text block whose content is `pieces`, as offsets into its content
 * (a text character is one place, an atom one place whatever it shows), a tie read as the space
 * it is drawn as. A match is not found across the start or end of the block. A match that starts
 * or ends inside what an atom shows takes in the whole atom. Matches do not overlap.
 */
export function findIn(
  pieces: readonly Piece[],
  query: string,
  matchCase: boolean,
): { from: number; to: number }[] {
  if (!query) return [];
  let words = '';
  // For each character of `words`, the place it is at, and the place after it.
  const from: number[] = [];
  const to: number[] = [];
  let at = 0;
  for (const p of pieces) {
    if (p.atom) {
      const text = p.text || '￼';
      for (let i = 0; i < text.length; i++) {
        from.push(at);
        to.push(at + 1);
      }
      words += text;
      at++;
    } else {
      for (let i = 0; i < p.text.length; i++) {
        from.push(at + i);
        to.push(at + i + 1);
      }
      words += p.text;
      at += p.text.length;
    }
  }
  // A tie (`~`) is a space on the page: "hears [2]" is found where the text has `hears~\cite`.
  words = words.replace(/\u00a0/g, ' ');
  const hay = matchCase ? words : words.toLowerCase();
  const want = matchCase ? query : query.toLowerCase();
  const found: { from: number; to: number }[] = [];
  let next = 0;
  for (let i = hay.indexOf(want); i >= 0; i = hay.indexOf(want, i + want.length)) {
    const m = { from: from[i]!, to: to[i + want.length - 1]! };
    // Two matches in what one atom shows are one place: said once.
    if (m.from < next) continue;
    found.push(m);
    next = m.to;
  }
  return found;
}

/** A text block's content as pieces, each atom as what the page shows for it. */
export function piecesOf(block: PMNode): Piece[] {
  const out: Piece[] = [];
  block.forEach((child) => {
    if (child.isText) out.push({ text: child.text ?? '', atom: false });
    else {
      const src = typeof child.attrs.src === 'string' ? child.attrs.src : '';
      out.push({ text: shownOnPage(child.type.name, src, child) ?? '', atom: true });
    }
  });
  return out;
}
