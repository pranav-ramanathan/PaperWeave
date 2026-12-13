// Pages: the rules a build's PDF draws (a title block's bars, a footnote's rule), read from the
// page's operator list as pdf.js gives it (`page.getOperatorList()`). SyncTeX has no record of a
// vertical-mode `\hrule`, so a block's rectangle (blockrects.ts) ends short of the bar printed in
// the space above or below it, and the PDF is the only place to learn where the bar is and how
// wide the class's `\footnoterule` is. Pure, but for the little store of the paper's footnote
// rule that hardview.ts fills and features/feet.ts draws from.
import type { Rect } from './crops';

/** A bar the PDF draws: PDF points from the page's top-left corner, `y` its top; its colour. */
export type PdfRule = { x: number; y: number; w: number; h: number; color: string };

/** What `page.getOperatorList()` gives. */
export type OperatorList = { fnArray: ArrayLike<number>; argsArray: ArrayLike<unknown> };

/** pdf.js's operator numbers (pdfjs-dist `OPS`; pdf-rules.test.ts holds them to the library's). */
export const OPS = {
  setLineWidth: 2,
  save: 10,
  restore: 11,
  transform: 12,
  stroke: 20,
  closeStroke: 21,
  fill: 22,
  eoFill: 23,
  setStrokeRGBColor: 58,
  setFillRGBColor: 59,
  paintFormXObjectBegin: 74,
  paintFormXObjectEnd: 75,
  constructPath: 91,
} as const;

/** The thickest bar that is a rule, not a box, in points; and how many times as wide as thick. */
const THICK = 6;
const LONG = 3;

type Matrix = [number, number, number, number, number, number];
type State = { ctm: Matrix; lw: number; fill: string; stroke: string };

const times = (m: Matrix, n: readonly number[]): Matrix => [
  m[0] * n[0]! + m[2] * n[1]!,
  m[1] * n[0]! + m[3] * n[1]!,
  m[0] * n[2]! + m[2] * n[3]!,
  m[1] * n[2]! + m[3] * n[3]!,
  m[0] * n[4]! + m[2] * n[5]! + m[4],
  m[1] * n[4]! + m[3] * n[5]! + m[5],
];

/**
 * The horizontal rules of a page: each path filled whose box is a bar (no thicker than `THICK`, at
 * least `LONG` times as wide as thick), and each horizontal line stroked, as thick as its line
 * width (pdfTeX and xdvipdfmx draw a `\hrule` so). `view` is the page's box (pdf.js `page.view`),
 * whose origin is at the bottom.
 */
export function rulesOf(list: OperatorList, view: readonly number[]): PdfRule[] {
  const top = view[3] ?? 0;
  const left = view[0] ?? 0;
  const out: PdfRule[] = [];
  const stack: State[] = [];
  let s: State = { ctm: [1, 0, 0, 1, 0, 0], lw: 1, fill: '#000000', stroke: '#000000' };
  for (let i = 0; i < list.fnArray.length; i++) {
    const fn = list.fnArray[i];
    const args = list.argsArray[i] as unknown[] | null;
    if (fn === OPS.save) stack.push({ ...s });
    else if (fn === OPS.restore) s = stack.pop() ?? s;
    else if (fn === OPS.transform && args) s.ctm = times(s.ctm, args as number[]);
    else if (fn === OPS.paintFormXObjectBegin) {
      stack.push({ ...s });
      const m = args?.[0] as number[] | null | undefined;
      if (m && m.length === 6) s.ctm = times(s.ctm, m);
    } else if (fn === OPS.paintFormXObjectEnd) s = stack.pop() ?? s;
    else if (fn === OPS.setLineWidth && args) s.lw = Number(args[0]) || 0;
    else if (fn === OPS.setFillRGBColor && args) s.fill = String(args[0]);
    else if (fn === OPS.setStrokeRGBColor && args) s.stroke = String(args[0]);
    else if (fn === OPS.constructPath && args) {
      const paint = args[0];
      const box = args[2] as ArrayLike<number> | null | undefined;
      if (!box || box.length < 4) continue;
      let [x0, y0, x1, y1] = [box[0]!, box[1]!, box[2]!, box[3]!];
      let color: string;
      if (paint === OPS.fill || paint === OPS.eoFill) color = s.fill;
      else if (paint === OPS.stroke || paint === OPS.closeStroke) {
        // A line stroked: a bar only where it runs along x, as thick as the line.
        if (Math.abs(y1 - y0) > 1e-3 || s.lw <= 0) continue;
        y0 -= s.lw / 2;
        y1 += s.lw / 2;
        color = s.stroke;
      } else continue;
      const xs: number[] = [];
      const ys: number[] = [];
      for (const [px, py] of [
        [x0, y0],
        [x1, y0],
        [x0, y1],
        [x1, y1],
      ] as const) {
        xs.push(s.ctm[0] * px + s.ctm[2] * py + s.ctm[4]);
        ys.push(s.ctm[1] * px + s.ctm[3] * py + s.ctm[5]);
      }
      [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      const w = x1 - x0;
      const h = y1 - y0;
      if (h <= 0 || h > THICK || w < LONG * h) continue;
      out.push({ x: x0 - left, y: top - y1, w, h, color });
    }
  }
  return out;
}

/** A run of the page's text: where its baseline starts, its size and width (pdf.js's items). */
export type Run = { transform: number[]; width?: number };

/**
 * The rules the PDF draws in the space just above and just below a block's rectangle, which
 * SyncTeX leaves out of it: a rule as wide as the rectangle or nearly (a bar that frames the
 * block: the title block's), inside its width, in the text block (`body`, PDF points from the
 * page's top), with nothing printed between it and the rectangle (no run of text, no other
 * block's rectangle). A rule between two blocks is the lower one's.
 */
export function edgeRules(
  rect: Pick<Rect, 'page' | 'x' | 'y' | 'w' | 'h'>,
  rules: readonly PdfRule[],
  runs: readonly Run[],
  view: readonly number[],
  others: readonly Pick<Rect, 'page' | 'x' | 'y' | 'w' | 'h'>[],
  body: { top: number; bottom: number },
): { above: PdfRule[]; below: PdfRule[] } {
  const top = view[3] ?? 0;
  const bottom = rect.y + rect.h;
  const across = (x: number, w: number) => x < rect.x + rect.w && x + w > rect.x;
  // The nearest thing printed above and below the rectangle, in its width.
  let over = body.top - 1;
  let under = body.bottom + 1;
  let underIsBlock = false;
  for (const r of runs) {
    const x = r.transform[4] ?? 0;
    if (!across(x, r.width ?? 0)) continue;
    const y = top - (r.transform[5] ?? 0);
    const size = Math.hypot(r.transform[2] ?? 0, r.transform[3] ?? 0);
    if (y <= rect.y) over = Math.max(over, y);
    // A line's ink reaches about 0.7 of its size above its baseline.
    else if (y >= bottom) under = Math.min(under, y - 0.7 * size);
  }
  for (const o of others) {
    if (o.page !== rect.page || !across(o.x, o.w)) continue;
    if (o.y + o.h <= rect.y + 0.5) over = Math.max(over, o.y + o.h);
    else if (o.y >= bottom - 0.5 && o.y < under) {
      under = o.y;
      underIsBlock = true;
    }
  }
  const framing = rules.filter(
    (r) => r.x >= rect.x - 1 && r.x + r.w <= rect.x + rect.w + 1 && r.w >= 0.9 * rect.w,
  );
  return {
    above: framing.filter((r) => r.y + r.h / 2 < rect.y && r.y >= over),
    below: underIsBlock ? [] : framing.filter((r) => r.y + r.h / 2 > bottom && r.y + r.h <= under),
  };
}

/**
 * The width of the class's `\footnoterule`, in points: the rule nearest above a footnote's
 * rectangle (`notes`), at its column's left, at most a column's width, no more than 12 points
 * above it; null where the PDF has none (the class's is empty, or no page has a note).
 */
export function footRuleWidth(
  notes: readonly Pick<Rect, 'page' | 'x' | 'y'>[],
  rules: (page: number) => readonly PdfRule[],
): number | null {
  for (const n of notes) {
    let best: PdfRule | null = null;
    for (const r of rules(n.page)) {
      if (Math.abs(r.x - n.x) > 1.5 || r.y + r.h > n.y + 1 || n.y - r.y > 12) continue;
      if (!best || r.y > best.y) best = r;
    }
    if (best) return best.w;
  }
  return null;
}

// ---------------------------------------------------------------- the paper's footnote rule

const footRules = new WeakMap<HTMLElement, number>();
const footListeners = new WeakMap<HTMLElement, Set<() => void>>();

/** The width of the paper's footnote rule as its latest build printed it, in points, if read. */
export const footRuleOf = (root: HTMLElement): number | null => footRules.get(root) ?? null;

/** Say what the latest build's footnote rule is (hardview.ts); null: not known. */
export function setFootRule(root: HTMLElement, w: number | null) {
  if (footRuleOf(root) === w) return;
  if (w === null) footRules.delete(root);
  else footRules.set(root, w);
  for (const f of [...(footListeners.get(root) ?? [])]) f();
}

export function onFootRule(root: HTMLElement, f: () => void): () => void {
  let set = footListeners.get(root);
  if (!set) footListeners.set(root, (set = new Set()));
  set.add(f);
  return () => void set.delete(f);
}
