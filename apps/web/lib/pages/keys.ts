// Pages: the keys that move the caret by lines and pages, across slices (DESIGN 3.1 "Keys" and
// "Selection", 4.2; the view spike's finding 3, docs/pages-spike-view.md).
//
// The galley is laid out as one column and shown as many: a slice's blocks are moved onto their
// sheet by an offset, and a paragraph split between slices has its later lines moved by a jump in
// its flow. Where the browser moves the caret by what is laid out, not by what is shown, the
// layout answers instead:
//
// - Up and Down where the next line is in another slice (the foot of a column to the head of the
//   next, a page to the next page): the line after in the text, at the nearest place to the same
//   distance from its column's edge. Inside one slice the browser's own movement is kept.
// - Page Up and Page Down: a screen of lines up or down, at the same distance from the edge, with
//   the view scrolled by as much as the caret moved, so it stays where it was on the screen.
// - Mod+Alt+Up and Down: the head of the page before or after (Up goes to the head of this page
//   first, if the caret is not there yet).
// - Home and End: the first and last place of the line as shown. End stops before the spaces the
//   line ends in: behind them is the next line's first place, drawn there.
// - Mod+Home and Mod+End: the first and last place of the text, as in the visual view.
//
// With Shift each of them extends the selection from its anchor. Each brings the caret into view.
// And tabbed into, the view puts its caret in the text, so that these keys have one to move.
// A box (a display, a float, raw LaTeX) met by Up or Down is selected whole, as the editor does
// with an atom; with Shift it is passed over. The place on a line is found by asking for every
// place on it and taking the nearest: that holds in a line that runs right to left in part, where
// a search by halves would not.
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection, Selection, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import type { Line } from './lines';
import { target } from './slices';
import type { Frame } from './sheets';

/** A row of the layout: block `b`, its row `row` (a line of a text block; a box has one). */
export type Row = { b: number; row: number };

/**
 * What the keys ask of the layout (view.ts gives it, over the layout as it is now). Places are
 * positions in the document; lengths are CSS pixels from the galley's top left corner, which is
 * the first sheet's.
 */
export type KeyLayout = {
  frame: Frame;
  /** How many blocks, and how many rows block `b` has. */
  count(): number;
  rows(b: number): number;
  /** The row a place is on (a place between two lines is the later line's first). */
  rowAt(pos: number): Row;
  /** A text row's line, its part's start and the part's lines; null for a box. */
  line(b: number, row: number): { pos: number; li: number; lines: readonly Line[] } | null;
  /** Where a row is shown: its slice, its column's left edge, its top, and its height. */
  shown(b: number, row: number): { slice: number; x: number; y: number; h: number };
  /** The row slice `k` starts with, or null past the last slice. */
  head(k: number): Row | null;
  slices(): number;
  /** Block `b`'s node and where it starts. */
  block(b: number): { start: number; node: PMNode };
};

/** The first and last place a caret can be on a text row. */
export function rowRange(at: { pos: number; li: number; lines: readonly Line[] }) {
  const line = at.lines[at.li];
  const first = at.pos + line.from;
  // A line that ends inside a word has no place of its own at its end: that is the next line's.
  const last = at.pos + line.to - line.trail - (line.hyphen ? 1 : 0);
  return { first, last: Math.max(first, last) };
}

/** The row after (`dir` 1) or before (-1) a row in the text, or null at either end. */
export function step(L: Pick<KeyLayout, 'count' | 'rows'>, r: Row, dir: 1 | -1): Row | null {
  const row = r.row + dir;
  if (row >= 0 && row < L.rows(r.b)) return { b: r.b, row };
  const b = r.b + dir;
  if (b < 0 || b >= L.count()) return null;
  return { b, row: dir > 0 ? 0 : L.rows(b) - 1 };
}

/** The keys `down` may take. */
const MOVES = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End']);

const isMac = () =>
  typeof navigator !== 'undefined' && /Mac|iP(hone|[oa]d)/.test(navigator.platform);

/** The element that scrolls the view up and down: the nearest that can, else the page. */
function scrollerOf(el: HTMLElement): HTMLElement {
  for (let n = el.parentElement; n; n = n.parentElement) {
    const { overflowY } = getComputedStyle(n);
    if ((overflowY === 'auto' || overflowY === 'scroll') && n.scrollHeight > n.clientHeight + 1)
      return n;
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}

/** The band of the window the scroller shows. */
function band(scroller: HTMLElement) {
  if (scroller === document.scrollingElement) return { top: 0, bottom: window.innerHeight };
  const r = scroller.getBoundingClientRect();
  return { top: Math.max(0, r.top), bottom: Math.min(window.innerHeight, r.bottom) };
}

/**
 * The keys of the view, over the layout `L`: `down` for a key, `watch` for the view's focus, and
 * `moves`, whether a key is one `down` may take (before which the editor's selection should be
 * the one on the screen: the browser may just have moved it, and told the editor only later).
 */
export function pagesKeys(L: KeyLayout) {
  const f = L.frame;
  // Up, Down, Page Up and Page Down keep to one distance from the column's edge while they follow
  // each other: `at` is where the last of them left the caret.
  let goal: { x: number; at: number } | null = null;

  /** The galley's top left corner, in the window. */
  const origin = (view: EditorView) => view.dom.getBoundingClientRect();

  /** Where the caret is drawn, from its column's left edge. */
  const caretX = (view: EditorView, r: Row, head: number) => {
    const { selection } = view.state;
    if (goal && goal.at === head) return goal.x;
    if (selection instanceof NodeSelection) return 0;
    // Behind the spaces a line ends in (see caretRow), the caret is drawn at the end of the row
    // before the one its place starts.
    const own = L.rowAt(head);
    const side = own.b === r.b && own.row === r.row ? 1 : -1;
    return view.coordsAtPos(head, side).left - origin(view).left - L.shown(r.b, r.row).x;
  };

  /**
   * The row the caret is drawn on. After End, or Right past the spaces a line ends in, the caret
   * is behind them: in the text that is the next line's first place, but it is drawn on this line.
   */
  const caretRow = (view: EditorView): Row => {
    const { selection } = view.state;
    if (selection instanceof NodeSelection) return L.rowAt(selection.from);
    const head = selection.head;
    const r = L.rowAt(head);
    const at = L.line(r.b, r.row);
    if (!at || at.li === 0 || head !== at.pos + at.lines[at.li].from) return r;
    if (at.lines[at.li - 1].trail === 0) return r;
    const sel = view.dom.ownerDocument.getSelection();
    const node = sel?.focusNode;
    if (node?.nodeType === 3 && sel!.focusOffset === (node as Text).length)
      return { b: r.b, row: r.row - 1 };
    return r;
  };

  /** The place on a text row nearest to `x` from its column's edge. */
  const nearest = (view: EditorView, r: Row, x: number) => {
    const at = L.line(r.b, r.row)!;
    const { first, last } = rowRange(at);
    const want = origin(view).left + L.shown(r.b, r.row).x + x;
    let best = first;
    let off = Infinity;
    for (let pos = first; pos <= last; pos++) {
      const d = Math.abs(view.coordsAtPos(pos, pos === first ? 1 : -1).left - want);
      if (d < off) [best, off] = [pos, d];
    }
    return best;
  };

  /** Put the selection's head at `to` (keeping its anchor with Shift), and the caret in view. */
  const go = (view: EditorView, to: number, shift: boolean) => {
    const { doc, selection } = view.state;
    const sel = TextSelection.create(doc, shift ? selection.anchor : to, to);
    view.dispatch(view.state.tr.setSelection(sel).scrollIntoView());
    return true;
  };

  /** The first text row from `r` on in direction `dir`, passing over boxes. */
  const textRow = (r: Row | null, dir: 1 | -1) => {
    while (r && !L.line(r.b, r.row)) r = step(L, r, dir);
    return r;
  };

  /** Up and Down: only where the next row is in another slice. */
  const vertical = (view: EditorView, dir: 1 | -1, shift: boolean) => {
    const here = caretRow(view);
    let next = step(L, here, dir);
    if (!next) return false;
    const from = L.shown(here.b, here.row);
    if (from.slice === L.shown(next.b, next.row).slice) return false;
    const { selection } = view.state;
    const x = caretX(view, here, selection.head);
    if (!L.line(next.b, next.row)) {
      const { node, start } = L.block(next.b);
      if (!shift && node.isAtom && NodeSelection.isSelectable(node)) {
        const sel = NodeSelection.create(view.state.doc, start);
        view.dispatch(view.state.tr.setSelection(sel).scrollIntoView());
        goal = { x, at: sel.head };
        return true;
      }
      next = textRow(next, dir);
      if (!next) return false;
    }
    const to = nearest(view, next, x);
    goal = { x, at: to };
    return go(view, to, shift);
  };

  /**
   * Page Up and Page Down: as many rows of text as fill a screen, less two that stay in sight, as
   * a browser keeps some of what was there. Counted in rows, not in pixels, so that the room
   * between two sheets is not counted as text and Page Up takes back what Page Down did. The
   * view moves as far as the caret is shown to move, so the caret stays where it was on the
   * screen.
   */
  const screen = (view: EditorView, dir: 1 | -1, shift: boolean) => {
    const { selection, doc } = view.state;
    const here = caretRow(view);
    const x = caretX(view, here, selection.head);
    const scroller = scrollerOf(view.dom);
    const { top, bottom } = band(scroller);
    const by = Math.max(f.lineH, bottom - top - 2 * f.lineH);
    let to: Row | null = null;
    let sum = 0;
    for (let r = step(L, here, dir); r; r = step(L, r, dir)) {
      const { h } = L.shown(r.b, r.row);
      if (to && sum + h > by) break;
      sum += h;
      if (L.line(r.b, r.row)) to = r;
    }
    let pos: number;
    if (to) {
      pos = nearest(view, to, x);
      goal = { x, at: pos };
    } else {
      // No row further that way: to the edge of the text.
      const edge = Selection.findFrom(doc.resolve(dir > 0 ? doc.content.size : 0), -dir, true);
      if (!edge || edge.head === selection.head) return false;
      pos = edge.head;
      to = L.rowAt(pos);
    }
    scroller.scrollTop += L.shown(to.b, to.row).y - L.shown(here.b, here.row).y;
    return go(view, pos, shift);
  };

  /** Mod+Alt+Up and Down: the head of the page before or after. */
  const byPage = (view: EditorView, dir: 1 | -1, shift: boolean) => {
    const { selection } = view.state;
    const here = caretRow(view);
    const page = target(L.shown(here.b, here.row).slice, f).page;
    const headOf = (p: number) => {
      const r = textRow(L.head(p * f.cols), 1);
      return r ? rowRange(L.line(r.b, r.row)!).first : null;
    };
    const pages = Math.ceil(L.slices() / f.cols);
    let to: number | null;
    if (dir > 0) to = page + 1 < pages ? headOf(page + 1) : null;
    else {
      to = headOf(page);
      if (to === null || to >= selection.head) to = page > 0 ? headOf(page - 1) : to;
    }
    if (to === null) {
      // From the last page on, the end of the text.
      const { doc } = view.state;
      const edge = Selection.findFrom(doc.resolve(dir > 0 ? doc.content.size : 0), -dir, true);
      if (!edge) return false;
      to = edge.head;
    }
    goal = null;
    return go(view, to, shift);
  };

  /** Home and End on the line as shown. */
  const lineEdge = (view: EditorView, end: boolean, shift: boolean) => {
    if (!(view.state.selection instanceof TextSelection)) return false;
    const r = caretRow(view);
    const at = L.line(r.b, r.row);
    if (!at) return false;
    const line = at.lines[at.li];
    // A paragraph's last line ends at the paragraph's end, and a line that ends inside a word has
    // no place of its own at its end: the browser's End is right there.
    if (end && (at.li === at.lines.length - 1 || line.hyphen)) return false;
    goal = null;
    return go(view, end ? at.pos + line.to - line.trail : at.pos + line.from, shift);
  };

  /** Mod+Home and Mod+End: the first and last place of the text. */
  const textEdge = (view: EditorView, end: boolean, shift: boolean) => {
    const { doc } = view.state;
    const edge = Selection.findFrom(doc.resolve(end ? doc.content.size : 0), end ? -1 : 1, true);
    if (!edge) return false;
    goal = null;
    return go(view, edge.head, shift);
  };

  /** Take a key the layout answers, and say whether it did (the editor and browser have the rest). */
  const down = (view: EditorView, event: KeyboardEvent): boolean => {
    if (view.composing || !L.count()) return false;
    const mod = isMac() ? event.metaKey : event.ctrlKey;
    const other = isMac() ? event.ctrlKey : event.metaKey;
    const shift = event.shiftKey;
    if (other) return false;
    const { key } = event;
    if (mod && event.altKey) {
      if (key === 'ArrowDown') return byPage(view, 1, shift);
      if (key === 'ArrowUp') return byPage(view, -1, shift);
      return false;
    }
    if (event.altKey) return false;
    if (mod) {
      if (key === 'Home') return textEdge(view, false, shift);
      if (key === 'End') return textEdge(view, true, shift);
      return false;
    }
    switch (key) {
      case 'ArrowDown':
        return vertical(view, 1, shift);
      case 'ArrowUp':
        return vertical(view, -1, shift);
      case 'PageDown':
        return screen(view, 1, shift);
      case 'PageUp':
        return screen(view, -1, shift);
      case 'Home':
        return lineEdge(view, false, shift);
      case 'End':
        return lineEdge(view, true, shift);
      default:
        return false;
    }
  };

  /**
   * Tabbed into, the view has the keyboard, but the browser may have nowhere to put a caret: a
   * file begins with its preamble, which is not text. The editor then assumes there is nothing to
   * do, and the arrow keys do nothing either. So the caret is put where the editor's own
   * selection is, as the visual view does. Only when the keyboard brought the focus: a press puts
   * the caret where it was, and is left alone. Returns what undoes it.
   */
  const watch = (view: EditorView) => {
    let byPointer = 0;
    const pointer = () => (byPointer = Date.now());
    const focus = () => {
      if (Date.now() - byPointer < 500) return;
      requestAnimationFrame(() => {
        if (view.isDestroyed || !view.hasFocus() || Date.now() - byPointer < 500) return;
        const sel = view.dom.ownerDocument.getSelection();
        if (sel?.anchorNode && view.dom.contains(sel.anchorNode)) return;
        view.focus();
      });
    };
    view.dom.addEventListener('pointerdown', pointer, true);
    view.dom.addEventListener('focus', focus);
    return () => {
      view.dom.removeEventListener('pointerdown', pointer, true);
      view.dom.removeEventListener('focus', focus);
    };
  };

  return { down, watch, moves: (event: KeyboardEvent) => MOVES.has(event.key) };
}
