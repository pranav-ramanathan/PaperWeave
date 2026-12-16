// Pages: where a file the root reads starts (P36). A paper of several files is shown as one
// document (lib/pages/paper.ts); a small, quiet mark with the file's name stands in the margin
// beside the block the file's text starts in, so that the person knows which file they are typing
// in. The mark is the block's own (an attribute and a generated label): it takes no room and
// changes nothing that is laid out, measured or saved.
import { fromSrc, type Model, type Paper } from '@paperweave/bridge';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type * as Y from 'yjs';
import type { PagesFeature } from '../feature';
import { unprintedOf } from '../pageone';

/** The paper a page's text is, where it is a paper of several files (paper.ts says so here). */
export const papers = new WeakMap<Y.Text, () => Paper>();

/**
 * Where each file other than the root starts to be read, as places in the paper's text: its first
 * stretch that has more than white space, at that text's first letter, to the end of that text
 * (`end`). In the paper's order.
 */
export function fileStarts(paper: Paper): { file: string; at: number; end: number }[] {
  const root = paper.runs[0]?.file;
  const seen = new Set<string>();
  const out: { file: string; at: number; end: number }[] = [];
  for (const r of paper.runs) {
    if (r.file === root || seen.has(r.file)) continue;
    const text = paper.text.slice(r.at, r.at + r.to - r.from);
    const lead = text.search(/\S/);
    if (lead < 0) continue;
    seen.add(r.file);
    out.push({ file: r.file, at: r.at + lead, end: r.at + text.trimEnd().length });
  }
  return out;
}

/**
 * The block each file's mark stands beside, by its index in `doc`: the first block of the file's
 * first stretch of text that prints where it stands (pageone.ts `unprintedOf`), and that has no
 * mark yet. None where that text prints nothing where it is: a file read in a definition in the
 * preamble (`\newcommand{\rows}{\input{rows}}`) is set by TeX where the command is used, and its
 * text is the preamble's, which has no place on the page (its block is drawn at the head of the
 * first column, over the abstract).
 */
export function markedBlocks(paper: Paper, m: Model, doc: PMNode) {
  const out: { file: string; index: number }[] = [];
  const done = new Set<number>();
  for (const { file, at, end } of fileStarts(paper)) {
    let from: number;
    let to: number;
    try {
      from = doc.resolve(fromSrc(m, doc, at)).index(0);
      to = doc.resolve(fromSrc(m, doc, end - 1)).index(0);
    } catch {
      // The model is a step ahead of the document (the next transaction brings it): marked then.
      continue;
    }
    for (let i = from; i <= to && i < doc.childCount; i++) {
      if (unprintedOf(doc.child(i))) continue;
      if (!done.has(i)) {
        done.add(i);
        out.push({ file, index: i });
      }
      break;
    }
  }
  return out;
}

// The block keeps its own box: the label is out of the flow, level with its first line, in the
// margin outside the block's column (`--pg-col`, slices.ts): the left margin beside the first
// column, the right margin beside the others. It is as wide as the left margin less 8px each side
// (`--pg-x0`), its name wrapped where it is longer: a name past the sheet's edge is cut off there
// (the view clips what it draws), and the gutter beside a right column is the left column's text.
// A block set in from its column's edge (the abstract: `--pg-shift`, view.ts, and `--pg-margin`,
// unprinted.ts) has its label moved out by as much, so that it is in the margin and not over the
// column; and the label does not take its block's indent or unbroken lines.
// A block's paint is kept to its box (`content-visibility`), so a marked block is painted whole.
// Not said by a screen reader: the words of the block are what it reads.
const CSS = `.pg-root:not([data-reading]) .pg-galley .pg-b.pg-filemark{content-visibility:visible}
.pg-filemark::before{content:attr(data-name) / "";position:absolute;--side:min(var(--pg-col,0),1);--in:calc(var(--pg-shift,0px) + var(--pg-margin,0px));width:calc(var(--pg-x0) - 16px);left:calc(var(--side) * (100% + 8px) - (1 - var(--side)) * (var(--pg-x0) - 8px + var(--in)));text-align:center;text-indent:0;white-space:normal;overflow-wrap:anywhere;font:500 10px/1.5 system-ui,sans-serif;color:#6b6b6b;pointer-events:none;user-select:none}`;

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

export const filemarks: PagesFeature = {
  name: 'filemarks',
  mount(env) {
    const paperNow = papers.get(env.source.ytext);
    if (!paperNow) return {};
    const style = document.createElement('style');
    style.nonce = env.opts.nonce;
    style.textContent = CSS;
    document.head.append(style);
    let made: { doc: PMNode; paper: Paper; set: DecorationSet } | null = null;
    const marks = (doc: PMNode) => {
      const paper = paperNow();
      if (made && made.doc === doc && made.paper === paper) return made.set;
      const decos = markedBlocks(paper, env.bridge.model, doc).map(({ file, index }) => {
        const from = doc.resolve(0).posAtIndex(index);
        return Decoration.node(from, from + doc.child(index).nodeSize, {
          class: 'pg-filemark',
          'data-file': file,
          'data-name': nameOf(file),
        });
      });
      made = { doc, paper, set: DecorationSet.create(doc, decos) };
      return made.set;
    };
    const plugin = new Plugin({ props: { decorations: (state) => marks(state.doc) } });
    return { plugins: [plugin], destroy: () => style.remove() };
  },
};
