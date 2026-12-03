// Pages: a paragraph's lines (DESIGN 4.2, "Lines are data", as the view spike changed it:
// docs/pages-spike-view.md, change 3). We choose where every line ends; the browser only draws.
//
// A text block (a paragraph, a heading, a list item) is read as one string, its inline atoms as one
// object-replacement character each, so that an offset in the string is an offset in the node's
// content. `breakLines` chooses the line ends; `lineDecorations` turns them into decorations:
//
// - the block is `white-space: pre-wrap`, and each line one element that does not wrap (`pg-l`),
//   with a `word-spacing` that justifies it, as TeX does (one glue ratio per line);
// - a line that ends in a space, where the next line could not fit beside it, needs nothing
//   more: the browser wraps there, having no room. Elsewhere the end is a `<br>`, or a `<wbr>`
//   after a hyphen drawn by the style sheet (so it is in no text: not found, copied or read);
// - where the next line is in another slice, the end is a block (`pg-jump`) whose margin moves
//   the flow to that slice's head (slices.ts says by how much).
//
// The breaker here is first-fit, as a browser breaks. The TeX breaker and the policy switch are
// P17b's (`policy.ts`); this file keeps the shape of a line they will fill in.
import type { Node as PMNode } from '@tiptap/pm/model';
import { Decoration } from '@tiptap/pm/view';

/** One line of a text block, as offsets into its content. */
export type Line = {
  from: number;
  /** Where the next line starts: after the spaces this one ends in, or inside a word. */
  to: number;
  /** Spaces at the end, which are in the line but take no room in it. */
  trail: number;
  /** The line ends inside a word and shows a hyphen that is not in the text. */
  hyphen: boolean;
  /** Added to every word space of the line so that it fills its width. 0: not stretched. */
  space: number;
  /** The line's width before that is added (its indent not counted, its hyphen counted). */
  natural: number;
};

/** A CSS font, as `ctx.font` and the `font` property write it. */
export type FontKey = string;
/** The width of a string in a font, in CSS pixels. */
export type Measure = (text: string, font: FontKey) => number;

/** A stretch of a text block's content in one font, or one inline atom of a known width. */
export type Run = { from: number; to: number; font: FontKey; atom?: number };

/** A text block as the breaker reads it. */
export type Para = { text: string; runs: Run[] };

/** What an inline atom is in `Para.text`: one place, as in the document. */
export const ATOM = '￼';

/** Characters that `word-spacing` widens: the spaces a line may break at and the tie (`~`). */
const isGap = (c: string) => c === ' ' || c === ' ';

/**
 * Read a text block's inline content: its text, and the font of every stretch of it. `fontOf`
 * gives the font for a text node's marks; `atomWidth` the width of an inline atom as drawn.
 */
export function readPara(
  node: PMNode,
  fontOf: (marks: readonly string[]) => FontKey,
  atomWidth: (atom: PMNode) => number,
): Para {
  let text = '';
  const runs: Run[] = [];
  node.forEach((child) => {
    const from = text.length;
    if (child.isText) {
      text += child.text!;
      runs.push({ from, to: text.length, font: fontOf(child.marks.map((m) => m.type.name)) });
    } else {
      text += ATOM;
      runs.push({ from, to: from + 1, font: '', atom: atomWidth(child) });
    }
  });
  return { text, runs };
}

/** The width of `[from, to)` of a paragraph, each stretch in its own font. */
export function widthOf(para: Para, from: number, to: number, measure: Measure): number {
  if (to <= from) return 0;
  let w = 0;
  // Runs are few and in order: a short walk from the first that reaches `from`.
  for (const r of para.runs) {
    if (r.to <= from) continue;
    if (r.from >= to) break;
    if (r.atom !== undefined) w += r.atom;
    else w += measure(para.text.slice(Math.max(from, r.from), Math.min(to, r.to)), r.font);
  }
  return w;
}

/** How a block's lines are set. */
export type Setting = {
  /** The width of every line, in CSS pixels. */
  width: number;
  /** Taken off the first line (the paragraph indent). */
  indent: number;
  /** Lines but the last are stretched to the full width (TeX's justification). */
  justify: boolean;
};

/** Room left at a justified line's end, so that rounding in the browser never wraps it. */
const SLACK = 0.02;

/**
 * Break a text block into lines by first fit: each line takes as many words as fit. The last line
 * is not stretched. A line always ends after all the spaces at a break, so no line but the first
 * starts with one. A word wider than the line stands on a line of its own. An empty block has one
 * empty line.
 */
export function breakLines(para: Para, set: Setting, measure: Measure): Line[] {
  const { text } = para;
  const n = text.length;
  const lines: Line[] = [];
  let from = 0;
  let avail = set.width - set.indent;
  let x = 0; // the natural width of what the line holds so far, without its spaces at the end
  const end = (to: number, trail: number, natural: number, last: boolean) => {
    lines.push(finish(text, from, to, trail, false, natural, avail, set.justify && !last));
    from = to;
    avail = set.width;
    x = 0;
  };
  let i = 0;
  while (i < n) {
    let j = i;
    while (j < n && text[j] === ' ') j++;
    let k = j;
    while (k < n && text[k] !== ' ') k++;
    // The line as it would be with this word: measured whole, as the browser sets it, so that
    // the kerns and ligatures across a space are counted too.
    const w = widthOf(para, from, k, measure);
    if (i !== from && w > avail + 0.01) {
      end(j, j - i, x, false);
      i = j;
      continue;
    }
    x = w;
    i = k;
  }
  end(n, 0, x, true);
  return lines;
}

/** A line, its word spaces counted and its stretch worked out. */
function finish(
  text: string,
  from: number,
  to: number,
  trail: number,
  hyphen: boolean,
  natural: number,
  avail: number,
  stretch: boolean,
): Line {
  let gaps = 0;
  for (let c = from; c < to - trail; c++) if (isGap(text[c])) gaps++;
  const space = stretch && gaps ? Math.max(0, (avail - natural - SLACK) / gaps) : 0;
  return { from, to, trail, hyphen, space, natural };
}

/**
 * A text block's lines after a change made while an input method is composing: the same line
 * ends, moved with the text (`map`), and only the word spaces worked out again. Breaking afresh
 * could move a line end past the text being composed; the editor would then redraw that text,
 * which ends the composition (spike finding 8). Null if the old ends no longer fit the text.
 */
export function keepLines(
  para: Para,
  old: readonly Line[],
  map: (offset: number) => number,
  set: Setting,
  measure: Measure,
): Line[] | null {
  const { text } = para;
  const lines: Line[] = [];
  let from = 0;
  for (let li = 0; li < old.length; li++) {
    const last = li === old.length - 1;
    const to = last ? text.length : map(old[li].to);
    if (to < from || to > text.length) return null;
    let trail = 0;
    while (!last && to - trail > from && text[to - trail - 1] === ' ') trail++;
    const hyphen = !last && old[li].hyphen;
    const natural =
      widthOf(para, from, to - trail, measure) + (hyphen ? measure('-', fontAt(para, to)) : 0);
    const avail = set.width - (li === 0 ? set.indent : 0);
    lines.push(finish(text, from, to, trail, hyphen, natural, avail, set.justify && !last));
    from = to;
  }
  return lines;
}

const fontAt = (para: Para, at: number) =>
  para.runs.find((r) => r.from < at && r.to >= at && r.atom === undefined)?.font ?? '';

/** Where the lines of a block are set, beyond their ends: what `lineDecorations` needs. */
export type LineSetting = {
  /** Lines are elements that do not wrap, in a block that does (`pre-wrap`): find-in-page
   * finds a phrase across a line end. Off: every line end is a `<br>` (spike's `ends=hard`). */
  soft: boolean;
  /** The block is split across slices: it is as wide as the text block, and each of its lines
   * is set in to its column (spike change 1). */
  split: boolean;
  /** The width the lines are set in, to tell whether two lines could stand on one row. */
  width: number;
  /** For a line that has one: the jump in the flow before it, to the head of its slice. */
  jumpBefore(li: number): number | null;
  /** The column of a line's slice (0 in one column). */
  column(li: number): number;
};

/** Ends that need no element: a line that ends in spaces, too wide to share a row with the next. */
const wraps = (lines: readonly Line[], li: number, s: LineSetting) =>
  s.soft && !s.split && lines[li].natural + lines[li + 1].natural > s.width + 1;

/**
 * The decorations of a text block's lines: one inline decoration per line (`pg-l`, with its word
 * spacing), and a widget at each line end that needs one. `pos` is where the block's content
 * starts in the document.
 */
export function lineDecorations(pos: number, lines: readonly Line[], s: LineSetting): Decoration[] {
  const out: Decoration[] = [];
  lines.forEach((line, li) => {
    if (li < lines.length - 1) {
      const jump = s.jumpBefore(li + 1);
      const soft = wraps(lines, li, s);
      // Where the line may wrap after the spaces it ends in, the browser wraps there itself.
      if (!(soft && line.trail && !line.hyphen && jump === null))
        out.push(
          Decoration.widget(pos + line.to, lineEnd(line.hyphen, jump, soft), {
            side: -1,
            key: `${line.hyphen ? 'hy' : 'br'}${jump ?? ''}${soft ? 's' : ''}`,
          }),
        );
    }
    const style = line.space > 0 ? { style: `word-spacing:${line.space.toFixed(3)}px` } : {};
    // In a split block, one element for the whole line, the spaces it ends in too: it is set in
    // to its column once. Elsewhere the spaces after a line are outside it, where it may wrap.
    const to = s.split || !s.soft ? line.to : line.to - line.trail;
    if (to > line.from)
      out.push(
        Decoration.inline(pos + line.from, pos + to, {
          class: s.split ? `pg-l c${s.column(li)}` : 'pg-l',
          'data-line': '',
          ...style,
        }),
      );
  });
  return out;
}

/**
 * The end of a line: a break, after a hyphen if the line ends inside a word. Where the next line
 * is in another slice the break is a block, whose margin moves the flow there.
 */
function lineEnd(hyphen: boolean, jump: number | null, soft: boolean) {
  return () => {
    let end: HTMLElement;
    if (jump === null) end = document.createElement(soft ? 'wbr' : 'br');
    else {
      end = document.createElement('span');
      end.className = 'pg-jump';
      end.style.marginTop = `${jump}px`;
    }
    if (!hyphen) return end;
    const span = document.createElement('span');
    span.className = 'pg-hy';
    span.setAttribute('aria-hidden', 'true');
    span.append(end);
    return span;
  };
}

/**
 * Widths measured with a canvas in the fonts the page draws with, cached per font for short
 * strings: a paragraph being typed in asks for the same words again at every key.
 */
export function canvasMeasure(): Measure & { clear(): void } {
  const ctx = document.createElement('canvas').getContext('2d')!;
  const cache = new Map<FontKey, Map<string, number>>();
  // The canvas writes `font` back in its own spelling, so what was set is remembered here.
  let set = '';
  const measure = ((text: string, font: FontKey) => {
    let words = cache.get(font);
    if (!words) cache.set(font, (words = new Map()));
    let w = words.get(text);
    if (w === undefined) {
      if (set !== font) ctx.font = set = font;
      ctx.fontKerning = 'normal';
      w = ctx.measureText(text).width;
      // Words come back again and again; a whole line seldom does, and would only fill the cache.
      if (text.length <= 24) words.set(text, w);
    }
    return w;
  }) as Measure & { clear(): void };
  measure.clear = () => cache.clear();
  return measure;
}
