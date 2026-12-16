import { describe, expect, test } from 'vitest';
import type { BlockRect as LayoutBlockRect } from '../../layout/src/types.ts';
import { blockRects, type BlockRect } from './blockrects.ts';
import { parseSyncTeX } from './synctex.ts';

// Pages laid out by hand, as TeX writes them down in SyncTeX. Input 1 is the paper's main.tex,
// input 2 a class file: what the class makes (a column, a float's box) is tagged with it and so is
// nobody's record. A column is 300 points wide from x = 72; its box runs from y = 100 to 700.
// 65781.76 scaled points are one PDF point.
const pt = (n: number) => Math.round(n * 65781.76);
const at = (x: number, y: number) => `${pt(x)},${pt(y)}`;
const size = (w: number, h: number, d: number) => `${pt(w)},${pt(h)},${pt(d)}`;

type Lines = string[];
/** A horizontal box tagged with a line of main.tex (or of the class, with `tag` 2). */
const H = (
  line: number,
  x: number,
  y: number,
  w: number,
  h: number,
  d: number,
  ...kids: Lines[]
) => [`(1,${line}:${at(x, y)}:${size(w, h, d)}`, ...kids.flat(), ')'];
/** A vertical box made by the class: `y` is its bottom. */
const V = (x: number, y: number, w: number, h: number, ...kids: Lines[]) => [
  `[2,1:${at(x, y)}:${size(w, h, 0)}`,
  ...kids.flat(),
  ']',
];
const X = (line: number, x: number, y: number) => [`x1,${line}:${at(x, y)}`];
const K = (line: number, x: number, y: number, w: number) => [`k1,${line}:${at(x, y)}:${pt(w)}`];
/** A line of text: a box as wide as its column, with two characters of `line` in it. */
const text = (box: number, line: number, y: number, x = 72, w = 300) =>
  H(box, x, y, w, 8, 2, X(line, x + 5, y), X(line, x + 40, y));
/** Filler lines of `line`, so that the column holds the three lines that make it one. */
const filler = (line: number, from: number, n = 3, x = 72, w = 300) =>
  Array.from({ length: n }, (_, i) => text(line, line, from + 12 * i, x, w)).flat();
/** The paper's head and foot, made by the class: lines of their own, outside the column. */
const frame = (headLine: number, footLine: number) => [
  ...H(headLine, 72, 80, 300, 8, 2, X(headLine, 80, 80)),
  ...H(footLine, 72, 740, 300, 8, 2, X(footLine, 220, 740)),
];

function synctex(pages: Lines[]) {
  const out = [
    'SyncTeX Version:1',
    'Input:1:/work/./main.tex',
    'Input:2:/usr/share/texlive/texmf-dist/tex/latex/base/article.cls',
    'Output:pdf',
    'Magnification:1000',
    'Unit:1',
    'Content:',
  ];
  pages.forEach((page, i) => out.push(`{${i + 1}`, ...V(0, 792, 612, 792, page), `}${i + 1}`));
  out.push('Postamble:', '');
  return out.join('\n');
}

function rects(src: string, pages: Lines[], extra: Record<string, string> = {}) {
  const text = synctex(pages);
  return blockRects({
    sync: parseSyncTeX(text),
    synctex: text,
    texts: { 'main.tex': src, ...extra },
  });
}

const box = (r: BlockRect) => ({ page: r.page, x: r.x, y: r.y, w: r.w, h: r.h });

// A paragraph on lines 3 and 4 that the figure's \begin ends, the figure on lines 5 to 9, and a
// paragraph after it on line 11.
const FIGURE = [
  '\\documentclass{article}',
  '\\begin{document}',
  'Some text of a paragraph that',
  'ends where the figure begins.',
  '\\begin{figure}',
  '\\centering',
  '\\includegraphics{a}',
  '\\caption{A picture.}',
  '\\end{figure}',
  '',
  'More text after it, on a line of its own.',
  '',
  '\\end{document}',
].join('\n');

/** The figure's float: a box of the class with the picture's line and the caption's in it, and
 * 4 points of skip below the caption. */
const float = (top = 140, x = 72, w = 300) =>
  V(
    x,
    top + 124,
    w,
    124,
    H(7, x, top + 100, w, 100, 0, H(7, x + 50, top + 100, 200, 100, 0)),
    H(8, x, top + 118, w, 8, 2, X(8, x + 30, top + 118)),
  );

describe('a figure', () => {
  // The paragraph before ends at \begin{figure}: TeX tags its line boxes with that line, the
  // figure's first, though the words in them are the paragraph's.
  const page = V(
    72,
    700,
    300,
    600,
    H(5, 72, 110, 300, 8, 2, X(3, 77, 110), X(3, 150, 110)),
    H(5, 72, 122, 300, 8, 2, X(4, 77, 122), K(5, 372, 122, 200)),
    float(),
    filler(11, 300),
  );

  test('is the box TeX made for it, not the paragraph line tagged with its first line', () => {
    const [r, ...more] = rects(FIGURE, [page]);
    expect(more).toEqual([]);
    expect(box(r)).toEqual({ page: 1, x: 72, y: 140, w: 300, h: 124 });
    expect(r).toMatchObject({
      env: 'figure',
      lines: [5, 9],
      fit: 'column',
      n: 1,
      file: 'main.tex',
    });
    expect(FIGURE.slice(r.from, r.to)).toMatch(/^\\begin\{figure\}[\s\S]*\\end\{figure\}$/);
  });

  test('without the vertical boxes it is the union of the boxes inside', () => {
    const text = synctex([page]);
    const [r] = blockRects({ sync: parseSyncTeX(text), texts: { 'main.tex': FIGURE } });
    expect(box(r)).toEqual({ page: 1, x: 72, y: 140, w: 300, h: 120 });
  });

  test('a picture the PDF scales: the box inside it, at its own size, is not where its ink is', () => {
    const scaled = V(
      72,
      700,
      300,
      600,
      V(
        72,
        242,
        300,
        102,
        H(7, 72, 240, 300, 100, 0, H(7, 122, 240, 200, 100, 0, H(7, 122, 240, 1600, 800, 0))),
      ),
      filler(11, 300),
    );
    const [r] = rects(FIGURE, [scaled]);
    expect(box(r)).toEqual({ page: 1, x: 72, y: 140, w: 300, h: 102 });
  });

  test('a box wider than its column is cut to the column', () => {
    const wide = V(
      72,
      700,
      300,
      600,
      H(7, 72, 240, 300, 100, 0, H(7, 72, 240, 381, 100, 0)),
      filler(11, 300),
    );
    const [r] = rects(FIGURE, [wide]);
    expect(box(r)).toEqual({ page: 1, x: 72, y: 140, w: 300, h: 100 });
  });

  test("the picture it \\inputs from another file is the figure's", () => {
    const src = FIGURE.replace('\\includegraphics{a}', '\\input{plot}');
    const text = synctex([
      V(
        72,
        700,
        300,
        600,
        H(7, 72, 240, 300, 100, 0, [`(3,4:${at(122, 240)}:${size(200, 100, 0)}`, ')']),
        filler(11, 300),
      ),
    ]).replace('Output:pdf', 'Input:3:/work/./plot.tex\nOutput:pdf');
    const [r] = blockRects({
      sync: parseSyncTeX(text),
      synctex: text,
      texts: { 'main.tex': src, 'plot.tex': 'a\nb\nc\n\\draw (0,0) -- (1,1);\n' },
    });
    expect(box(r)).toEqual({ page: 1, x: 72, y: 140, w: 300, h: 100 });
  });
});

describe('what TeX makes for the page while it reads the block', () => {
  test("the head and foot of a page shipped out at the figure's line are not the figure", () => {
    // Page 1 is shipped out while TeX reads line 5: its head and foot are tagged 5. The figure
    // floats to page 2.
    const one = [...V(72, 700, 300, 600, filler(3, 110)), ...frame(5, 5)];
    const two = [...V(72, 700, 300, 600, float(100), filler(11, 300)), ...frame(10, 12)];
    const out = rects(FIGURE, [one, two]);
    expect(out.map(box)).toEqual([{ page: 2, x: 72, y: 100, w: 300, h: 124 }]);
  });

  test("a head made at the figure's line on a page of floats is not the figure", () => {
    // The page holds only the figure, set lower in the column; nothing lies between it and the
    // head, which was made while TeX read the figure's first line. The column is the figure's
    // alone, but adds no more than 6 points of its white.
    const one = [...V(72, 700, 300, 600, filler(3, 110, 6)), ...frame(4, 4)];
    const two = [...V(72, 700, 300, 600, float(300)), ...frame(5, 12)];
    const three = [...V(72, 700, 300, 600, filler(11, 110)), ...frame(12, 12)];
    expect(rects(FIGURE, [one, two, three]).map(box)).toEqual([
      { page: 2, x: 72, y: 294, w: 300, h: 132 },
    ]);
  });

  test("a box as large as the page over another block's lines is not the figure", () => {
    // An empty box of the class's, tagged with the figure's line, the size of the page.
    const page = [
      ...V(72, 700, 300, 600, filler(3, 110), float(200), filler(11, 400)),
      ...H(5, 72, 700, 300, 600, 0),
    ];
    const out = rects(FIGURE, [page, [...V(72, 700, 300, 600, filler(12, 110))]]);
    expect(out.map(box)).toEqual([{ page: 1, x: 72, y: 200, w: 300, h: 124 }]);
  });
});

describe('two columns', () => {
  // Columns at 72 (width 220) and 316 (width 220).
  const cols = (left: Lines[], right: Lines[]) => [
    ...V(72, 700, 220, 600, ...left),
    ...V(316, 700, 220, 600, ...right),
  ];

  test('a figure in the right column is cut to it', () => {
    const page = cols(
      [filler(3, 110, 6, 72, 220)],
      [float(140, 316, 220), filler(11, 300, 3, 316, 220)],
    );
    const [r] = rects(FIGURE, [page]);
    expect(r).toMatchObject({ page: 1, x: 316, y: 140, w: 220, h: 124, fit: 'column' });
  });

  test('a figure* across both columns is cut to the text width', () => {
    const src = FIGURE.replace('{figure}', '{figure*}').replace('{figure}', '{figure*}');
    const page = [
      ...V(72, 264, 464, 124, H(7, 72, 240, 464, 100, 0), H(8, 72, 258, 464, 8, 2, X(8, 80, 258))),
      ...cols([filler(3, 300, 3, 72, 220)], [filler(11, 300, 3, 316, 220)]),
    ];
    const [r] = rects(src, [page]);
    expect(r).toMatchObject({
      page: 1,
      x: 72,
      y: 140,
      w: 464,
      h: 124,
      fit: 'text',
      env: 'figure*',
    });
  });

  test('with more pages across the whole text (\\onecolumn) than in two columns, a figure* is still across both, and a small figure on a page of one column is not cut to a column', () => {
    // ICML's appendix after `\onecolumn`, longer than the paper's two columns: two pages in two
    // columns, the second with a figure* across both at its head and text in its first column
    // only, then three pages of one column 464 wide, a figure 164 wide in the middle of the
    // fourth. The box of one column was on more pages than either column (and the even pages
    // never show the second), so the paper was taken for one of one column: the figure* was a
    // column's block (drawn in one column, cut off), and once the columns are known, the small
    // figure, across the gap between them, was cut to the left one.
    const src = FIGURE.replace('{figure}', '{figure*}')
      .replace('{figure}', '{figure*}')
      .replace(
        '\\end{document}',
        '\\begin{figure}\n\\centering\n\\includegraphics{b}\n\\caption{B.}\n\\end{figure}\n\n\\end{document}',
      );
    const wide = [
      ...V(72, 264, 464, 124, H(7, 72, 240, 464, 100, 0), H(8, 72, 258, 464, 8, 2, X(8, 80, 258))),
      ...V(72, 700, 220, 420, filler(11, 300, 3, 72, 220)),
    ];
    const one = (...kids: Lines[]) => V(72, 700, 464, 600, filler(11, 110, 6, 72, 464), ...kids);
    const small = V(
      222,
      364,
      164,
      124,
      H(15, 222, 340, 164, 100, 0),
      H(16, 222, 358, 164, 8, 2, X(16, 240, 358)),
    );
    const pages = [
      cols([filler(3, 110, 6, 72, 220)], [filler(3, 110, 6, 316, 220)]),
      wide,
      one(),
      one(small),
      one(),
    ];
    const [r, s] = rects(src, pages);
    expect(r).toMatchObject({
      page: 2,
      x: 72,
      y: 140,
      w: 464,
      h: 124,
      fit: 'text',
      env: 'figure*',
    });
    expect(s).toMatchObject({ page: 4, x: 222, y: 240, w: 164, h: 124, env: 'figure' });
  });

  test("\\twocolumn[…]'s title, set taller than the box TeX says holds it, is all in the rectangle", () => {
    // As pdfTeX wrote it for this paper (pages.spec's): the title's line, 12 pt high and 3.35
    // deep, in a vertical box tagged with the `]`, whose own height is 7.33 pt. The line is not a
    // picture the PDF scales: its letters are where it is set, and its rectangle was the top
    // 7.33 pt of them.
    const src = [
      '\\documentclass[twocolumn]{article}',
      '\\begin{document}',
      '\\twocolumn[',
      '\\icmltitle{Two columns on a page}',
      '',
      '\\vskip 12pt',
      ']',
      '',
      'Text.',
      '\\end{document}',
    ].join('\n');
    const title = [
      `[1,7:${at(72, 107.33)}:${size(464, 7.33, 0)}`,
      ...H(7, 72, 112, 464, 12, 3.35, X(7, 200, 112), X(7, 300, 112)),
      ']',
    ];
    const page = [...title, ...cols([filler(9, 200, 3, 72, 220)], [filler(9, 200, 3, 316, 220)])];
    const [r, ...more] = rects(src, [page]);
    expect(more).toEqual([]);
    expect(r).toMatchObject({ env: 'twocolumn', x: 72, w: 464, fit: 'text' });
    // The whole line: from its top to its depth.
    expect(r.y).toBeCloseTo(100, 1);
    expect(r.y + r.h).toBeCloseTo(115.35, 1);
  });

  test('a listing that goes on in the next column has a rectangle in each', () => {
    const src = [
      '\\begin{lstlisting}',
      'a = 1',
      'b = 2',
      'c = 3',
      '\\end{lstlisting}',
      '',
      'After.',
    ].join('\n');
    const line = (n: number, x: number, y: number) => H(n, x, y, 220, 8, 2, X(n, x + 5, y));
    const page = cols(
      [filler(7, 110, 3, 72, 220), line(2, 72, 680), line(3, 72, 692)],
      [line(4, 316, 110), filler(7, 130, 3, 316, 220)],
    );
    const out = rects(src, [page]);
    expect(out.map((r) => [r.x, r.y, r.w, r.n])).toEqual([
      [72, 672, 220, 1],
      [316, 102, 220, 1],
    ]);
  });
});

test("an item's label, set in a box of no width left of its line, is in the rectangle", () => {
  const src = ['\\begin{steps}', '\\item First thing.', '\\end{steps}', '', 'After.'].join('\n');
  const page = V(
    72,
    700,
    300,
    600,
    H(
      2,
      92,
      200,
      280,
      8,
      2,
      H(2, 92, 200, 0, 8, 2, K(2, 80, 200, -12), X(2, 80, 200)),
      X(2, 100, 200),
    ),
    filler(5, 300),
  );
  const [r] = rects(src, [page]);
  expect(box(r)).toEqual({ page: 1, x: 80, y: 192, w: 292, h: 10 });
});

test("the title, which TeX sets after reading on to the blank line, is \\maketitle's", () => {
  const src = ['\\begin{document}', '\\maketitle', '', 'Text.'].join('\n');
  const page = V(72, 700, 300, 600, H(3, 72, 120, 300, 20, 4, X(3, 150, 120)), filler(4, 200));
  const [r] = rects(src, [page]);
  expect(r).toMatchObject({ env: 'maketitle', lines: [2, 2], y: 100, h: 24 });
});

test('an owned full-width box keeps its width when only one column has body text', () => {
  const src = ['\\begin{document}', '\\maketitle', '', 'Text.'].join('\n');
  const title = V(
    72,
    170,
    464,
    70,
    H(2, 72, 120, 464, 20, 4, X(2, 150, 120)),
    H(2, 320, 150, 100, 8, 2, X(2, 340, 150)),
  );
  const page = [...title, ...V(72, 700, 220, 520, filler(4, 200, 3, 72, 220))];
  const [r] = rects(src, [page]);
  expect(r).toMatchObject({ env: 'maketitle', x: 72, w: 464, fit: 'text' });
});

test("a cell TeX tagged with a line it read on to after the table is still the table's", () => {
  // tabularx sets its X cells' words with the line of something well after the table.
  const src = [
    '\\begin{tabularx}{\\linewidth}{X}',
    'a cell \\\\',
    '\\end{tabularx}',
    '',
    'Next paragraph.',
    '',
  ].join('\n');
  const page = V(
    72,
    700,
    300,
    600,
    H(3, 72, 200, 300, 8, 2, H(3, 72, 200, 300, 8, 2, X(5, 80, 200))),
    filler(5, 300),
  );
  const [r] = rects(src, [page]);
  expect(box(r)).toEqual({ page: 1, x: 72, y: 192, w: 300, h: 10 });
});

test("a line that prints nothing (a blank line, \\clearpage) tagged inside a float does not make it another block's", () => {
  const src = FIGURE.replace(
    'More text after it, on a line of its own.\n',
    'More text after it, on a line of its own.\n\\clearpage',
  );
  const page = V(
    72,
    700,
    300,
    600,
    V(
      72,
      264,
      300,
      124,
      H(7, 72, 240, 300, 100, 0),
      H(8, 72, 258, 300, 8, 2, X(8, 102, 258)),
      X(12, 72, 260),
    ),
    filler(11, 300),
  );
  const [r] = rects(src, [page]);
  expect(box(r)).toEqual({ page: 1, x: 72, y: 140, w: 300, h: 124 });
});

test("pieces with another block's lines between them are rectangles of their own", () => {
  // \maketitle sets the title at the top and its footnote at the foot of the column.
  const src = ['\\begin{document}', '\\maketitle', '', 'Text.'].join('\n');
  const page = V(
    72,
    700,
    300,
    600,
    H(2, 72, 120, 300, 20, 4, X(2, 150, 120)),
    filler(4, 200),
    H(2, 72, 690, 300, 6, 2, X(2, 80, 690)),
  );
  expect(rects(src, [page]).map(box)).toEqual([
    { page: 1, x: 72, y: 100, w: 300, h: 24 },
    { page: 1, x: 72, y: 684, w: 300, h: 8 },
  ]);
});

test('blocks that print nothing of their own, and environments the parser looks through, get none', () => {
  const src = ['\\begin{center}', 'Centred text.', '\\end{center}', '\\label{x}', ''].join('\n');
  expect(rects(src, [V(72, 700, 300, 600, filler(2, 110))])).toEqual([]);
});

test('SyncTeX read by hand, without its boxes, is refused rather than guessed at', () => {
  expect(() => blockRects({ sync: { inputs: [], records: [] }, texts: {} })).toThrow(
    /parseSyncTeX/,
  );
});

test('a rectangle is a BlockRect of the layout package, and survives JSON', () => {
  const [r] = rects(FIGURE, [V(72, 700, 300, 600, float(), filler(11, 300))]);
  const layout: LayoutBlockRect = r;
  expect(JSON.parse(JSON.stringify(layout))).toEqual(r);
});

describe('what Pages does not draw yet (G1-F8)', () => {
  test('a theorem the parser reads through is one block, from its \\begin to its \\end', () => {
    const src = [
      '\\documentclass{article}',
      '\\begin{document}',
      'Words of a paragraph before the lemma.',
      '',
      '\\begin{lemma}\\label{l}',
      'For every t it holds.',
      '\\end{lemma}',
      '',
      'After it.',
      '',
      '\\end{document}',
    ].join('\n');
    // The lemma's paragraph ends at its \end: its line box is tagged with that line, and holds its
    // head (line 5) and its words (line 6).
    const page = V(
      72,
      700,
      300,
      600,
      H(4, 72, 110, 300, 8, 2, X(3, 77, 110), X(3, 150, 110)),
      H(7, 72, 140, 300, 8, 2, X(5, 77, 140), X(6, 150, 140)),
      filler(9, 170),
    );
    const out = rects(src, [page]);
    expect(out.map((r) => r.env)).toEqual(['lemma']);
    const [r] = out;
    expect(box(r)).toEqual({ page: 1, x: 72, y: 132, w: 300, h: 10 });
    expect(r.lines).toEqual([5, 7]);
    expect(src.slice(r.from, r.to)).toBe(
      '\\begin{lemma}\\label{l}\nFor every t it holds.\n\\end{lemma}',
    );
  });

  test('a theorem of the paper’s own is one too (the parser keeps it whole)', () => {
    const src = [
      '\\documentclass{article}',
      '\\newtheorem{observation}{Observation}',
      '\\begin{document}',
      '\\begin{observation}',
      'It holds.',
      '\\begin{tikzpicture}\\draw (0,0) -- (1,1);\\end{tikzpicture}',
      '\\end{observation}',
      '',
      'After it.',
      '',
      '\\end{document}',
    ].join('\n');
    const page = V(
      72,
      700,
      300,
      600,
      H(7, 72, 110, 300, 8, 2, X(4, 77, 110), X(5, 150, 110)),
      H(6, 72, 140, 300, 20, 0, X(6, 77, 140)),
      filler(9, 170),
    );
    expect(rects(src, [page]).map((r) => [r.env, r.lines])).toEqual([['observation', [4, 7]]]);
  });

  test('a footnote is its text at the foot of the page, not its mark in the paragraph', () => {
    const src = [
      '\\documentclass{article}',
      '\\begin{document}',
      'A paragraph with a mark.\\footnote{The',
      'note says this.} And more words.',
      '',
      'After it.',
      '',
      '\\end{document}',
    ].join('\n');
    // The paragraph's line is made where it ends (line 5) and holds the mark, a box of line 3.
    // The footnote's line is made where its group closes (line 4), at the foot.
    const page = V(
      72,
      700,
      300,
      600,
      H(
        5,
        72,
        110,
        300,
        8,
        2,
        X(3, 77, 110),
        H(3, 200, 106, 4, 5, 0, X(3, 200, 106)),
        X(4, 240, 110),
      ),
      filler(6, 130),
      H(4, 72, 650, 300, 7, 2, X(3, 80, 650), X(4, 120, 650)),
    );
    const out = rects(src, [page]);
    expect(out.map((r) => r.env)).toEqual(['footnote']);
    expect(box(out[0])).toEqual({ page: 1, x: 72, y: 643, w: 300, h: 9 });
    expect(src.slice(out[0].from, out[0].to)).toBe('\\footnote{The\nnote says this.}');
  });

  test('a grouped notice owns the rectangle at the foot of the page', () => {
    const notice = '{\\let\\thefootnote\\relax\\footnotetext{A \\emph{short}\nnotice.}}';
    const src = [
      '\\documentclass{article}',
      '\\begin{document}',
      notice,
      '',
      '\\begin{abstract}',
      'The text of the abstract.',
      '\\end{abstract}',
      '\\end{document}',
    ].join('\n');
    const page = V(72, 700, 300, 600, text(7, 6, 110), text(4, 4, 650));
    const out = rects(src, [page]);
    expect(out.map((r) => r.env)).toEqual(['footnotetext']);
    expect(box(out[0])).toEqual({ page: 1, x: 72, y: 642, w: 300, h: 10 });
    expect(src.slice(out[0].from, out[0].to)).toBe(notice);
  });

  const plain = '\\footnotetext{A small notice.}';
  const grouped = '{\\let\\thefootnote\\relax\\footnotetext{A \\emph{small} notice.}}';
  test.each([
    { notice: plain, mark: '0', split: false, repeat: false },
    { notice: grouped, mark: '', split: false, repeat: false },
    { notice: grouped, mark: '', split: true, repeat: false },
    { notice: grouped, mark: '', split: false, repeat: true },
    { notice: '\\footnotetext[1234]{A small notice.}', mark: '1234', split: false, repeat: true },
    { notice: grouped, mark: '', split: false, repeat: true, omitEnding: true },
    { notice: grouped, mark: '', split: false, repeat: true, endingText: 'notice' },
    {
      notice: grouped,
      mark: '',
      split: false,
      repeat: true,
      endingText: 'notice',
      sourceMain: 'A {small} notice.',
    },
    {
      notice: grouped,
      mark: '',
      split: false,
      repeat: true,
      endingText: 'notice',
      sourceMain: 'A small\nnotice.',
    },
    {
      notice: '{\\let\\thefootnote\\relax\\footnotetext\t[0]\t{A \\emph{small} notice.}}',
      mark: '',
      split: false,
      repeat: false,
    },
  ])(
    'a same-line \\par with $notice (split=$split, repeated text=$repeat, missing end=$omitEnding, extracted end=$endingText, body source=$sourceMain)',
    ({ notice, mark, split, repeat, omitEnding, endingText = 'notice.', sourceMain }) => {
      const main = repeat ? 'A small notice.' : 'Main text';
      const body = sourceMain ?? main;
      const src = [
        '\\documentclass{article}',
        '\\begin{document}',
        `${body} ${notice}continues here.\\par`,
        '',
        'Another paragraph.',
        '\\end{document}',
      ].join('\n');
      const line = 2 + body.split('\n').length;
      const end = text(line, line, 662);
      const synctexText = synctex([
        V(
          72,
          700,
          300,
          600,
          text(line, line, 110),
          text(line, line, 122),
          filler(line + 2, 150),
          text(line, line, 650),
          split ? [] : end,
        ),
        ...(split ? [V(72, 700, 300, 600, filler(line + 2, 150), end)] : []),
      ]);
      const item = (str: string, x: number, y: number) => ({
        str,
        transform: [8, 0, 0, 8, x, 792 - y],
        width: str.length * 4,
        height: 8,
      });
      const input = {
        sync: parseSyncTeX(synctexText),
        synctex: synctexText,
        texts: { 'main.tex': src },
      };
      const ending = item(endingText, 77, 662);
      const pdfPages = [
        {
          view: [0, 0, 612, 792],
          items: [
            item(main, 77, 110),
            item('continues here.', 77, 122),
            item(mark, 77, 647),
            item('A small', 77 + Math.max(5, mark.length * 4 + 1), 650),
            ...(split || omitEnding ? [] : [ending]),
          ],
        },
        ...(split ? [{ view: [0, 0, 612, 792], items: [ending] }] : []),
      ];
      const out = blockRects({ ...input, pdfPages });
      if (repeat) {
        expect(out).toEqual(blockRects(input));
      } else {
        expect(out.map(box)).toEqual([
          { page: 1, x: 72, y: 642, w: 300, h: split ? 10 : 22 },
          ...(split ? [{ page: 2, x: 72, y: 654, w: 300, h: 10 }] : []),
        ]);
        expect(out.map(({ from, to }) => src.slice(from, to))).toEqual(
          split ? [notice, notice] : [notice],
        );
      }
    },
  );
});
