// Pages feature: hard blocks in place (P31; nodes/hardview.ts, hardfeed.ts). Raw blocks (TikZ,
// algorithms, unknown environments) show their rectangle of the latest build and open into their
// source under it. Without a paper to ask there are no pictures: the blocks show their source.
// Before each layout the build's rectangles are matched to the blocks about to be laid out.
import type { PagesFeature } from '../feature';
import type { HardFeed } from '../hardfeed';
import { createHard } from '../nodes/hardview';

declare module '../view' {
  interface PagesOptions {
    /** Where the pictures of hard blocks come from, and the file's path as the build names it. */
    feed?: HardFeed;
    path?: string;
  }
}

export const hard: PagesFeature = {
  name: 'hard',
  mount(env) {
    const { opts, source, frame: f } = env;
    const h = createHard({
      root: env.root,
      nonce: opts.nonce,
      bridge: env.bridge,
      editable: env.editable,
      run: source.run,
      say: source.say,
      feed: opts.feed ?? null,
      path: opts.path ?? 'main.tex',
      doc: () => env.view().state.doc,
      lineH: f.lineH,
      colW: f.colW,
      x0: f.x,
      rows: env.sourceRows,
      resize: () => env.relayout('rebreak'),
    });
    return {
      plugins: [h.plugin],
      nodeViews: h.nodeViews,
      layout: { begin: h.begin, blockHeight: { raw_block: h.height } },
      unlike: h.unlike,
      caughtUp: h.caughtUp,
      destroy: h.destroy,
    };
  },
};
