// Pages: the galley cut into slices (DESIGN 4.2, "Galley and slices", as the view spike changed
// it: docs/pages-spike-view.md, changes 1 and 2).
//
// The galley is one column of blocks, laid out by the browser. A slice is one column of one page:
// slice k is shown at `target(k)`. Every slice is exactly one column high in the galley (`colH`),
// slice k starting at k·colH, so the offset that moves slice k into place never depends on the
// text and its style rule is written once (`sliceRules`). What makes a column hold less than a
// full column (a page ended early before a heading, a widow kept back) is room left in the galley:
//
// - a block that starts a slice gets padding above it down to the slice's head;
// - a block split across slices keeps one DOM box; its lines after each split are moved to the
//   next slice's head by a jump in the flow inside the box (lines.ts), and the box is made as much
//   taller as the column it left had room, so that the blocks after it stay on the grid.
//
// Where each page ends is the paginator's (`packages/layout/src/paginate.ts`): this file only
// turns its slices of any length into slices of one length.
import { type Block, paginate, type Pagination, type Rules, type Shape } from '@paperweave/layout';
import type { Frame } from './sheets';

/** Where the paginator's columns are: for now one column a page, every page alike. */
export const shapeOf = (f: Frame): Shape => ({
  first: [],
  rest: { x: f.x, y: f.y, height: f.colH },
});

/** Where slice k's top left corner is shown, from the top left of the first sheet. */
export function target(k: number, f: Frame) {
  const page = Math.floor(k / f.cols);
  const col = k % f.cols;
  return { x: f.x + col * (f.colW + f.colGap), y: page * (f.pageH + f.gap) + f.y, page, col };
}

/** How far slice k of the galley is moved, from where it is laid out to where it is shown. */
export function offset(k: number, f: Frame) {
  const to = target(k, f);
  return { x: to.x, y: to.y - k * f.colH };
}

/** Where a split block's lines from `row` on are shown: in `slice`, after a jump in the flow. */
export type Split = { row: number; slice: number; jump: number };

/** A block's place in the galley. */
export type Placed = {
  /** The slice its first row is in. */
  slice: number;
  /** Its top in the galley, above its padding. */
  top: number;
  /** Room above its first row: the glue above it, or down to the head of the slice it starts. */
  pad: number;
  /** Its box's height: the padding, the rows, and the room left in each column it leaves. */
  height: number;
  /** For a block in several slices, one entry for each later slice. */
  splits: Split[];
};

export type Placement = {
  pag: Pagination;
  blocks: Placed[];
  /** How many slices the text fills: at least one. */
  slices: number;
};

/**
 * Cut the galley into pages and place every block on the grid of slices. With `prev` (the
 * placement of an earlier version of the same document) the paginator lays out again only from
 * the first column the change can have moved.
 */
export function place(
  blocks: readonly Block[],
  rules: Rules,
  f: Frame,
  prev?: Placement,
): Placement {
  const pag = paginate(blocks, rules, shapeOf(f), prev?.pag);
  const H = f.colH;
  const out: Placed[] = new Array(blocks.length);
  let g = 0; // the galley's bottom so far
  for (let b = 0; b < blocks.length; b++) {
    const block = blocks[b];
    const { slice: k, splits } = pag.places[b];
    const col = pag.columns[k];
    const starts = col.block === b && col.line === 0;
    // At a slice's head: down to it (the glue above is dropped there, as TeX drops it). A box
    // taller than a column can leave the galley below the head; it then starts where it is.
    const pad = starts ? Math.max(0, k * H - g) : (block.space ?? 0);
    const lh = block.lineHeight ?? rules.leading;
    const rows = block.kind === 'box' ? block.height! : block.lines! * lh;
    const top = g;
    const shownTop = top + offset(k, f).y;
    let extra = 0;
    let jumped = 0;
    const placed: Split[] = splits.map((row, i) => {
      const j = k + i; // the slice the lines before `row` are in
      const used = top + pad + row * lh + extra - j * H;
      extra += H - used;
      const jump = target(j + 1, f).y - (shownTop + pad + row * lh + jumped);
      jumped += jump;
      return { row, slice: j + 1, jump };
    });
    const height = pad + rows + extra;
    out[b] = { slice: k, top, pad, height, splits: placed };
    g = top + height;
  }
  return { pag, blocks: out, slices: Math.max(1, pag.slices.length) };
}

/** The slice a block's row is in, and the row that slice starts with (0 for its first). */
export function sliceOfRow(p: Placed, row: number) {
  let slice = p.slice;
  let base = 0;
  for (const s of p.splits) {
    if (row < s.row) break;
    slice = s.slice;
    base = s.row;
  }
  return { slice, base };
}

/**
 * Where a block's row is shown, from the top left of the first sheet. `lh` is its rows' height
 * (a box has one row, its whole height).
 */
export function rowBox(p: Placed, row: number, lh: number, f: Frame) {
  const { slice, base } = sliceOfRow(p, row);
  const to = target(slice, f);
  const y =
    slice === p.slice ? p.top + p.pad + row * lh + offset(p.slice, f).y : to.y + (row - base) * lh;
  return { slice, x: to.x, y, col: to.col };
}

/**
 * The style rules that move the slices into place: `.s<k>{left;top}`, one per slice, each
 * written once, since where slice k goes does not depend on the text. In a style element that
 * carries the page's nonce (its content policy refuses others).
 */
export function sliceRules(nonce: string) {
  const el = document.createElement('style');
  el.nonce = nonce;
  document.head.append(el);
  let shape = '';
  return {
    update(slices: number, f: Frame) {
      const sheet = el.sheet!;
      const now = `${f.x}|${f.y}|${f.colW}|${f.colGap}|${f.cols}|${f.colH}|${f.pageH}|${f.gap}`;
      if (now !== shape) {
        shape = now;
        while (sheet.cssRules.length) sheet.deleteRule(0);
      }
      for (let k = sheet.cssRules.length; k < slices; k++) {
        const o = offset(k, f);
        sheet.insertRule(`.pg-galley .s${k}{left:${o.x}px;top:${o.y}px}`, k);
      }
    },
    destroy: () => el.remove(),
  };
}
