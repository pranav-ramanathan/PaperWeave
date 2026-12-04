// Pages feature: citations and references as the build printed them (P26; nodes/cite.ts,
// nodes/ref.ts, printed.ts). The layout asks them for their width; they are drawn as the text the
// PDF has where the command stands, or their key, muted, until a build has printed it; Enter on
// one opens its command. Each build that has a PDF is asked what it printed (printedfeed.ts); when
// that is in, every citation and reference is drawn again, and the text blocks that hold one are
// broken again with their new widths.
import { bibliography, onBibliography } from '../../bibliography';
import { numbers, onNumbers } from '../../numbers';
import type { PagesFeature } from '../feature';
import { createAtoms } from '../nodes/command';
import { citeKind } from '../nodes/cite';
import { refKind } from '../nodes/ref';
import { printedFeed } from '../printedfeed';
import { textBlocks } from './settle';

export const cites: PagesFeature = {
  name: 'cites',
  mount(env) {
    const { root, source, frame: f } = env;
    let feed: ReturnType<typeof printedFeed> | null = null;
    const printed = () => feed?.get() ?? new Map<string, string>();
    const atoms = createAtoms(
      {
        root,
        nonce: env.opts.nonce,
        bridge: env.bridge,
        editable: env.editable,
        run: source.run,
        say: source.say,
        source: env.sourceWidth,
        version: env.version,
        colW: f.colW,
        resize(pos) {
          env.forget(env.view().state.doc.resolve(pos).parent);
          env.relayout('rebreak');
        },
      },
      [citeKind(printed, bibliography), refKind(printed, numbers)],
    );

    /** What an atom shows has changed: draw them again, and break the blocks that hold them. */
    let scheduled = false;
    const changed = () => {
      if (scheduled) return;
      scheduled = true;
      queueMicrotask(() => {
        scheduled = false;
        const view = env.view();
        if (view.isDestroyed) return;
        atoms.redraw();
        const { doc } = view.state;
        let any = false;
        doc.descendants((node, pos) => {
          if (node.type.name !== 'cite' && node.type.name !== 'ref') return;
          env.forget(doc.resolve(pos).parent);
          any = true;
        });
        if (any) env.relayout('rebreak');
      });
    };
    const offs = [onBibliography(changed), onNumbers(changed)];

    return {
      plugins: [atoms.plugin],
      nodeViews: atoms.nodeViews,
      layout: { inlineWidth: atoms.widths },
      // Once the editor has the file's text: the builds are asked what they printed.
      start(view) {
        feed = printedFeed({
          here: () => textBlocks(env.bridge, view.state.doc),
          file: () => source.path ?? null,
          told(build, differs) {
            if (differs) changed();
            // After the redraw: a test, or a person, may look.
            queueMicrotask(() => queueMicrotask(() => void (root.dataset.printed = build)));
          },
        });
      },
      destroy() {
        feed?.stop();
        for (const off of offs) off();
        atoms.destroy();
      },
    };
  },
};
