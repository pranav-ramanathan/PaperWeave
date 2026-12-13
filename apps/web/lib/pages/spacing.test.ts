// The glue the page sets between the blocks it stacks (spacing.ts), from what a paper's build
// prints: TeX's numbers in its log (packages/latex prelude.ts), the look that carries them
// (look.ts `tex`, with the headings it measures on the PDF), the served look's report (styles.ts
// `reportOf`) and the frame (sheets.ts). Lengths: TeX points in, CSS pixels out.
import { model, projector, schema } from '@paperweave/bridge';
import { parse } from '@paperweave/latex';
import { expect, test } from 'vitest';
import { Doc } from 'yjs';
import { headingKey, learnLook } from '../../../../packages/latex/src/look.ts';
import { parsePrelude } from '../../../../packages/latex/src/prelude.ts';
import { numbers, setNumbers } from '../numbers';
import { type FeatureEnv, mountFeatures } from './feature';
import { headings } from './features/headings';
import { readPara } from './lines';
import { ARTICLE, type Frame, frameFromLook, q } from './sheets';
import { spaceBetween, type Stacked } from './spacing';
import { reportOf, type ServedLook } from './styles';
import { headingColumnStart, placeOf } from './view';

const BP = 72 / 72.27;
const PX = 96 / 72;
/** A TeX length in the galley's pixels, kept exact as the frame keeps it. */
const px = (pt: number) => q(pt * BP * PX);

// What pdfLaTeX printed for fixtures/pages-spacing in the TeX image: a paper set with 6pt between
// paragraphs and no indent, 4pt around a list and 2pt + 2pt between its items, in two columns.
const SPACED =
  'PWLOOK1|paperwidth=614.295pt|paperheight=794.96999pt|pdfpagewidth=614.295pt|' +
  'pdfpageheight=794.96999pt|hoffset=0.0pt|voffset=0.0pt|textwidth=505.89pt|' +
  'textheight=686.56499pt|columnsep=10.0pt|columnwidth=505.89pt|twocolumn=0|' +
  'oddsidemargin=-18.06749pt|evensidemargin=-18.06749pt|twoside=0|topmargin=-55.06749pt|' +
  'headheight=12.0pt|headsep=25.0pt|footskip=30.0pt|topskip=10.0pt|flushbottom=1|fsize=10|' +
  'baselineskip=12.0pt|parindent=0.0pt|parskip=6.0pt|hsize=505.89pt|' +
  'abovedisplayskip=10.0pt plus 2.0pt minus 5.0pt|' +
  'belowdisplayskip=10.0pt plus 2.0pt minus 5.0pt|' +
  'textfloatsep=20.0pt plus 2.0pt minus 4.0pt|floatsep=12.0pt plus 2.0pt minus 2.0pt|' +
  'intextsep=12.0pt plus 2.0pt minus 2.0pt|footnotesep=6.65pt|' +
  'topsep=4.0pt plus 1.0pt minus 2.0pt|itemsep=2.0pt plus 1.0pt minus 0.5pt|' +
  'parsep=2.0pt plus 1.0pt minus 0.5pt|leftmargini=25.00003pt|tolerance=200|' +
  'pretolerance=100|hyphenpenalty=50|exhyphenpenalty=50|linepenalty=10|adjdemerits=10000|' +
  'doublehyphendemerits=10000|finalhyphendemerits=5000|emergencystretch=0.0pt|' +
  'lefthyphenmin=2|righthyphenmin=3|clubpenalty=150|widowpenalty=150|brokenpenalty=100|' +
  'interlinepenalty=0|parfillskip=0.0pt plus 1.0fil|font=ptmr7t|space=2.5pt|' +
  'stretch=1.49998pt|shrink=0.59998pt|xheight=4.49998pt|quad=10.0pt|extraspace=0.59998pt|' +
  'hyphenwidth=3.32996pt|sfcode=3000|language=0|languagename=english|engine=pdftex|PWEND';

/** The look a build of fixtures/pages-spacing serves: TeX's numbers from its log, and the gaps
 * around its headings as the look measured them on its PDF (baseline to baseline, PDF points). */
function spacedLook(): ServedLook {
  const look = learnLook({ pages: [], fonts: {}, prelude: parsePrelude(SPACED) });
  const heading = { found: 2, font: 'NimbusRomNo9L-Medi', caps: false, smallCaps: false };
  return {
    ...look,
    headings: {
      section: {
        ...heading,
        size: 11.96,
        align: 'left',
        runIn: false,
        above: 28.6,
        below: 19.4,
        numberSample: [],
      },
      subsection: {
        ...heading,
        size: 9.96,
        align: 'left',
        runIn: false,
        above: 25.1,
        below: 18.7,
        numberSample: [],
      },
    },
  } as unknown as ServedLook;
}

const frameOf = (look: ServedLook) => frameFromLook({ look, report: reportOf(look) });

/** A block's rows as the galley draws them: a row of the frame's line height, its baseline at `base`. */
const rows = (f: Frame, kind: Stacked['kind'], more: Partial<Stacked> = {}): Stacked => {
  const lh = kind === 'heading' ? f.heads[more.level ?? 1]!.lineH : f.lineH;
  const base = q(0.75 * lh);
  return { kind, base, depth: lh - base, ...more };
};

test('the glue a build prints reaches the frame: \\parskip, the display skips, the list lengths', () => {
  const f = frameOf(spacedLook());
  expect(f.skips).toEqual({
    par: px(6),
    aboveDisplay: px(10),
    belowDisplay: px(10),
    topsep: px(4),
    itemsep: px(2),
    parsep: px(2),
  });
  expect(f.listMargin).toBe(px(25.00003));
  expect(f.flushBottom).toBe(true);
  expect(f.y + f.columnBaseline!.offset).toBeCloseTo(
    spacedLook().margins.topToFirstBaseline! * PX,
    8,
  );
  expect(f.columnBaseline!.topSkip).toBeCloseTo(10 * BP * PX, 8);
  // The headings' gaps as the PDF shows them, in pixels.
  expect(f.heads[1]!.pitch).toEqual({ above: 28.6 * PX, below: 19.4 * PX });
  expect(f.heads[2]!.pitch).toEqual({ above: 25.1 * PX, below: 18.7 * PX });
  expect(f.heads[3]!.pitch).toEqual({ above: null, below: null });
});

test('a column baseline needs measured origin, leading, and top skip', () => {
  const look = spacedLook();
  expect(frameFromLook({ look }).columnBaseline).toBeUndefined();
  look.margins.topToFirstBaseline = null;
  expect(frameOf(look).columnBaseline).toBeUndefined();

  const measured = spacedLook();
  const pdfOnly = { ...measured, from: { vertical: 'pdf' as const } };
  expect(frameOf(pdfOnly).y).toEqual(frameOf(measured).y);
  expect(frameOf(pdfOnly).columnBaseline).toBeUndefined();
  const report = reportOf(measured);
  report.find((row) => row.what === 'column top skip (\\topskip)')!.tex = Infinity;
  expect(frameFromLook({ look: measured, report }).columnBaseline).toBeUndefined();
});

test('a column-head heading measures its title and the number the heading feature draws', () => {
  const source = String.raw`\documentclass[10pt]{article}
\setlength{\topskip}{8pt}
\begin{document}

\section*{xxx}

\section{\texttt{xxx}}

\appendix
\section{xxx}

\section{xxx}
\label{sec:version}

\section*{Tall}

\end{document}`;
  const doc = projector(schema)(model(parse(source)));
  const ydoc = new Doc();
  const ytext = ydoc.getText('main.tex');
  ytext.insert(0, source);
  const previousNumbers = numbers();
  setNumbers({
    labels: { 'sec:version': { number: 'App-Z', page: '1' } },
    known: true,
    stale: false,
  });
  const parts = mountFeatures([headings], {
    source: { ytext, path: 'main.tex' },
    opts: { label: 'main.tex', editable: true, nonce: '' },
  } as FeatureEnv);
  try {
    parts.begin.forEach((begin) => begin(doc));
    const nodes: (typeof doc)[] = [];
    doc.forEach((node) => {
      if (node.type.name === 'heading') nodes.push(node);
    });
    expect(nodes.map((node) => node.textContent)).toEqual(['xxx', 'xxx', 'xxx', 'xxx', 'Tall']);

    const look = spacedLook();
    look.tex!.topskip = { width: 8 };
    const f = frameOf(look);
    const baseline = 16;
    const expected = q(f.columnBaseline!.offset - baseline);
    const calls: [string, string][] = [];
    const ascent = (text: string, font: string) => {
      calls.push([text, font]);
      // In LM bold at the article section size, lowercase x fits 8 TeX pt, but its
      // numerals and capitals do not. The typewriter title keeps its own face.
      if (font === 'typewriter') return 8;
      return /[0-9A-Z]/.test(text) ? 12.9 : 8.5;
    };
    const ctx = {
      f,
      built: new WeakSet(nodes),
      parts,
      fonts: { of: () => 'heading' },
      measure: { ascent },
    } as unknown as Parameters<typeof headingColumnStart>[2];
    const start = (node: typeof doc) => {
      const para = readPara(
        node,
        (marks) => (marks.includes('texttt') ? 'typewriter' : 'heading'),
        () => 0,
      );
      return headingColumnStart(
        { node, kind: 'heading', rows: 1, parts: [{ para, lines: [{}] }] } as unknown as Parameters<
          typeof headingColumnStart
        >[0],
        baseline,
        ctx,
      );
    };

    expect(start(nodes[0]!)).toBe(expected);
    expect(calls.splice(0)).toEqual([['xxx', 'heading']]);

    expect(start(nodes[1]!)).toBeUndefined();
    expect(calls.splice(0)).toEqual([
      ['xxx', 'typewriter'],
      ['1', 'heading'],
    ]);

    expect(start(nodes[2]!)).toBeUndefined();
    expect(calls.splice(0)).toEqual([
      ['xxx', 'heading'],
      ['A', 'heading'],
    ]);

    expect(start(nodes[3]!)).toBeUndefined();
    expect(calls.splice(0)).toEqual([
      ['xxx', 'heading'],
      ['App-Z', 'heading'],
    ]);

    expect(start(nodes[4]!)).toBeUndefined();
    expect(calls.splice(0)).toEqual([['Tall', 'heading']]);
  } finally {
    parts.destroy.forEach((destroy) => destroy());
    setNumbers(previousNumbers);
    ydoc.destroy();
  }
});

test('paragraphs are a line and \\parskip apart, as TeX sets them; so are the halves Enter makes', () => {
  const f = frameOf(spacedLook());
  const text = rows(f, 'text');
  const glue = spaceBetween(text, text, f);
  expect(glue).toBe(px(6));
  // From one baseline to the next: the line spacing (12pt) and the gap (6pt), 18pt in all.
  expect((text.depth + glue + text.base) / PX).toBeCloseTo(18 * BP, 1);
});

test('a list has \\topsep and the paragraph skip around it; a display half a line, and the paragraph skip after it', () => {
  const f = frameOf(spacedLook());
  const text = rows(f, 'text');
  const list = rows(f, 'list');
  const display = rows(f, 'display');
  const half = q(f.lineH / 2);
  expect(spaceBetween(text, list, f)).toBe(q(px(4) + px(6)));
  expect(spaceBetween(list, text, f)).toBe(q(px(4) + px(6)));
  // Not the display skips: TeX takes its short skips after a short line, which the page cannot
  // tell before it is drawn (spacing.ts).
  expect(spaceBetween(text, display, f)).toBe(half);
  // Below a display: the text that goes on with the same paragraph, and a paragraph of its own,
  // which TeX starts with \parskip.
  expect(spaceBetween(display, text, f)).toBe(half);
  expect(spaceBetween(display, { ...text, newPar: true }, f)).toBe(q(half + px(6)));
  // A list right after a display: the larger of the two, as \addvspace sets it.
  expect(spaceBetween(display, list, f)).toBe(Math.max(half, q(px(4) + px(6))));
});

test('a heading is where the PDF has it, baseline to baseline, above and below', () => {
  const f = frameOf(spacedLook());
  const text = rows(f, 'text');
  for (const level of [1, 2]) {
    const head = rows(f, 'heading', { level });
    const above = spaceBetween(text, head, f);
    const below = spaceBetween(head, text, f);
    const want = level === 1 ? [28.6, 19.4] : [25.1, 18.7];
    expect((text.depth + above + head.base) / PX).toBeCloseTo(want[0]!, 1);
    expect((head.depth + below + text.base) / PX).toBeCloseTo(want[1]!, 1);
  }
});

test('a heading the PDF set apart from the others keeps its own gap: the first after an abstract', () => {
  // CVPR's abstract ends with \vspace*{12pt}: its Introduction stands 12pt lower than the commonest.
  const look = spacedLook();
  look.headings.section!.each = [
    { key: 'introduction', above: 40.6, below: 19.4 },
    { key: 'method', above: null, below: 19.9 },
    // A title the paper has twice, with two gaps: neither is its own.
    { key: 'results', above: 27.1, below: 19.4 },
    { key: 'results', above: 31.1, below: 19.4 },
  ];
  const f = frameOf(look);
  const text = rows(f, 'text');
  const at = (key: string | undefined) => {
    const head = rows(f, 'heading', { level: 1, key });
    return [
      (text.depth + spaceBetween(text, head, f) + head.base) / PX,
      (head.depth + spaceBetween(head, text, f) + text.base) / PX,
    ];
  };
  expect(at(headingKey('Introduction'))[0]).toBeCloseTo(40.6, 1);
  // Where the PDF showed none of its own, or another title: the commonest.
  expect(at('method')[0]).toBeCloseTo(28.6, 1);
  expect(at('method')[1]).toBeCloseTo(19.9, 1);
  expect(at('results')[0]).toBeCloseTo(28.6, 1);
  expect(at('conclusion')).toEqual(at(undefined));
  expect(at(undefined)[0]).toBeCloseTo(28.6, 1);
  // Another level does not take a section's.
  const sub = rows(f, 'heading', { level: 2, key: 'introduction' });
  expect((text.depth + spaceBetween(text, sub, f) + sub.base) / PX).toBeCloseTo(25.1, 1);
});

test("a column holds what TeX's holds: its first baseline to its last, and a line", () => {
  // \textheight 686.565pt less \topskip 10pt: 676.565pt, 56.38 lines of 12pt. TeX sets a last
  // baseline up to that far below the first; 57 whole lines would end 4.6pt short of it, and a
  // column TeX filled with paragraphs and their 6pt gaps would lose its last line on the page.
  const look = spacedLook();
  const f = frameOf(look);
  const span = look.textBlock.firstToLastBaseline!;
  expect(span).toBeCloseTo(676.565 * BP, 2);
  expect(look.textBlock.linesPerColumn).toBe(57);
  // 57 lines, and the 4.565pt more of the span than 56 lines of 12pt (the galley's lines are
  // rounded, so the room past them is added in TeX's lengths, not taken from 57 rounded lines).
  expect(f.colH).toBe(57 * f.lineH + q((span - 56 * 12 * BP) * PX));
  expect(f.colH - 57 * f.lineH).toBeCloseTo(4.565 * BP * PX, 1);
  // Where the span is whole lines (article's sizes), the column is what it was.
  const article = frameOf({
    ...look,
    textBlock: { ...look.textBlock, firstToLastBaseline: 56 * 12 * BP },
  });
  expect(article.colH).toBe(57 * article.lineH);
});

test('a look without the new numbers sets the glue the page set before, exactly', () => {
  // A look made by a build without the prelude, as old stored looks of such builds are: no TeX
  // numbers, and headings the PDF showed no gaps for.
  const old = { ...spacedLook(), tex: null } as ServedLook;
  old.headings = Object.fromEntries(
    Object.entries(old.headings).map(([k, h]) => [k, { ...h, above: null, below: null }]),
  ) as ServedLook['headings'];
  // The column too: whole lines, as before, though the span is not whole lines.
  expect(frameOf(old).colH).toBe(old.textBlock.linesPerColumn! * frameOf(old).lineH);
  for (const f of [frameOf(old), ARTICLE]) {
    expect(f.skips).toEqual({
      par: null,
      aboveDisplay: null,
      belowDisplay: null,
      topsep: null,
      itemsep: null,
      parsep: null,
    });
    expect(f.listMargin).toBeNull();
    expect(f.flushBottom).toBeNull();
    const [text, list, display, box] = (['text', 'list', 'display', 'box'] as const).map((k) =>
      rows(f, k),
    );
    const half = q(f.lineH / 2);
    // Nothing between paragraphs, half a line around a list or a box.
    expect(spaceBetween(text, text, f)).toBe(0);
    expect(spaceBetween({ ...text, newPar: true }, text, f)).toBe(0);
    for (const [a, b] of [
      [text, list],
      [list, text],
      [text, display],
      [display, text],
      [display, { ...text, newPar: true }],
      [box, text],
      [text, box],
      [list, list],
    ] as const)
      expect(spaceBetween(a, b, f)).toBe(half);
    // Article's gaps around a heading: 3.5ex and 2.3ex around a section, 3.25ex and 1.5ex around
    // the rest, an ex being 0.43 of the body's size.
    const ex = 0.43 * (f.size / PX);
    const h1 = rows(f, 'heading', { level: 1 });
    const h2 = rows(f, 'heading', { level: 2 });
    expect(spaceBetween(text, h1, f)).toBe(q(3.5 * ex * PX));
    expect(spaceBetween(h1, text, f)).toBe(q(2.3 * ex * PX));
    expect(spaceBetween(text, h2, f)).toBe(q(3.25 * ex * PX));
    expect(spaceBetween(h2, text, f)).toBe(q(1.5 * ex * PX));
    expect(spaceBetween(null, text, f)).toBe(0);
  }
});

test('a look made before the prelude printed the list lengths keeps half a line around a list', () => {
  // TeX's numbers as an older prelude printed them: \parskip and the display skips, no \topsep.
  const look = spacedLook();
  const older = Object.fromEntries(
    Object.entries(look.tex!).filter(
      ([k]) => !['topsep', 'itemsep', 'parsep', 'leftmargini'].includes(k),
    ),
  );
  const f = frameOf({ ...look, tex: older });
  expect(f.skips.topsep).toBeNull();
  expect(f.skips.par).toBe(px(6));
  const half = q(f.lineH / 2);
  expect(spaceBetween(rows(f, 'text'), rows(f, 'list'), f)).toBe(half);
  expect(spaceBetween(rows(f, 'list'), rows(f, 'text'), f)).toBe(half);
});

test('article (\\parskip 0pt plus 1pt): nothing between its paragraphs, as before', async () => {
  const served = (await import('../../../../packages/layout/src/looks/article.json'))
    .default as unknown as ServedLook;
  const f = frameOf(served);
  expect(f.skips.par).toBe(0);
  const text = rows(f, 'text');
  expect(spaceBetween(text, text, f)).toBe(0);
});

test("the room down to the head of the next column is not the block's to click: it is a margin", () => {
  // A block that does not fit in what is left of a column starts at the head of the next one
  // (slices.ts `place`): its padding was the room from where the galley stood down to that head.
  // Each slice is drawn moved to its column (`.s${k}`), the block's box with it, so that room was
  // drawn above the column it starts, as far up as it was tall: over the foot of the page before,
  // where a click on the text there went to the block (a paper's references, 345 px of room).
  const f = ARTICLE;
  const room = 345;
  const pushed = { slice: 3, top: 3 * f.colH - room, pad: room, height: room + 800, splits: [] };
  expect(placeOf(pushed, f)).toBe(`height:800px;padding-top:0px;margin-top:${room}px`);
  // Below a column's head (a float set there), the room is the block's own, as before.
  const below = { ...pushed, top: 3 * f.colH - room, pad: room + 40, height: room + 840 };
  expect(placeOf(below, f)).toBe(`height:840px;padding-top:40px;margin-top:${room}px`);
  // The glue above a block within its column stays its padding.
  const glued = { slice: 3, top: 3 * f.colH + 100, pad: 12, height: 212, splits: [] };
  expect(placeOf(glued, f)).toBe('height:212px;padding-top:12px');
});
