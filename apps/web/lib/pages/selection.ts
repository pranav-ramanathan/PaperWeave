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
//   there while it stays at that place. Explicit fallback clicks carry their row even when the
//   text offset is unchanged.
// - `showChange`: after undo or redo, the caret goes to the edit, the text takes the keyboard,
//   and the editor scrolls just enough to show it (the feel check's edit 10). The file's Yjs
//   history says which source characters changed. The bridge's projection may align a replacement
//   at the far end of a run of identical characters. A selectable block changed by the step
//   (the title block, a restored picture) is selected whole.
import { type Bridge, fromSrc, type Model, toSrc } from '@paperweave/bridge';
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection, Plugin, PluginKey, Selection, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import * as Y from 'yjs';
import { frontOwnerOf } from './nodes/title';
import { findPrintedText, unprintedOf } from './pageone';
import { editsOf, PaperUndo } from './paper';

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

/** The selection as two places in the file's text. */
export function selectionPlace(
  model: Model,
  doc: PMNode,
  selection: Selection,
  destination?: 'source',
) {
  const head = toSrc(model, doc, selection.head, -1);
  const anchor = selection.empty ? head : toSrc(model, doc, selection.anchor, -1);
  if (
    destination === 'source' &&
    selection instanceof NodeSelection &&
    unprintedOf(selection.node) === 'preamble'
  )
    return { anchor, head: anchor };
  return { anchor, head };
}

/** Open a paragraph between blocks without writing to the file until someone types in it. */
export function openParagraphAt(view: EditorView, pos: number) {
  const tr = view.state.tr.insert(pos, view.state.schema.nodes.paragraph.create());
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + 1)).scrollIntoView());
  return true;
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

/** A change of a file, with its endpoints kept through the rest of the step. */
type HistoryRange = {
  text: Y.Text;
  start: Y.RelativePosition;
  end: Y.RelativePosition;
  inserted: boolean;
};

type Projection = { model: Model; doc: PMNode };

/** Select an atom only where its source overlaps an insert, or a removal was inside it. */
function selectionAfter(
  model: Model,
  doc: PMNode,
  from: number,
  to: number,
  before: Projection | null,
): Selection | null {
  const inserted = from < to;
  // Read the last changed character itself, so an insert ending at the next block does not
  // select that block. Deletions at a block boundary give no evidence of a change inside it.
  const at = fromSrc(model, doc, inserted ? to - 1 : to);
  const $at = doc.resolve(at);
  const node = $at.nodeAfter;
  if ($at.depth === 0 && node?.isAtom && NodeSelection.isSelectable(node)) {
    const i = $at.index(0);
    const phantom = model.phantom?.index;
    const block = model.blocks[phantom !== undefined && i > phantom ? i - 1 : i];
    if (block) {
      const start = block.start;
      const end = start + block.body.text.length;
      if (inserted ? start < to && from < end : start < to && to < end) {
        // The printed title can be elsewhere, even though the field's bytes are in this atom.
        const owner =
          before && block.body.kind === 'raw' && block.body.front
            ? frontOwnerOf(model, doc, i, from - start, to - start, before)
            : undefined;
        return NodeSelection.create(doc, owner ?? at);
      }
    }
  }
  const $end = doc.resolve(fromSrc(model, doc, to));
  return (
    findPrintedText($end, -1) ??
    findPrintedText($end, 1) ??
    Selection.findFrom($end, -1, true) ??
    Selection.findFrom($end, 1, true)
  );
}

/** Show the rightmost source change once all the projections of a history step have landed. */
export function showChange(view: () => EditorView, bridge: Bridge, history: Y.UndoManager) {
  const paper = history instanceof PaperUndo ? history : null;
  const pending: HistoryRange[] = [];
  let before: Projection | null = null;
  let queued = false;
  const show = () => {
    queued = false;
    const previous = before;
    before = null;
    const ranges = pending.splice(0);
    if (!ranges.length) return;
    const v = view();
    if (v.isDestroyed || !v.editable || !v.dom.getClientRects().length) return;
    const doc = v.dom.ownerDocument;
    const now = doc.activeElement as HTMLElement | null;
    const elsewhere =
      !!now &&
      now !== doc.body &&
      !v.dom.contains(now) &&
      (now.isContentEditable || now.matches('input, textarea, select'));
    if (elsewhere) return;

    const places = ranges.flatMap(({ text, start, end, inserted }) => {
      if (!text.doc) return [];
      const a = Y.createAbsolutePositionFromRelativePosition(start, text.doc);
      const b = Y.createAbsolutePositionFromRelativePosition(end, text.doc);
      if (!a || !b || a.type !== text || b.type !== text || (inserted && a.index >= b.index))
        return [];
      return paper ? paper.historyPlaces(text, a.index, b.index) : [{ from: a.index, to: b.index }];
    });
    places.sort((a, b) => b.to - a.to || a.from - b.from);
    const model = bridge.model;
    for (const { from, to } of places) {
      const selection = selectionAfter(model, v.state.doc, from, to, previous);
      if (!selection) continue;
      v.focus();
      v.dispatch(v.state.tr.setSelection(selection).scrollIntoView());
      return;
    }
    const removal = places.find(({ from, to }) => from === to);
    if (!removal) return;
    // A paper without body text can map the removed atom's selection onto its neighbor.
    const { doc: projected } = v.state;
    const next = model.blocks.find(({ start }) => start >= removal.to);
    v.focus();
    openParagraphAt(v, next ? fromSrc(model, projected, next.start) : projected.content.size);
  };

  const schedule = () => {
    if (queued) return;
    queued = true;
    queueMicrotask(show);
  };
  const beforeHistory = (tr: Y.Transaction) => {
    // A paper's joined text follows the file histories while their step is still in progress.
    if (before || !(paper ? paper.undoing || paper.redoing : tr.origin === history)) return;
    before = { model: bridge.model, doc: view().state.doc };
    schedule();
  };
  const heard = (text: Y.Text, delta: Y.YTextEvent['delta']) => {
    const edits = editsOf(delta);
    if (edits.length) schedule();
    // A delta's edits start in the old text. The anchors name positions in its new text.
    let shift = 0;
    for (const edit of edits) {
      const from = edit.from + shift;
      const to = from + edit.insert.length;
      shift += edit.insert.length - (edit.to - edit.from);
      const inserted = from < to;
      // Bind the insert's edges to its own characters and a deletion point to its left.
      const start = Y.createRelativePositionFromTypeIndex(text, from, inserted ? 0 : -1);
      const end = inserted ? Y.createRelativePositionFromTypeIndex(text, to, -1) : start;
      pending.push({ text, start, end, inserted });
    }
  };
  const singleFile = (event: Y.YTextEvent, tr: Y.Transaction) => {
    if (tr.origin === history) heard(bridge.ytext, event.delta);
  };
  const sourceDoc = bridge.ytext.doc;
  sourceDoc?.on('beforeTransaction', beforeHistory);
  let unwatch: () => void;
  if (paper) unwatch = paper.observeHistory(heard);
  else {
    bridge.ytext.observe(singleFile);
    unwatch = () => bridge.ytext.unobserve(singleFile);
  }
  return () => {
    sourceDoc?.off('beforeTransaction', beforeHistory);
    unwatch();
    before = null;
    pending.length = 0;
  };
}
