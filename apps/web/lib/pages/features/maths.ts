// Pages feature: maths in place (P25; nodes/math.ts). Formulas are drawn by KaTeX and open into
// their LaTeX where they sit. The layout asks them for their sizes; they tell it when a size
// changes, and the text block the formula is in is broken again (a display is a box, sized
// afresh).
import type { Bridge } from '@paperweave/bridge';
import { mathMacros } from '@paperweave/latex';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { PagesFeature } from '../feature';
import { chipWords, type HeldEdit } from '../held';
import { createMaths } from '../nodes/math';

export const maths: PagesFeature = {
  name: 'maths',
  mount(env) {
    const { source, frame: f } = env;
    let doc: PMNode | null = null;
    /** The paragraphs after a display that start a paragraph of their own, for `doc` (G1-F27). */
    let starts: { doc: PMNode; nodes: Set<PMNode> } | null = null;
    const m = createMaths({
      root: env.root,
      nonce: env.opts.nonce,
      bridge: env.bridge,
      ytext: source.ytext,
      editable: env.editable,
      run: source.run,
      macros: source.macros,
      say: source.say,
      held: source.held,
      source: env.sourceWidth,
      lineH: f.lineH,
      colW: f.colW,
      version: env.version,
      resize(pos) {
        env.forget(env.view().state.doc.resolve(pos).parent);
        env.relayout('rebreak');
      },
      left: env.toolsAfter,
      passed: (node, pos) => !!env.atomSaid(node, pos).hidden,
    });
    // The macros the formulas are drawn with are the paper's as they were when the page was made
    // (FileEditor's `macros`). One the file's text defines differently now is drawn the old way,
    // while the PDF has the new: such formulas are said not to be as in the PDF (G1-F7). Read
    // again only after the text changed.
    let older: Set<string> | null = null;
    const dirty = () => void (older = null);
    source.ytext.observe(dirty);
    const olderMacros = () => {
      if (older) return older;
      older = new Set();
      const drawn = source.macros?.() ?? {};
      const path = source.path ?? 'main.tex';
      const now = mathMacros({ [path]: source.ytext.toString() }, path);
      for (const [name, body] of Object.entries(now)) if (drawn[name] !== body) older.add(name);
      return older;
    };
    /** Why a formula is not drawn as the PDF has it, or null. */
    const why = (src: string): string | null => {
      if (m.raw(src)) return 'a formula is shown as its LaTeX';
      for (const name of olderMacros())
        if (new RegExp(`\\${name.slice(1)}(?![a-zA-Z])`).test(src))
          return `a formula is drawn with an older ${name}`;
      return null;
    };
    // The chip in the page's bar, in the editor's toolbar row (off the page): an edit is held, not
    // saved; pressing it reopens the draft (held.ts, G1-F19). The editor's own bar may be scrolled
    // out of view.
    let offChip: (() => void) | null = null;
    let chip: HTMLButtonElement | null = null;
    const held = source.held;
    if (held && env.opts.bar) {
      const button = document.createElement('button');
      chip = button;
      button.type = 'button';
      button.className = 'pg-held-chip';
      button.hidden = true;
      button.addEventListener('click', () => {
        const first = held.list()[0];
        if (first) held.reopen(first.key);
      });
      env.opts.bar.prepend(button);
      // An edit still being typed in an open box is not one (G1-F29): `chipWords` says ''.
      const draw = (list: readonly { conflict: boolean }[]) => {
        const words = chipWords(list as readonly HeldEdit[]);
        button.hidden = !words;
        if (words && words !== button.textContent) button.textContent = words;
      };
      draw(held.list());
      offChip = held.onChange(draw);
    }
    return {
      plugins: [m.plugin],
      nodeViews: m.nodeViews,
      atom: (node) => (node.type.name.startsWith('math_') ? { name: m.named(node) } : undefined),
      unlike(node) {
        if (node.type.name === 'math_block') return why(node.attrs.src as string);
        let said: string | null = null;
        node.descendants((child) => {
          if (said) return false;
          if (child.type.name === 'math_inline') said = why(child.attrs.src as string);
          return true;
        });
        return said;
      },
      layout: {
        glueAfter: m.glueAfter,
        begin(d, mapping) {
          doc = d;
          m.begin(d, mapping);
        },
        // A display not measured yet is measured with the others near it in the paper that are
        // not either, together: one forced layout, not one each. The layout asks only for those
        // it lays out on their real heights (near the screen, or in a step between keys); the
        // others stand at an estimate until then (view.ts, far.ts).
        blockHeight: {
          math_block(node) {
            if (doc && !m.measured(node)) m.measureAll(displaysAfter(doc, node));
            return m.height(node);
          },
        },
        inlineWidth: { math_inline: m.width },
        newParagraph(node) {
          if (!doc) return false;
          if (starts?.doc !== doc)
            starts = { doc, nodes: paragraphsAfterDisplays(env.bridge, doc) };
          return starts.nodes.has(node);
        },
      },
      destroy() {
        offChip?.();
        chip?.remove();
        source.ytext.unobserve(dirty);
        m.destroy();
      },
    };
  },
};

/** How many blocks after a display the displays measured with it are found in. */
const NEAR_BLOCKS = 40;

/** A display, and the displays in the `NEAR_BLOCKS` blocks after it. */
function displaysAfter(doc: PMNode, display: PMNode): PMNode[] {
  const out: PMNode[] = [];
  let from = -1;
  doc.forEach((node, _, i) => {
    if (node === display) from = i;
    if (from >= 0 && i - from <= NEAR_BLOCKS && node.type.name === 'math_block') out.push(node);
  });
  return out.length ? out : [display];
}

/**
 * Whether the source between a display and the text after it starts a new paragraph, as TeX reads
 * it: an empty line (spaces only: a line with a comment on it is not empty), or `\par`. A
 * paragraph that opens with `\noindent` is set flush however it starts.
 */
export function startsParagraph(between: string, text: string): boolean {
  if (/^\s*\\noindent(?![a-zA-Z])/.test(text)) return false;
  const lines = between.split('\n');
  // The first is the rest of the display's own line; the last, the start of the text's line.
  if (lines.slice(1, -1).some((line) => !line.trim())) return true;
  return lines.some((line) => /\\par(?![a-zA-Z])/.test(line.replace(/(^|[^\\])%.*$/, '$1')));
}

/**
 * The paragraphs of the document that follow a display or a list and start a paragraph of their own in the
 * source (`startsParagraph`): TeX indents them. The bridge's blocks are the document's, in order,
 * but for a phantom paragraph the editor shows and the text does not have (settle.ts `textBlocks`).
 */
export function paragraphsAfterDisplays(bridge: Bridge, doc: PMNode): Set<PMNode> {
  const out = new Set<PMNode>();
  const m = bridge.model;
  const src = m.parsed.src;
  for (let i = 1; i < m.blocks.length; i++) {
    const [before, block] = [m.blocks[i - 1]!, m.blocks[i]!];
    if ((before.body.kind !== 'math' && before.body.kind !== 'list') || block.body.kind !== 'para')
      continue;
    const child = m.phantom && i >= m.phantom.index ? i + 1 : i;
    if (child >= doc.childCount) continue;
    const node = doc.child(child);
    if (node.type.name !== 'paragraph') continue;
    const between = src.slice(before.start + before.body.text.length, block.start);
    if (startsParagraph(between, block.body.text)) out.add(node);
  }
  return out;
}
