import { describe, expect, it } from 'vitest';
import type { PieceKind, Point } from './markers.ts';
import {
  comparePage,
  equationTag,
  generatedNumber,
  lookup,
  pageMatches,
  wordAt,
  type Mark,
  type TextItem,
} from './markmap.ts';

/** A pdf.js text item: x, baseline y, width; font size 10 unless given. */
const item = (str: string, x: number, y: number, width: number, size = 10): TextItem => ({
  str,
  transform: [size, 0, 0, size, x, y],
  width,
  height: size,
});

/** A mark as readMarks makes it, with its source span. */
function mark(
  id: number,
  kind: PieceKind,
  from: number,
  to: number,
  start: Point,
  end: Point,
  file = 'main.tex',
): Mark {
  return {
    id,
    kind,
    file,
    from,
    to,
    page: start.page,
    box: {
      x0: Math.min(start.x, end.x),
      y0: Math.min(start.y, end.y),
      x1: Math.max(start.x, end.x),
      y1: Math.max(start.y, end.y),
    },
    multiline: start.page !== end.page || Math.abs(start.y - end.y) > 0.5,
    start,
    end,
    thepage: String(start.page),
    dupes: 0,
  };
}
const at = (x: number, y: number, page = 1): Point => ({ page, x, y });

describe('pageMatches', () => {
  const plain = [item('Hello', 72, 700, 30), item(' ', 102, 700, 3), item('world', 105, 700, 30)];
  const moved = (dx: number, dy: number) =>
    plain.map((t) => ({
      ...t,
      transform: [10, 0, 0, 10, t.transform[4] + dx, t.transform[5] + dy],
    }));

  it('accepts the same items within 0.05 pt', () => {
    expect(pageMatches(plain, plain)).toBe(true);
    expect(pageMatches(plain, moved(0.05, -0.05))).toBe(true);
    expect(comparePage(plain, moved(0.04, 0))).toMatchObject({ matches: true, items: 3 });
  });

  it('refuses a shift over 0.05 pt, other text, or a different item count', () => {
    expect(pageMatches(plain, moved(0.06, 0))).toBe(false);
    expect(pageMatches(plain, moved(0, -11.96))).toBe(false);
    expect(comparePage(plain, moved(0.31, 0)).maxShift).toBeCloseTo(0.31, 6);
    expect(pageMatches(plain, [plain[0], plain[1], { ...plain[2], str: 'World' }])).toBe(false);
    // pdf.js split one item into two in the marked PDF (spike 1, ieee-multifile).
    expect(pageMatches(plain, [...plain, item('x', 140, 700, 5)])).toBe(false);
    expect(comparePage(plain, plain.slice(0, 2)).why).toMatch(/item count/);
  });

  it('refuses a page where an item kept its start but its width changed (words inside moved)', () => {
    // One long pdf.js item: its x and y are those of its first glyph, so only the width shows
    // that the interword glue (and every word after the first) moved.
    const line = [item('A long line of text set as one item.', 72, 700, 200)];
    const wider = (dw: number) => [{ ...line[0], width: 200 + dw }];
    expect(pageMatches(line, wider(0.04))).toBe(true);
    expect(pageMatches(line, wider(0.06))).toBe(false);
    expect(pageMatches(line, wider(-1.5))).toBe(false);
    expect(comparePage(line, wider(0.3))).toMatchObject({ matches: false, why: /width/ });
    expect(comparePage(line, wider(0.3)).maxWidthDiff).toBeCloseTo(0.3, 6);
    expect(comparePage(line, wider(0.3)).maxShift).toBe(0);
  });
});

describe('generated numbers', () => {
  it('knows equation, section and theorem numbers', () => {
    for (const w of ['(3)', '(2.1)', '(4a)', '(12),', '2.1', '2.1.', '3.', '1.2.3']) {
      expect(generatedNumber(w), w).toBe(true);
    }
    for (const w of ['[3]', '[1,', '2]', 'x', 'f(3)', '2021)', '(Lund', 'α']) {
      expect(generatedNumber(w), w).toBe(false);
    }
  });

  it('knows tags with a prefix, appendix numbers and symbols', () => {
    for (const w of ['(S13)', '(D.15)', '(N.2)', '(*)', '(**)', '(A1)', "(3')", '(S1.2),', '(†)']) {
      expect(generatedNumber(w), w).toBe(true);
      expect(equationTag(w), w).toBe(true);
    }
    for (const w of ['(Lund', '(S)', '(a)', '(x1', 'S13)', '(Smith,', '(e.g.']) {
      expect(generatedNumber(w), w).toBe(false);
    }
  });

  it('finds the word under x by spreading the item width over its characters', () => {
    const t = item('Lemma 2.1. Text', 72, 700, 75);
    expect(wordAt(t, 74)).toBe('Lemma');
    expect(wordAt(t, 72 + 5 * 7)).toBe('2.1.');
    expect(wordAt(t, 72 + 5 * 5.5)).toBe('');
  });
});

describe('lookup', () => {
  // Line 1 (baseline 700): "See the work [1] and x + y, as in Section 3." with a sentence around
  // it all; a line above it (712) and a math piece broken over lines 2 and 3.
  const items = [
    item('Words on the line above that is right on top.', 72, 712, 230),
    item('See the work', 72, 700, 68),
    item(' ', 140, 700, 3),
    item('[1]', 143, 700, 12),
    item(' and ', 155, 700, 25),
    item('x + y', 180, 700, 20),
    item(', as in Section', 200, 700, 50),
    item(' ', 250, 700, 3),
    item('3', 253, 700, 5),
    item('.', 258, 700, 2),
    item('Broken math a + b +', 200, 688, 100),
    item('c in two lines.', 72, 676, 60),
  ];
  const marks: Mark[] = [
    mark(0, 'sentence', 0, 100, at(72, 700), at(260, 700)),
    // \cite: the start is before the space in front of it.
    mark(1, 'cite', 13, 21, at(140, 700), at(155, 700)),
    mark(2, 'math', 26, 33, at(180, 700), at(200, 700)),
    mark(3, 'ref', 50, 57, at(253, 700), at(258, 700)),
    mark(4, 'math', 120, 140, at(250, 688), at(80, 676)),
  ];

  it('answers \\cite and inline math between their markers on one line', () => {
    expect(lookup(marks, 1, 148, 703, items)).toEqual({
      file: 'main.tex',
      from: 13,
      to: 21,
      kind: 'cite',
    });
    expect(lookup(marks, 1, 190, 702, items)).toEqual({
      file: 'main.tex',
      from: 26,
      to: 33,
      kind: 'math',
    });
  });

  it('refuses every other kind, even when it is the innermost piece', () => {
    expect(lookup(marks, 1, 100, 703, items)).toMatchObject({ refused: true, why: /sentence/ });
    expect(lookup(marks, 1, 255, 703, items)).toMatchObject({ refused: true, why: /ref/ });
    // Not editable: headings and captions, whatever their markers say.
    const heading = [mark(9, 'heading', 0, 9, at(72, 700), at(140, 700))];
    expect(lookup(heading, 1, 100, 703, items)).toMatchObject({ refused: true });
    const caption = [mark(9, 'caption', 0, 9, at(72, 700), at(140, 700))];
    expect(lookup(caption, 1, 100, 703, items)).toMatchObject({ refused: true });
  });

  it('refuses clicks off the text, off the line, on a piece over two lines or another page', () => {
    // The space between `work` and `[1]` is inside the \cite's markers but has no text.
    expect(lookup(marks, 1, 141.5, 703, items)).toMatchObject({ why: 'no text under the click' });
    // Below the line: no glyph there.
    expect(lookup(marks, 1, 148, 690, items)).toMatchObject({ refused: true });
    // The line above, at the \cite's x: text, but not the \cite's line.
    expect(lookup(marks, 1, 148, 714, items)).toMatchObject({ refused: true });
    // A math piece broken over two lines has no box.
    expect(lookup(marks, 1, 260, 690, items)).toMatchObject({ refused: true });
    expect(lookup(marks, 1, 90, 678, items)).toMatchObject({ refused: true });
    // Same place, other page.
    expect(lookup(marks, 2, 148, 703, items)).toMatchObject({ refused: true });
  });

  it('refuses when two pieces around the click are not nested in the source', () => {
    const other = mark(7, 'cite', 400, 410, at(140, 700), at(156, 700), 'sections/b.tex');
    expect(lookup([...marks, other], 1, 148, 703, items)).toMatchObject({ why: /overlap/ });
  });

  it('refuses a generated number inside a math piece', () => {
    // A math start that landed before a theorem head (the layout spike 1 saw) must not make
    // "Lemma 2.1." editable as the formula; the number at least is refused.
    const head = [item('Lemma 2.1.', 72, 640, 50), item(' x', 122, 640, 8)];
    const m = [mark(0, 'math', 10, 13, at(72, 640), at(130, 640))];
    expect(lookup(m, 1, 113, 643, head)).toMatchObject({ refused: true, why: /generated number/ });
  });

  describe('display math', () => {
    const display = [
      // \begin{equation} a = b + c \end{equation}, number (3) at the right margin.
      item('a = b + c', 200, 600, 100),
      item('(3)', 520, 600, 15),
      // \begin{align} two rows, numbers (4) and (5); the first row is longer than the last.
      item('f(x) = g(x) + h(x)', 150, 560, 170),
      item('(4)', 318, 560, 15),
      item('= k(x)', 200, 540, 60),
      item('(5)', 520, 540, 15),
    ];
    const dm = [
      mark(0, 'display', 300, 340, at(200, 600), at(300, 600)),
      mark(1, 'display', 400, 480, at(150, 560), at(330, 540)),
    ];

    it('answers a click on the formula', () => {
      expect(lookup(dm, 1, 250, 603, display)).toEqual({
        file: 'main.tex',
        from: 300,
        to: 340,
        kind: 'display',
      });
      // Both rows of the align, inside the box from the first row's start to the last row's end.
      expect(lookup(dm, 1, 200, 563, display)).toMatchObject({ kind: 'display', from: 400 });
      expect(lookup(dm, 1, 230, 543, display)).toMatchObject({ kind: 'display', from: 400 });
    });

    it('refuses the equation number, outside or inside the box', () => {
      expect(lookup(dm, 1, 527, 603, display)).toMatchObject({ refused: true });
      expect(lookup(dm, 1, 527, 543, display)).toMatchObject({ refused: true });
      // (4) sits inside the align's box: refused as a generated number.
      expect(lookup(dm, 1, 325, 563, display)).toMatchObject({
        refused: true,
        why: 'generated number "(4)"',
      });
    });
  });
  describe('adjacent lines', () => {
    // Line N (baseline 712): `$z = \\log_2 Q$`, its subscript 2 a separate item, size 7, 2 pt
    // down. Line N + 1 (baseline 700, 12 pt below): another formula right under the subscript.
    const lines = [
      item('z = log', 72, 712, 48),
      item('2', 120, 710, 4, 7),
      item(' Q', 124, 712, 10),
      item('the text before', 40, 700, 60),
      item('Qc(x)', 110, 700, 30),
    ];
    const pieces = [
      mark(0, 'math', 10, 30, at(72, 712), at(134, 712)),
      mark(1, 'math', 50, 60, at(110, 700), at(140, 700)),
    ];

    it("never answers line N + 1's piece for a click on line N's subscript", () => {
      // Lower edge of the subscript (0.24 of its size below its baseline): the old band of line
      // N + 1 (up to 0.9 em above its baseline, 709) took it.
      for (const y of [708.3, 708.6, 709, 709.5]) {
        const got = lookup(pieces, 1, 122, y, lines);
        if ('refused' in got) continue;
        expect(got, `y ${y}`).toMatchObject({ from: 10, to: 30 });
      }
      expect(lookup(pieces, 1, 122, 708.6, lines)).toMatchObject({ refused: true });
      // Middle of the subscript: line N's piece.
      expect(lookup(pieces, 1, 122, 711, lines)).toMatchObject({ kind: 'math', from: 10, to: 30 });
    });

    it('refuses the top of a glyph of line N + 1 where the subscript above also lies', () => {
      // 0.84 em above the baseline of line N + 1, inside the subscript's box too.
      expect(lookup(pieces, 1, 122, 708.4, lines)).toMatchObject({ refused: true });
      // Lower on the same glyph: line N + 1's piece.
      expect(lookup(pieces, 1, 122, 703, lines)).toMatchObject({ kind: 'math', from: 50 });
      // The band of line N + 1 is cut, over the whole piece, where the subscript's box begins
      // (708.25): the same height away from the subscript is refused too (safe, not wrong).
      expect(lookup(pieces, 1, 135, 708.4, lines)).toMatchObject({ refused: true });
      expect(lookup(pieces, 1, 135, 708, lines)).toMatchObject({ kind: 'math', from: 50 });
    });

    it('refuses a click between two lines', () => {
      // 14 pt apart: white space between the glyph boxes (697.5 and 694.5).
      const wide = [item('x + y', 100, 700, 40), item('a + b', 100, 686, 40)];
      const wm = [
        mark(0, 'math', 0, 5, at(100, 700), at(140, 700)),
        mark(1, 'math', 9, 14, at(100, 686), at(140, 686)),
      ];
      expect(lookup(wm, 1, 120, 696, wide)).toMatchObject({ refused: true });
      expect(lookup(wm, 1, 120, 695.5, wide)).toMatchObject({ refused: true });
      // 10.5 pt apart: the glyph boxes overlap (697.5 to 698); a click there is on both lines.
      const tight = [item('x + y', 100, 700, 40), item('a + b', 100, 689.5, 40)];
      const tm = [
        mark(0, 'math', 0, 5, at(100, 700), at(140, 700)),
        mark(1, 'math', 9, 14, at(100, 689.5), at(140, 689.5)),
      ];
      for (const y of [697.5, 697.6, 697.8, 698])
        expect(lookup(tm, 1, 120, y, tight), `y ${y}`).toMatchObject({ refused: true });
      // Each line's band ends where the other line's glyphs begin, so the two do not overlap.
      expect(lookup(tm, 1, 120, 698.1, tight)).toMatchObject({ from: 0 });
      expect(lookup(tm, 1, 120, 697.4, tight)).toMatchObject({ from: 9 });
      expect(lookup(tm, 1, 120, 702, tight)).toMatchObject({ from: 0 });
      expect(lookup(tm, 1, 120, 692, tight)).toMatchObject({ from: 9 });
    });
  });

  it('refuses a tag at a display margin but answers an inline $(2)$', () => {
    const text = [
      item('a = b + c', 200, 600, 100),
      item('(S13)', 515, 600, 25),
      item('see', 72, 560, 20),
      item('(2)', 95, 560, 15),
      item('for', 112, 560, 15),
      item('Smith (*)', 72, 520, 50),
    ];
    const m = [
      mark(0, 'display', 0, 20, at(200, 600), at(540, 600)),
      mark(1, 'math', 30, 33, at(95, 560), at(110, 560)),
      mark(2, 'cite', 40, 50, at(72, 520), at(122, 520)),
    ];
    expect(lookup(m, 1, 520, 603, text)).toMatchObject({ why: 'generated number "(S13)"' });
    expect(lookup(m, 1, 250, 603, text)).toMatchObject({ kind: 'display', from: 0 });
    expect(lookup(m, 1, 100, 563, text)).toMatchObject({ kind: 'math', from: 30, to: 33 });
    expect(lookup(m, 1, 118, 523, text)).toMatchObject({ why: 'generated number "(*)"' });
    expect(lookup(m, 1, 80, 523, text)).toMatchObject({ kind: 'cite' });
  });
});
