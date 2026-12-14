// Pages feature: page one of an `article` (G1-F3; pageone.ts, nodes/unprinted.ts). What TeX prints
// nothing for (the preamble, `\label`, `% comment`) takes no room on the page and is reached by a
// mark in the margin (drawn under the pointer) and the "Paper setup" strip, which is in the page
// indicator's details, off the page (PagesView); the abstract is drawn as the build printed it, in
// the look's abstract style.
import { Plugin } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Node as PMNode } from '@tiptap/pm/model';
import { boxName, emptyBox } from '../erase';
import type { BlockRole, PagesFeature } from '../feature';
import { createUnprinted } from '../nodes/unprinted';
import { hiddenInline, rolesOf } from '../pageone';
import { q } from '../sheets';
import { applyAbstract } from '../styles';

export const pageOne: PagesFeature = {
  name: 'page-one',
  mount(env) {
    const { frame: f, source, opts } = env;
    // The look's abstract style where the paper has one; else \small and 1.5em in each side.
    const small = f.size * 0.9;
    const look = opts.styles?.abstract ?? {
      size: small,
      lineH: q(f.lineH * 0.9),
      margin: q(1.5 * small),
    };
    if (!opts.styles) applyAbstract(env.root, look);
    const u = createUnprinted({
      root: env.root,
      nonce: opts.nonce,
      bridge: env.bridge,
      editable: env.editable,
      run: source.run,
      say: source.say,
      view: env.view,
      x0: f.x,
      colW: f.colW,
      cols: f.cols,
      colGap: f.colGap,
    });
    // One answer for each document: the layout asks per block, the decorations per document.
    const cache = new WeakMap<PMNode, Map<PMNode, BlockRole>>();
    const rolesFor = (doc: PMNode) => {
      let r = cache.get(doc);
      if (!r) cache.set(doc, (r = rolesOf(doc, look, f.lineH)));
      return r;
    };
    let current = new Map<PMNode, BlockRole>();
    const abstractText = new Plugin({
      props: {
        decorations(state) {
          const marks: Decoration[] = [];
          state.doc.forEach((node, pos) => {
            if (rolesFor(state.doc).get(node)?.kind === 'text')
              marks.push(Decoration.node(pos, pos + node.nodeSize, { class: 'pg-abs' }));
            // An empty environment says what it is where its words go. A theorem's head is drawn
            // there already.
            const box = node.content.size ? null : emptyBox(state.doc, pos + 1);
            const named = box && env.atomSaid(state.doc.nodeAt(box.from)!, box.from);
            if (box && !named!.whole)
              marks.push(
                Decoration.node(pos, pos + node.nodeSize, {
                  class: 'pg-empty-box',
                  'data-placeholder': boxName(state.doc, box, { atom: env.atomSaid }),
                }),
              );
          });
          return marks.length ? DecorationSet.create(state.doc, marks) : null;
        },
      },
    });
    return {
      plugins: [u.plugin, abstractText],
      nodeViews: u.nodeViews,
      sharedNodeViews: u.sharedNodeViews,
      layout: {
        begin: (doc) => void (current = rolesFor(doc)),
        role: (node) => current.get(node),
        inlineWidth: {
          raw_inline: (node) => (hiddenInline(node) ? 0 : env.sourceWidth(node.attrs.src ?? '')),
        },
      },
      start(view) {
        // In the indicator's details where the frame has them: a PDF has no strip above page 1.
        const details = opts.bar?.querySelector('.pg-details');
        if (details) details.append(u.strip);
        else env.root.before(u.strip);
        u.changed(view.state.doc);
      },
      applied(tr) {
        if (tr.docChanged) u.changed(env.view().state.doc);
      },
      destroy: u.destroy,
    };
  },
};
