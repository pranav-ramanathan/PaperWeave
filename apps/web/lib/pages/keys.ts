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
// - Page Up and Page Down: the view moves by nine tenths of a screen, and the caret goes to the
//   line now where it was on the screen, at the same distance from the edge; a new page is said.
// - Mod+Alt+Up and Down: the head of the page before or after (Up goes to the head of this page
//   first, if the caret is not there yet).
// - Home and End: the first and last place of the line as shown. End stops before the spaces the
//   line ends in: behind them is the next line's first place, drawn there. On a line that ends
//   inside a word (a hyphen TeX put there), End goes to the end of the word, on the next line.
// - Mod+Home and Mod+End: the first and last place of the text, as in the visual view.
// - At either end of the paper the four vertical keys stop: the caret goes to the first or last
//   place of the text, and "Start of paper" or "End of paper" is said (G1-F12). A box beyond the
//   first or last line (the title, a table) is still reached by Up and Down and selected whole;
//   pressed on from it, the box stays selected and the end is said. The browser's own
//   move there took its selection out of the text, into the page's script elements, while the
//   text kept the focus, and what was typed went nowhere.
// - Up and Down pass over the blocks that print nothing (the end of the abstract, a label under
//   a heading, the bibliography style): they take no room, and a stop on one is a stop where
//   the caret is not drawn. Page jumps say "Page n of m" and bring the caret's line to the upper
//   third of the view.
// - In the reading layout (the galley shown as it is laid out, one column the browser wraps) the
//   browser's own moves are right, and are kept, but not at the ends of the paper: there the
//   stops above hold too (G1-F17), and Mod+Home and Mod+End are the layout's. Up and Down from a
//   block's first or last line pass over what prints nothing and select a box whole; Page Up and
//   Down go to the end of the text once it is less than a screen away.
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
import { scrollBy, scrollerOf, sight } from './eye';
import { ATOM, type Line, wordEnd } from './lines';
import { findPrintedText, textAtEdge, unprintedOf } from './pageone';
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
  /** Lay out now what the view has just been scrolled to (it is drawn on an estimate until). */
  sync?(): void;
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

/** The band of the window the scroller shows text in, below the bars stuck over it (eye.ts). */
const band = sight;

/**
 * The keys of the view, over the layout `L`: `down` for a key, `watch` for the view's focus, and
 * `moves`, whether a key is one `down` may take (before which the editor's selection should be
 * the one on the screen: the browser may just have moved it, and told the editor only later).
 */
export function pagesKeys(
  L: KeyLayout,
  say: (message: string) => void = () => {},
  inWhole: (node: PMNode, pos: number) => boolean = () => false,
) {
  const f = L.frame;
  /**
   * Block `b` prints nothing of its own: nothing at all (a label), or it is drawn only as part of
   * a whole (`inWhole`: a theorem's `\begin` and `\end` lines, drawn as its head and as nothing,
   * P32). The keys pass over it.
   */
  const nothing = (b: number) => {
    const { node, start } = L.block(b);
    return !!unprintedOf(node) || inWhole(node, start);
  };
  // Up, Down, Page Up and Page Down keep to one distance from the column's edge while they follow
  // each other: `at` is where the last of them left the caret.
  let goal: { x: number; at: number } | null = null;
  // The last Page Up or Down: which way, where it left the caret, where from and at what height
  // in the window, and the text it was in (`screen`).
  let back: { dir: 1 | -1; at: number; from: number; y: number; doc: PMNode } | null = null;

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

  /** A valid inline text position at `pos`, or the nearest one in `dir` when `pos` is not inline. */
  const inlinePos = (doc: PMNode, pos: number, dir: 1 | -1): number | null => {
    const $at = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)));
    if ($at.parent.inlineContent) return $at.pos;
    return findPrintedText($at, dir)?.head ?? Selection.findFrom($at, dir, true)?.head ?? null;
  };

  /** Put the selection's head at `to` (keeping its anchor with Shift), and the caret in view. */
  const go = (view: EditorView, to: number, shift: boolean, scroll = true) => {
    const { doc, selection } = view.state;
    const head = inlinePos(doc, to, to >= selection.head ? 1 : -1);
    if (head === null) return false;
    let anchor = head;
    if (shift) {
      if (selection instanceof NodeSelection) {
        const up = head <= selection.from;
        const resolved = inlinePos(doc, up ? selection.to : selection.from, up ? 1 : -1);
        if (resolved === null) return true;
        anchor = resolved;
      } else {
        const resolved = inlinePos(doc, selection.anchor, head <= selection.anchor ? -1 : 1);
        if (resolved === null) return false;
        anchor = resolved;
      }
    }
    const $anchor = doc.resolve(anchor);
    const $head = doc.resolve(head);
    if (!$anchor.parent.inlineContent || !$head.parent.inlineContent) return false;
    const sel = TextSelection.create(doc, anchor, head);
    const tr = view.state.tr.setSelection(sel);
    view.dispatch(scroll ? tr.scrollIntoView() : tr);
    return true;
  };

  /** Scroll the view so that the caret's line is in the upper third of what it shows. */
  const lineToUpperThird = (view: EditorView) => {
    const scroller = scrollerOf(view.dom);
    // A fifth of the way down the scroller's box, and never under the bars stuck over its top.
    const { top } = band(scroller);
    const box =
      scroller === document.scrollingElement || scroller === document.documentElement
        ? { top: 0, bottom: window.innerHeight }
        : scroller.getBoundingClientRect();
    const want = Math.max(top + f.lineH, box.top + (box.bottom - box.top) / 5);
    // Sheets far from the view are laid out on an estimate until they are drawn (content-
    // visibility): after a long scroll the line is not where it was measured. Measure again.
    for (let i = 0; i < 4; i++) {
      const by = view.coordsAtPos(view.state.selection.head).top - want;
      if (Math.abs(by) < 2) break;
      scroller.scrollTop += by;
    }
  };

  /** The first text row from `r` on in direction `dir`, passing over boxes. */
  const textRow = (r: Row | null, dir: 1 | -1) => {
    while (r && !L.line(r.b, r.row)) r = step(L, r, dir);
    return r;
  };

  /** The row from `r` on in direction `dir` that is not a block that prints nothing, if any. */
  const printed = (r: Row | null, dir: 1 | -1) => {
    let skipped = false;
    while (r && nothing(r.b)) {
      skipped = true;
      r = step(L, r, dir);
    }
    return { row: r, skipped };
  };

  /** The first (`dir` -1) or last place of the text. */
  const edgeOf = (view: EditorView, dir: 1 | -1) => textAtEdge(view.state.doc, dir > 0);

  /**
   * The caret has no further to go that way (no row, not even a box, lies beyond): it goes to the
   * first or last place of the text (a selected box stays selected, so that Up from the title box
   * and Down from an end box are not lost), and the page says so. Taken always, so that the browser has no
   * move of its own to take the selection out of the text.
   */
  const stop = (view: EditorView, dir: 1 | -1, shift: boolean) => {
    const edge = edgeOf(view, dir);
    goal = null;
    if (edge && view.state.selection instanceof TextSelection) go(view, edge.head, shift);
    say(dir > 0 ? 'End of paper' : 'Start of paper');
    return true;
  };

  /** Up and Down: where the next row is in another slice, or what prints nothing is passed over. */
  const vertical = (view: EditorView, dir: 1 | -1, shift: boolean) => {
    const here = caretRow(view);
    const after = step(L, here, dir);
    const { row: next0, skipped } = printed(after, dir);
    // No row further that way (what is left prints nothing): the end of the paper. A box that is
    // further on is not the end: it is reached, and selected whole, as ever.
    if (!next0) return stop(view, dir, shift);
    let next: Row | null = next0;
    const from = L.shown(here.b, here.row);
    const { selection } = view.state;
    const box = selection instanceof NodeSelection && selection.node.isBlock;
    if (!skipped && !box && from.slice === L.shown(next.b, next.row).slice) return false;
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
   * Page Up and Page Down: one screen, as a browser moves (G1-F28). The view is scrolled by nine
   * tenths of what it shows below the bars that stay on screen, so a line of what was shown is
   * still in sight, and the caret goes to the line now at the height it was drawn at, as near the
   * same distance from the column's edge as there is: it stays where it was on the screen. When
   * the page the caret is on changes, its number is said. Where the view can scroll no further
   * that way, the caret goes to the edge of the text, and the end is said. Before, the caret was
   * moved by a screen's worth of rows and the view after it: the room between sheets and around
   * the pictures was not counted, and one press moved 1211 px in a 751 px view, past a theorem,
   * a figure and a section never shown (keyboard-sr F6).
   */
  const screen = (view: EditorView, dir: 1 | -1, shift: boolean) => {
    const { selection, doc } = view.state;
    // Straight back the other way: the view and the caret go back to where they were, so that
    // Page Up takes back what Page Down did, whatever the caret was moved past.
    // (Put back at the height it was drawn at, in case a page laid out since moved it.)
    if (back && back.dir === -dir && back.at === selection.head && back.doc === doc) {
      const { from, y } = back;
      back = null;
      const pageAt = (pos: number) => {
        const r = L.rowAt(pos);
        return target(L.shown(r.b, r.row).slice, f).page;
      };
      const leaving = pageAt(selection.head);
      goal = null;
      go(view, from, shift, false);
      scrollBy(scrollerOf(view.dom), view.coordsAtPos(from).top - y);
      const now = pageAt(from);
      if (now !== leaving) say(`Page ${now + 1} of ${Math.ceil(L.slices() / f.cols)}`);
      return true;
    }
    back = null;
    const here = caretRow(view);
    const x = caretX(view, here, selection.head);
    const scroller = scrollerOf(view.dom);
    const shown = sight(scroller);
    const pages = Math.ceil(L.slices() / f.cols);
    const pageOf = (r: Row) => target(L.shown(r.b, r.row).slice, f).page;
    // At the edge of the text already: that is the end of the paper, and nothing moves.
    const edge = edgeOf(view, dir);
    if (edge && edge.head === selection.head) return stop(view, dir, shift);
    // Where the caret is drawn in the window, before the view moves.
    const caret = view.coordsAtPos(selection.head);
    const was = scroller.scrollTop;
    const from = selection.head;
    scrollBy(scroller, dir * Math.max(f.lineH, 0.9 * (shown.bottom - shown.top)));
    /** No further that way: to the edge of the text, and the end is said. */
    const toEdge = () => {
      if (!edge) return false;
      goal = null;
      go(view, edge.head, shift);
      say(dir > 0 ? 'End of paper' : 'Start of paper');
      return true;
    };
    if (Math.abs(scroller.scrollTop - was) < 1) return toEdge();
    // The lines now in view are looked for where they are drawn: a page far from the screen was
    // drawn on an estimate, and laid out only once scrolled to (far.ts), a frame later.
    L.sync?.();
    // The place now drawn where the caret was, as a browser finds it: under the same point, or
    // the first text past it the way the page went (past the room between two sheets, a picture,
    // the space round a heading), or else the nearest the other way.
    const at = (top: number) => {
      if (top < shown.top || top > shown.bottom) return null;
      const hit = view.posAtCoords({ left: caret.left, top });
      if (!hit) return null;
      const { parent } = doc.resolve(hit.pos);
      return parent.inlineContent && !unprintedOf(parent) ? hit.pos : null;
    };
    const y = (caret.top + caret.bottom) / 2;
    const span = shown.bottom - shown.top;
    let pos: number | null = null;
    for (let d = 0; pos === null && d < span; d += f.lineH / 2) pos = at(y + dir * d);
    for (let d = 0; pos === null && d < span; d += f.lineH / 2) pos = at(y - dir * d);
    // Nothing past the caret's place that way (the text ends on the screen): its edge.
    if (pos === null || (dir > 0 ? pos <= selection.head : pos >= selection.head)) return toEdge();
    const to = L.rowAt(pos);
    goal = { x, at: pos };
    go(view, pos, shift, false);
    back = { dir, at: pos, from, y: caret.top, doc };
    const page = pageOf(to);
    if (page !== pageOf(here)) say(`Page ${page + 1} of ${pages}`);
    return true;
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
      const edge = edgeOf(view, dir);
      if (!edge) return false;
      to = edge.head;
    }
    goal = null;
    go(view, to, shift, false);
    lineToUpperThird(view);
    const at = L.rowAt(to);
    say(`Page ${target(L.shown(at.b, at.row).slice, f).page + 1} of ${pages}`);
    return true;
  };

  /** Home and End on the line as shown. */
  const lineEdge = (view: EditorView, end: boolean, shift: boolean) => {
    if (!(view.state.selection instanceof TextSelection)) return false;
    const r = caretRow(view);
    const at = L.line(r.b, r.row);
    if (!at) return false;
    const line = at.lines[at.li];
    goal = null;
    // Native End can leave the caret in place on macOS. Use the paragraph's end explicitly.
    if (end && at.li === at.lines.length - 1) return go(view, at.pos + line.to, shift);
    if (end && line.citation) return go(view, at.pos + line.to + 1, shift);
    // A line that ends inside a word (its hyphen is the style sheet's) ends, for End, where the
    // word does, on the line below (G1-F31): the browser's End put the caret after "dura", and
    // what was typed went into "durability".
    if (end && line.hyphen) {
      const block = view.state.doc.resolve(at.pos).parent;
      const text = block.textBetween(0, block.content.size, undefined, ATOM);
      return go(view, at.pos + wordEnd(text, line.to), shift);
    }
    return go(view, end ? at.pos + line.to - line.trail : at.pos + line.from, shift);
  };

  /** Mod+Home and Mod+End: the first and last place of the text. */
  const textEdge = (view: EditorView, end: boolean, shift: boolean) => {
    const edge = textAtEdge(view.state.doc, end);
    if (!edge) return false;
    goal = null;
    return go(view, edge.head, shift);
  };

  /**
   * The next block from block `b` in direction `dir` that prints something, and whether any that
   * print nothing were passed over; null past the last (or first) block.
   */
  const nextPrinted = (b: number, dir: 1 | -1) => {
    let skipped = false;
    for (let n = b + dir; n >= 0 && n < L.count(); n += dir) {
      if (!nothing(n)) return { b: n, skipped };
      skipped = true;
    }
    return null;
  };

  /**
   * As laid out (the reading layout, P44a): Up and Down. Inside a block, and from one text block
   * to the next, the browser's own move is right. From a block's first or last line the layout's
   * blocks answer: what prints nothing is passed over, a box is selected whole, and past the
   * last (or first) block the caret stops (G1-F17: there the browser took the selection out of
   * the text, into the page's scripts or onto "Skip to the text").
   */
  const verticalLaidOut = (view: EditorView, dir: 1 | -1, shift: boolean) => {
    const { selection } = view.state;
    const box = selection instanceof NodeSelection && selection.node.isBlock;
    if (!box && !view.endOfTextblock(dir > 0 ? 'down' : 'up')) return false;
    const next = nextPrinted(L.rowAt(selection.from).b, dir);
    if (!next) return stop(view, dir, shift);
    const { node, start } = L.block(next.b);
    if (!node.isTextblock) {
      if (shift || !node.isAtom || !NodeSelection.isSelectable(node)) return false;
      goal = null;
      const sel = NodeSelection.create(view.state.doc, start);
      view.dispatch(view.state.tr.setSelection(sel).scrollIntoView());
      return true;
    }
    if (!next.skipped && !box) return false;
    goal = null;
    return go(view, dir > 0 ? start + 1 : start + node.nodeSize - 1, shift);
  };

  /**
   * As laid out: Page Up and Page Down are the browser's, until the end of the paper is less than
   * a screen away: then they go to its last (or first) place and say so, and from there they stop.
   */
  const screenLaidOut = (view: EditorView, dir: 1 | -1, shift: boolean) => {
    const { selection } = view.state;
    const edge = edgeOf(view, dir);
    if (!edge) return false;
    if (selection instanceof NodeSelection && selection.node.isBlock) {
      if (!nextPrinted(L.rowAt(selection.from).b, dir)) return stop(view, dir, shift);
    } else if (edge.head === selection.head) return stop(view, dir, shift);
    const { top, bottom } = band(scrollerOf(view.dom));
    const caret = view.coordsAtPos(selection.head);
    const end = view.coordsAtPos(edge.head);
    if ((dir > 0 ? end.bottom - caret.bottom : caret.top - end.top) > bottom - top) return false;
    goal = null;
    go(view, edge.head, shift);
    say(dir > 0 ? 'End of paper' : 'Start of paper');
    return true;
  };

  /**
   * Take a key the layout answers, and say whether it did (the editor and browser have the rest).
   * `laidOut`: the galley is shown as it is laid out (the reading layout), where only the ends of
   * the paper and of the text are the layout's to answer.
   */
  const down = (view: EditorView, event: KeyboardEvent, laidOut = false): boolean => {
    if (view.composing || !L.count()) return false;
    const mod = isMac() ? event.metaKey : event.ctrlKey;
    const other = isMac() ? event.ctrlKey : event.metaKey;
    const shift = event.shiftKey;
    if (other) return false;
    const { key } = event;
    if (laidOut) {
      if (event.altKey) return false;
      if (mod)
        return key === 'Home' || key === 'End' ? textEdge(view, key === 'End', shift) : false;
      if (key === 'ArrowDown' || key === 'ArrowUp')
        return verticalLaidOut(view, key === 'ArrowDown' ? 1 : -1, shift);
      if (key === 'PageDown' || key === 'PageUp')
        return screenLaidOut(view, key === 'PageDown' ? 1 : -1, shift);
      return false;
    }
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
   * Given the keyboard with no press on the text (tabbed into, or handed back by a window that
   * closed), the view has the focus but the document's selection is still where the keyboard came
   * from: in a window that is gone, which to the browser is no selection at all. Chrome, given
   * the page's focus in that state (the window comes back to the front, or a driver sends the
   * next key or mouse event: view.ts, `keepBlock`), puts a caret of its own at the first place of
   * the text and says so (`selectionchange`), and the editor takes that for a move of the caret:
   * ProseMirror undoes such a reset only where the document starts with text, and a paper starts
   * with its preamble, which is not text. (Tabbed into, with nothing done, the browser may have
   * nowhere to put a caret at all, and then the arrow keys do nothing.)
   *
   * So the editor's own selection is put on the screen in the `focus` event itself: with a
   * selection in the text, there is nothing for the browser to reset. It was once put there
   * later: by the window's `close`, a task of its own, or by ProseMirror 20 ms after the focus,
   * or a frame later here. A driver's key up, sent straight after the Escape that closed the
   * window, could come before all three, and the keyboard was then at the start of the paper
   * (the first heading), not where it was. The frame later is kept for a browser that gives the
   * focus before it can take a selection.
   *
   * Not when a press brought the focus: a press puts the caret where it pressed, and is left
   * alone. A mouse gives the focus while its button is down; a finger or a pen gives it after it
   * has lifted, so for those it is the half second after the touch. Returns what undoes it.
   */
  const watch = (view: EditorView) => {
    /** A press on the text is under way. */
    let pressing = false;
    /** When the text was last touched with something that is not a mouse. */
    let touched = 0;
    const pressed = () => pressing || Date.now() - touched < 500;
    const pointer = (event: PointerEvent) => {
      pressing = true;
      if (event.pointerType !== 'mouse') touched = Date.now();
    };
    const released = () => (pressing = false);
    /** The editor's selection on the screen, unless a selection is in the text already. */
    const put = () => {
      if (view.isDestroyed || !view.hasFocus() || pressed()) return;
      const sel = view.dom.ownerDocument.getSelection();
      if (sel?.anchorNode && view.dom.contains(sel.anchorNode)) return;
      view.focus();
    };
    const focus = () => {
      if (pressed()) return;
      put();
      requestAnimationFrame(put);
    };
    const win = view.dom.ownerDocument.defaultView;
    view.dom.addEventListener('pointerdown', pointer, true);
    view.dom.addEventListener('focus', focus);
    win?.addEventListener('pointerup', released, true);
    win?.addEventListener('pointercancel', released, true);
    return () => {
      view.dom.removeEventListener('pointerdown', pointer, true);
      view.dom.removeEventListener('focus', focus);
      win?.removeEventListener('pointerup', released, true);
      win?.removeEventListener('pointercancel', released, true);
    };
  };

  return { down, watch, moves: (event: KeyboardEvent) => MOVES.has(event.key) };
}
