// A wrapped line has two visual caret boxes at one text offset: after the space above and before
// the first letter below. ProseMirror writes the former by default. Keep the latter when a person
// clicks it, including when the paragraph is redrawn under the caret.
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';

/** The editor's watch on the page (prosemirror-view's `DOMObserver`): what is used of it here. */
type Observer = {
  forceFlush(): void;
  flush(): void;
  disconnectSelection(): void;
  connectSelection(): void;
  setCurSelection(): void;
};
const observerOf = (view: EditorView) => (view as unknown as { domObserver: Observer }).domObserver;

/** Read browser selection changes before the event that normally tells ProseMirror about them. */
export function readScreen(view: EditorView) {
  const observer = observerOf(view);
  // Flush pending input first, then read the caret if there was no pending input.
  observer.forceFlush();
  observer.flush();
}

type Point = { node: Node; offset: number };
const same = (a: Point, b: Point) => a.node === b.node && a.offset === b.offset;

/** Where a caret at `p` is drawn: the box the selection reports for it (none in an element). */
function boxAt(p: Point) {
  const range = p.node.ownerDocument!.createRange();
  range.setStart(p.node, p.offset);
  return range.getClientRects()[0] ?? null;
}

/** A press whose caret position Pages chose, including an equal text offset on the other row. */
export const caretClick = new PluginKey<{ y: number } | null>('pages-caret-click');

const onRow = (y: number | null, box: DOMRect | null) =>
  y !== null && box !== null && y >= box.top && y < box.bottom;

/**
 * Draws a caret put by a press at the wrap of a line on the line pressed on, and keeps it there
 * while it stays at that place (see the head of the file). Returns the plugin that does it.
 */
export function keepSide() {
  /** Where the last press was (its height in the window), until the caret moves or a key is pressed. */
  let press: number | null = null;
  /** Where in the text a caret is kept at the start of the line below. */
  let kept: number | null = null;
  return new Plugin<{ y: number } | null>({
    key: caretClick,
    state: {
      init: () => null,
      apply(tr, previous) {
        const click = tr.getMeta(caretClick) as { y: number } | undefined;
        return click ?? (tr.selectionSet ? null : previous);
      },
    },
    // Carried through changes of the text (a co-author's); a caret put anywhere ends it.
    appendTransaction(trs) {
      for (const tr of trs)
        if (kept !== null) kept = tr.selectionSet ? null : tr.mapping.map(kept, -1);
      return null;
    },
    view: (view) => {
      // Heard before the editor and the page (`beside`, view.ts) put the caret for it.
      const doc = view.dom.ownerDocument;
      const pressed = (event: MouseEvent) =>
        void (press = event.button === 0 ? event.clientY : null);
      const key = () => void (press = null);
      const blur = () => {
        press = null;
        kept = null;
      };
      doc.addEventListener('mousedown', pressed, true);
      doc.addEventListener('keydown', key, true);
      view.dom.addEventListener('blur', blur);
      return {
        update(view, prev) {
          const { selection } = view.state;
          const moved = !prev.selection.eq(selection);
          const click = caretClick.getState(view.state);
          const picked = click && click !== caretClick.getState(prev) ? click : null;
          const y = picked?.y ?? (moved ? press : null);
          if (moved || picked) press = null;
          if (
            !view.hasFocus() ||
            !(selection instanceof TextSelection) ||
            !selection.empty ||
            view.composing ||
            view.state.storedMarks
          ) {
            kept = null;
            return;
          }
          const pos = selection.head;
          if (kept !== pos) kept = null;
          // Nothing to do (nor to measure) for a caret moved by a key or kept by nothing.
          if (y === null && kept === null) return;
          // The start of what follows the place (a text), where it is not where the editor
          // writes a caret (the end of what is before it).
          let after: Point;
          let before: Point;
          try {
            after = view.domAtPos(pos, 1);
            before = view.domAtPos(pos, -1);
            if (after.node.nodeType !== 3 || same(after, before)) return;
          } catch {
            return;
          }
          // A caret a press just put there: kept at the start of the line below if it was pressed
          // on that line.
          const below = boxAt(after);
          if (onRow(y, below)) kept = pos;
          const above = picked && kept === null ? boxAt(before) : null;
          const point = kept !== null && below ? after : onRow(y, above) ? before : null;
          const row = point === after ? below : above;
          if (!point || !row) return;
          const sel = doc.getSelection();
          if (!sel?.focusNode || !sel.isCollapsed || !view.dom.contains(sel.focusNode)) return;
          const at = { node: sel.focusNode, offset: sel.focusOffset };
          if (same(at, point)) return;
          // Drawn on that line all the same (at the start of a mark, say): left as it is.
          const now = boxAt(at);
          if (now && Math.abs(now.top - row.top) < (row.bottom - row.top) / 2) return;
          const observer = observerOf(view);
          observer.disconnectSelection();
          sel.collapse(point.node, point.offset);
          observer.setCurSelection();
          observer.connectSelection();
        },
        destroy() {
          doc.removeEventListener('mousedown', pressed, true);
          doc.removeEventListener('keydown', key, true);
          view.dom.removeEventListener('blur', blur);
        },
      };
    },
  });
}
