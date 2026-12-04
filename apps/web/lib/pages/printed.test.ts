// Pages, citations and references (P26): what a build printed for them, read from the PDF's own
// characters where the line map has proven the text around them. The builds here are typeset by
// hand, as settle.test.ts does it: each line a line box, each word a text item and an `x` record
// tagged with the source line TeX was reading when it set it.
import { lineMap, parse, parseSyncTeX } from '@paperweave/latex';
import type { LineMap, LineMapPage } from '@paperweave/latex';
import { describe, expect, test } from 'vitest';
import type { Here } from './carry';
import { type PageText, pagesNeeded, printedAtoms } from './printed';

const pt = (n: number) => Math.round(n * 65781.76);
const at = (x: number, y: number) => `${pt(x)},${pt(y)}`;
const HEIGHT = 792;
type Word = { t: string; line: number };
type TLine = { y: number; box: number; words: Word[] };
const w = (t: string, line: number): Word => ({ t, line });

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
  const items: LineMapPage['items'] = [];
  for (const line of lines) {
    sync.push(`(1,${line.box}:${at(72, line.y)}:${pt(300)},${pt(8)},${pt(2)}`);
    let x = 72;
    line.words.forEach((word, i) => {
      const str = i < line.words.length - 1 ? `${word.t} ` : word.t;
      const width = 5 * str.length;
      sync.push(`x1,${word.line}:${at(x, line.y)}`, `g1,${word.line}:${at(x + width, line.y)}`);
      items.push({ str, transform: [10, 0, 0, 10, x, HEIGHT - line.y], width, height: 10 });
      x += width;
    });
    sync.push(')');
  }
  sync.push(']', '}1', 'Postamble:', '');
  const page = { view: [0, 0, 612, HEIGHT], items };
  const map = lineMap({
    revision: 'rev',
    sync: parseSyncTeX(sync.join('\n')),
    pages: [page],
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

  test('the fixture is exact for both paragraphs', () => {
    expect(map.blocks.map((b) => b.confidence)).toEqual(['exact', 'exact']);
  });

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
