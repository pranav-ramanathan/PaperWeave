// Pages, citations and references (P26): what a build printed for them, read from the PDF's own
// characters where the line map has proven the text around them. The builds here are typeset by
// hand, as settle.test.ts does it: each line a line box, each word a text item and an `x` record
// tagged with the source line TeX was reading when it set it.
import { lineMap, parse, parseSyncTeX } from '@paperweave/latex';
import type { LineMap, LineMapPage } from '@paperweave/latex';
import { describe, expect, test } from 'vitest';
import type { Here } from './carry';
import { citeShown } from './nodes/cite';
import {
  citeTyper,
  isCommand,
  type LabelledMap,
  type PageText,
  pagesNeeded,
  printedAtoms,
  printedRuns,
} from './printed';
import { printedFeed } from './printedfeed';
import type { Heard } from './settle';

const pt = (n: number) => Math.round(n * 65781.76);
const at = (x: number, y: number) => `${pt(x)},${pt(y)}`;
const HEIGHT = 792;
/** A word: its text, source line, whether fixed-pitch, and how much wider than 5 pt a letter it is set. */
type Word = { t: string; line: number; mono?: boolean; wide?: number };
type TLine = { y: number; box: number; words: Word[] };
const w = (t: string, line: number, mono = false, wide?: number): Word => ({ t, line, mono, wide });

/** A page of the PDF as the build wrote it: words are items, with the spaces pdf.js puts in. */
function built(src: string, lines: TLine[]): { map: LineMap; pages: PageText[] } {
  const sync = [
    'SyncTeX Version:1',
    'Input:1:/work/./main.tex',
    'Output:pdf',
    'Magnification:1000',
    'Unit:1',
    'Content:',
    '{1',
    `[1,1:${at(72, 700)}:${pt(300)},${pt(650)},0`,
  ];
  const items: PageText['items'] = [];
  for (const line of lines) {
    sync.push(`(1,${line.box}:${at(72, line.y)}:${pt(460)},${pt(8)},${pt(2)}`);
    let x = 72;
    line.words.forEach((word, i) => {
      const str = i < line.words.length - 1 ? `${word.t} ` : word.t;
      const width = 5 * str.length * (word.wide ?? 1);
      sync.push(`x1,${word.line}:${at(x, line.y)}`, `g1,${word.line}:${at(x + width, line.y)}`);
      items.push({
        str,
        transform: [10, 0, 0, 10, x, HEIGHT - line.y],
        width,
        height: 10,
        mono: word.mono,
      });
      x += width;
    });
    sync.push(')');
  }
  sync.push(']', '}1', 'Postamble:', '');
  const page = { view: [0, 0, 612, HEIGHT], items };
  const map = lineMap({
    revision: 'rev',
    sync: parseSyncTeX(sync.join('\n')),
    pages: [
      {
        view: page.view,
        items: items.map(({ str, transform, width, height }) => ({
          str,
          transform,
          width,
          height,
        })),
      } satisfies LineMapPage,
    ],
    texts: { 'main.tex': src },
  });
  return { map, pages: [page] };
}

/** The text blocks of a source as the view gives them, named by their first word. */
function here(src: string): Here<string>[] {
  const out: Here<string>[] = [];
  for (const b of parse(src).blocks)
    if (b.body.kind === 'para')
      out.push({
        node: b.body.text.trim().split(/\s/)[0],
        text: b.body.text,
        pieces: b.body.pieces,
        start: b.start,
      });
  return out;
}

// Three lines of one paragraph, the citation and the reference in the middle of a line; a second
// paragraph in which a citation of two keys breaks across a line end.
const SRC = [
  'Alpha beta gamma delta~\\cite{k} epsilon zeta',
  'eta theta see~\\ref{sec:a} and iota kappa.',
  '',
  'Next para has \\citep[p.~3]{x,y} and ends here.',
  '',
].join('\n');
const LINES: TLine[] = [
  {
    y: 100,
    box: 3,
    words: [
      w('Alpha', 1),
      w('beta', 1),
      w('gamma', 1),
      w('delta', 1),
      w('[1]', 1),
      w('epsilon', 1),
      w('zeta', 1),
    ],
  },
  {
    y: 112,
    box: 3,
    words: [
      w('eta', 2),
      w('theta', 2),
      w('see', 2),
      w('Section 2', 2),
      w('and', 2),
      w('iota', 2),
      w('kappa.', 2),
    ],
  },
  {
    y: 136,
    box: 5,
    words: [
      w('Next', 4),
      w('para', 4),
      w('has', 4),
      w('(Doe, 2020, p. 3)', 4),
      w('and', 4),
      w('ends', 4),
      w('here.', 4),
    ],
  },
];

describe('printedAtoms', () => {
  const { map, pages } = built(SRC, LINES);

  test('a citation, a reference and a citation with a note: what the PDF has between the text', () => {
    const got = printedAtoms(map, pages, here(SRC), 'main.tex');
    expect([...got]).toEqual([
      ['\\cite{k}', '[1]'],
      ['\\ref{sec:a}', 'Section 2'],
      ['\\citep[p.~3]{x,y}', '(Doe, 2020, p. 3)'],
    ]);
  });

  test('only blocks the build saw unchanged are read', () => {
    const edited = SRC.replace('Next para has', 'Next long para has');
    const got = printedAtoms(map, pages, here(edited), 'main.tex');
    expect([...got.keys()]).toEqual(['\\cite{k}', '\\ref{sec:a}']);
    expect(printedAtoms(map, pages, here(SRC), 'other.tex').size).toBe(0);
  });

  test('moved by new text before them, the same commands print the same', () => {
    const got = printedAtoms(map, pages, here(`Brand new words come first.\n\n${SRC}`), 'main.tex');
    expect(got.get('\\cite{k}')).toBe('[1]');
  });

  test('a page the PDF has no text for says nothing', () => {
    expect(printedAtoms(map, [undefined], here(SRC), 'main.tex').size).toBe(0);
  });

  test('which pages are needed: those of blocks with a citation or a reference', () => {
    expect([...pagesNeeded(map, here(SRC), 'main.tex')]).toEqual([1]);
    const plain = 'Alpha beta gamma delta epsilon zeta eta theta.\n';
    const b = built(plain, [
      {
        y: 100,
        box: 3,
        words: plain
          .trim()
          .split(' ')
          .map((t) => w(t, 1)),
      },
    ]);
    expect(pagesNeeded(b.map, here(plain), 'main.tex').size).toBe(0);
  });

  test('a command that printed differently in two places keeps the first', () => {
    const twice =
      'Alpha beta gamma delta~\\cite{k} epsilon zeta.\n\nNext beta gamma delta~\\cite{k} iota kappa.\n';
    const b = built(twice, [
      {
        y: 100,
        box: 3,
        words: [
          w('Alpha', 1),
          w('beta', 1),
          w('gamma', 1),
          w('delta', 1),
          w('[1]', 1),
          w('epsilon', 1),
          w('zeta.', 1),
        ],
      },
      {
        y: 124,
        box: 5,
        words: [
          w('Next', 3),
          w('beta', 3),
          w('gamma', 3),
          w('delta', 3),
          w('[7]', 3),
          w('iota', 3),
          w('kappa.', 3),
        ],
      },
    ]);
    expect(b.map.blocks.map((x) => x.confidence)).toEqual(['exact', 'exact']);
    expect([...printedAtoms(b.map, b.pages, here(twice), 'main.tex')]).toEqual([
      ['\\cite{k}', '[1]'],
    ]);
  });

  test('two commands side by side are not told apart: nothing is said of either', () => {
    const two = 'Alpha beta gamma delta~\\cite{a}\\cite{b} epsilon zeta.\n';
    const b = built(two, [
      {
        y: 100,
        box: 3,
        words: [
          w('Alpha', 1),
          w('beta', 1),
          w('gamma', 1),
          w('delta', 1),
          w('[1][2]', 1),
          w('epsilon', 1),
          w('zeta.', 1),
        ],
      },
    ]);
    expect(b.map.blocks[0].confidence).toBe('exact');
    expect(printedAtoms(b.map, b.pages, here(two), 'main.tex').size).toBe(0);
  });

  test('text that could be read in two places is not an anchor: nothing is said', () => {
    // The "7" between the two commands is also what the citation printed.
    const same = 'Alpha beta gamma delta~\\cite{k}7\\ref{r} epsilon zeta.\n';
    const b = built(same, [
      {
        y: 100,
        box: 3,
        words: [
          w('Alpha', 1),
          w('beta', 1),
          w('gamma', 1),
          w('delta', 1),
          w('[7]7', 1),
          w('2', 1),
          w('epsilon', 1),
          w('zeta.', 1),
        ],
      },
    ]);
    expect(b.map.blocks[0].confidence).toBe('exact');
    expect(printedAtoms(b.map, b.pages, here(same), 'main.tex').size).toBe(0);
  });

  test('a citation that ends the block is read to the end of its last line', () => {
    const tail = 'Alpha beta gamma delta epsilon as shown in~\\cite{k}\n';
    const b = built(tail, [
      {
        y: 100,
        box: 3,
        words: [
          w('Alpha', 1),
          w('beta', 1),
          w('gamma', 1),
          w('delta', 1),
          w('epsilon', 1),
          w('as', 1),
          w('shown', 1),
          w('in', 1),
          w('[3]', 1),
        ],
      },
    ]);
    expect(b.map.blocks[0].confidence).toBe('exact');
    expect([...printedAtoms(b.map, b.pages, here(tail), 'main.tex')]).toEqual([
      ['\\cite{k}', '[3]'],
    ]);
  });
});

// Any other inline command: a paper's own macro, `\lstinline`, `\LaTeX`. What lies between two
// proven runs, with one command between them, is what it printed.
describe('printedRuns: inline commands that are not citations', () => {
  const prose = (...ws: Word[]) => ws;
  const SRC1 = 'Alpha beta gamma we call it \\method{} and then delta epsilon zeta.\n';
  const words1 = (printed: Word[]) =>
    prose(
      w('Alpha', 1),
      w('beta', 1),
      w('gamma', 1),
      w('we', 1),
      w('call', 1),
      w('it', 1),
      ...printed,
      w('and', 1),
      w('then', 1),
      w('delta', 1),
      w('epsilon', 1),
      w('zeta.', 1),
    );
  const one = (src: string, words: Word[]) => {
    const b = built(src, [{ y: 100, box: 3, words }]);
    expect(b.map.blocks[0].confidence).toBe('exact');
    return printedRuns(b.map, b.pages, here(src), 'main.tex');
  };

  test('a user macro: what the PDF has where it stands', () => {
    const got = one(SRC1, words1([w('Weave', 1)]));
    expect([...got]).toEqual([['\\method{}', { text: 'Weave', mono: false, em: 2.5 }]]);
  });

  test('the width the PDF gave it, in ems of its size, where its first and last glyph start and end an item (G1-F18)', () => {
    // An item of its own (TeX changed fonts there, as \textsc does): "Weave" is 25 pt of the
    // item "Weave " at 10 pt, 2.5 em; set 1.4 times as wide (small capitals), 3.5 em.
    expect(one(SRC1, words1([w('Weave', 1, false, 1.4)])).get('\\method{}')).toEqual({
      text: 'Weave',
      mono: false,
      em: 3.5,
    });
    // In one item with the word after it (the same font): where it ends in the item is not known.
    const src = 'Alpha beta gamma we call it \\method{} and then delta epsilon zeta.\n';
    const merged = [
      ...['Alpha', 'beta', 'gamma', 'we', 'call', 'it'].map((t) => w(t, 1)),
      w('Weave and', 1),
      ...['then', 'delta', 'epsilon', 'zeta.'].map((t) => w(t, 1)),
    ];
    expect(one(src, merged).get('\\method{}')).toEqual({ text: 'Weave', mono: false });
  });

  test('printedAtoms says the same text, for the places that only want the text', () => {
    const b = built(SRC1, [{ y: 100, box: 3, words: words1([w('Weave', 1)]) }]);
    expect([...printedAtoms(b.map, b.pages, here(SRC1), 'main.tex')]).toEqual([
      ['\\method{}', 'Weave'],
    ]);
  });

  test('a printed text of several words, spaces kept', () => {
    const got = one(SRC1, words1([w('Weave Core', 1)]));
    expect(got.get('\\method{}')?.text).toBe('Weave Core');
  });

  test('a run the PDF set fixed-pitch: its characters, and the face', () => {
    const src = 'Alpha beta gamma the call \\code{push(q, x)} keeps delta epsilon zeta.\n';
    const got = one(src, [
      w('Alpha', 1),
      w('beta', 1),
      w('gamma', 1),
      w('the', 1),
      w('call', 1),
      w('push(q, x)', 1, true),
      w('keeps', 1),
      w('delta', 1),
      w('epsilon', 1),
      w('zeta.', 1),
    ]);
    expect([...got]).toEqual([['\\code{push(q, x)}', { text: 'push(q, x)', mono: true, em: 5 }]]);
  });

  test('a run only partly fixed-pitch is in the body face', () => {
    const got = one(SRC1, words1([w('We', 1, true), w('ave', 1)]));
    expect(got.get('\\method{}')).toEqual({ text: 'We ave', mono: false, em: 3 });
  });

  test('a command at the end of its block is read to the end of the last line', () => {
    const src = 'Alpha beta gamma delta epsilon as written in \\LaTeX\n';
    const got = one(src, [
      ...['Alpha', 'beta', 'gamma', 'delta', 'epsilon', 'as', 'written', 'in'].map((t) => w(t, 1)),
      w('LaTeX', 1),
    ]);
    expect([...got.keys()]).toEqual(['\\LaTeX']);
  });

  test('printed across a line end: it is not one box, so nothing is said', () => {
    const src = 'Alpha beta gamma we call it \\method{} and then delta epsilon zeta.\n';
    const b = built(src, [
      {
        y: 100,
        box: 3,
        words: [
          ...['Alpha', 'beta', 'gamma', 'we', 'call', 'it'].map((t) => w(t, 1)),
          w('Weave', 1),
        ],
      },
      {
        y: 112,
        box: 3,
        words: [w('Core', 1), ...['and', 'then', 'delta', 'epsilon', 'zeta.'].map((t) => w(t, 1))],
      },
    ]);
    // The line map does not prove a line end inside a command (so the block is not `exact`),
    // and printedRuns would not read a run across two lines in any case.
    expect(b.map.blocks[0].confidence).not.toBe('exact');
    expect(printedRuns(b.map, b.pages, here(src), 'main.tex').size).toBe(0);
  });

  test('a command that printed nothing says nothing', () => {
    const src = 'Alpha beta gamma we call it \\mbox{} and then delta epsilon zeta.\n';
    expect(one(src, words1([])).size).toBe(0);
  });

  test('glyphs the text layer cannot spell are not said', () => {
    expect(one(SRC1, words1([w('We\uE001ve', 1)])).size).toBe(0);
    expect(one(SRC1, words1([w('We\uFFFDve', 1)])).size).toBe(0);
  });

  test('a command printed twice the same is said; printed differently, not at all', () => {
    const twice =
      'Alpha beta gamma we call \\method{} then delta.\n\nNext beta gamma we call \\method{} then iota.\n';
    const lines = (second: string): TLine[] => [
      {
        y: 100,
        box: 3,
        words: ['Alpha', 'beta', 'gamma', 'we', 'call', 'Weave', 'then', 'delta.'].map((t) =>
          w(t, 1),
        ),
      },
      {
        y: 124,
        box: 5,
        words: ['Next', 'beta', 'gamma', 'we', 'call', second, 'then', 'iota.'].map((t) => w(t, 3)),
      },
    ];
    const same = built(twice, lines('Weave'));
    expect(same.map.blocks.map((x) => x.confidence)).toEqual(['exact', 'exact']);
    expect([...printedRuns(same.map, same.pages, here(twice), 'main.tex').keys()]).toEqual([
      '\\method{}',
    ]);
    const diff = built(twice, lines('Other'));
    expect(printedRuns(diff.map, diff.pages, here(twice), 'main.tex').size).toBe(0);
  });

  test('printed twice at widths 3% apart or more, the text is said and the width is not (G1-F18)', () => {
    const twice =
      'Alpha beta gamma we call \\method{} then delta.\n\nNext beta gamma we call \\method{} then iota.\n';
    const lines = (wide: number): TLine[] => [
      {
        y: 100,
        box: 3,
        words: [
          ...['Alpha', 'beta', 'gamma', 'we', 'call'].map((t) => w(t, 1)),
          w('Weave', 1),
        ].concat(['then', 'delta.'].map((t) => w(t, 1))),
      },
      {
        y: 124,
        box: 5,
        words: [
          ...['Next', 'beta', 'gamma', 'we', 'call'].map((t) => w(t, 3)),
          w('Weave', 3, false, wide),
        ].concat(['then', 'iota.'].map((t) => w(t, 3))),
      },
    ];
    const near = built(twice, lines(1.02));
    expect(printedRuns(near.map, near.pages, here(twice), 'main.tex').get('\\method{}')).toEqual({
      text: 'Weave',
      mono: false,
      em: 2.5,
    });
    const far = built(twice, lines(1.04));
    expect(printedRuns(far.map, far.pages, here(twice), 'main.tex').get('\\method{}')).toEqual({
      text: 'Weave',
      mono: false,
    });
  });

  test('a command next to a formula or another command is not told apart', () => {
    const src = 'Alpha beta gamma we call it \\method{}$x$ and then delta epsilon zeta.\n';
    expect(one(src, words1([w('Weave', 1), w('x', 1)])).size).toBe(0);
  });

  test('which pages are needed: those of blocks with a command', () => {
    const b = built(SRC1, [{ y: 100, box: 3, words: words1([w('Weave', 1)]) }]);
    expect([...pagesNeeded(b.map, here(SRC1), 'main.tex')]).toEqual([1]);
  });

  test('which commands are read as text', () => {
    for (const src of ['\\method{}', '\\LaTeX', '\\lstinline|x|', '\\url{a.b}', '\\textsc{Ab}'])
      expect(isCommand(src), src).toBe(true);
    for (const src of [
      '\\footnote{x}',
      '\\footnotemark',
      '\\label{a}',
      '\\noindent',
      '\\\\',
      '\\,',
      '% note',
      '{a b}',
      '&',
      '_',
    ])
      expect(isCommand(src), src).toBe(false);
  });
});

// CITE-AUX (phd-student 6): a citation in a paragraph the line map cannot prove (hers had a
// footnote, which the map could not prove until LINEMAP-FOOTNOTE) was never read, so
// `\cite{larson2014}` stayed its key while the PDF printed "[2]". The build's .aux gives each key its label
// (`\bibcite`, carried on the map as `cites`); what the PDF prints around a label is read from a
// citation the line map did prove, and only where every such citation agrees.
describe('printedRuns: citation labels from the .aux', () => {
  // The first paragraph is proven; the second is not: only its first line is in the PDF's text
  // (the map marks it partial).
  const SRC2 = [
    'Alpha beta gamma delta~\\cite{k} epsilon zeta.',
    '',
    'Rural parents travel far\\footnote{A note.} in cities \\cite{l} and more.',
    '',
  ].join('\n');
  // The second paragraph's first line, which the map finds; the rest of its text is not found.
  const line2 = {
    y: 124,
    box: 3,
    words: [w('Rural', 3), w('parents', 3), w('travel', 3), w('far1', 3), w('in', 3)],
  };
  const line1 = (cite: string) => ({
    y: 100,
    box: 1,
    words: [
      w('Alpha', 1),
      w('beta', 1),
      w('gamma', 1),
      w('delta', 1),
      w(cite, 1),
      w('epsilon', 1),
      w('zeta.', 1),
    ],
  });
  const withCites = (src: string, lines: TLine[], cites?: Record<string, string>) => {
    const b = built(src, [...lines, line2]);
    return { map: cites ? { ...b.map, cites } : b.map, pages: b.pages };
  };
  const said = (src: string, lines: TLine[], cites?: Record<string, string>, text = src) => {
    const b = withCites(src, lines, cites);
    return [...printedRuns(b.map, b.pages, here(text), 'main.tex')].map(([k, r]) => [k, r.text]);
  };

  test('a citation in a paragraph the map cannot prove prints its label as the proven one does', () => {
    const b = withCites(SRC2, [line1('[1]')], { k: '1', l: '2' });
    expect(b.map.blocks.map((x) => x.confidence)).toEqual(['exact', 'partial']);
    expect([...printedRuns(b.map, b.pages, here(SRC2), 'main.tex')]).toEqual([
      ['\\cite{k}', { text: '[1]', mono: false }],
      ['\\cite{l}', { text: '[2]', mono: false }],
    ]);
    // A map made before labels were carried says what it said before.
    expect(said(SRC2, [line1('[1]')])).toEqual([['\\cite{k}', '[1]']]);
  });

  test('labels of any spelling (alpha), in the brackets the PDF uses', () => {
    expect(said(SRC2, [line1('(Knu84)')], { k: 'Knu84', l: 'Lar14' })).toEqual([
      ['\\cite{k}', '(Knu84)'],
      ['\\cite{l}', '(Lar14)'],
    ]);
  });

  test('with no proven citation, the .aux says nothing of what is printed around a label', () => {
    const none = SRC2.replace('~\\cite{k}', '');
    const lines = [{ ...line1(''), words: line1('').words.filter((x) => x.t) }];
    expect(said(none, lines, { k: '1', l: '2' })).toEqual([]);
  });

  test('a proven citation that does not print its label as such: nothing from the .aux', () => {
    // Its label is not in what it printed (another style, a superscript read elsewhere)...
    expect(said(SRC2, [line1('[7]')], { k: '1', l: '2' })).toEqual([['\\cite{k}', '[7]']]);
    // ...or printed with words around it (an author-year style).
    expect(said(SRC2, [line1('Knuth [1]')], { k: '1', l: '2' })).toEqual([
      ['\\cite{k}', 'Knuth [1]'],
    ]);
  });

  test('two proven citations printed around their labels differently: nothing from the .aux', () => {
    const two = SRC2.replace('epsilon zeta.', 'epsilon~\\cite{m} zeta.');
    const words = [...line1('[1]').words.slice(0, 6), w('(3)', 1), w('zeta.', 1)];
    expect(said(two, [{ ...line1('[1]'), words }], { k: '1', l: '2', m: '3' })).toEqual([
      ['\\cite{k}', '[1]'],
      ['\\cite{m}', '(3)'],
    ]);
  });

  test('only a citation of one key, with no note, by the command the PDF proved', () => {
    for (const cite of ['\\cite[p.~3]{l}', '\\cite{l,k}', '\\citep{l}', '\\cite{z}'])
      expect(said(SRC2.replace('\\cite{l}', cite), [line1('[1]')], { k: '1', l: '2' })).toEqual([
        ['\\cite{k}', '[1]'],
      ]);
  });

  test('a paragraph the build did not see is not read', () => {
    const edited = SRC2.replace('Rural parents', 'Rural families');
    expect(said(SRC2, [line1('[1]')], { k: '1', l: '2' }, edited)).toEqual([['\\cite{k}', '[1]']]);
  });

  // Review of #542: under natbib's longnamesfirst the first citation of a key prints its long
  // author list, which the page cannot tell from the others. Read from the paper's LaTeX.
  test("natbib's longnamesfirst: a key whose author lists differ is left to the PDF", () => {
    const src = SRC2.replace('\\cite{k}', '\\citet{k}').replace('\\cite{l}', '\\citet{l}');
    const words = [
      ...line1('Knuth').words.slice(0, 5),
      w('(1984)', 1),
      ...line1('').words.slice(5),
    ];
    const b = built(src, [{ ...line1(''), words }, line2]);
    const cites = {
      k: { number: '1', year: '1984', short: 'Knuth' },
      l: { number: '2', year: '2014', short: 'Larson et al.', long: 'Larson, Smith, and Jones' },
    };
    const said = (paper?: string) =>
      [...printedRuns({ ...b.map, cites }, b.pages, here(src), 'main.tex', paper)].map(([k, r]) => [
        k,
        r.text,
      ]);
    expect(said()).toEqual([
      ['\\citet{k}', 'Knuth (1984)'],
      ['\\citet{l}', 'Larson et al. (2014)'],
    ]);
    expect(said(`\\usepackage[longnamesfirst]{natbib}\n${src}`)).toEqual([
      ['\\citet{k}', 'Knuth (1984)'],
    ]);
  });

  // PRINTED-INLINE: the owner's paper cites with natbib (`\citep`, `\citet`) and a style's
  // `\yrcite`, and its style makes `\cite` a `\citep`. A citation in a paragraph the map cannot
  // prove, of a command no proven citation showed, was its key; and one written since the build
  // was its key whatever the build had proved.
  describe('natbib, and citations written since the build', () => {
    const NATC = {
      k: { number: '1', year: '1984', short: 'Knuth' },
      l: { number: '2', year: '2014', short: 'Larson et al.', long: 'Larson, Smith, and Jones' },
    };
    const withCitet = (src: string) => {
      const words = [
        ...line1('Knuth').words.slice(0, 5),
        w('(1984)', 1),
        ...line1('').words.slice(5),
      ];
      const b = built(src, [{ ...line1(''), words }, line2]);
      return { map: { ...b.map, cites: NATC }, pages: b.pages };
    };
    const SRC3 = SRC2.replace('\\cite{k}', '\\citet{k}');

    function feedRig() {
      let hear: (h: Heard | null) => void = () => {};
      let done: (changed: boolean) => void = () => {};
      let src = '';
      let map: LabelledMap;
      let pages: PageText[];
      const read: number[][] = [];
      const feed = printedFeed(
        {
          here: () => here(src),
          file: () => 'main.tex',
          paper: () => src,
          told: (_id, changed) => done(changed),
          builds: (tell) => {
            hear = tell;
            return () => {};
          },
        },
        {
          fetch: async () => ({ status: 200, json: async () => map }),
          pages: async (_url, wanted) => {
            read.push([...wanted]);
            return pages;
          },
          later: () => () => {},
          now: () => 0,
        },
      );
      return {
        feed,
        read,
        build(id: string, source: string, result: { map: LabelledMap; pages: PageText[] }) {
          src = source;
          ({ map, pages } = result);
          const build = { id, status: 'succeeded', hasPdf: true } as NonNullable<Heard['lastGood']>;
          return new Promise<boolean>((resolve) => {
            done = resolve;
            hear({ url: '/builds', latest: build, lastGood: build });
          });
        },
      };
    }

    test('an inferred bare citation leaves the PDF-based post-note form usable', async () => {
      const src = SRC3.replace('\\cite{l}', '\\citep{l}');
      const first = withCitet(src);
      expect(first.map.blocks.map((b) => b.confidence)).toEqual(['exact', 'partial']);
      const direct = printedRuns({ ...first.map, cites: undefined }, first.pages, here(src));
      expect([...direct.keys()]).toEqual(['\\citet{k}']);
      const r = feedRig();
      await r.build('A', src, first);
      expect(r.feed.get().get('\\citep{l}')).toBe('(Larson et al., 2014)');
      expect(r.feed.cite('\\citep[p.~3]{l}')).toBe('(Larson et al., 2014, p. 3)');
      r.feed.stop();
    });

    test.each(['plain text', 'a proven reference'])(
      'a valid build with %s and new labels retires predictions from the last build',
      async (content) => {
        const src = SRC3.replace('\\cite{l}', '\\citep{l}');
        const r = feedRig();
        await r.build('A', src, withCitet(src));
        expect(r.feed.cite('\\citet{l}')).toBe('Larson et al. (2014)');
        expect(r.feed.get().get('\\citep{l}')).toBe('(Larson et al., 2014)');

        const ref = '\\ref{sec:sentinel}';
        const withRef = content === 'a proven reference';
        const next = src.replace('~\\citet{k}', withRef ? `~${ref}` : '');
        const words = line1(withRef ? '1' : '').words.filter(({ t }) => t);
        const second = built(next, [{ ...line1(''), words }, line2]);
        const cites = { ...NATC, l: { ...NATC.l, year: '2015' } };
        expect(await r.build('B', next, { ...second, map: { ...second.map, cites } })).toBe(true);
        expect(r.read).toEqual(withRef ? [[1], [1]] : [[1]]);
        expect(r.feed.get().get(ref)).toBe(withRef ? '1' : undefined);
        expect(r.feed.cite('\\citet{l}')).toBeUndefined();
        expect(r.feed.get().get('\\citep{l}')).toBeUndefined();
        const bib = { entries: { l: 'Larson, 2015' }, known: true };
        for (const citation of ['\\citet{l}', '\\citep{l}'])
          expect(citeShown(citation, r.feed.get(), bib, r.feed.cite).how).toBe('pending');
        r.feed.stop();
      },
    );

    test('a build with a changed citation style needs its own readable PDF evidence', async () => {
      const r = feedRig();
      const first = withCitet(SRC3);
      await r.build('A', SRC3, first);
      expect(r.feed.get().get('\\citet{k}')).toBe('Knuth (1984)');
      const next = `\\setcitestyle{square}\n${SRC3}`;
      // The map still matches the paragraph, but the new PDF's text cannot be read.
      await r.build('B', next, { ...first, pages: [] });
      expect(r.read).toEqual([[1], [1]]);
      expect(r.feed.cite('\\citet{l}')).toBeUndefined();
      expect(r.feed.get().get('\\citet{k}')).toBeUndefined();
      const bib = { entries: {}, known: false };
      expect(citeShown('\\citet{k}', r.feed.get(), bib, r.feed.cite).how).toBe('pending');
      r.feed.stop();
    });

    test("a command no proven citation showed, by natbib's rules; the paper's \\cite as its macro says", () => {
      const src = SRC3.replace('\\cite{l}', '\\citep{l}');
      const runs = (text: string, macros?: Record<string, string>) => {
        const { map, pages } = withCitet(text);
        return [...printedRuns(map, pages, here(text), 'main.tex', '', macros)].map(([k, r]) => [
          k,
          r.text,
        ]);
      };
      expect(runs(src)).toEqual([
        ['\\citet{k}', 'Knuth (1984)'],
        ['\\citep{l}', '(Larson et al., 2014)'],
      ]);
      // natbib's \cite, unless the paper says otherwise, is not drawn by rule...
      const cite = SRC3;
      expect(runs(cite)).toEqual([['\\citet{k}', 'Knuth (1984)']]);
      // ...and as the command the paper makes it, where it does.
      expect(runs(cite, { '\\cite': '\\citep{#1}' })).toEqual([
        ['\\citet{k}', 'Knuth (1984)'],
        ['\\cite{l}', '(Larson et al., 2014)'],
      ]);
    });

    test('any citation, written since the build or not in the text: as that build would print it', () => {
      const { map, pages } = withCitet(SRC3);
      const proven = printedRuns(map, pages, here(SRC3), 'main.tex');
      const typed = citeTyper(map, proven, '', { '\\yrcite': '\\citeyearpar{#1}' })!;
      expect(typed('\\citet{l}')).toBe('Larson et al. (2014)');
      expect(typed('\\citep[p.~3]{l}')).toBe('(Larson et al., 2014, p. 3)');
      expect(typed('\\yrcite{l}')).toBe('(2014)');
      expect(typed('\\citet*{l}')).toBe('Larson, Smith, and Jones (2014)');
      // A key the build did not know: nothing.
      expect(typed('\\citet{z}')).toBeUndefined();
      // With no labels on the map, or no form known: none at all.
      const bare = { ...map, cites: undefined };
      expect(citeTyper(bare, proven)).toBeNull();
      expect(citeTyper(map, new Map())).toBeNull();
    });

    test('a newly typed pair observes the natbib comma option from the paper', () => {
      const { map, pages } = withCitet(SRC3);
      const direct = printedRuns({ ...map, cites: undefined }, pages, here(SRC3), 'main.tex');
      expect([...direct.keys()]).toEqual(['\\citet{k}']);
      const typed = citeTyper(map, direct, '\\usepackage[comma]{natbib}');
      const bib = { entries: {}, known: false };
      expect(citeShown('\\citep{k,l}', new Map(), bib, typed ?? undefined).text).toBe(
        '(Knuth, 1984, Larson et al., 2014)',
      );
    });
  });
});
