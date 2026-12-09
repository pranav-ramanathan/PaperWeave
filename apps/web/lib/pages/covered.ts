// Pages: no line of text is hidden (G1-F26). The layout gives every block a box as tall as the
// rows it counted for it, and the style sheet holds the block to that box (pages-view.css: its
// size is the layout's, and what is outside it is not painted). So where the browser draws a row
// the layout did not count (a line too wide for its column, wrapped), that row is cut off by its
// own box, and the block after it, a picture as likely as not, is drawn in its place. The third G1
// run found a Results line hidden so, under a table, until the page was opened again.
//
// The layout is meant never to do that (view.ts keeps no line wider than its column). This is the
// check that it has not: what is drawn in the window is read from the screen, row by row, and a
// row the reader cannot see is found (`hiddenRows`):
//
// - cut off: its middle is outside its own block's box (not said of a block split over two
//   slices, which shows its lines outside its box on purpose);
// - under something: what the galley draws on top at its middle is another block (a picture, a
//   display, a heading's box).
//
// It runs after every change to what is drawn (features/settle.ts: a transaction of anyone's, a
// build heard, the window scrolled), in every state of the build, once the keys have stopped and
// no page is behind (`whenToRead`). A block found so is laid out afresh once; a row that stays
// hidden is named by the status, in red, whatever else it would have said (honest.ts
// `pageStatus`). Never counted as "Approximate".
//
// `hiddenRows` is pure (numbers in, rows out); `measure` reads the screen for it.

/** How long after a key the screen is read for hidden lines, in milliseconds. */
export const STILL = 600;

/**
 * When the screen is read for hidden rows: `'now'`, in so many milliseconds, or `'behind'` (not
 * until the view stops being behind, `data-pending`: it is looked at again then).
 *
 * - Not between keys: once the person has stopped (`STILL` after the last key; a key's own task
 *   and frame read nothing of it), and not while an input method composes.
 * - Not while a page is behind (far.ts). The pages out of sight are brought up to date a step at a
 *   time, and every step is a transaction, which may have changed what is drawn: read after each,
 *   the screen was read 50 to 60 times, each forcing a layout of the view the step had just
 *   changed (1.6 to 1.8 of the 3 seconds after a key that added a line on a 28-page paper, while
 *   the far pages were laid out again for the first build). A step changes nothing in the window,
 *   which is brought up to date in the change itself; what it is laid out to is read once, when it
 *   is done.
 */
export function whenToRead(
  /** Milliseconds since the last key. */
  sinceKey: number,
  composing: boolean,
  behind: boolean,
): 'now' | 'behind' | number {
  const wait = STILL - sinceKey;
  if (wait > 0 || composing) return Math.max(wait, 50);
  return behind ? 'behind' : 'now';
}

/** A row of text as the browser drew it: its box, the start of its text, and what is over it. */
export type RowSeen = {
  top: number;
  bottom: number;
  text: string;
  /** Something else of the galley is drawn on top at its middle (null: not looked at). */
  under: boolean | null;
};

/** A text block in the window as drawn: its box, and its rows. */
export type BlockSeen<T> = {
  /** What the caller knows it by (its place in the layout). */
  id: T;
  top: number;
  bottom: number;
  /** It shows lines outside its box on purpose (split over two slices). */
  split: boolean;
  rows: readonly RowSeen[];
};

/** A row the reader cannot see, of block `id`, and why. */
export type HiddenRow<T> = { id: T; text: string; why: 'cut' | 'under' };

/**
 * The rows of `blocks` that the reader cannot see (see the top of this file). A row whose middle
 * is inside its block's box by any margin is not cut: a line box is taller than its ink, and the
 * first and last rows of a block reach a little outside it.
 */
export function hiddenRows<T>(blocks: readonly BlockSeen<T>[]): HiddenRow<T>[] {
  const out: HiddenRow<T>[] = [];
  for (const b of blocks)
    for (const r of b.rows) {
      const mid = (r.top + r.bottom) / 2;
      if (!b.split && (mid < b.top || mid > b.bottom))
        out.push({ id: b.id, text: r.text, why: 'cut' });
      else if (r.under) out.push({ id: b.id, text: r.text, why: 'under' });
    }
  return out;
}

/** “largest for lung tumours, where…”: the first words of a row, in quotes. */
export function rowWords(text: string, n = 5): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  return `“${words.slice(0, n).join(' ')}${words.length > n ? '…' : ''}”`;
}

/** A hidden row with the page it is on, for the status. */
export type Hidden = { page: number; text: string; pos: number };

/**
 * What the status says of hidden rows: the first by its page and words, and how many more.
 * "A line is hidden on page 2: “largest for lung tumours, where…”. Reload the page to see it."
 */
export function hiddenWords(hidden: readonly Hidden[]): string {
  const first = hidden[0]!;
  const where = `on page ${first.page}: ${rowWords(first.text)}`;
  const count =
    hidden.length === 1
      ? `A line is hidden ${where}`
      : `${hidden.length} lines are hidden, the first ${where}`;
  return `${count}. Reload the page to see ${hidden.length === 1 ? 'it' : 'them'}.`;
}

/**
 * A text block as it is drawn now, read from the screen (`BlockSeen`), or null if it has no rows
 * in the window. `galley` is the editor's element; a row is looked at where it is in the window
 * (`under` is null outside it: nothing can be asked of a point that is not on the screen).
 */
export function measure<T>(id: T, el: HTMLElement, galley: HTMLElement): BlockSeen<T> | null {
  const box = el.getBoundingClientRect();
  type Row = RowSeen & { left: number; run: boolean };
  const rows: Row[] = [];
  // The pieces of a line (its text, each formula, reference or macro in it) are side by side: a
  // piece whose middle is outside the row so far starts the next row. A reference list drawn as
  // the PDF's text (hard.ts `drawList`) is read too: its runs are the pieces of its lines.
  let row: Row | null = null;
  for (const piece of el.querySelectorAll<HTMLElement>('[data-line], .pg-bib-run')) {
    const run = piece.classList.contains('pg-bib-run');
    // A piece's text is said once, of the row it starts on.
    let text = (piece.textContent ?? '').replace(/[\u200b\u2060]/g, '');
    for (const r of piece.getClientRects()) {
      if (r.height <= 1 || r.width <= 0) continue;
      const mid = (r.top + r.bottom) / 2;
      if (row && mid > row.top && mid < row.bottom) row.text += text;
      else
        rows.push((row = { top: r.top, bottom: r.bottom, left: r.left, text, under: null, run }));
      text = '';
    }
  }
  // The rows in the window; and a run of a reference list wherever it is, while its block is in
  // the window. A run is set where it is measured (hard.ts `fitRuns`), and one measured wrongly is
  // anywhere: the ICML 2027 paper's were drawn 5800 px below their list, which showed nothing.
  const inWindow = (top: number, bottom: number) => bottom > 0 && top < innerHeight;
  const shown = inWindow(box.top, box.bottom);
  const seen = rows.filter((r) => inWindow(r.top, r.bottom) || (r.run && shown));
  if (!seen.length) return null;
  for (const r of seen) {
    const [x, y] = [r.left + 2, (r.top + r.bottom) / 2];
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
    const top = document.elementsFromPoint(x, y).find((e) => e !== galley && galley.contains(e));
    if (top) r.under = !el.contains(top);
  }
  return {
    id,
    top: box.top,
    bottom: box.bottom,
    split: el.classList.contains('pg-x'),
    rows: seen,
  };
}
