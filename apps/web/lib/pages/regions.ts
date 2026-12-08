// Pages: what the page does not draw yet that is more than one block of the document (G1-F8).
//
// A theorem (`lemma`, `proof`, a paper's own `\newtheorem`) is prose to the parser: its `\begin`
// line is a raw block, its body is paragraphs and displays, its `\end` line is another raw block.
// TeX prints it as one block with a look of its own (a head and a number, an end mark). Until P32
// the page showed the whole environment as the build printed it, a picture cut from the PDF, as it
// shows a TikZ figure. Now it is drawn in place (features/theorems.ts, nodes/theorem.ts), and
// `theoremRegions` finds what it draws: each theorem's `\begin` and `\end`, nested ones too.
// `regionsOf`, the outermost ones as pictures, stays for hardview without `inPlace` (its tests).
//
// The build finds the same span (packages/latex/src/blockrects.ts): from the start of the
// `\begin` to the end of the `\end`, outermost theorems only.
//
// And footnotes: a `\footnote{...}` is an inline atom of its paragraph, printed as a mark there
// and as its text at the foot of the page (`isFootnote`, `footMark`).
import { THEOREM_LIKE } from '@paperweave/latex';
import type { Node as PMNode } from '@tiptap/pm/model';

/** A theorem at the document's top level: its `\begin` block's index and its `\end` block's. */
export type Region = { env: string; first: number; last: number };

/** The theorem names of a paper: the usual ones and its own (`PagesSource.prose`). */
export const theoremsOf = (prose: readonly string[] = []): ReadonlySet<string> =>
  new Set([...THEOREM_LIKE, ...prose]);

const BEGIN = /^\s*\\begin\s*\{([^{}]+)\}/;

/**
 * The theorem a top-level raw block opens, as its `\begin` line alone (the parser reads through
 * it), or null. A theorem the parser keeps whole (one raw block to its `\end`) is not opened here:
 * it is a hard block like any other.
 */
export function opens(node: PMNode, theorems: ReadonlySet<string>): string | null {
  if (node.type.name !== 'raw_block') return null;
  const src = String(node.attrs.src ?? '');
  const name = BEGIN.exec(src)?.[1];
  if (!name || !theorems.has(name)) return null;
  return withoutTrailingComments(src).endsWith(`\\end{${name}}`) ? null : name;
}

/** Where a comment starts in one line of LaTeX (a `%` not escaped by a backslash), or -1. */
export function commentAt(line: string): number {
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\') i++;
    else if (line[i] === '%') return i;
  }
  return -1;
}

/**
 * LaTeX without the comments it ends in: a comment to the end of its last line, and lines that are
 * only a comment, however many; the spaces before them too. TeX reads nothing there, so a block
 * ends where its text does (`\end{proof} % edited` ends with `\end{proof}`).
 */
export function withoutTrailingComments(latex: string): string {
  let t = latex.trimEnd();
  for (;;) {
    const nl = t.lastIndexOf('\n');
    const at = commentAt(t.slice(nl + 1));
    if (at < 0) return t;
    t = t.slice(0, nl + 1 + at).trimEnd();
  }
}

/**
 * Whether a top-level block is the `\end` line of a theorem `name`, a comment after it or not
 * (`\end{proof} % checked`, G1-F16).
 */
const closes = (node: PMNode, name: string) =>
  node.type.name === 'raw_block' &&
  withoutTrailingComments(String(node.attrs.src ?? '')).trim() === `\\end{${name}}`;

/** Whether a top-level block is the `\end` line of any theorem of `theorems` (P32). */
export function closesTheorem(node: PMNode, theorems: ReadonlySet<string>): boolean {
  if (node.type.name !== 'raw_block') return false;
  const m = /^\\end\s*\{([^{}]+)\}$/.exec(
    withoutTrailingComments(String(node.attrs.src ?? '')).trim(),
  );
  return !!m && theorems.has(m[1]!);
}

/**
 * The theorems of a document, outermost only (one inside another is part of its picture), in
 * order. One that is not closed is none: its blocks are drawn as they are.
 */
export function regionsOf(doc: PMNode, theorems: ReadonlySet<string>): Region[] {
  const out: Region[] = [];
  for (let i = 0; i < doc.childCount; i++) {
    const env = opens(doc.child(i), theorems);
    if (!env) continue;
    let depth = 0;
    for (let j = i; j < doc.childCount; j++) {
      const n = doc.child(j);
      if (opens(n, theorems) === env) depth++;
      else if (closes(n, env) && --depth === 0) {
        out.push({ env, first: i, last: j });
        i = j;
        break;
      }
    }
  }
  return out;
}

/**
 * Every theorem of a document, nested ones too (P32: each is drawn in place, its body in its own
 * look), in the order they end. One that is not closed is none.
 */
export function theoremRegions(doc: PMNode, theorems: ReadonlySet<string>): Region[] {
  const out: Region[] = [];
  const open: { env: string; first: number }[] = [];
  for (let i = 0; i < doc.childCount; i++) {
    const n = doc.child(i);
    const env = opens(n, theorems);
    if (env) open.push({ env, first: i });
    else if (open.length && closes(n, open.at(-1)!.env)) out.push({ ...open.pop()!, last: i });
  }
  return out;
}

/** Whether an inline atom is a footnote (`\footnote{...}`, `\footnote[3]{...}`). */
export const isFootnote = (node: PMNode) =>
  node.type.name === 'raw_inline' && /^\\footnote(?![a-zA-Z])/.test(String(node.attrs.src ?? ''));

/**
 * The mark a footnote's text starts with, as the PDF has it there ("1", "*", "a"), or null where
 * it does not start with one.
 */
export function footMark(text: string): string | null {
  const m = /^\s*([0-9]{1,3}|[a-z]|[*†‡§¶‖]{1,3})(?=\s|[A-Z(])/u.exec(text);
  return m ? m[1]! : null;
}
