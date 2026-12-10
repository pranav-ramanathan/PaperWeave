// The feel check at rest (criteria 5, 6, 8): a settled page against the PDF of the build it is
// settled on, line by line. Pure: the spec reads the page (record.ts `snapshot`) and the PDF
// (pdf.js, apps/workers/src/linemap.ts `pdfText`); this compares them.
//
// The PDF's lines are its text items grouped by page, column and baseline (a superscript joins the
// line it is set on). Text in the margins (a line-number ruler) is left out; the running head and
// the page number are lines like any other. A PDF line is matched to a drawn row on the same sheet
// by its words (letters and digits, in one spelling):
//
//  5 placed    every PDF line has a drawn row with its words, its baseline and left edge within
//              0.5 pt, its right edge within 1.5 pt and its letters within 3% of the PDF's size;
//              or it is inside a picture of the PDF whose rectangle is within 0.5 pt of the
//              build's. Counted: the lines that are not. (A line drawn in smaller letters, its word
//              spaces widened to reach the PDF's right edge, is not where the PDF has it either.)
//  6 starts    every column of every page starts with the PDF's first line (under a picture of
//              the PDF drawn where the build has it: a float at the column's top). Counted: the
//              columns that do not.
//  8 missing   the words of every PDF line are on the sheet, in reading order, or in a picture.
//              Counted: the lines whose words are not (the running head, a reference list not
//              drawn, a heading number).
import type { LineMapPage } from '../../../packages/latex/src/linemap.ts';
import { across, columnOf, type Geometry, norm } from './frames.ts';
import type { Frame, Row } from './record.ts';

export const BASE_PT = 0.5;
export const LEFT_PT = 0.5;
export const RIGHT_PT = 1.5;
/** How far a line's letters may be drawn from the PDF's size, as a percentage of it. */
const SIZE_PERCENT = 3;

export type PdfLine = {
  page: number;
  col: number;
  y: number;
  left: number;
  right: number;
  size: number;
  /** The size of most of its text (by width): not a superscript's, not a large symbol's. */
  body: number;
  text: string;
};

/** The text block, top to bottom: the first and last baselines of a full column. */
export type Block = { first: number; last: number };

/** A rectangle of the build (a picture of a block), PDF points from the page's top-left. */
export type Rect = { page: number; x: number; y: number; w: number; h: number };

function geometryOnPage(g: Geometry, page: number): Geometry {
  if (g.columns.length < 2 || !g.columnChanges?.includes(page)) return g;
  const left = Math.min(...g.columns.map((c) => c.left));
  const right = Math.max(...g.columns.map((c) => c.right));
  return { ...g, columns: [{ left, right }] };
}

/** The PDF's lines: items grouped by page, column (-1: across the columns) and baseline. */
export function pdfLines(pages: LineMapPage[], g: Geometry): PdfLine[] {
  const out: PdfLine[] = [];
  pages.forEach((p, i) => {
    const columns = geometryOnPage(g, i + 1).columns;
    const left = Math.min(...columns.map((c) => c.left));
    const right = Math.max(...columns.map((c) => c.right));
    const H = p.view[3]!;
    type It = { x: number; y: number; w: number; size: number; str: string };
    const items: It[] = p.items
      .filter((it) => it.str.trim())
      .map((it) => ({
        x: it.transform[4]!,
        y: H - it.transform[5]!,
        w: it.width,
        size: Math.abs(it.transform[3]!) || it.height,
        str: it.str,
      }))
      // Not the margins: a ruler of line numbers is not text of the page's columns.
      .filter((it) => it.x + it.w > left - 2 && it.x < right + 2);
    // Items of one line are next to each other; two columns' lines on one baseline are a gutter
    // apart.
    const gutter = columns.length > 1 ? columns[1]!.left - columns[0]!.right : Infinity;
    // (Wider than the space between a heading's number and its words, a quad.)
    const gap = gutter * 0.75;
    const lines: (Omit<PdfLine, 'col' | 'body'> & { items: It[] })[] = [];
    // Full-size items first, left to right, then the small ones (superscripts) join the line they
    // sit on.
    const sorted = [...items].sort((a, b) => b.size - a.size || a.y - b.y || a.x - b.x);
    for (const it of sorted) {
      const near = lines.find(
        (l) =>
          (Math.abs(l.y - it.y) <= 0.6 && it.x <= l.right + gap && it.x + it.w >= l.left - gap) ||
          (it.size < 0.85 * l.size &&
            Math.abs(l.y - it.y) <= 0.5 * l.size &&
            it.x >= l.left - 3 &&
            it.x <= l.right + 3),
      );
      if (near) {
        near.items.push(it);
        near.left = Math.min(near.left, it.x);
        near.right = Math.max(near.right, it.x + it.w);
      } else
        lines.push({
          page: i + 1,
          y: it.y,
          left: it.x,
          right: it.x + it.w,
          size: it.size,
          text: '',
          items: [it],
        });
    }
    // A line in one column is that column's; one wider (the title) is across them (-1).
    const colOf = (l: { left: number; right: number }) =>
      columns.findIndex((c) => l.left >= c.left - 3 && l.right <= c.right + 3);
    for (const l of lines) {
      l.items.sort((a, b) => a.x - b.x);
      const widths = new Map<number, number>();
      for (const it of l.items) widths.set(it.size, (widths.get(it.size) ?? 0) + it.w);
      const body = [...widths].sort((a, b) => b[1] - a[1])[0]![0];
      let text = '';
      let end = -Infinity;
      for (const it of l.items) {
        if (it.x - end > 1) text += ' ';
        text += it.str;
        end = it.x + it.w;
      }
      out.push({
        page: l.page,
        col: colOf(l),
        y: +l.y.toFixed(2),
        left: +l.left.toFixed(2),
        right: +l.right.toFixed(2),
        size: +l.size.toFixed(2),
        body: +body.toFixed(2),
        text: text.trim(),
      });
    }
  });
  return out
    .filter((l) => norm(l.text))
    .sort((a, b) => a.page - b.page || a.col - b.col || a.y - b.y);
}

const isText = (r: Row) =>
  r.kind === 'line' || r.kind === 'box' || r.kind === 'field' || r.kind === 'folio';
const inside = (l: PdfLine, p: Row) =>
  p.sheet === l.page &&
  p.top - 1 <= l.y - 0.7 * l.size &&
  l.y <= p.bottom + 1 &&
  p.left - 1 <= l.left &&
  l.right <= p.right + 1;

/** Whether a drawn picture sits where the build's rectangle for it is (the one it overlaps most). */
function pictureInPlace(p: Row, rects: Rect[] | null) {
  if (!rects) return true;
  const mine = rects
    .filter((r) => r.page === p.sheet)
    .map((r) => ({
      r,
      o:
        Math.max(0, Math.min(p.right, r.x + r.w) - Math.max(p.left, r.x)) *
        Math.max(0, Math.min(p.bottom, r.y + r.h) - Math.max(p.top, r.y)),
    }))
    .sort((a, b) => b.o - a.o)[0];
  if (!mine || mine.o <= 0) return false;
  const r = mine.r;
  return (
    Math.abs(p.left - r.x) <= 0.5 &&
    Math.abs(p.top - r.y) <= 0.5 &&
    Math.abs(p.right - r.x - r.w) <= 0.5 &&
    Math.abs(p.bottom - r.y - r.h) <= 0.5
  );
}

export type Rest = {
  /** 5: PDF lines not drawn where the PDF has them (or not drawn with their words at all). */
  placed: { n: number; of: number; what: string[] };
  /** 6: columns that start with another line than the PDF's. */
  starts: { n: number; of: number; ofByPage: Record<number, number>; what: string[] };
  /** 8: PDF lines whose words are not on the sheet. */
  missing: { n: number; what: string[] };
};

/** The page at rest (`snap`, every sheet) against the PDF's lines (`pdfLines`). */
export function rest(
  snap: Frame,
  lines: PdfLine[],
  g: Geometry,
  block: Block,
  rects: Rect[] | null,
): Rest {
  const out: Rest = {
    placed: { n: 0, of: lines.length, what: [] },
    starts: { n: 0, of: 0, ofByPage: {}, what: [] },
    missing: { n: 0, what: [] },
  };
  const pages = [...new Set(lines.map((l) => l.page))];
  for (const n of [...snap.sheets, ...(g.columnChanges ?? [])]) out.starts.ofByPage[n] = 0;
  for (const n of pages) {
    const pageGeometry = geometryOnPage(g, n);
    out.starts.ofByPage[n] = 0;
    const pl = lines.filter((l) => l.page === n);
    const rows = snap.rows.filter((r) => r.sheet === n && isText(r) && norm(r.text));
    const pics = snap.rows.filter((r) => r.sheet === n && r.kind === 'picture');
    const used = new Set<Row>();
    // 5.
    for (const l of pl) {
      const t = norm(l.text);
      const cands = rows.filter((r) => !used.has(r) && norm(r.text) === t);
      if (!cands.length) {
        const pic = pics.find((p) => inside(l, p));
        if (pic && pictureInPlace(pic, rects)) continue;
        out.placed.what.push(
          `p${n} ${pic ? 'in a picture out of place' : 'not drawn as a line'}: "${l.text.slice(0, 50)}"`,
        );
        continue;
      }
      const r = cands.reduce((a, b) => (Math.abs(b.base - l.y) < Math.abs(a.base - l.y) ? b : a));
      used.add(r);
      const dy = r.base - l.y;
      const dl = r.left - l.left;
      const dr = r.right - l.right;
      // Both sizes are recorded in hundredths of a point. Compare the exact percentage there.
      const drawnSize = Math.round(r.size * 100);
      const pdfSize = Math.round(l.body * 100);
      const resized =
        drawnSize > 0 &&
        pdfSize > 0 &&
        Math.abs(drawnSize - pdfSize) * 100 > pdfSize * SIZE_PERCENT;
      if (Math.abs(dy) > BASE_PT || Math.abs(dl) > LEFT_PT || Math.abs(dr) > RIGHT_PT || resized)
        out.placed.what.push(
          `p${n} off by ${dy.toFixed(2)} down, ${dl.toFixed(2)} left, ${dr.toFixed(2)} right${resized ? `, drawn at ${r.size} pt, the PDF’s ${l.body} pt` : ''}: "${l.text.slice(0, 50)}"`,
        );
    }
    // 6.
    const body = (y: number) => y >= block.first - 2 && y <= block.last + 2;
    // A column that starts with a picture of the PDF (a figure, a table), drawn where the build
    // has it, starts as the PDF's: its first line is the first one under the picture.
    const pictured = (l: PdfLine) => pics.some((p) => inside(l, p) && pictureInPlace(p, rects));
    for (let c = 0; c < pageGeometry.columns.length; c++) {
      const first = pl
        .filter((l) => l.col === c && body(l.y) && !pictured(l))
        .sort((a, b) => a.y - b.y)[0];
      if (!first) continue;
      out.starts.of++;
      out.starts.ofByPage[n]++;
      const drawn = rows
        .filter(
          (r) =>
            r.kind !== 'folio' &&
            body(r.base) &&
            columnOf(r, pageGeometry) === c &&
            !across(r, pageGeometry),
        )
        .sort((a, b) => a.base - b.base)[0];
      if (!drawn || norm(drawn.text) !== norm(first.text))
        out.starts.what.push(
          `p${n} column ${c + 1} starts "${drawn?.text.slice(0, 40) ?? '(nothing)'}", the PDF's "${first.text.slice(0, 40)}"`,
        );
    }
    // 8.
    const read = rows
      .map((r) => ({ r, c: across(r, pageGeometry) ? -1 : columnOf(r, pageGeometry) }))
      .sort((a, b) => a.c - b.c || a.r.base - b.r.base)
      .map((x) => norm(x.r.text))
      .join('');
    for (const l of pl) {
      if (read.includes(norm(l.text))) continue;
      if (pics.some((p) => inside(l, p))) continue;
      out.missing.what.push(`p${n}: "${l.text.slice(0, 60)}"`);
    }
  }
  out.placed.n = out.placed.what.length;
  out.starts.n = out.starts.what.length;
  out.missing.n = out.missing.what.length;
  return out;
}

/** The space between paragraphs beyond the line spacing, from the line map: the median gap
 * between the last line of a block and the first of the next one in the same column. */
export function paragraphGap(
  blocks: { lines: { page: number; x: number; y: number }[] }[],
  lineH: number,
): number {
  const gaps: number[] = [];
  for (let i = 1; i < blocks.length; i++) {
    const a = blocks[i - 1]!.lines.at(-1);
    const b = blocks[i]!.lines[0];
    if (!a || !b || a.page !== b.page || Math.abs(a.x - b.x) > 30 || b.y <= a.y) continue;
    gaps.push(b.y - a.y);
  }
  if (!gaps.length) return 0;
  gaps.sort((a, b) => a - b);
  const m = gaps[Math.floor(gaps.length / 2)]!;
  return Math.max(0, +(m - lineH).toFixed(1));
}
