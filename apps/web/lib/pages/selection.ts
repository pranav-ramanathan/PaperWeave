// Pages: where the caret is read from the screen and drawn, and where it is put after a step of
// the history.
//
// - `readScreen`: the browser's selection taken before the event that normally tells the editor.
// - `keepSide`: where a paragraph wraps onto its next line, one place in the text is two on the
//   screen: after the last space of the line above, at its right edge, and before the first
//   letter of the line below, at its left edge. The editor writes a caret at such a place as the
//   first (`domAtPos(pos, -1)`, prosemirror-view's `selectionToDOM`). Where the paragraph wraps its
//   lines itself (a paragraph typed in, until its build lands: no element at its line ends,
//   `lineDecorations` in lines.ts), a click before the first word of a line got the first too: the
//   caret was drawn at the end of the line above (the feel check's edit 3). Where a build set the
//   lines, the editor writes it after the element that ends the line above, a place with no box of
//   its own, whenever the paragraph under the caret is drawn again (`chromeKludge`,
//   prosemirror-view's `updateStateInner`), as it is when a build lands. So a caret a press put at
//   such a place, pressed on the line below, is put before that line's first letter, and kept
//   there while it stays at that place.
// - `showChange`: an undo or a redo changes the text where the change was made, which can be
//   pages away from what the person is looking at, and the editor's own selection is only carried
//   along through it (the history is Yjs's, `PagesSource.undo`, shared with the source view, not
//   the editor's). The view stayed where it was, and pressed in the title's field the keys stayed
//   there, whatever text they changed (the feel check's edit 10). After a step now, the caret goes
//   to the end of what it changed, the text takes the keyboard, and the change is brought into view
//   if it is not in view already, as an editor does (`handleScrollToSelection`, view.ts: the least
//   scroll that shows it). A block the step changed whole (the title block, a picture's block) is
//   selected whole, as Escape from its field leaves it.
import type { Node as PMNode } from '@tiptap/pm/model';
import {
  NodeSelection,
  Plugin,
  Selection,
  TextSelection,
  type Transaction,
} from '@tiptap/pm/state';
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

/**
 * Draws a caret put by a press at the wrap of a line on the line pressed on, and keeps it there
 * while it stays at that place (see the head of the file). Returns the plugin that does it.
 */
export function keepSide() {
  /** Where the last press was (its height in the window), until the caret moves or a key is pressed. */
  let press: number | null = null;
  /** Where in the text a caret is kept at the start of the line below. */
  let kept: number | null = null;
  return new Plugin({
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
      doc.addEventListener('mousedown', pressed, true);
      doc.addEventListener('keydown', key, true);
      return {
        update(view, prev) {
          const { selection } = view.state;
          const moved = !prev.selection.eq(selection);
          const y = moved ? press : null;
          if (moved) press = null;
          if (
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
          try {
            after = view.domAtPos(pos, 1);
            if (after.node.nodeType !== 3 || same(after, view.domAtPos(pos, -1))) return;
          } catch {
            return;
          }
          // A caret a press just put there: kept at the start of the line below if it was pressed
          // on that line.
          const below = boxAt(after);
          if (y !== null && below && y >= below.top && y < below.bottom) kept = pos;
          if (kept === null || !below) return;
          const sel = doc.getSelection();
          if (!sel?.focusNode || !sel.isCollapsed || !view.dom.contains(sel.focusNode)) return;
          const at = { node: sel.focusNode, offset: sel.focusOffset };
          if (same(at, after)) return;
          // Drawn on that line all the same (at the start of a mark, say): left as it is.
          const now = boxAt(at);
          if (now && Math.abs(now.top - below.top) < (below.bottom - below.top) / 2) return;
          const observer = observerOf(view);
          observer.disconnectSelection();
          sel.collapse(after.node, after.offset);
          observer.setCurSelection();
          observer.connectSelection();
        },
        destroy() {
          doc.removeEventListener('mousedown', pressed, true);
          doc.removeEventListener('keydown', key, true);
        },
      };
    },
  });
}

/** A stretch of the document: what a step of the history changed. */
export type Span = { from: number; to: number };

/**
 * `span`, of the document before `tr`, in the document after it; with what `tr` changed added to
 * it where `grow` (a transaction of the step itself).
 */
export function spanAfter(tr: Transaction, span: Span | null, grow = true): Span | null {
  let out = span;
  for (const map of tr.mapping.maps) {
    if (out) out = { from: map.map(out.from, -1), to: map.map(out.to, 1) };
    if (grow)
      map.forEach((_a, _b, from, to) => {
        out = out ? { from: Math.min(out.from, from), to: Math.max(out.to, to) } : { from, to };
      });
  }
  return out;
}

/** Where the caret goes after a step of the history that changed `span` (see the head of the file). */
export function selectionAfter(doc: PMNode, span: Span): Selection {
  const to = Math.max(0, Math.min(span.to, doc.content.size));
  const from = Math.max(0, Math.min(span.from, to));
  const node = doc.nodeAt(from);
  if (
    node?.isBlock &&
    node.isAtom &&
    from + node.nodeSize >= to &&
    NodeSelection.isSelectable(node)
  )
    return NodeSelection.create(doc, from);
  const $to = doc.resolve(to);
  if ($to.parent.inlineContent) return TextSelection.create(doc, to);
  return Selection.near($to, -1);
}

/** A history, as `PagesSource.undo` is: it says while it is taking a step back or forward. */
export type Steps = { undoing: boolean; redoing: boolean };

/**
 * After each step of `history` that changed the text: the caret at the change, the keyboard in
 * the text, the change in view (see the head of the file). Not while the keyboard is in another
 * editor outside the pages (the source view takes steps of the same history), nor while the pages
 * are not shown. Returns what is to hear of every transaction the view applies.
 */
export function showChange(view: () => EditorView, history: Steps) {
  let span: Span | null = null;
  const show = () => {
    const changed = span;
    span = null;
    const v = view();
    if (!changed || v.isDestroyed || !v.editable || !v.dom.getClientRects().length) return;
    const doc = v.dom.ownerDocument;
    const now = doc.activeElement as HTMLElement | null;
    const elsewhere =
      !!now &&
      now !== doc.body &&
      !v.dom.contains(now) &&
      (now.isContentEditable || now.matches('input, textarea, select'));
    if (elsewhere) return;
    v.focus();
    v.dispatch(v.state.tr.setSelection(selectionAfter(v.state.doc, changed)).scrollIntoView());
  };
  return (tr: Transaction) => {
    if (!tr.docChanged) return;
    const stepping = history.undoing || history.redoing;
    // The step reaches the view as one or more changes while it is taken (one a file, in a paper
    // of several): it is shown once it has been taken whole, before the browser draws.
    if (stepping && !span) queueMicrotask(show);
    if (stepping || span) span = spanAfter(tr, span, stepping);
  };
}
