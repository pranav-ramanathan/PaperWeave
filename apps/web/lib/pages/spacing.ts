// Pages: the glue the galley puts between two blocks it stacks (DESIGN 4.2, "Vertical glue"),
// as the paper's TeX does, from the numbers its build printed (sheets.ts `Skips`, the look's
// headings). Where a number was not printed (a look made before the prelude printed it, a build
// without the prelude), what the view set before it knew them: nothing between paragraphs, half
// a line around a list or a box, article's gaps around a heading.
//
// TeX's glue between two blocks, from the last baseline of one to the first of the next, beyond
// the line spacing (LaTeX's \list, \@startsection and TeX's displays):
//
// - paragraph to paragraph: \parskip;
// - to and from a list: \topsep, and the \parskip of the paragraph outside it;
// - above a display: \abovedisplayskip; below it, \belowdisplayskip, and \parskip where the text
//   after it starts a new paragraph in the source;
// - around a heading: what the PDF shows (the look measures it, baseline to baseline: the
//   class's skip and \parskip with it), the heading's own where the PDF set it apart from the
//   others of its level (CVPR's abstract ends with \vspace*{12pt}, so its Introduction stands
//   12pt lower than every other section), else the commonest.
//
// A display keeps half a line above and below it, as the view set before; only the \parskip of a
// paragraph that starts after it is added. TeX takes \abovedisplayshortskip and
// \belowdisplayshortskip instead of the display skips where the line before the display ends
// left of where the display starts, and the page cannot tell which until both are drawn. In
// tests/e2e/fixtures/phd-student, set in 11pt article, a display after the short line "the mean
// distance as" starts about 1pt below that line in the PDF; the display skip would put it 11pt
// below, and the display would no longer fit at the foot of the page. The display skips are
// carried in the frame for when the page can tell.
//
// The galley's rows are not TeX's boxes: a row is a line's height with its baseline inside it
// (`base` below its top, `depth` above its foot), so a heading's glue is what puts its baseline
// at the PDF's distance from the one before. A box (a display, a figure) stands as a body row at
// each end. Where two blocks say different glue (a list after a display), the larger is set, as
// \addvspace sets it.
import { type Frame, headOf, q } from './sheets';

/** A block as the glue around it sees it. Lengths in CSS pixels. */
export type Stacked = {
  /** A text block (a paragraph, or one in a style), a heading, a list, a display or another box. */
  kind: 'text' | 'heading' | 'list' | 'display' | 'box';
  /** A heading's level (1 is `\section`). */
  level?: number;
  /** A heading's title as the look keys it (`headingKey`), for its own gaps. */
  key?: string;
  /** Its first row's baseline, below the row's top. */
  base: number;
  /** Its last row's foot, below that row's baseline. */
  depth: number;
  /** A paragraph after a display or a list that starts a paragraph of its own in the source. */
  newPar?: boolean;
};

/** The glue above `next`, set after `prev` (null: the first block). */
export function spaceBetween(prev: Stacked | null, next: Stacked, f: Frame): number {
  if (!prev) return 0;
  // The PDF's baseline-to-baseline distance, less what the rows already hold of it.
  const pitched = (pitch: number | null, fallback: number) =>
    pitch === null ? fallback : q(Math.max(0, pitch - prev.depth - next.base));
  // A heading's own gap where the PDF showed one, else its level's commonest.
  const own = (b: Stacked) =>
    b.key === undefined ? undefined : headOf(f, b.level ?? 1).own.get(b.key);
  if (next.kind === 'heading') {
    const h = headOf(f, next.level ?? 1);
    return pitched(own(next)?.above ?? h.pitch.above, h.above);
  }
  if (prev.kind === 'heading') {
    const h = headOf(f, prev.level ?? 1);
    return pitched(own(prev)?.below ?? h.pitch.below, h.below);
  }
  const s = f.skips;
  const par = s.par ?? 0;
  if (prev.kind === 'text' && next.kind === 'text') return q(par);
  const half = q(f.lineH / 2);
  const list = s.topsep === null ? half : q(s.topsep + par);
  const after = (b: Stacked) =>
    b.kind === 'list'
      ? list
      : b.kind === 'display'
        ? q(half + (next.kind === 'text' && next.newPar ? par : 0))
        : b.kind === 'box'
          ? half
          : 0;
  const before = (b: Stacked) =>
    b.kind === 'list' ? list : b.kind === 'display' || b.kind === 'box' ? half : 0;
  return Math.max(after(prev), before(next));
}
