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
import { type Placed, target } from './slices';

/**
 * A line of a pinned block as the build set it: its page (1 is the first), its box's left edge,
 * baseline and width (TeX's line width: the column's, or less in a list or the abstract), and how
 * far into the box its first character is (`lead`: a paragraph's indent, G1-F27), in points.
 */
export type BuiltLine = { page: number; x: number; y: number; width: number; lead?: number };

/** PDF points to the view's CSS pixels, at the scale the sheets are drawn at. */
export const pxOf = (pt: number) => pt * PX;

/**
 * Whether the build indented a block's first line (G1-F27): its first character is more than half
 * the paragraph indent into its line box. Unknown (a map made before `lead` was read): false.
 */
export const indentedInPdf = (pin: Pin | undefined, f: Frame) => {
  const lead = pin?.lines?.[0]?.lead;
  return lead !== undefined && pxOf(lead) > f.indent / 2;
};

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
  /** A single line with a measured first-glyph offset beyond its paragraph indent. */
  firstLineInset?: number;
  /** A changed list's unchanged items before the start of the next column. */
  prefix?: ListPrefix;
  /** It is not as the settled build saw it: edited, or new. */
  changed: boolean;
};

type ListPrefix = {
  at: Anchor[];
  items: { shift: number; width: number }[];
  baselineShift: number;
};

/**
 * The built items before a key in the first item of the right column. The preceding layout must
 * have used the build's cut, and each retained item must still be on those same pinned rows.
 * Carry that evidence through subsequent keys and relayouts until a build sees the edited list,
 * even if its line map cannot pin the edited item.
 */
export function listPrefixOf(
  node: PMNode,
  parts: readonly LaidText[],
  settled: Settled,
  previous: { node: PMNode; settled: Settled },
  placed: Placed,
  typing: PMNode | undefined,
  pins: WeakMap<PMNode, Pin>,
  set: SetAs,
): ListPrefix | undefined {
  if (!settled.changed) return undefined;
  const f = set.f;
  if (f.cols !== 2 || placed.slice % 2 !== 0 || !node.sameMarkup(previous.node)) return undefined;
  const was = previous.settled;
  const split = placed.splits[0];
  const cut = was.prefix?.at.length ?? split?.row;
  const at = was.prefix?.at ?? was.at;
  if (!cut || !at || !placed.shown || parts.length !== previous.node.childCount) return undefined;
  if (!was.prefix && (split?.slice !== placed.slice + 1 || at[cut]?.slice !== split.slice))
    return undefined;

  let row = 0;
  // The frame budgets rows using its nominal baseline. The prefix uses the drawn face's.
  const baselineShift = set.baseline - (f.columnBaseline?.offset ?? f.lineH / 2 + 0.3 * f.size);
  const prefix: ListPrefix = { at: [], items: [], baselineShift };
  for (const [i, part] of parts.entries()) {
    const old = previous.node.child(i);
    if (row === cut) {
      if (part.pinned || !part.node.sameMarkup(old)) return undefined;
      if (part.node !== old ? part.node !== typing : !was.prefix) return undefined;
    } else if (part.node !== old) return undefined;
    if (row < cut) {
      const pin = part.pinned ? pins.get(part.node)?.lines : undefined;
      if (!pin?.length || pin.length !== part.lines.length || row + pin.length > cut)
        return undefined;
      const first = pin[0];
      const width = pxOf(first.width);
      if (!(width > 0 && width <= f.colW)) return undefined;
      const inset = set.inset * (1 + (part.node.attrs.depth ?? 0));
      const shift = shiftOf(first, f, inset);
      if (!Number.isFinite(shift)) return undefined;
      prefix.items.push({ shift, width });
      for (const line of pin) {
        const a = anchorOf(line, f, set.baseline);
        if (a.slice !== placed.slice || a.slice !== at[row]?.slice || a.top !== at[row]?.top)
          return undefined;
        if (line.x !== first.x || line.width !== first.width) return undefined;
        prefix.at.push(a);
        row++;
      }
    } else row += part.lines.length;
  }
  return row > cut && prefix.at.length === cut ? prefix : undefined;
}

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
  set: SetAs,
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
    const width = pxOf(first.width);
    // For a short centered or right-aligned paragraph, the line box stays full width in TeX.
    // The first glyph tells us where its text actually starts. Ordinary paragraph indents
    // and glyph overhangs stay in the line box.
    const lead = q(pxOf(first.lead ?? 0) - (set.indent ?? 0));
    const inset =
      set.indent !== undefined &&
      at.length === 1 &&
      lead > Math.max(set.f.indent, pxOf(3)) &&
      lead < width
        ? lead
        : 0;
    return {
      at,
      shift: shiftOf(first, set.f, set.inset) + inset,
      width: width - inset,
      ...(inset ? { firstLineInset: inset } : {}),
      changed: false,
    };
  }
  return { changed: !built };
}

/** How a block with no text is set (`settledOf`): one object per frame. */
const noText = new WeakMap<Frame, SetAs>();
export const NO_TEXT = (f: Frame): SetAs => {
  let set = noText.get(f);
  if (!set) noText.set(f, (set = { f, text: false, baseline: 0, inset: 0 }));
  return set;
};

/** How the view draws a block, as `settledOf` is told. */
type SetAs = {
  f: Frame;
  text: boolean;
  baseline: number;
  inset: number;
  /** The first-line indent already drawn in a prose paragraph. */
  indent?: number;
};

/** What `settledOf` read to say what it said of a block (`settledFor`). */
export type SettledFrom = {
  parts: { node: PMNode; lines: readonly unknown[]; pinned: boolean; pin?: Pin; built: boolean }[];
  /** Whether the build saw the block itself (what a box is settled by). */
  built: boolean;
  set: SetAs;
  said: Settled;
};

/**
 * `settledOf`, the same object for a block while nothing it reads has changed (`memo` keeps what
 * it read). A key changes one block; making the rows' places of every other block again at each
 * key (a few thousand small objects on a long paper, kept until the next key) kept the collector
 * busy, up to a pause of 170 ms in one key's task on CI. With it the paginator's blocks stay the
 * same objects too (view.ts `unitOf`).
 */
export function settledFor(
  memo: WeakMap<PMNode, SettledFrom>,
  node: PMNode,
  parts: readonly LaidText[],
  state: { pins: WeakMap<PMNode, Pin>; built: WeakSet<PMNode> },
  set: SetAs,
): Settled {
  const had = memo.get(node);
  if (
    had &&
    had.set.f === set.f &&
    had.set.text === set.text &&
    had.set.baseline === set.baseline &&
    had.set.inset === set.inset &&
    had.set.indent === set.indent &&
    had.built === state.built.has(node) &&
    had.parts.length === parts.length &&
    had.parts.every(
      (p, i) =>
        p.node === parts[i].node &&
        p.lines === parts[i].lines &&
        p.pinned === parts[i].pinned &&
        p.pin === state.pins.get(p.node) &&
        p.built === state.built.has(p.node),
    )
  )
    return had.said;
  const said = settledOf(node, parts, state, set);
  memo.set(node, {
    parts: parts.map((p) => ({
      node: p.node,
      lines: p.lines,
      pinned: p.pinned,
      pin: state.pins.get(p.node),
      built: state.built.has(p.node),
    })),
    built: state.built.has(node),
    set,
    said,
  });
  return said;
}
