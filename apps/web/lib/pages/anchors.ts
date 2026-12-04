// Pages: where a build set a pinned block's lines, in the view's terms (DESIGN 4.2, "Vertical
// glue": settled columns are an exact copy of the PDF). Pure: numbers from the line map and the
// frame in, numbers for the paginator and the decorations out; nothing is measured here.
//
// The line map gives each line of a block it proves as TeX set it: its page, its box's left edge
// and its baseline, in PDF points from the page's top left (packages/latex/src/linemap.ts). The
// view draws a page at `PX` CSS pixels to the point (sheets.ts), so a point there is `PX` pixels
// on the sheet. A line of the galley is a row box `lineH` tall whose baseline is `baseline` below
// its top (the face's, read once from the style sheet: view.ts `readFonts`), so the row a line is
// drawn in starts `baseline` above where TeX put the line's baseline.
import type { Anchor } from '@paperweave/layout';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { Pin } from './settle';
import { type Frame, PX, q } from './sheets';
import { target } from './slices';

/**
 * A line of a pinned block as the build set it: its page (1 is the first), its box's left edge,
 * baseline and width (TeX's line width: the column's, or less in a list or the abstract).
 */
export type BuiltLine = { page: number; x: number; y: number; width: number };

/** PDF points to the view's CSS pixels, at the scale the sheets are drawn at. */
export const pxOf = (pt: number) => pt * PX;

/** The slice (one column of one page) a line the build set is in. */
export function sliceOf(line: BuiltLine, f: Frame): number {
  const x = pxOf(line.x) - f.x;
  const col = Math.min(
    f.cols - 1,
    Math.max(0, Math.floor((x + f.colGap / 2) / (f.colW + f.colGap))),
  );
  return (line.page - 1) * f.cols + col;
}

/**
 * Where the row of a line the build set goes: its slice, and the top of its row box from the
 * slice's head (the frame's `y` on that page), so that the line's baseline is the PDF's. Kept to
 * the browser's layout unit (1/64 px), so that the rows below it add up as they do in the page.
 */
export function anchorOf(line: BuiltLine, f: Frame, baseline: number): Anchor {
  return { slice: sliceOf(line, f), top: q(pxOf(line.y) - baseline - f.y) };
}

/**
 * How far a block's lines are drawn right of where the galley sets them, so that they start at the
 * left edge of the line boxes the build made of it: `inset` is how far in from its column the
 * galley sets the block's lines (a list item's indent, the abstract's margin; 0 for a paragraph).
 * A paragraph's indent is inside TeX's first line box, as it is inside the galley's first line.
 */
export function shiftOf(line: BuiltLine, f: Frame, inset: number): number {
  return q(pxOf(line.x) - (target(sliceOf(line, f), f).x + inset));
}

/** A text block of a document block as laid out: its node, its lines, whether they are its pin's. */
export type LaidText = { node: PMNode; lines: readonly unknown[]; pinned: boolean };

/** What settling says of a document block, for the paginator (packages/layout/src/settled.ts). */
export type Settled = {
  /** Its rows where the build set them (none for a row it did not prove), how far right its
   * lines are drawn (`shiftOf`), and how wide its lines' box is (TeX's, in pixels). */
  at?: (Anchor | null)[];
  shift?: number;
  width?: number;
  /** It is not as the settled build saw it: edited, or new. */
  changed: boolean;
};

/**
 * Whether a document block is set where the build set it, or changed since the build. `parts` are
 * its text blocks (none for a box); `set` says how the view draws it: `text` for a paragraph or
 * list a line map can have (not a heading), its rows' `baseline` and how far in the galley sets
 * its lines (`inset`).
 *
 * A block is set where the build set it when the build saw all of it as it is and its first text
 * block is on its pin's lines, the pin saying where each is. An edit makes a new node, which has no
 * pin and is not `built`: it is unpinned, and changed; the nodes around it are the same objects,
 * still pinned.
 */
export function settledOf(
  node: PMNode,
  parts: readonly LaidText[],
  state: { pins: WeakMap<PMNode, Pin>; built: WeakSet<PMNode> },
  set: { f: Frame; text: boolean; baseline: number; inset: number },
): Settled {
  const built = parts.length
    ? parts.every((part) => part.pinned || state.built.has(part.node))
    : state.built.has(node);
  const lines = (part: LaidText) => {
    const pin = part.pinned ? state.pins.get(part.node)?.lines : undefined;
    return pin && pin.length === part.lines.length ? pin : null;
  };
  // A part the build saw but could not prove (a list item it could not read) goes under the part
  // before it; the block is set where the build set it if it starts with a part it proved.
  if (set.text && built && parts.length && lines(parts[0])) {
    const at: (Anchor | null)[] = [];
    for (const part of parts) {
      const pin = lines(part);
      for (let i = 0; i < part.lines.length; i++)
        at.push(pin ? anchorOf(pin[i], set.f, set.baseline) : null);
    }
    const first = lines(parts[0])![0];
    return {
      at,
      shift: shiftOf(first, set.f, set.inset),
      width: pxOf(first.width),
      changed: false,
    };
  }
  return { changed: !built };
}
