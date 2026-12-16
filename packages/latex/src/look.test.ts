import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import type { Look as LayoutLook } from '../../layout/src/types.ts';
import {
  headingKey,
  LOOK_VERSION,
  learnLook,
  type LookFont,
  type LookInput,
  type LookItem,
  type LookPage,
  type PaperLook,
  sourceHeadings,
  sourceTheorems,
} from './look.ts';
import { type Glue, parsePrelude, type Prelude } from './prelude.ts';
import { FIXTURES } from './testutil.ts';

// The feasibility probe's papers (DESIGN 7, probe/README.md), built in the sandbox as the worker
// builds them, with the prelude, and read with pdf.js as the worker reads them (lookPdf in
// apps/workers/src/pagesjobs.ts; pagesjobs.sandbox.test.ts holds that these files are what it
// reads from a fresh build). Each file holds every page's upright text items, the fonts, and the
// prelude's line from the build's log. `real-tikz-bitmap` is the TikZ paper built with its fonts
// as bitmaps (Type 3), the probe's failure kept on purpose.
const HERE = import.meta.dirname;
const CORPUS = join(FIXTURES, '../research/pdf-edit/corpus2');
const SOURCES: Record<string, string> = {
  'ieee-multifile': join(FIXTURES, 'ieee-multifile'),
  'ams-multifile': join(FIXTURES, 'ams-multifile'),
  'article-basic': join(FIXTURES, 'article-basic'),
  'lind-jepa': join(CORPUS, 'lind-jepa'),
  'copied-perturbed': join(CORPUS, 'copied-perturbed'),
  'real-tikz': join(FIXTURES, 'real-tikz'),
  'real-tikz-bitmap': join(FIXTURES, 'real-tikz'),
};

type Fixture = {
  pages: {
    width: number;
    height: number;
    rotate: number;
    items: [string, number, number, number, number, string][];
  }[];
  fonts: Record<string, LookFont>;
  prelude: string | null;
};

const texFiles = (dir: string): string[] =>
  readdirSync(dir)
    .sort()
    .flatMap((n) =>
      statSync(join(dir, n)).isDirectory()
        ? texFiles(join(dir, n))
        : n.endsWith('.tex')
          ? [join(dir, n)]
          : [],
    );

function input(name: string, withPrelude = true): LookInput {
  const f: Fixture = JSON.parse(
    gunzipSync(readFileSync(join(HERE, 'look.fixtures', `${name}.json.gz`))).toString('utf8'),
  );
  const pages: LookPage[] = f.pages.map((p) => ({
    ...p,
    items: p.items.map(([str, x, y, w, size, font]) => ({ str, x, y, w, size, font })),
  }));
  const headings = texFiles(SOURCES[name]).flatMap((p) => sourceHeadings(readFileSync(p, 'utf8')));
  const theorems = texFiles(SOURCES[name]).flatMap((p) => sourceTheorems(readFileSync(p, 'utf8')));
  const prelude = withPrelude && f.prelude ? parsePrelude(f.prelude) : undefined;
  if (withPrelude) expect(prelude, `${name}: the build's prelude line`).toBeDefined();
  return { name, pages, fonts: f.fonts, prelude, headings, theorems };
}

// TeX's own numbers for each paper, from the probe (probe/build/*/truth.txt: a separate pdfLaTeX
// run with its own \typeout, not the prelude), in TeX points.
const TRUTH: Record<string, string> = {
  'ieee-multifile':
    'textwidth=516.0pt, textheight=672.0pt, columnsep=12.0pt, oddsidemargin=-23.1225pt, topmargin=-55.70636pt, headheight=12.0pt, headsep=18.56761pt, topskip=12.0pt, baselineskip=12.0pt, parindent=10.0pt, twocolumn=1, pdfpagewidth=614.295pt, pdfpageheight=794.96999pt, hoffset=0.0pt, voffset=0.0pt',
  'ams-multifile':
    'textwidth=360.0pt, textheight=584.0pt, columnsep=10.0pt, oddsidemargin=54.8775pt, topmargin=22.215pt, headheight=8.0pt, headsep=14.0pt, topskip=10.0pt, baselineskip=12.0pt, parindent=12.0pt, twocolumn=0, pdfpagewidth=597.50787pt, pdfpageheight=845.04684pt, hoffset=0.0pt, voffset=0.0pt',
  'article-basic':
    'textwidth=360.0pt, textheight=541.40024pt, columnsep=10.0pt, oddsidemargin=54.0pt, topmargin=21.0pt, headheight=12.0pt, headsep=25.0pt, topskip=11.0pt, baselineskip=13.6pt, parindent=17.0pt, twocolumn=0, pdfpagewidth=597.50787pt, pdfpageheight=845.04684pt, hoffset=0.0pt, voffset=0.0pt',
  'lind-jepa':
    'textwidth=496.85625pt, textheight=641.39624pt, columnsep=22.58437pt, oddsidemargin=-13.55061pt, topmargin=0.0pt, headheight=0.0pt, headsep=0.0pt, topskip=10.0pt, baselineskip=12.0pt, parindent=12.0pt, twocolumn=1, pdfpagewidth=614.295pt, pdfpageheight=794.96999pt, hoffset=0.0pt, voffset=0.0pt',
  // acmart is one column at \begin{document} and two after \maketitle: the PDF has two.
  'copied-perturbed':
    'textwidth=506.295pt, textheight=626.0pt, columnsep=24.0pt, oddsidemargin=-18.26999pt, topmargin=-15.26999pt, headheight=13.0pt, headsep=14.0pt, topskip=10.0pt, baselineskip=11.0pt, parindent=10.0pt, twocolumn=0, pdfpagewidth=614.295pt, pdfpageheight=794.96999pt, hoffset=0.0pt, voffset=0.0pt',
  'real-tikz':
    'textwidth=345.0pt, textheight=550.0pt, columnsep=10.0pt, oddsidemargin=62.0pt, topmargin=16.0pt, headheight=12.0pt, headsep=25.0pt, topskip=10.0pt, baselineskip=12.0pt, parindent=15.0pt, twocolumn=0, pdfpagewidth=614.295pt, pdfpageheight=794.96999pt, hoffset=0.0pt, voffset=0.0pt',
};
const COLUMNS: Record<string, number> = {
  'ieee-multifile': 2,
  'ams-multifile': 1,
  'article-basic': 1,
  'lind-jepa': 2,
  'copied-perturbed': 2,
  'real-tikz': 1,
};

const BP = 72 / 72.27;
type Row = { what: string; tex: number; look: number | null; err: number | null };

/** The look's lengths against TeX's, as the probe's look.mjs compared them, in PDF points. */
function compare(paper: string, look: PaperLook) {
  const t = Object.fromEntries(
    TRUTH[paper].split(',').map((kv) => {
      const [k, v] = kv.trim().split('=');
      return [k, v.endsWith('pt') ? parseFloat(v) * BP : Number(v)];
    }),
  );
  const n = COLUMNS[paper];
  const row = (what: string, tex: number, got: number | null | undefined): Row => ({
    what,
    tex,
    look: got ?? null,
    err: got == null ? null : got - tex,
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
  return { horizontal, vertical };
}

const worst = (rows: Row[]) =>
  Math.max(...rows.map((r) => (r.err === null ? Infinity : Math.abs(r.err))));

const FIVE = ['ieee-multifile', 'ams-multifile', 'article-basic', 'lind-jepa', 'copied-perturbed'];

describe('the five probe papers', () => {
  const summary: Record<string, unknown>[] = [];
  test.each(FIVE)('%s: within 0.1 pt horizontally and 0.3 pt vertically, and trusted', (paper) => {
    const look = learnLook(input(paper));
    const { horizontal, vertical } = compare(paper, look);
    summary.push({
      paper,
      columns: look.columns.length,
      horizontal: worst(horizontal).toFixed(3),
      vertical: worst(vertical).toFixed(3),
      confidence: look.confidence,
    });
    expect(look.columns, paper).toHaveLength(COLUMNS[paper]);
    for (const r of horizontal)
      expect(Math.abs(r.err ?? Infinity), `${paper}: ${r.what}`).toBeLessThanOrEqual(0.1);
    for (const r of vertical)
      expect(Math.abs(r.err ?? Infinity), `${paper}: ${r.what}`).toBeLessThanOrEqual(0.3);
    expect({
      paper,
      confidence: look.confidence,
      reasons: look.reasons,
      usable: look.usable,
    }).toEqual({
      paper,
      confidence: 'high',
      reasons: [],
      usable: true,
    });
    // Where TeX's numbers and the PDF agree, both are named; TeX's exact value is kept.
    expect(look.from.columns).toBe('both');
    expect(look.from.leading).toBe('both');
    if (paper === FIVE.at(-1)) console.table(summary);
  });

  test.each(FIVE)(
    '%s, from the PDF alone: horizontal within 0.1 pt; vertical only if many pages show it',
    (paper) => {
      const look = learnLook(input(paper, false));
      const { horizontal, vertical } = compare(paper, look);
      expect(look.columns, paper).toHaveLength(COLUMNS[paper]);
      for (const r of horizontal)
        expect(Math.abs(r.err ?? Infinity), `${paper}: ${r.what}`).toBeLessThanOrEqual(0.1);
      expect(look.confidence).toBe('low');
      expect(look.reasons).toContain('no-prelude');
      expect(look.tex).toBeNull();
      if (look.pages >= 3) {
        // The 18- and 28-page papers show the text block's top and bottom on many pages.
        for (const r of vertical)
          expect(Math.abs(r.err ?? Infinity), `${paper}: ${r.what}`).toBeLessThanOrEqual(0.3);
        expect(look.from.vertical).toBe('pdf');
      } else {
        // A one- or two-page paper cannot: it says so rather than guess (the probe's guess on the
        // two-page article was 24 pt off).
        expect(look.margins.topToFirstBaseline).toBeNull();
        expect(look.textBlock.firstToLastBaseline).toBeNull();
        expect(look.reasons).toContain('vertical-unknown');
      }
    },
  );
});

describe('papers the look cannot fully trust', () => {
  test('bitmap fonts: low confidence, geometry from TeX, still usable with the prelude', () => {
    const look = learnLook(input('real-tikz-bitmap'));
    expect(look.body.type).toBe('Type3');
    expect(look.confidence).toBe('low');
    expect(look.reasons).toContain('bitmap-fonts');
    expect(look.usable).toBe(true);
    expect(look.from.columns).toBe('prelude');
    const { horizontal, vertical } = compare('real-tikz', look);
    expect(worst(horizontal)).toBeLessThanOrEqual(0.1);
    expect(worst(vertical)).toBeLessThanOrEqual(0.3);
  });

  test('bitmap fonts without the prelude: low confidence and no usable columns', () => {
    const look = learnLook(input('real-tikz-bitmap', false));
    expect(look.confidence).toBe('low');
    expect(look.reasons).toEqual(
      expect.arrayContaining(['bitmap-fonts', 'no-prelude', 'vertical-unknown']),
    );
    expect(look.usable).toBe(false);
  });

  test("nine short lines of prose: the columns are TeX's word, not confirmed, and it says so", () => {
    const look = learnLook(input('real-tikz'));
    expect(look.body.type).toBe('Type1');
    expect(look.reasons).toEqual(['few-lines']);
    expect(look.confidence).toBe('low');
    expect(look.usable).toBe(true);
    const { horizontal, vertical } = compare('real-tikz', look);
    expect(worst(horizontal)).toBeLessThanOrEqual(0.1);
    expect(worst(vertical)).toBeLessThanOrEqual(0.3);
  });
});

describe('a long one-column paper', () => {
  /** Five pages of justified lines, with a short last line that falls in the same place on each. */
  function longPaper(): LookInput {
    const base = input('article-basic');
    const font = Object.keys(base.fonts).find((f) => base.fonts[f].name.includes('CMR10'))!;
    const pages: LookPage[] = Array.from({ length: 5 }, () => ({
      width: 595.28,
      height: 841.89,
      rotate: 0,
      items: Array.from({ length: 40 }, (_, k) => {
        const short = k % 7 === 6;
        // A paragraph starts after each short line, indented as TeX says (17 pt).
        const indent = k % 7 === 0 ? 17 * BP : 0;
        return {
          str: 'a justified line of body text that is long enough to count',
          x: 125.8 + indent,
          y: 700 - 13.6 * k,
          w: short ? 136.25 : 358.66 - indent,
          size: 10.91,
          font,
        };
      }),
    }));
    return { ...base, pages };
  }

  test("a short last line that recurs is not a column: the text block is TeX's, and it is trusted", () => {
    const look = learnLook(longPaper());
    expect(look.columns).toHaveLength(1);
    expect(look.columns[0].left).toBeCloseTo(125.8, 1);
    expect(look.columns[0].width).toBeCloseTo(358.66, 1);
    expect(look.columnChanges).toEqual([]);
    expect(look.reasons).toEqual([]);
    expect(look.confidence).toBe('high');
  });
});

describe('heading styles, found by matching the source to the print', () => {
  test('IEEEtran: sections in small capitals, centred, Roman numbers; subsections italic, "A."', () => {
    const h = learnLook(input('ieee-multifile')).headings;
    expect(h.section).toMatchObject({ found: 4, smallCaps: true, caps: true, align: 'centre' });
    expect(h.section!.numberSample).toEqual(expect.arrayContaining(['I.', 'II.']));
    expect(h.subsection).toMatchObject({
      font: 'NimbusRomNo9L-ReguItal',
      size: 9.96,
      align: 'left',
    });
    expect(h.subsection!.numberSample).toEqual(['A.', 'B.']);
  });

  test('article 11pt: CMBX12 at 14.35 and 11.96, left', () => {
    const h = learnLook(input('article-basic')).headings;
    expect(h.section).toMatchObject({ font: 'CMBX12', size: 14.35, align: 'left', runIn: false });
    expect(h.subsection).toMatchObject({ font: 'CMBX12', size: 11.96 });
  });

  test('CVPR style: bold sections numbered "1.", run-in paragraphs found', () => {
    const h = learnLook(input('lind-jepa')).headings;
    expect(h.section).toMatchObject({ found: 9, font: 'NimbusRomNo9L-Medi', size: 11.96 });
    expect(h.section!.numberSample[0]).toBe('1.');
    expect(h.paragraph!.found).toBe(22);
  });

  test('acmart: paragraphs run in', () => {
    const h = learnLook(input('copied-perturbed')).headings;
    expect(h.paragraph).toMatchObject({ runIn: true });
  });

  test("each heading's own gaps: CVPR's abstract ends with \\vspace*{12pt}, above its Introduction", () => {
    const s = learnLook(input('lind-jepa')).headings.section!;
    const own = (title: string) => s.each!.find((h) => h.key === headingKey(title))!;
    // cvpr.sty: \endabstract is \vspace*{12pt}, and a section's skip above is 10pt plus or minus
    // 2pt, so the Introduction stands 12pt (11.96 PDF points) further down than the others.
    expect(own('Introduction').above! - s.above!).toBeGreaterThan(11.96 - 2);
    expect(own('Introduction').above! - s.above!).toBeLessThan(11.96 + 2);
    expect(Math.abs(own('Related Work').above! - s.above!)).toBeLessThan(2);
    // Below each: the class's 7pt and a line, give or take the column's stretch.
    expect(own('Introduction').below! - s.below!).toBeLessThan(1);
    // One for each section found, in the source's order.
    expect(s.each).toHaveLength(s.found);
    expect(s.each![0].key).toBe('introduction');
  });

  test("a line that only starts with a heading's title gives it no gaps of its own", () => {
    // "Experiments" is first found as the list item "• Experiments on four image-goal control",
    // in the body's font, not the sections'.
    const s = learnLook(input('lind-jepa')).headings.section!;
    expect(s.each!.find((h) => h.key === 'experiments')).toEqual({
      key: 'experiments',
      above: null,
      below: null,
    });
  });

  test("a heading's own gaps are to lines of its column: not a caption across both", () => {
    // acmart: the appendix's "Experimental Setup" is printed under Figure 7's caption, which runs
    // across both columns; the line below it is its column's.
    const s = learnLook(input('copied-perturbed')).headings.subsection!;
    const own = s.each!.find((h) => h.key === 'experimentalsetup')!;
    expect(own.above).toBeNull();
    expect(own.below).toBeCloseTo(13.7, 1);
  });

  test("a heading's own gaps are to lines inside the text block: not a running head", () => {
    // article-basic's "Results" starts page 2. A running head over the text block there, in the
    // body's font, is not the line above it.
    const i = input('article-basic');
    const body = i.pages[1].items.find((it) => it.y < 690 && it.str.length > 3)!;
    i.pages[1].items.push({ ...body, str: 'A running head', y: 740 });
    const s = learnLook(i).headings.section!;
    expect(s.each!.find((h) => h.key === 'results')!.above).toBeNull();
  });

  test('the source headings: command and title as displayed, formulas left out', () => {
    expect(
      sourceHeadings(
        '\\documentclass{article}\n\\begin{document}\n\\section{Intro to \\emph{things} $x$}\nText.\n\n\\paragraph{Run in.} More.\n\\subsection*{B~c}\n\\end{document}\n',
      ),
    ).toEqual([
      { cmd: 'section', title: 'Intro to things' },
      { cmd: 'paragraph', title: 'Run in.' },
      // A tie is displayed as a no-break space.
      { cmd: 'subsection', title: 'B\u00a0c' },
    ]);
  });
});

describe('theorem styles, found by matching the source to the print (P32)', () => {
  test('amsart: bold numbered heads, italic theorem bodies, upright definitions, italic "Proof."', () => {
    const t = learnLook(input('ams-multifile')).theorems;
    expect(t.lemma).toMatchObject({ word: 'Lemma', numbered: true, punct: '.', body: 'CMTI10' });
    expect(t.theorem).toMatchObject({ word: 'Theorem', numbered: true, note: 'CMR10' });
    expect(t.theorem.body).toBe('CMTI10');
    expect(t.definition).toMatchObject({ word: 'Definition', numbered: true, body: 'CMR10' });
    expect(t.proof).toMatchObject({ word: 'Proof', numbered: false, punct: '.', body: 'CMR10' });
    for (const env of ['lemma', 'theorem', 'definition']) expect(t[env].head).toBe('CMBX10');
    expect(t.proof.head).toBe('CMTI10');
    // The first proof starts "Let $(i_1, …$": one word before a formula is too little to find it by.
    expect(t.proof.found).toBe(1);
  });

  test('the source theorems: name, title, optional name, first words; formulas end the words', () => {
    expect(
      sourceTheorems(
        [
          '\\documentclass{article}',
          '\\newtheorem{lemma}{Lemma}',
          '\\newtheorem{obs}{Observation}',
          '\\begin{document}',
          '\\begin{lemma}[Zorn]\\label{l}',
          'Every chain has $x$ a bound.',
          '\\end{lemma}',
          '',
          '\\begin{obs}',
          'Seen \\emph{twice}.',
          '\\end{obs}',
          '',
          '\\begin{proof}',
          '$x$ is enough.',
          '\\end{proof}',
          '\\end{document}',
          '',
        ].join('\n'),
      ),
    ).toEqual([
      { env: 'lemma', title: 'Lemma', note: 'Zorn', words: 'Every chain has' },
      { env: 'obs', title: 'Observation', note: '', words: 'Seen twice.' },
      { env: 'proof', title: '', note: '', words: '' },
    ]);
  });
});

// ---------------------------------------------------------------- pages made by hand

const FONTS: Record<string, LookFont> = {
  f: { name: 'Body', type: 'Type1', bold: false, italic: false, ascent: 0.7, descent: -0.2 },
};
const TEXT = 'a line of body text long enough to count as prose in a column';

/** A page of body lines: every column filled from `top` down, one item a line, some indented. */
function page(cols: [number, number][], top = 700, lines = 40, leading = 12): LookPage {
  const items: LookItem[] = [];
  for (const [left, right] of cols)
    for (let i = 0; i < lines; i++) {
      const indent = i % 6 === 0 ? 10 : 0;
      items.push({
        str: TEXT,
        x: left + indent,
        y: top - i * leading,
        w: right - left - indent,
        size: 10,
        font: 'f',
      });
    }
  return { width: 612, height: 792, rotate: 0, items };
}
const glue = (width: number): Glue => ({
  width,
  stretch: 0,
  stretchUnit: 'pt',
  shrink: 0,
  shrinkUnit: 'pt',
});
/** TeX's numbers for a text block whose left edge is `left` PDF points, `width` wide. */
function prelude(left: number, width: number, extra: Prelude = {}): Prelude {
  return {
    hoffset: 0,
    voffset: 0,
    oddsidemargin: (left - 72) / BP,
    textwidth: width / BP,
    columnsep: 20 / BP,
    twocolumn: false,
    topmargin: 0,
    headheight: 0,
    headsep: 0,
    topskip: glue(20 / BP),
    textheight: (20 + 39 * 12) / BP,
    baselineskip: glue(12 / BP),
    parindent: 10 / BP,
    ...extra,
  };
}

const ABSTRACT_TITLE = { str: 'Abstract', x: 162, y: 746, w: 44, size: 12, font: 'h' };
const ABSTRACT_PROSE = Array.from({ length: 3 }, (_, i) => ({
  str: TEXT,
  x: 97,
  y: 728 - i * 12,
  w: 174,
  size: 10,
  font: 'f',
}));

/** The same abstract with formulas: pieces of math off its baselines, and one splitting a line. */
const MATH_ABSTRACT = [
  ABSTRACT_TITLE,
  { str: 'd', x: 150, y: 731, w: 4, size: 7, font: 'm' },
  ABSTRACT_PROSE[0],
  { str: 'L x y and x', x: 97, y: 716, w: 80, size: 10, font: 'm' },
  { str: 't+1', x: 177, y: 714, w: 12, size: 7, font: 'm' },
  { str: 'and the rest of it', x: 197, y: 716, w: 74, size: 10, font: 'f' },
  { str: '√', x: 150, y: 710, w: 6, size: 10, font: 'm' },
  ABSTRACT_PROSE[2],
];

function abstractInput(items = [ABSTRACT_TITLE, ...ABSTRACT_PROSE]): LookInput {
  const p = page(
    [
      [72, 296],
      [316, 540],
    ],
    680,
  );
  return {
    pages: [{ ...p, items: [...p.items, ...items] }],
    fonts: FONTS,
    prelude: prelude(72, 468, { twocolumn: true }),
  };
}

describe('headings in small capitals, and the space after their number', () => {
  const at = (
    str: string,
    x: number,
    y: number,
    w: number,
    size: number,
    font = 'f',
  ): LookItem => ({
    str,
    x,
    y,
    w,
    size,
    font,
  });
  /** A column of body text with the heading's items among its lines. */
  const withHeading = (items: LookItem[], title: string, fonts = FONTS): PaperLook =>
    learnLook({
      pages: [
        {
          ...page([[72, 540]]),
          items: [...page([[72, 540]]).items, ...items],
        },
      ],
      fonts,
      prelude: prelude(72, 468),
      headings: [{ cmd: 'subsubsection', title }],
    });

  test("capitals at two sizes: the heading is small capitals, set at the capitals' size", () => {
    // 2.3.1. SELF-CITATIONS in Times: S and C at 10 pt, the rest at 8 pt, the 8 pt runs the
    // longest, and no two capitals stand together in an item of the nominal size.
    const look = withHeading(
      [
        at('2.3.1.', 72, 574, 26, 10),
        at('S', 101, 574, 6.5, 10),
        at('ELF-', 107.5, 574, 20, 8),
        at('C', 127.5, 574, 6.5, 10),
        at('ITATIONS', 134, 574, 40, 8),
      ],
      'Self-Citations',
    );
    expect(look.headings.subsubsection).toMatchObject({
      found: 1,
      smallCaps: true,
      size: 10,
      numberGap: 3,
    });
  });

  test('capitals in one size, or a mixed-case title: not small capitals', () => {
    const caps = withHeading(
      [at('2.3.1.', 72, 574, 26, 10), at('SELF-CITATIONS', 101, 574, 80, 10)],
      'Self-Citations',
    );
    expect(caps.headings.subsubsection).toMatchObject({ smallCaps: false, caps: true, size: 10 });
    const mixed = withHeading(
      [at('2.3.1.', 72, 574, 26, 10), at('Self-Citations', 101, 574, 70, 10)],
      'Self-Citations',
    );
    expect(mixed.headings.subsubsection).toMatchObject({ smallCaps: false, size: 10 });
  });

  test('a small-capital font says so, though its letters are all of one size', () => {
    const fonts = {
      ...FONTS,
      c: { ...FONTS.f, name: 'CMCSC10' },
    };
    const look = withHeading(
      [at('2.3.1.', 72, 574, 26, 10), at('Self-Citations', 101, 574, 80, 10, 'c')],
      'Self-Citations',
      fonts,
    );
    expect(look.headings.subsubsection).toMatchObject({ smallCaps: true, size: 10 });
  });

  test('the gap after the number is read from separate items, a joined single-space item, or null when unnumbered', () => {
    const apart = withHeading(
      [at('2.3', 72, 574, 14, 10), at('Method', 91, 574, 30, 10)],
      'Method',
    );
    expect(apart.headings.subsubsection?.numberGap).toBe(5);
    const joined = withHeading([at('2.3 Method', 72, 574, 49, 10)], 'Method');
    expect(joined.headings.subsubsection?.numberGap).toBe(2.5);
    const unnumbered = withHeading([at('Method', 72, 574, 30, 10)], 'Method');
    expect(unnumbered.headings.subsubsection?.numberGap).toBeNull();
  });
});

describe('the traps', () => {
  test('a centered two-column abstract keeps separate PDF title and body typography', () => {
    const title = ABSTRACT_TITLE;
    const prose = ABSTRACT_PROSE;
    const look = (items: LookItem[]) => learnLook(abstractInput(items));

    expect(look([title, ...prose]).abstract).toEqual({
      size: 10,
      leading: 12,
      inset: 25,
      title: { size: 12, pitch: 18 },
    });
    expect(look([title, ...prose.map((it) => ({ ...it, size: 9 }))]).abstract).toBeNull();
    expect(look([{ ...title, x: 72 }, ...prose]).abstract).toBeNull();
    const [first, ...rest] = prose;
    expect(
      look([title, { ...first, x: first.x + 10, w: first.w - 10 }, ...rest]).abstract,
    ).toBeNull();
  });

  test('an abstract with formulas in its first lines is still measured', () => {
    // ICML's abstract (a quote: 2em in from each side, no first-line indent, justified) opening
    // with inline math: a superscript above its first line, a subscript that splits its second
    // line in two where it leaves a gap, a radical on a baseline of its own. Before, those were
    // the abstract's first three "lines", the abstract was not measured, and Pages drew it in
    // article's style: \small, 1.5em in, a first-line indent, its lines broken by the browser.
    expect(learnLook(abstractInput(MATH_ABSTRACT)).abstract).toEqual({
      size: 10,
      leading: 12,
      inset: 25,
      title: { size: 12, pitch: 18 },
    });
  });

  test('a class that changes columns mid-paper is named, page by page', () => {
    const two: [number, number][] = [
      [72, 296],
      [316, 540],
    ];
    const pages = [page(two), page(two), page(two), page([[72, 540]]), page(two)];
    const look = learnLook({ pages, fonts: FONTS, prelude: prelude(72, 468, { twocolumn: true }) });
    expect(look.columns).toHaveLength(2);
    expect(look.columnChanges).toEqual([4]);
    expect(look.reasons).toEqual(['columns-change']);
    expect(look.confidence).toBe('low');
  });

  test('two columns, then an appendix across the whole text (\\onecolumn) longer than them: two columns', () => {
    // ICML's papers end in `\newpage \appendix \onecolumn`. Here the appendix (pages 3 to 5) has
    // more lines than the two columns: the whole text's edges were the strongest peaks, and the
    // look had one column, as wide as the text, for the whole paper.
    const two: [number, number][] = [
      [72, 296],
      [316, 540],
    ];
    const pages = [
      page(two),
      page([[72, 296]], 700, 24),
      ...[1, 2, 3].map(() => page([[72, 540]])),
    ];
    const look = learnLook({ pages, fonts: FONTS, prelude: prelude(72, 468) });
    expect(look.columns.map(({ left, right }) => [left, right])).toEqual(two);
    expect(look.columnChanges).toEqual([3, 4, 5]);
    expect(look.reasons).toEqual(['columns-change']);
  });

  // A one-column paper whose paragraphs (6 lines) end in a last line of varying length.
  const onePage = (seed: number): LookPage => {
    const p = page([[72, 540]]);
    p.items.forEach((it, i) => {
      if (i % 6 === 5) it.w = 60 + ((seed * 37 + i * 53) % 300);
    });
    return p;
  };
  const halves: [number, number][] = [
    [72, 296],
    [316, 540],
  ];
  const oneColumn = (look: PaperLook) => {
    expect(look.columns.map(({ left, right }) => [left, right])).toEqual([[72, 540]]);
    expect(look.columnChanges).toEqual([]);
    expect(look.confidence).toBe('high');
  };

  test('a one-column paper with a part in two columns mid-paper (multicols, a table of two columns of text): one column', () => {
    const pages = [1, 2, 3, 4, 5, 6, 7, 8].map(onePage);
    const part = page(halves, 300, 10);
    pages[3] = {
      ...pages[3],
      items: [...pages[3].items.filter((it) => it.y > 320), ...part.items],
    };
    oneColumn(learnLook({ pages, fonts: FONTS, prelude: prelude(72, 468) }));
  });

  test('a one-column paper whose last page is in two columns (references after \\twocolumn): one column', () => {
    const pages = [...[1, 2, 3, 4, 5, 6, 7, 8].map(onePage), page(halves)];
    oneColumn(learnLook({ pages, fonts: FONTS, prelude: prelude(72, 468) }));
  });

  test('where the PDF and TeX disagree, the PDF as shipped wins, and the look says so', () => {
    // TeX says the text starts at 110; every page has it at 100 (a \newgeometry, say).
    const pages = [page([[100, 500]]), page([[100, 500]])];
    const look = learnLook({ pages, fonts: FONTS, prelude: prelude(110, 400) });
    expect(look.margins.left).toBe(100);
    expect(look.from.columns).toBe('pdf');
    expect(look.reasons).toContain('prelude-disagrees');
    expect(look.confidence).toBe('low');
  });

  test('a two-sided paper: columns measured on odd pages, the even side as a shift', () => {
    const pages = [1, 2, 3, 4].map((n) => page(n % 2 ? [[100, 500]] : [[130, 530]]));
    const look = learnLook({
      pages,
      fonts: FONTS,
      prelude: prelude(100, 400, { twoside: true, evensidemargin: (130 - 72) / BP }),
    });
    expect(look.columns).toEqual([{ left: 100, right: 500, width: 400, lines: 80 }]);
    expect(look.evenShift).toBe(30);
    expect(look.confidence).toBe('high');
  });

  describe('the paragraph indent, read where paragraphs start', () => {
    /**
     * A page of a one-column class: paragraphs of five lines whose first is indented `indent`
     * and whose last ends short, `parskip` apart; itemize lists (a bullet in a symbol font,
     * items at \leftmargini 20 pt); and a display after which the paragraph goes on flush.
     */
    function flow(indent: number, parskip: number): LookPage {
      const items: LookItem[] = [];
      let y = 730;
      const line = (x: number, right: number, str = TEXT, font = 'f') =>
        items.push({ str, x, y, w: right - x, size: 10, font });
      const para = () => {
        for (let i = 0; i < 5; i++, y -= 12) line(72 + (i ? 0 : indent), i < 4 ? 540 : 300);
        y -= parskip;
      };
      const list = () => {
        for (let k = 0; k < 3; k++) {
          line(85, 90, '•', 's');
          line(92, 540);
          y -= 12;
          line(92, 400);
          y -= 12 + parskip;
        }
      };
      const display = () => {
        y -= 10;
        line(250, 360, 'x + y = z', 'm');
        y -= 22;
      };
      for (const block of [para, list, para, para, list, para, display, para]) block();
      // The paragraph after the display goes on: its first line is flush.
      Object.assign(items.at(-5)!, { x: 72, w: 468 });
      return { width: 612, height: 792, rotate: 0, items };
    }

    test('a class with no indent and a parskip (ICML): 0, and TeX agrees', () => {
      // icml2027.sty: \parindent 0pt, \parskip 6pt. The list's items, at 20 pt, outnumber the
      // paragraphs; voted among the indented lines, they made the indent 20 pt and the look
      // "new to PaperWeave".
      const look = learnLook({
        pages: [flow(0, 6), flow(0, 6)],
        fonts: FONTS,
        prelude: prelude(72, 468, { parindent: 0, parskip: glue(6 / BP) }),
      });
      // Three paragraphs a page start after a short line; the page's first line and the one
      // after the display could go on a paragraph, so they do not count.
      expect(look.parIndent).toEqual({ value: 0, agree: 1, n: 6 });
      expect(look.from.parIndent).toBe('both');
      expect(look.reasons).not.toContain('prelude-disagrees');
      expect(look.confidence).toBe('high');
    });

    test('an indented class (article): its indent, from the PDF alone too', () => {
      const pages = [flow(15, 0), flow(15, 0)];
      const look = learnLook({
        pages,
        fonts: FONTS,
        prelude: prelude(72, 468, { parindent: 15 / BP }),
      });
      expect(look.parIndent.value).toBe(15);
      expect(look.from.parIndent).toBe('both');
      expect(look.reasons).not.toContain('prelude-disagrees');
      expect(look.confidence).toBe('high');
      expect(learnLook({ pages, fonts: FONTS }).parIndent).toEqual({ value: 15, agree: 1, n: 8 });
    });
  });

  test('the same input gives the same look, byte for byte', () => {
    const a = learnLook(input('ieee-multifile'));
    const b = learnLook(input('ieee-multifile'));
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.ms).toBe(0);
  });

  test('a look is a Look of the layout package', () => {
    const look: LayoutLook = learnLook(input('ams-multifile'));
    expect(look.page.name).toBe('A4');
  });
});

test("the font a caption's head is printed in, from the lines that start with one", () => {
  // ACM's "Figure 1." in bold Libertine; plain Times in the JEPA paper; none without captions.
  expect(learnLook(input('copied-perturbed')).captionHead).toEqual({
    font: 'LinLibertineTB',
    agree: 1,
    n: 34,
  });
  expect(learnLook(input('lind-jepa')).captionHead?.font).toBe('NimbusRomNo9L-Regu');
  expect(learnLook(input('ams-multifile')).captionHead).toBeNull();
});

describe("the look's version", () => {
  // The worker keeps a paper's look for every later build whose key matches, and the key holds
  // LOOK_VERSION but not the body (apps/workers/src/pagesjobs.ts lookKey): a look stored by older
  // code is kept through every body edit, until the preamble or a style file changes, unless the
  // version is new. So what learnLook makes from the fixtures is pinned here by version.
  //
  // When this fails:
  // - learnLook makes something else from the same input, or the build's prelude line prints
  //   something else (the fixtures were written again with LOOK_FIXTURES=write): add the new
  //   digest under LOOK_VERSION + 1 and bump LOOK_VERSION. Never change an old version's digest.
  // - Only a fixture's source changed, so a stored look of that paper would not be reused anyway:
  //   pin the new digest under the same version.
  const MADE: Record<number, string> = {
    // #563: two columns under a long one-column appendix (ICML).
    2: '853e37dfabcc96cd6a3e0389a3b2798088affff4be4d56777b6369f5d652d676',
    // PAPER-SPACING: each heading's own gaps (`each`), and the list lengths (\topsep, \itemsep,
    // \parsep, \leftmargini) the prelude now prints.
    3: 'f517ff0734561bdbfd5f15287e5d3ddac097eb59cca3b557ac4c58072b9a92de',
    // Typography for a body-sized, flush abstract proved by the PDF.
    4: 'd74c1ccbdf570f88942c6fadf0586e5bc6e3a833e860988b8798f95c95031386',
    // The centered abstract's heading has its own size and baseline pitch.
    5: '5c43d45a07f60f623b0ee4634d35ea5d3297c28261c105f3ead17311c7e77762',
    // Headings in small capitals take the nominal size and a printed number gap is measured.
    6: 'f5c1659b61e7f779053aff5e18ac240c3e158c64cca2a2ea00df1cdaa9ec2469',
    // The font a caption's head is printed in (`captionHead`): ICML's italic "Figure 1.".
    7: 'c1f7d508b637575b3383dc02241912b8731bfd5589347a0dbed0a2d8b69e0873',
    // The paragraph indent, read where paragraphs start (a class with no indent votes 0).
    8: '4d9ec800c468a9c7f7275ddb165d0e3b16aed51567b8b541d1cb7d34cada9f7f',
    // An abstract with formulas in its first lines is measured: one row a baseline of body text.
    9: '5805d074e13201fce33167538ccf831c12577adfda3b7ba33daf53e5a2502baa',
  };

  test('what learnLook makes from the fixtures is the digest its version names', () => {
    const made = createHash('sha256');
    // The version itself is left out: the digest is of what the code makes.
    for (const name of Object.keys(SOURCES).sort())
      made.update(`${name}\0${JSON.stringify({ ...learnLook(input(name)), v: undefined })}\n`);
    // The captured papers have no centered two-column abstract, so also pin a measured one.
    made.update(
      `centered abstract\0${JSON.stringify({ ...learnLook(abstractInput()), v: undefined })}\n`,
    );
    made.update(
      `math abstract\0${JSON.stringify({ ...learnLook(abstractInput(MATH_ABSTRACT)), v: undefined })}\n`,
    );
    expect(made.digest('hex'), `LOOK_VERSION ${LOOK_VERSION}`).toBe(MADE[LOOK_VERSION]);
  });

  test('each version names a digest of its own, and the newest is the version', () => {
    expect(new Set(Object.values(MADE)).size).toBe(Object.keys(MADE).length);
    expect(Math.max(...Object.keys(MADE).map(Number))).toBe(LOOK_VERSION);
  });
});
