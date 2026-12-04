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
    const m = createMaths({
      root: env.root,
      nonce: env.opts.nonce,
      bridge: env.bridge,
      ytext: source.ytext,
      editable: env.editable,
      run: source.run,
      macros: source.macros,
      say: source.say,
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
        // The displays not measured yet are measured together, not one forced layout each.
        begin(doc) {
          const displays: PMNode[] = [];
          doc.forEach((node) => void (node.type.name === 'math_block' && displays.push(node)));
          m.measureAll(displays);
        },
        blockHeight: { math_block: m.height },
        inlineWidth: { math_inline: m.width },
      },
      destroy: m.destroy,
    };
  },
};
