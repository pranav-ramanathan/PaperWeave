// The checked-in looks (DESIGN 4.4): article (10pt, 11pt and 12pt), IEEEtran, acmart and amsart, as scripts/pages/
// make-looks.ts writes them from a sample paper of each class built in the TeX image. These tests
// hold, for each file, that the look is trusted, has the class's page and columns, and agrees
// with TeX's own registers within the tolerances of look.test.ts (0.1 pt horizontally, 0.3 pt
// vertically). The registers are TeX's, read by a separate pdfLaTeX run that typed them out with
// \typeout after \begin{document} (the sample papers with that one line added).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { LOOK_VERSION } from '../../../latex/src/look.ts';

const BP = 72 / 72.27;

type Look = {
  v: number;
  pdf: string;
  pages: number;
  page: { width: number; height: number; name: string; rotate: number };
  columns: { left: number; right: number; width: number; lines: number }[];
  columnSep: number;
  margins: { left: number; topToFirstBaseline: number | null };
  textBlock: { width: number; firstToLastBaseline: number | null };
  leading: { value: number | null };
  parIndent: { value: number | null };
  confidence: 'high' | 'low';
  reasons: string[];
  usable: boolean;
  from: Record<'columns' | 'margins' | 'leading' | 'parIndent' | 'vertical', string>;
};

const read = (name: string): Look =>
  JSON.parse(readFileSync(join(import.meta.dirname, `${name}.json`), 'utf8'));

/** TeX's registers of each sample, in TeX points, as the \typeout of the separate run printed them. */
const TEX: Record<string, Record<string, number>> = {
  article: {
    textwidth: 345,
    textheight: 550,
    columnsep: 10,
    oddsidemargin: 62,
    topmargin: 16,
    headheight: 12,
    headsep: 25,
    topskip: 10,
    baselineskip: 12,
    parindent: 15,
    twocolumn: 0,
    pdfpagewidth: 597.50787,
    pdfpageheight: 845.04684,
    hoffset: 0,
    voffset: 0,
  },
  // The same sample at 11pt (the app's article template) and 12pt, typed out the same way.
  'article-11pt': {
    textwidth: 360,
    textheight: 541.40024,
    columnsep: 10,
    oddsidemargin: 54,
    topmargin: 21,
    headheight: 12,
    headsep: 25,
    topskip: 11,
    baselineskip: 13.6,
    parindent: 17,
    twocolumn: 0,
    pdfpagewidth: 597.50787,
    pdfpageheight: 845.04684,
    hoffset: 0,
    voffset: 0,
  },
  'article-12pt': {
    textwidth: 390,
    textheight: 548.5,
    columnsep: 10,
    oddsidemargin: 39,
    topmargin: 17,
    headheight: 12,
    headsep: 25,
    topskip: 12,
    baselineskip: 14.5,
    parindent: 17.62482,
    twocolumn: 0,
    pdfpagewidth: 597.50787,
    pdfpageheight: 845.04684,
    hoffset: 0,
    voffset: 0,
  },
  ieeetran: {
    textwidth: 516,
    textheight: 672,
    columnsep: 12,
    oddsidemargin: -23.1225,
    topmargin: -55.70636,
    headheight: 12,
    headsep: 18.56761,
    topskip: 12,
    baselineskip: 12,
    parindent: 10,
    twocolumn: 1,
    pdfpagewidth: 614.295,
    pdfpageheight: 794.96999,
    hoffset: 0,
    voffset: 0,
  },
  acmart: {
    textwidth: 506.295,
    textheight: 626,
    columnsep: 24,
    oddsidemargin: -18.26999,
    topmargin: -15.26999,
    headheight: 13,
    headsep: 14,
    topskip: 10,
    baselineskip: 11,
    parindent: 10,
    // One column at \begin{document}, two after \maketitle: the PDF has two.
    twocolumn: 1,
    pdfpagewidth: 614.295,
    pdfpageheight: 794.96999,
    hoffset: 0,
    voffset: 0,
  },
  amsart: {
    textwidth: 360,
    textheight: 584,
    columnsep: 10,
    oddsidemargin: 54.8775,
    topmargin: 22.215,
    headheight: 8,
    headsep: 14,
    topskip: 10,
    baselineskip: 12,
    parindent: 12,
    twocolumn: 0,
    pdfpagewidth: 597.50787,
    pdfpageheight: 845.04684,
    hoffset: 0,
    voffset: 0,
  },
};

/** The look's lengths against TeX's, as look.test.ts compares them, in PDF points. */
function compare(name: string, look: Look) {
  const t = Object.fromEntries(
    Object.entries(TEX[name]).map(([k, v]) => [k, k.match(/^(twocolumn)$/) ? v : v * BP]),
  );
  const n = t.twocolumn ? 2 : 1;
  const row = (what: string, tex: number, got: number | null | undefined) => ({
    what,
    err: got == null ? Infinity : got - tex,
  });
  const horizontal = [
    row('page width', t.pdfpagewidth, look.page.width),
    row('left margin', 72 + t.hoffset + t.oddsidemargin, look.margins.left),
    row('text width', t.textwidth, look.textBlock.width),
    row(
      'column width',
      n > 1 ? (t.textwidth - t.columnsep) / 2 : t.textwidth,
      look.columns[0]?.width,
    ),
    row('column gap', n > 1 ? t.columnsep : 0, look.columnSep),
    row('paragraph indent', t.parindent, look.parIndent.value),
  ];
  const vertical = [
    row('page height', t.pdfpageheight, look.page.height),
    row('line spacing', t.baselineskip, look.leading.value),
    row(
      'top of page to first baseline',
      72 + t.voffset + t.topmargin + t.headheight + t.headsep + t.topskip,
      look.margins.topToFirstBaseline,
    ),
    row('first to last baseline', t.textheight - t.topskip, look.textBlock.firstToLastBaseline),
  ];
  return { n, horizontal, vertical };
}

const CLASSES: { name: string; page: string; columns: number }[] = [
  { name: 'article', page: 'A4', columns: 1 },
  { name: 'article-11pt', page: 'A4', columns: 1 },
  { name: 'article-12pt', page: 'A4', columns: 1 },
  { name: 'ieeetran', page: 'Letter', columns: 2 },
  { name: 'acmart', page: 'Letter', columns: 2 },
  { name: 'amsart', page: 'A4', columns: 1 },
];

describe.each(CLASSES)('the checked-in look of $name', ({ name, page, columns }) => {
  const look = read(name);

  test('is a look of this version, trusted, usable, from TeX and the PDF agreeing', () => {
    expect(look.v).toBe(LOOK_VERSION);
    expect(look.confidence).toBe('high');
    expect(look.reasons).toEqual([]);
    expect(look.usable).toBe(true);
    expect(look.from.columns).toBe('both');
    expect(look.from.leading).toBe('both');
    expect(look.from.margins).toBe('both');
  });

  test('has the class page and columns', () => {
    expect(look.page.name).toBe(page);
    expect(look.columns).toHaveLength(columns);
  });

  test("agrees with TeX's registers: 0.1 pt horizontally, 0.3 pt vertically", () => {
    const { horizontal, vertical } = compare(name, look);
    for (const r of horizontal)
      expect(Math.abs(r.err), `${name}: ${r.what}`).toBeLessThanOrEqual(0.1);
    for (const r of vertical)
      expect(Math.abs(r.err), `${name}: ${r.what}`).toBeLessThanOrEqual(0.3);
  });
});
