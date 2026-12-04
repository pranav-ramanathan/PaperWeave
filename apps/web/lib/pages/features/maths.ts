// Pages feature: maths in place (P25; nodes/math.ts). Formulas are drawn by KaTeX and open into
// their LaTeX where they sit. The layout asks them for their sizes; they tell it when a size
// changes, and the text block the formula is in is broken again (a display is a box, sized
// afresh).
import type { Node as PMNode } from '@tiptap/pm/model';
import type { PagesFeature } from '../feature';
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
    });
    return {
      plugins: [m.plugin],
      nodeViews: m.nodeViews,
      layout: {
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
      destroy: m.destroy,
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
