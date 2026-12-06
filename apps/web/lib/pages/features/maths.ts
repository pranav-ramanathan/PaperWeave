// Pages feature: maths in place (P25; nodes/math.ts). Formulas are drawn by KaTeX and open into
// their LaTeX where they sit. The layout asks them for their sizes; they tell it when a size
// changes, and the text block the formula is in is broken again (a display is a box, sized
// afresh).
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
    // The chip on the page, in the bar that stays on screen: an edit is held, not saved; pressing
    // it reopens the draft (held.ts, G1-F19). The editor's own bar may be scrolled out of view.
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
        if (words) button.textContent = words;
      };
      draw(held.list());
      offChip = held.onChange(draw);
    }
    return {
      plugins: [m.plugin],
      nodeViews: m.nodeViews,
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
        begin(d) {
          doc = d;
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
