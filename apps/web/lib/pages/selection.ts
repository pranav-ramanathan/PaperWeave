// Pages: where the caret is read from the screen, and where it is put after a step of the history.
//
// - `readScreen`: the browser's selection taken before the event that normally tells the editor.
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
import { NodeSelection, Selection, TextSelection, type Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';

/** Read browser selection changes before the event that normally tells ProseMirror about them. */
export function readScreen(view: EditorView) {
  const observer = (view as unknown as { domObserver: { forceFlush(): void; flush(): void } })
    .domObserver;
  // Flush pending input first, then read the caret if there was no pending input.
  observer.forceFlush();
  observer.flush();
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
