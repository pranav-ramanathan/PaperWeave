import type { Node as PMNode } from '@tiptap/pm/model';
import { q } from './sheets';

/** The blocks after which TeX goes on with the same paragraph, unless the source starts a new one. */
const GOES_ON = new Set(['math_block', 'list']);

/** The look's list margin in pixels, with the galley's default for older looks. */
export const listIndent = (size: number, margin: number | null, depth = 0) =>
  q(margin ?? 2.5 * size) * (1 + depth);

/**
 * Whether a paragraph's first line is set flush, as TeX sets it (G1-F27): at the top of the text
 * and after a heading; after a display or a list where the source does not start a paragraph
 * (`newParagraph`, maths.ts `startsParagraph`); and wherever it opens with `\noindent`.
 */
export function flushOf(
  prev: { kind: string; node: PMNode } | null,
  node: PMNode,
  newParagraph: () => boolean,
): boolean {
  const first = node.firstChild;
  if (first?.type.name === 'raw_inline' && /^\\noindent(?![a-zA-Z])/.test(first.attrs.src))
    return true;
  if (!prev || prev.kind === 'heading') return true;
  return GOES_ON.has(prev.node.type.name) && !newParagraph();
}
