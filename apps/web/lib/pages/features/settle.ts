// Pages feature: settling on the builds as they come (P21; settle.ts, carry.ts). A build's line
// map pins the text blocks it can carry to TeX's own line ends; the layout sets a pinned block on
// them (view.ts reads `pins`), and where the build set them (G1-F1; `built` says which blocks the
// build saw as they are, so that the layout knows from where its places no longer hold). The eye
// is kept still while that moves lines, and a status line says what the page is against the PDF.
import type { Bridge } from '@paperweave/bridge';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import type { Here } from '../carry';
import type { PagesFeature } from '../feature';
import { settler } from '../settle';

export const settle: PagesFeature = {
  name: 'settle',
  mount(env) {
    const { root } = env;
    let status: HTMLParagraphElement | null = null;
    let settling: ReturnType<typeof settler<PMNode>> | null = null;
    return {
      // Once the editor has the file's text: the text it read first is not a change.
      start(view) {
        // The status line: what the page is against the PDF, in words (DESIGN 4.5, step 5). Not
        // a live region: settling says nothing (DESIGN 3.4), and the editor's one status is its
        // save status.
        const line = (status = document.createElement('p'));
        line.className = 'pg-status';
        root.before(line);
        settling = settler<PMNode>({
          here: () => textBlocks(env.bridge, view.state.doc),
          path: () => env.source.path ?? null,
          caret: () => {
            const { $head } = view.state.selection;
            return view.hasFocus() && $head.parent.inlineContent ? $head.parent : null;
          },
          busy: () => view.composing,
          lastKey: env.lastKey,
          pins: env.pins,
          // What the build saw as it is now: the text blocks its map has, and every other block
          // of the document (headings, displays, pictures), which a map does not have.
          built(blocks) {
            for (const node of blocks) env.built.add(node);
            view.state.doc.forEach((node) => {
              if (node.type.name !== 'paragraph' && node.type.name !== 'list') env.built.add(node);
            });
          },
          apply(changes) {
            // The eye is kept still: what it is on is put back at the same height in the window.
            const eye = eyeOn(view);
            for (const [node, pin] of changes) {
              if (pin) env.pins.set(node, pin);
              else env.pins.delete(node);
            }
            env.relayout('settle');
            if (eye) {
              const moved = eye.top() - eye.was;
              if (Math.abs(moved) > 0.01)
                scrollerOf(root).scrollBy({ top: moved, behavior: 'instant' });
            }
          },
          settledOn: (build) => void (root.dataset.settled = build),
          say: (words) => void (line.textContent = words),
        });
      },
      applied(tr) {
        if (tr.docChanged) settling?.changed();
      },
      destroy() {
        settling?.stop();
        status?.remove();
      },
    };
  },
};

/**
 * The text blocks of the document with their source, as the bridge's model has them: what
 * settling carries a build's line map to (settle.ts, carry.ts). Headings are not in a line map.
 */
export function textBlocks(bridge: Bridge, doc: PMNode): Here<PMNode>[] {
  const m = bridge.model;
  const out: Here<PMNode>[] = [];
  m.blocks.forEach((b, i) => {
    const child = m.phantom && i >= m.phantom.index ? i + 1 : i;
    if (child >= doc.childCount) return;
    const node = doc.child(child);
    const { body, start } = b;
    if (body.kind === 'para' && node.type.name === 'paragraph')
      out.push({ node, text: body.text, pieces: body.pieces, start });
    else if (body.kind === 'list' && node.type.name === 'list')
      body.items.forEach((item, k) => {
        if (k < node.childCount)
          out.push({ node: node.child(k), text: body.text, pieces: item.pieces, start });
      });
  });
  return out;
}

/** The nearest box that scrolls the view up and down: the window's, if none inside it does. */
function scrollerOf(el: HTMLElement): Element {
  for (let at = el.parentElement; at; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if ((overflowY === 'auto' || overflowY === 'scroll') && at.scrollHeight > at.clientHeight)
      return at;
  }
  return document.scrollingElement ?? document.documentElement;
}

/**
 * What the eye is on: the caret, with focus, or else the first line in sight. `top` measures it
 * again (after a settle) and `was` is where it was.
 */
function eyeOn(view: EditorView): { was: number; top: () => number } | null {
  const at = (pos: number) => () => view.coordsAtPos(pos).top;
  if (view.hasFocus()) {
    const top = at(view.state.selection.head);
    return { was: top(), top };
  }
  const box = scrollerOf(view.dom as HTMLElement);
  const sight = box === document.scrollingElement ? 0 : box.getBoundingClientRect().top;
  for (const line of view.dom.querySelectorAll<HTMLElement>('[data-line]')) {
    const r = line.getBoundingClientRect();
    if (r.bottom <= sight) continue;
    try {
      const top = at(view.posAtDOM(line, 0));
      return { was: top(), top };
    } catch {
      return null;
    }
  }
  return null;
}
