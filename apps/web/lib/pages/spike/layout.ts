// The spike's layout: line ends and columns as data. Pure: no DOM (widths come from `measure`).
//
// The breaker here is first-fit with a crude hyphenation, which is all the spike needs: lines
// that end where we say, some of them inside a word. The real breaker is another task's.

/** A page's shape, in CSS pixels. One unit of height is one line. */
export type Geometry = {
  pageW: number;
  pageH: number;
  /** Between two sheets on the screen. */
  gap: number;
  left: number;
  top: number;
  colW: number;
  gutter: number;
  cols: number;
  lineH: number;
  /** Lines in a column. */
  colLines: number;
  indent: number;
};

/** IEEEtran's two columns on US Letter, at 96 px to the inch: 252 pt columns, 12 pt apart, 58 lines of 12 pt. */
export const TWO_COLUMN: Geometry = {
  pageW: 816,
  pageH: 1056,
  gap: 24,
  left: 64,
  top: 72,
  colW: 336,
  gutter: 16,
  cols: 2,
  lineH: 16,
  colLines: 58,
  indent: 13,
};

/** One line of a paragraph, as offsets into its text. */
export type Line = {
  from: number;
  /** Where the next line starts: after the spaces the line ends in, or inside a word. */
  to: number;
  /** Spaces at the end, which are in the line but take no room in it. */
  trail: number;
  /** The line ends inside a word, and shows a hyphen that is not in the text. */
  hyphen: boolean;
  /** Added to every word space of the line, so that it fills the column. */
  space: number;
  /** How wide the line is before that is added, its hyphen counted. */
  natural: number;
};

export type Measure = (text: string) => number;

/**
 * Break a paragraph into lines no wider than `width`. The last line is not stretched. A line
 * always ends after all the spaces at a break, so no line but the first can start with one.
 */
export function breakParagraph(
  text: string,
  width: number,
  indent: number,
  measure: Measure,
): Line[] {
  const sp = measure(' ');
  const lines: Line[] = [];
  const n = text.length;
  let from = 0;
  let avail = width - indent;
  let x = 0; // the natural width of what the line holds so far
  let gaps = 0; // the spaces inside it
  let i = 0;
  const end = (to: number, trail: number, hyphen: boolean, natural: number, inner: number) => {
    const space = inner > 0 ? Math.max(0, (avail - natural) / inner) : 0;
    lines.push({ from, to, trail, hyphen, space, natural });
    from = to;
    avail = width;
    x = 0;
    gaps = 0;
  };
  while (i < n) {
    let j = i;
    while (j < n && text[j] === ' ') j++;
    let k = j;
    while (k < n && text[k] !== ' ') k++;
    const lead = (j - i) * sp;
    const word = text.slice(j, k);
    const w = measure(word);
    const empty = i === from;
    if (!empty && x + lead + w > avail + 0.01) {
      // The word does not fit. If the line would be loose without it, take a part of it.
      const loose = gaps > 0 ? (avail - x) / gaps : avail - x;
      let cut = 0;
      if (loose > 1.5 * sp && /^[A-Za-z]{6,}[.,]?$/.test(word)) {
        for (let s = word.replace(/[.,]$/, '').length - 3; s >= 3; s--) {
          if (x + lead + measure(word.slice(0, s) + '-') <= avail + 0.01) {
            cut = s;
            break;
          }
        }
      }
      if (cut) {
        const natural = x + lead + measure(word.slice(0, cut) + '-');
        end(j + cut, 0, true, natural, gaps + (j - i));
        i = j + cut;
      } else {
        end(j, j - i, false, x, gaps);
        i = j;
      }
      continue;
    }
    x += lead + w;
    gaps += j - i;
    i = k;
  }
  // The last line, as it falls. An empty paragraph has one empty line.
  lines.push({ from, to: n, trail: 0, hyphen: false, space: 0, natural: x });
  return lines;
}

/** What the paginator is told of a block: how many lines high, and whether it may be split. */
export type Block = { units: number; heading: boolean };

/**
 * A stretch of the galley shown as one column of one page. Every slice is one column high in
 * the galley, slice `k` starting `k` columns down, so where a slice is moved to never changes:
 * what makes a column hold less (here, a heading kept with its text) is room in the galley.
 */
export type Slice = { page: number; col: number };

export type Paged = {
  /** How many slices the text fills. */
  slices: number;
  /**
   * Per block: its first line in the galley, the slice that line is in, and the empty lines
   * the galley leaves before it (a heading sent on to the next column).
   */
  at: { line: number; slice: number; pad: number }[];
  /**
   * Per block that is split: `[unit, slice, jump]` for each later slice it runs into. The unit
   * is the block's first line in that slice; the jump is how far the lines from there on are
   * moved inside the block, in pixels, so that the block's one offset puts every part right.
   */
  cross: (readonly (readonly [number, number, number])[] | undefined)[];
  /** All the lines, the empty ones too. */
  lines: number;
};

export const slice = (k: number, g: Geometry): Slice => ({
  page: Math.floor(k / g.cols),
  col: k % g.cols,
});

/** Where a slice's first line is shown, from the top left of the first sheet. */
export function target(s: { page: number; col: number }, g: Geometry) {
  return { x: g.left + s.col * (g.colW + g.gutter), y: s.page * (g.pageH + g.gap) + g.top };
}

/**
 * Fill the columns. A paragraph is split wherever a column ends; a heading (a blank line and its
 * own) is not split and is kept with two lines after it, so a column may end early.
 */
export function paginate(blocks: readonly Block[], g: Geometry): Paged {
  const at: Paged['at'] = [];
  const cross: Paged['cross'] = [];
  let line = 0;
  for (const b of blocks) {
    let k = Math.floor(line / g.colLines);
    let room = (k + 1) * g.colLines - line;
    let pad = 0;
    if (b.heading && room < b.units + 2) {
      pad = room;
      line += room;
      k++;
      room = g.colLines;
    }
    at.push({ line, slice: k, pad });
    let crossed: [number, number, number][] | undefined;
    let done = 0;
    while (b.units - done > room) {
      done += room;
      // From the foot of one column to the head of the next: up the page, or down to the next.
      const jump = target(slice(k + 1, g), g).y - (target(slice(k, g), g).y + g.colLines * g.lineH);
      k++;
      (crossed ??= []).push([done, k, jump]);
      room = g.colLines;
    }
    cross.push(crossed);
    line += b.units;
  }
  return { slices: Math.max(1, Math.ceil(line / g.colLines)), at, cross, lines: line };
}

/** How far slice `k` of the galley is moved, from where it is laid out to where it is shown. */
export function offset(k: number, g: Geometry) {
  const to = target(slice(k, g), g);
  return { x: to.x, y: to.y - k * g.colLines * g.lineH };
}
