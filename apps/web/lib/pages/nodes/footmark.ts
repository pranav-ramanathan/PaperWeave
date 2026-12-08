// Pages: a footnote's mark in its paragraph (G1-F8). A `\footnote{...}` is an inline atom; it was
// drawn as its LaTeX, which ran on past the column. TeX prints it as a small raised mark there, and
// its text at the foot of the page (drawn there from the PDF: nodes/hardview.ts). So it is drawn as
// that mark, measured as drawn, and opened on Enter into its LaTeX as any command is (command.ts).
//
// Which mark: the one the PDF printed at the start of the footnote's text, once that is read
// (footmarks.ts); until then the number the paper gives it, counted in this file (its own `[n]`,
// or one more than the footnote before), shown muted as a key is.
import type { Bridge } from '@paperweave/bridge';
import type { Node as PMNode } from '@tiptap/pm/model';
import { footnotes } from '../footmarks';
import { isFootnote } from '../regions';
import { type Kind, oneAtom, type Shown } from './command';

/** The number each footnote of a document has, counted as `article` counts them. */
export function numbers(doc: PMNode): Map<PMNode, number> {
  const out = new Map<PMNode, number>();
  let n = 0;
  doc.descendants((node) => {
    if (!isFootnote(node)) return true;
    const own = /^\\footnote\s*\[\s*(\d+)\s*\]/.exec(String(node.attrs.src))?.[1];
    n = own ? Number(own) : n + 1;
    out.set(node, n);
    return false;
  });
  return out;
}

/** The footnote as a kind of atom the page draws (`doc`: the editor's document now). */
export function footmarkKind(bridge: Bridge, doc: () => PMNode | null): Kind {
  const counted = new WeakMap<PMNode, Map<PMNode, number>>();
  const numberOf = (node: PMNode | undefined) => {
    const d = doc();
    if (!node || !d) return null;
    let m = counted.get(d);
    if (!m) counted.set(d, (m = numbers(d)));
    return m.get(node) ?? null;
  };
  return {
    type: 'raw_inline',
    noun: 'footnote',
    shown(src, node): Shown {
      const printed = footnotes(bridge).get(src);
      if (printed?.mark)
        return { text: printed.mark, how: 'build', says: printed.text || src, sup: true };
      const n = numberOf(node);
      return { text: n === null ? '*' : String(n), how: 'key', says: src, sup: true };
    },
    draws: isFootnote,
    accepts: (next) =>
      /^\\footnote(?![a-zA-Z])/.test(next) && oneAtom(next, (type) => type === 'raw', true),
    one: 'one footnote',
    // Its note, where its words are running text, is typed in (footnote.ts, P27).
    prose: true,
  };
}
