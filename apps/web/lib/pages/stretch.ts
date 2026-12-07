// Pages: the stretch of the file's text that a comment or a proposal made on the page is about
// (G1-F30). The page shows the paper drawn, not its LaTeX; a review is anchored in the LaTeX. This
// maps what the person selected on the page to the source range under it, or says why it cannot.
//
// Before, the review lists asked the hidden visual editor where the person was. In Pages that
// editor is only the bridge to the text, and its caret stood where the file's text arrived (the
// start of the abstract): a proposal made on "stem-like cells in mice" was anchored as an
// insertion before "Predicting", and accepted there.
//
// The range is exact or there is none:
// - The ends are the source offsets of the selected characters, inward: the start stays next to
//   the first selected character and the end next to the last (`toSrc` with sides 1 and -1), so a
//   style's command around the words is outside, as it is in the visual view.
// - If that splits a style's braces (all of "bar" in `foo \emph{bar}` selected with "foo"), an
//   end is widened over the style's command, the smallest widening that closes every brace it
//   opens. If none does, the selection splits a style and is refused.
// - A selection that takes in a part Pages builds from LaTeX (a formula, a citation, a
//   cross-reference, a command drawn as itself, a picture, a table, a block the page does not
//   print) is refused: the person did not see that LaTeX, and "Now:" would show what they never
//   selected. So is one that runs from one kind of block into another (a paragraph into a heading
//   or a list), whose markup the page does not show either.
// Refused, the person is told why in words, and can do it in Source.
import { locate, type Model, toSrc } from '@paperweave/bridge';
import type { Node as PMNode } from '@tiptap/pm/model';

/** A stretch of the file's text, as offsets; equal for a caret. */
export type SourceRange = { from: number; to: number };
/** Why a selection on the page has no exact stretch of the file's text. */
export type Refused = { refused: string };

/** The part of a selection that has no plain words on the page, by the node it is drawn as. */
const BUILT: Record<string, string> = {
  math_inline: 'a formula',
  math_block: 'a formula',
  cite: 'a citation',
  ref: 'a cross-reference',
  raw_inline: 'a command Pages draws from its LaTeX',
  raw_block:
    'a part Pages draws from its LaTeX (a picture, a table, or text the page does not show)',
  frozen: 'a part Pages could not read',
};

const SOURCE = 'Select only words, or make the change in Source.';

export const refusedWords = {
  built: (what: string) =>
    `This selection takes in ${what}, which the page draws from LaTeX you cannot see here. ${SOURCE}`,
  blocks: `This selection runs from one kind of block into another (a paragraph, a heading, a list). ${SOURCE}`,
  split: `This selection starts or ends inside styled text (emphasis, bold, a command's words). Select all of the styled words or none of them, or make the change in Source.`,
  new: 'The new paragraph is not in the paper until something is typed in it. Type in it first, then try again.',
  gone: 'The text where the selection was has changed since. Select it again on the page.',
} as const;

/**
 * Every brace a stretch of a block's source opens it also closes, and the other way round, by the
 * parser's own pieces (as `sourceSpan` in the bridge checks a copy).
 */
function balanced(m: Model, first: number, last: number, a: number, b: number) {
  let depth = 0;
  for (let k = first; k <= last; k++) {
    const { start, body } = m.blocks[k];
    const runs =
      body.kind === 'list'
        ? body.items.map((it) => it.pieces)
        : 'pieces' in body
          ? [body.pieces]
          : [];
    for (const pieces of runs)
      for (const p of pieces) {
        if (start + p.s < a || start + p.e > b) continue;
        if (p.k === 'open') depth++;
        else if (p.k === 'close' && --depth < 0) return false;
      }
  }
  return depth === 0;
}

/**
 * The stretch of the file's text under a selection on the page (`from`, `to`: positions in the
 * page's document, `m` the model it was projected from), or why there is none. A caret
 * (`from === to`) is a place in running text.
 */
export function stretchOf(m: Model, doc: PMNode, from: number, to: number): SourceRange | Refused {
  const x = locate(m, doc, from);
  const y = locate(m, doc, to);
  // An end on a block that is not running text: a selected picture or formula block.
  if (!x || !y) {
    const node = doc.nodeAt(from);
    return { refused: refusedWords.built(BUILT[node?.type.name ?? ''] ?? BUILT.raw_block) };
  }
  // In the paragraph just opened with Enter, which is not in the file until something is typed.
  if (x.block < 0 || y.block < 0) return { refused: refusedWords.new };
  if (from === to) {
    const at = toSrc(m, doc, from, -1);
    return { from: at, to: at };
  }
  let built: string | null = null;
  doc.nodesBetween(from, to, (node) => {
    if (built) return false;
    const what = BUILT[node.type.name];
    if (what) built = what;
    return !what;
  });
  if (built) return { refused: refusedWords.built(built) };
  if (x.block !== y.block) {
    // Across blocks: only from paragraph to paragraph, with nothing but paragraphs between.
    for (let k = x.block; k <= y.block; k++)
      if (m.blocks[k].body.kind !== 'para') return { refused: refusedWords.blocks };
  } else {
    // In one list, from one level into another: the stretch would take in a nested list's
    // `\begin` or `\end` line without the other (P28).
    const $f = doc.resolve(from);
    const $t = doc.resolve(to);
    const list = $f.node(1);
    const level = (k: number): number => list.child(k).attrs.depth ?? 0;
    if (list.type.name === 'list' && $f.depth === 2 && $t.depth === 2) {
      const d = level($f.index(1));
      for (let k = $f.index(1); k <= $t.index(1); k++)
        if (level(k) < d || (k === $t.index(1) && level(k) !== d))
          return { refused: refusedWords.blocks };
    }
  }
  // Inward first; an end widened over a style's command only where that closes what is open.
  const inner = [toSrc(m, doc, from, 1), toSrc(m, doc, to, -1)] as const;
  const outer = [toSrc(m, doc, from, -1), toSrc(m, doc, to, 1)] as const;
  for (const [a, b] of [
    [inner[0], inner[1]],
    [outer[0], inner[1]],
    [inner[0], outer[1]],
    [outer[0], outer[1]],
  ])
    if (b > a && balanced(m, x.block, y.block, a, b)) return { from: a, to: b };
  return { refused: refusedWords.split };
}
