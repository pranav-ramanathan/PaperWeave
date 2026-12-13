// Pages feature: hard blocks in place (P31; nodes/hardview.ts, hardfeed.ts). Raw blocks (TikZ,
// algorithms, unknown environments) show their rectangle of the latest build and open into their
// source under it. Without a paper to ask there are no pictures: the blocks show their source.
// Before each layout the build's rectangles are matched to the blocks about to be laid out.
//
// G1-F8: what M1 does not draw takes its PDF room. A picture is set where the build put it; a
// footnote's text is its picture at the foot of its page, whose room the text keeps out of
// (`footRoom`). A theorem is no longer a picture: it is drawn in place (P32, features/theorems.ts).
import type { PagesFeature } from '../feature';
import type { HardFeed } from '../hardfeed';
import { createHard } from '../nodes/hardview';
import { paperFeed } from '../paper';
import { theoremsOf } from '../regions';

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
      feed: paperFeed(opts.feed ?? null, source.ytext, opts.path ?? 'main.tex'),
      historyCrop: env.historyCrop,
      path: opts.path ?? 'main.tex',
      doc: () => env.view().state.doc,
      lineH: f.lineH,
      colW: f.colW,
      x0: f.x,
      rows: env.sourceRows,
      resize: () => env.relayout('rebreak'),
      theorems: theoremsOf(source.prose),
      // Drawn in place by the theorems feature (P32), not as pictures.
      inPlace: true,
      frame: f,
      held: source.held,
      undo: {
        undo: () => source.undo.undo(),
        redo: () => source.undo.redo(),
        stop: () => source.undo.stopCapturing(),
      },
      rowAt: (pos) => env.layout.rowAt(pos),
      rowsOf: (b) => env.layout.rows(b),
    });
    return {
      plugins: [h.plugin],
      nodeViews: h.nodeViews,
      layout: {
        begin: h.begin,
        blockHeight: { raw_block: h.height },
        role: h.role,
        footRoom: h.footRoom,
      },
      applied: h.applied,
      unlike: h.unlike,
      atom: h.atom,
      caughtUp: h.caughtUp,
      destroy: h.destroy,
    };
  },
};
