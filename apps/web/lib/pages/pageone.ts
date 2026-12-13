// Pages: what page one of an `article` is made of that TeX prints nothing for, or prints in a
// style of its own (G1-F3; DESIGN 3.2). Pure: from the document, which blocks these are and how
// the layout sets them. The view draws them (nodes/unprinted.ts, features/pageone.ts).
//
// - Unprinted: the preamble, `\label{…}`, a `% comment` on a line of its own, `\bibliographystyle`,
//   `\end{document}`, the `\end{abstract}` that closes the abstract, and formatting-only
//   commands. They stay in the document and the bridge, byte for byte, without a source row.
// - The abstract: its `\begin{abstract}` is the heading the build printed ("Abstract"); the
//   paragraphs up to its `\end{abstract}` are set in the look's abstract style (P18).
import { printsFootnoteText, quietOf } from '@paperweave/latex';
import type { Node as PMNode, ResolvedPos } from '@tiptap/pm/model';
import { Selection } from '@tiptap/pm/state';
import type { BlockRole, TextStyle } from './feature';

/** Which blocks take no room, by what they are. */
export type Unprinted =
  | 'preamble'
  | 'label'
  | 'comment'
  | 'bibliographystyle'
  | 'end-document'
  | 'end-abstract'
  | 'footnotetext'
  | 'formatting';

const raw = (node: PMNode) => node.type.name === 'raw_block';

/** `\begin{abstract}` standing as a block of its own. */
export const isBeginAbstract = (node: PMNode) =>
  raw(node) && /^\s*\\begin\s*\{abstract\}/.test(node.attrs.src);
const isEndAbstract = (node: PMNode) =>
  raw(node) && /^\s*\\end\s*\{abstract\}\s*$/.test(node.attrs.src);

// The surrounding text takes its position from the line map after the build.
const FORMATTING =
  /^\s*\\(?:(?:begin|end)\s*\{(?:center|flushleft|flushright)\}|(?:smallskip|medskip|bigskip)(?:\{\})?)\s*(?:%[^\n]*)?$/;

/** What prints nothing at its source position. */
export function unprintedOf(node: PMNode): Unprinted | null {
  if (isFootnoteText(node)) return 'footnotetext';
  if (node.type.name === 'paragraph') {
    let hasNotice = false;
    for (const child of node.children) {
      if (child.isText && !child.text!.trim()) continue;
      if (!isFootnoteText(child)) return null;
      hasNotice = true;
    }
    return hasNotice ? 'footnotetext' : null;
  }
  if (!raw(node)) return null;
  if (FORMATTING.test(node.attrs.src)) return 'formatting';
  switch (node.attrs.label) {
    case 'preamble':
      return 'preamble';
    case 'label':
      return 'label';
    case 'comment':
      return 'comment';
    case 'bibliographystyle':
      return 'bibliographystyle';
    case 'end document':
      return 'end-document';
    case 'end':
      return isEndAbstract(node) ? 'end-abstract' : null;
    default:
      return null;
  }
}

/** A `% comment` inside a paragraph: it has no width on the page. */
export const isInlineComment = (node: PMNode) =>
  node.type.name === 'raw_inline' &&
  typeof node.attrs.src === 'string' &&
  node.attrs.src[0] === '%';

/** A footnote drawn at the foot of the page, without a mark in the body. */
export const isFootnoteText = (node: PMNode) =>
  (raw(node) || node.type.name === 'raw_inline') && printsFootnoteText(node.attrs.src ?? '');

/** Whether an edit range includes a footnote with no visible mark in the text. */
export function hasInlineNotice(doc: PMNode, from: number, to: number): boolean {
  if (from === to) return false;
  let found = false;
  doc.nodesBetween(from, to, (node) => {
    if (node.isInline && isFootnoteText(node)) found = true;
    return !found;
  });
  return found;
}

/**
 * A command in a paragraph that TeX prints nothing for: `\label{…}` wherever it stands, and the
 * quiet ones that only change spacing or breaking (`\@`, `\/`, `\-`, `\noindent`,
 * `\allowbreak`). `\indent` prints its indent, and a line break breaks the line: not these.
 */
export const printsNothing = (node: PMNode) => {
  if (node.type.name !== 'raw_inline' || typeof node.attrs.src !== 'string') return false;
  const src: string = node.attrs.src;
  if (/^\\label\s*\{[^{}]*\}$/.test(src)) return true;
  return quietOf(src)?.reads === '' && !/^\\indent(?![a-zA-Z])/.test(src);
};

export const hiddenInline = (node: PMNode) =>
  isInlineComment(node) || isFootnoteText(node) || printsNothing(node);

/** The next text position in the body, past paragraphs that print nothing there. */
export function findPrintedText(at: ResolvedPos, dir: 1 | -1): Selection | null {
  let selection = Selection.findFrom(at, dir, true);
  while (selection && unprintedOf(selection.$head.parent)) {
    const head = selection.$head;
    selection = Selection.findFrom(
      head.doc.resolve(dir > 0 ? head.after() : head.before()),
      dir,
      true,
    );
  }
  return selection;
}

/** If the body has only notices, leave a place to begin writing beside one. */
export function textAtEdge(doc: PMNode, end = false): Selection | null {
  const dir = end ? -1 : 1;
  const at = doc.resolve(end ? doc.content.size : 0);
  return findPrintedText(at, dir) ?? Selection.findFrom(at, dir, true);
}

/** The kinds that get a mark in the margin (the others have nothing to say). */
export const marked = (k: Unprinted) =>
  k === 'label' || k === 'comment' || k === 'bibliographystyle';

/** The abstract's look: from the paper's styles (P18), in CSS pixels. */
export type AbstractLook = { size: number; lineH: number; margin: number; indent?: number };

/** What the layout does with each block, by node: only the blocks that are not as their type says. */
export function rolesOf(
  doc: PMNode,
  look: AbstractLook,
  /** The height of a body row. */
  lineH: number,
): Map<PMNode, BlockRole> {
  const roles = new Map<PMNode, BlockRole>();
  const style: TextStyle = {
    tag: 'abstract',
    lineH: look.lineH,
    left: look.margin,
    right: look.margin,
    indent: look.indent ?? look.margin,
  };
  const hasPrintedText = !!findPrintedText(doc.resolve(0), 1);
  // The abstract's text is styled only where it is closed: `\begin{abstract}` … `\end{abstract}`.
  let end = -1;
  doc.forEach((node, _, i) => {
    if (isEndAbstract(node)) end = i;
  });
  let inside = false;
  doc.forEach((node, _, i) => {
    const unprinted = unprintedOf(node);
    if (unprinted === 'formatting') {
      // Leave the existing gap in the live flow until the surrounding lines can settle.
      const rows = /^\s*\\begin/.test(node.attrs.src) ? 2 : 1;
      roles.set(node, { kind: 'box', height: rows * lineH, blank: true });
    } else if (unprinted && (!node.isTextblock || hasPrintedText))
      roles.set(node, { kind: 'unprinted' });
    else if (isBeginAbstract(node)) {
      roles.set(node, { kind: 'box', height: lineH });
      inside = end > i;
    } else if (inside && i < end && node.type.name === 'paragraph')
      roles.set(node, { kind: 'text', style });
    if (i === end) inside = false;
  });
  return roles;
}

/** What a block that takes no room is called, for the person who reaches it. */
export function nameOf(node: PMNode): string {
  const k = unprintedOf(node);
  const src: string = node.attrs.src ?? '';
  switch (k) {
    case 'label':
      return `Label ${/\\label\s*\{([^{}]*)\}/.exec(src)?.[1] ?? ''}`.trim();
    case 'comment':
      return 'Source comment';
    case 'bibliographystyle':
      return `Bibliography style ${/\{([^{}]*)\}/.exec(src)?.[1] ?? ''}`.trim();
    case 'preamble':
      return 'Paper setup';
    default:
      return 'Source';
  }
}

/** A line for the strip above page one: the class, its options, the packages. */
export function setupSummary(src: string): string {
  const cls = /\\documentclass\s*(?:\[([^\]]*)\])?\s*\{([^{}]+)\}/.exec(src);
  const packages = [...src.matchAll(/^[^%\n]*\\usepackage\s*(?:\[[^\]]*\])?\s*\{([^{}]+)\}/gm)]
    .flatMap((m) => m[1]!.split(','))
    .map((p) => p.trim())
    .filter(Boolean);
  const head = cls ? [cls[2]!.trim(), ...(cls[1]?.split(',').map((o) => o.trim()) ?? [])] : [];
  return [head.join(', '), packages.join(', ')].filter(Boolean).join(' · ');
}

/**
 * Whether new LaTeX may stand where a block of this kind stood: nothing but what the block is, or
 * what it turns into is not that kind of block any more. Null when it may, else why not.
 */
export function mayBecome(kind: Unprinted | 'inline-comment', next: string): string | null {
  const text = next.replace(/\r/g, '');
  switch (kind) {
    case 'label':
      return /^\\label\{[^{}\n]+\}(?:[ \t]*%[^\n]*)?$/.test(text.trim())
        ? null
        : 'A label is \\label{name}, with a name and nothing else on the line.';
    case 'bibliographystyle':
      return /^\\bibliographystyle\{[^{}\n]+\}(?:[ \t]*%[^\n]*)?$/.test(text.trim())
        ? null
        : 'This is \\bibliographystyle{name}, with a name and nothing else on the line.';
    case 'comment':
    case 'inline-comment':
      return text.split('\n').every((l) => /^\s*%/.test(l))
        ? null
        : 'Every line of a comment starts with %.';
    case 'preamble':
      return /\\documentclass/.test(text) && /\\begin\s*\{document\}\s*$/.test(text)
        ? null
        : 'The setup keeps its \\documentclass and ends with \\begin{document}.';
    default:
      return 'This block cannot be edited here. Edit it in the source.';
  }
}
