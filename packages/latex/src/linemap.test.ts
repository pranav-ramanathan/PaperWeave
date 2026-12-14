import { describe, expect, test } from 'vitest';
import type { LineMap as LayoutLineMap } from '../../layout/src/types.ts';
import { blockHash, lineMap, lineMapCounts, type LineMapPage } from './linemap.ts';
import { parseSyncTeX } from './synctex.ts';

// Pages laid out by hand, as TeX writes them down in SyncTeX and pdf.js reads them back. Each
// line is a line box 300 points wide, its baseline `y` points down; each word is a text item and
// an `x` record tagged with the source line TeX was reading when it set it. The line box itself
// is tagged with `box`: TeX tags a paragraph's lines with the line it ended on. 65781.76 scaled
// points are one PDF point.
const pt = (n: number) => Math.round(n * 65781.76);
const at = (x: number, y: number) => `${pt(x)},${pt(y)}`;
const HEIGHT = 792;
const ITEM_H = 10;

type Word = { t: string; line: number; up?: number };
type Line = {
  y: number;
  box: number;
  words: Word[];
  page?: number;
  long?: boolean;
  /** Its first word starts this far into its box (a paragraph's indent). */
  indent?: number;
};

/** One word a line of the source writes down, in that line. */
const w = (t: string, line: number, up?: number): Word => ({ t, line, up });

function typeset(lines: Line[]) {
  const sync = [
    'SyncTeX Version:1',
    'Input:1:/work/./main.tex',
    'Input:2:/usr/share/texlive/texmf-dist/tex/latex/base/article.cls',
    'Output:pdf',
    'Magnification:1000',
    'Unit:1',
    'Content:',
  ];
  const pages: LineMapPage[] = [];
  const count = Math.max(...lines.map((l) => l.page ?? 1));
  for (let n = 1; n <= count; n++) {
    const items: LineMapPage['items'] = [];
    // The page's own frame, a class file's: lines are inside it, it is not one.
    sync.push(`{${n}`, `[2,1:${at(72, 700)}:${pt(300)},${pt(650)},0`);
    for (const line of lines.filter((l) => (l.page ?? 1) === n)) {
      sync.push(`(1,${line.box}:${at(72, line.y)}:${pt(300)},${pt(8)},${pt(2)}`);
      let x = 72 + (line.indent ?? 0);
      for (const word of line.words) {
        const width = 5 * word.t.length;
        if (word.up) {
          // A superscript: a box of its own, raised, inside the line, with text set in it.
          const y = line.y - word.up;
          sync.push(`(1,${word.line}:${at(x, y)}:${pt(width)},${pt(5)},0`);
          sync.push(`x1,${word.line}:${at(x, y)}`, ')');
          items.push({ str: word.t, transform: [7, 0, 0, 7, x, HEIGHT - y], width, height: 7 });
        } else {
          sync.push(`x1,${word.line}:${at(x, line.y)}`, `g1,${word.line}:${at(x + width, line.y)}`);
          const long = line.long && word === line.words.at(-1) ? 400 : 0;
          items.push({
            str: word.t,
            transform: [ITEM_H, 0, 0, ITEM_H, x, HEIGHT - line.y],
            width: width + long,
            height: ITEM_H,
          });
        }
        x += width + 3;
      }
      sync.push(')');
    }
    sync.push(']', `}${n}`);
    pages.push({ view: [0, 0, 612, HEIGHT], items });
  }
  sync.push('Postamble:', '');
  return { sync: parseSyncTeX(sync.join('\n')), pages };
}

function map(src: string, lines: Line[]) {
  const { sync, pages } = typeset(lines);
  return lineMap({ revision: 'rev', sync, pages, texts: { 'main.tex': src } });
}

/** Where `word` ends in `src`, and where `next` begins after it. */
const end = (src: string, word: string) => src.indexOf(word) + word.length;
const start = (src: string, word: string) => src.indexOf(word);

test('record exact heading source beside the prose line map', () => {
  const title = '\\section[Short title]{A complete title}';
  const src = `% Comment before the heading.
${title}

Next para here.
`;
  const result = map(src, [{ y: 140, box: 4, words: [w('Next', 4), w('para', 4), w('here.', 4)] }]);
  expect(result.headings).toEqual([
    { file: 'main.tex', from: src.indexOf(title), hash: blockHash(title) },
  ]);
  expect(result.blocks).toHaveLength(1);
  expect(result.blocks[0]).toMatchObject({ kind: 'para', from: src.indexOf('Next') });
});

describe('a plain paragraph', () => {
  // Typed on lines 1 and 2, ended by the blank line 3; then another paragraph on line 4.
  const SRC = 'Alpha beta gamma delta\nepsilon zeta eta theta.\n\nNext para here.\n';
  const LINES: Line[] = [
    { y: 100, box: 3, words: [w('Alpha', 1), w('beta', 1), w('gamma', 1)] },
    { y: 112, box: 3, words: [w('delta', 1), w('epsilon', 2), w('zeta', 2)] },
    // TeX names the last words by the line it was reading when it finished them: the blank one.
    { y: 124, box: 3, words: [w('eta', 3), w('theta.', 3)] },
    { y: 148, box: 5, words: [w('Next', 4), w('para', 4), w('here.', 4)] },
  ];

  test('every line end is said as a source offset, and where the next line begins', () => {
    const result = map(SRC, LINES);
    expect(result.blocks).toHaveLength(2);
    const [block] = result.blocks;
    expect(block).toMatchObject({
      file: 'main.tex',
      from: 0,
      to: end(SRC, 'theta.'),
      kind: 'para',
      confidence: 'exact',
      hash: blockHash(SRC.slice(0, end(SRC, 'theta.'))),
    });
    expect(block.lines).toEqual([
      {
        page: 1,
        x: 72,
        y: 100,
        width: 300,
        // Its first word starts at the box's left edge: no indent.
        lead: 0,
        to: end(SRC, 'gamma'),
        next: start(SRC, 'delta'),
        hyphen: false,
        how: 'text',
      },
      // The break ate a line end of the source: the next line begins after it.
      {
        page: 1,
        x: 72,
        y: 112,
        width: 300,
        lead: 0,
        to: end(SRC, 'zeta'),
        next: start(SRC, ' eta ') + 1,
        hyphen: false,
        how: 'text',
      },
      {
        page: 1,
        x: 72,
        y: 124,
        width: 300,
        lead: 0,
        to: end(SRC, 'theta.'),
        next: null,
        hyphen: false,
        how: 'end',
      },
    ]);
    expect(result.blocks[1]).toMatchObject({ confidence: 'exact', from: start(SRC, 'Next') });
    expect(result.blocks[1].lines.map((l) => l.y)).toEqual([148]);
    expect(result.pages).toEqual([{ page: 1, width: 612, height: HEIGHT }]);
    expect(lineMapCounts(result)).toEqual({ blocks: 2, exact: 2, partial: 0 });
  });

  test('a page head set while the paragraph was read is not one of its lines', () => {
    // The paragraph runs from page 1 to page 2. TeX set page 2's head while it was reading the
    // blank line after the paragraph, so the head carries that line, and comes first on page 2.
    const result = map(SRC, [
      LINES[0],
      { y: 50, box: 3, page: 2, words: [w('Running', 3), w('head', 3)] },
      { ...LINES[1], page: 2 },
      { ...LINES[2], page: 2 },
      { ...LINES[3], page: 2 },
    ]);
    const [block] = result.blocks;
    expect(block.confidence).toBe('exact');
    expect(block.lines.map((l) => [l.page, l.y])).toEqual([
      [1, 100],
      [2, 112],
      [2, 124],
    ]);
  });

  test('text that runs past its line is not trusted', () => {
    const result = map(SRC, [LINES[0], { ...LINES[1], long: true }, LINES[2], LINES[3]]);
    expect(result.blocks[0]).toMatchObject({
      confidence: 'partial',
      why: 'a text item runs past its line',
      lines: [],
    });
  });

  test('a paragraph the PDF does not have is `none`', () => {
    const result = map(SRC, [LINES[3]]);
    expect(result.blocks[0]).toMatchObject({ confidence: 'none', lines: [] });
  });
});

test('a word TeX broke with a hyphen ends its line inside the word', () => {
  const SRC = 'Alpha beta wonderful gamma\n\n';
  const result = map(SRC, [
    { y: 100, box: 2, words: [w('Alpha', 1), w('beta', 1), w('won-', 1)] },
    { y: 112, box: 2, words: [w('derful', 1), w('gamma', 2)] },
  ]);
  const [block] = result.blocks;
  expect(block.confidence).toBe('exact');
  expect(block.lines[0]).toMatchObject({
    to: start(SRC, 'wonderful') + 3,
    next: start(SRC, 'wonderful') + 3,
    hyphen: true,
    how: 'hyphen',
  });
});

test('a hyphen that is in the source is text, not a break TeX made', () => {
  const SRC = 'Alpha beta well-known gamma\n\n';
  const result = map(SRC, [
    { y: 100, box: 2, words: [w('Alpha', 1), w('beta', 1), w('well-', 1)] },
    { y: 112, box: 2, words: [w('known', 1), w('gamma', 2)] },
  ]);
  expect(result.blocks[0].lines[0]).toMatchObject({
    to: end(SRC, 'well-'),
    next: start(SRC, 'known'),
    hyphen: false,
    how: 'text',
  });
});

describe('formulas, citations and other atoms', () => {
  const SRC = 'We take $x+1$ as the value\n\n';

  test('a line that ends with what a formula printed', () => {
    const result = map(SRC, [
      { y: 100, box: 2, words: [w('We', 1), w('take', 1), w('x+1', 1)] },
      { y: 112, box: 2, words: [w('as', 1), w('the', 1), w('value', 2)] },
    ]);
    expect(result.blocks[0].confidence).toBe('exact');
    expect(result.blocks[0].lines[0]).toMatchObject({
      to: end(SRC, '$x+1$'),
      next: start(SRC, 'as'),
      how: 'after-atom',
    });
  });

  test('a line whose next begins with what a formula printed', () => {
    const result = map(SRC, [
      { y: 100, box: 2, words: [w('We', 1), w('take', 1)] },
      { y: 112, box: 2, words: [w('x+1', 1), w('as', 1), w('the', 1), w('value', 2)] },
    ]);
    expect(result.blocks[0].confidence).toBe('exact');
    expect(result.blocks[0].lines[0]).toMatchObject({
      to: end(SRC, 'take'),
      next: start(SRC, '$x+1$'),
      how: 'before-atom',
    });
  });

  test('a line broken inside a formula cannot be said as an offset: the block is not pinned', () => {
    const result = map(SRC, [
      { y: 100, box: 2, words: [w('We', 1), w('take', 1), w('x+', 1)] },
      { y: 112, box: 2, words: [w('1', 1), w('as', 1), w('the', 1), w('value', 2)] },
    ]);
    expect(result.blocks[0]).toMatchObject({
      confidence: 'partial',
      why: 'a line end is not proven',
      lines: [],
    });
  });

  test('a whole line between two texts may be a footnote, not what an atom printed', () => {
    // The formula printed nothing that ends line 1; the line between is something else.
    const result = map(SRC, [
      { y: 100, box: 2, words: [w('We', 1), w('take', 1)] },
      { y: 112, box: 2, words: [w('x+1', 1)] },
      { y: 124, box: 2, words: [w('as', 1), w('the', 1), w('value', 2)] },
    ]);
    expect(result.blocks[0].confidence).toBe('partial');
  });
});

describe('footnotes (LINEMAP-FOOTNOTE)', () => {
  // TeX reads a footnote's words on the paragraph's own source line and sets them at the foot of
  // the page: SyncTeX names the note's line with the paragraph's line, as phd-student's PDF does.
  const SRC =
    'Rural parents travel far to a\nclinic, half a day of wages\\footnote{Based on the wage.}. Few\nasked why.\n\n';
  const BODY: Line[] = [
    { y: 100, box: 4, words: [w('Rural', 1), w('parents', 1), w('travel', 1), w('far', 1)] },
    {
      y: 112,
      box: 4,
      words: [w('to', 1), w('a', 1), w('clinic,', 2), w('half', 2), w('a', 2), w('day', 2)],
    },
    { y: 124, box: 4, words: [w('of', 2), w('wages', 2), w('2', 2, 3), w('.', 2), w('Few', 2)] },
    { y: 136, box: 4, words: [w('asked', 3), w('why.', 4)] },
  ];
  /** The note at the foot: its mark raised, then its words, all named by the source's line 2. */
  const foot = (mark: string, ...words: string[]): Line => ({
    y: 700,
    box: 2,
    words: [w(mark, 2, 3), ...words.map((t) => w(t, 2))],
  });

  test("the note's line at the foot is not the paragraph's: its own lines are proven", () => {
    const result = map(SRC, [...BODY, foot('2', 'Based', 'on', 'the', 'wage.')]);
    const [block] = result.blocks;
    expect(block).toMatchObject({ confidence: 'exact' });
    expect(block.why).toBeUndefined();
    expect(block.lines.map((l) => l.y)).toEqual([100, 112, 124, 136]);
    expect(block.lines[2]).toMatchObject({
      to: end(SRC, 'wages\\footnote{Based on the wage.}. Few'),
      how: 'text',
    });
    expect(block.lines[3]).toMatchObject({ to: SRC.indexOf('\n\n'), next: null, how: 'end' });
  });

  test('a note at the foot that begins with another mark is not proven to be this one', () => {
    const result = map(SRC, [...BODY, foot('3', 'Based', 'on', 'the', 'wage.')]);
    expect(result.blocks[0]).toMatchObject({
      confidence: 'partial',
      why: 'a footnote’s mark is not proven',
      lines: [],
    });
  });

  test("a line at the foot that is not the note's text stays, and the block is not proven", () => {
    const result = map(SRC, [...BODY, foot('2', 'Based', 'on', 'a', 'wage.')]);
    expect(result.blocks[0]).toMatchObject({
      confidence: 'partial',
      why: 'end of the block is not on its last line',
      lines: [],
    });
  });

  test("a footnote before the paragraph's last full stop: the stop is not read from the note", () => {
    // The note ends with a full stop too; the paragraph's own ends its last line.
    const src = 'What the rest of the paper\nholds\\footnote{A pilot ran.}.\n\n';
    const result = map(src, [
      { y: 100, box: 3, words: [w('What', 1), w('the', 1), w('rest', 1), w('of', 1)] },
      {
        y: 112,
        box: 3,
        words: [w('the', 1), w('paper', 1), w('holds', 2), w('1', 2, 3), w('.', 2)],
      },
      { y: 700, box: 2, words: [w('1', 2, 3), w('A', 2), w('pilot', 2), w('ran.', 2)] },
    ]);
    expect(result.blocks[0].confidence).toBe('exact');
    expect(result.blocks[0].lines.map((l) => [l.y, l.how])).toEqual([
      [100, 'text'],
      [112, 'end'],
    ]);
  });
});

test('a superscript, a box of its own inside the line, does not make a line of its own', () => {
  const SRC = 'Alpha beta$^{2}$ gamma delta\nepsilon zeta.\n\n';
  const result = map(SRC, [
    { y: 100, box: 3, words: [w('Alpha', 1), w('beta', 1), w('2', 1, 3), w('gamma', 1)] },
    { y: 112, box: 3, words: [w('delta', 1), w('epsilon', 2), w('zeta.', 3)] },
  ]);
  const [block] = result.blocks;
  expect(block.confidence).toBe('exact');
  expect(block.lines.map((l) => l.y)).toEqual([100, 112]);
  expect(block.lines[0]).toMatchObject({ to: end(SRC, 'gamma'), how: 'text' });
});

test('the items of a list are blocks of their own; a label may print anything before one', () => {
  const SRC = '\\begin{itemize}\n\\item First item text here\n\\item Second item\n\\end{itemize}\n';
  const result = map(SRC, [
    // Each item is a paragraph ended by the line after it.
    { y: 100, box: 3, words: [w('•', 2), w('First', 2), w('item', 2)] },
    { y: 112, box: 3, words: [w('text', 2), w('here', 3)] },
    { y: 124, box: 4, words: [w('•', 3), w('Second', 3), w('item', 4)] },
  ]);
  expect(result.blocks.map((b) => [b.kind, b.confidence, b.lines.length])).toEqual([
    ['item', 'exact', 2],
    ['item', 'exact', 1],
  ]);
  expect(result.blocks[0].lines[0]).toMatchObject({ to: end(SRC, 'First item'), how: 'text' });
});

test('an item whose label the PDF gives as one piece with its first words, after a paragraph TeX ended on the list’s line (P15b)', () => {
  // DAWN (corpus2/heldout/dawn-thermal), in Times: each bullet and the words after it are one
  // piece of the PDF's text, starting left of the item's line box; and the paragraph before the
  // list ends on a line TeX finished while it read `\begin{itemize}`.
  const SRC =
    'Our contributions are\nbelow.\n\\begin{itemize}\\setlength{\\itemsep}{0pt}\n' +
    '\\item First item text here\n\\item Second item\n\\end{itemize}\n';
  const result = map(SRC, [
    { y: 100, box: 2, words: [w('Our', 1), w('contributions', 1), w('are', 1)] },
    { y: 112, box: 2, words: [w('below.', 3)] },
    { y: 124, box: 4, indent: -10, words: [w('• First', 4), w('item', 4)] },
    { y: 136, box: 4, words: [w('text', 4), w('here', 5)] },
    { y: 148, box: 5, indent: -10, words: [w('• Second', 5), w('item', 6)] },
  ]);
  expect(result.blocks.map((b) => [b.kind, b.confidence, b.lines.map((l) => l.y)])).toEqual([
    ['para', 'exact', [100, 112]],
    ['item', 'exact', [124, 136]],
    ['item', 'exact', [148]],
  ]);
  // The label is printed before the item's own text on its first line.
  expect(result.blocks[1].lead).toBe(1);
  expect(result.blocks[1].lines[0]).toMatchObject({ to: end(SRC, 'First item'), how: 'text' });
});

describe('every paragraph the build saw is a block of the map, even with nothing to read', () => {
  // An unedited paper said five of its parts had "changed since the build": the map had no
  // block for them, and the page knows a block as built only by its hash in the map.
  const SRC =
    '\\newtheorem{assumption}{Assumption}\n' +
    '\n' +
    'Alpha beta gamma.\n' +
    '\n' +
    '\\verb|\\x{...}|\n' +
    '\n' +
    '\\begin{assumption}\n' +
    '  The set $X$ is finite.\n' +
    '  \\label{ass:x}\n' +
    '\\end{assumption}\n';
  const LINES: Line[] = [
    { y: 100, box: 4, words: [w('Alpha', 3), w('beta', 3), w('gamma.', 4)] },
    { y: 112, box: 6, words: [w('\\x{...}', 6)] },
    { y: 124, box: 10, words: [w('The', 8), w('set', 8), w('X', 8), w('is', 8), w('finite.', 9)] },
  ];
  const result = map(SRC, LINES);

  test('a paragraph of commands alone (\\verb|...|) is `none`, with its hash and no lines', () => {
    const at = start(SRC, '\\verb');
    const block = result.blocks.find((b) => b.from === at);
    expect(block).toMatchObject({
      confidence: 'none',
      why: 'nothing to read',
      lines: [],
      to: end(SRC, '...}|'),
      hash: blockHash('\\verb|\\x{...}|'),
    });
  });

  test("the body of the paper's own \\newtheorem is a paragraph, mapped like a lemma's", () => {
    const block = result.blocks.find((b) => b.from === start(SRC, 'The set'));
    expect(block).toMatchObject({ kind: 'para', confidence: 'exact', to: end(SRC, '{ass:x}') });
    expect(block!.lines.map((l) => l.y)).toEqual([124]);
  });

  test('a paragraph of comments alone prints nothing, and is no block', () => {
    const only = map('% a comment\n% and another\n\n', []);
    expect(only.blocks).toEqual([]);
  });
});

test('a line says how far into its box its first character is: a paragraph’s indent (G1-F27)', () => {
  const SRC = 'Alpha beta gamma\ndelta epsilon.\n\n';
  const result = map(SRC, [
    { y: 100, box: 2, indent: 15, words: [w('Alpha', 1), w('beta', 1), w('gamma', 1)] },
    { y: 112, box: 2, words: [w('delta', 2), w('epsilon.', 2)] },
  ]);
  expect(result.blocks[0].lines.map((l) => [l.x, l.lead])).toEqual([
    [72, 15],
    [72, 0],
  ]);
});

test('a map is a LineMap of the layout package, and survives JSON', () => {
  const result = map('Alpha beta gamma.\n\n', [
    { y: 100, box: 2, words: [w('Alpha', 1), w('beta', 1), w('gamma.', 2)] },
  ]);
  const layout: LayoutLineMap = result;
  expect(JSON.parse(JSON.stringify(layout))).toEqual(result);
});

test("a block's hash is the same everywhere and tells one character apart", () => {
  expect(blockHash('Alpha beta')).toMatch(/^[0-9a-f]{16}$/);
  expect(blockHash('Alpha beta')).toBe(blockHash('Alpha beta'));
  expect(blockHash('Alpha beta')).not.toBe(blockHash('Alpha betb'));
  expect(blockHash('')).not.toBe(blockHash(' '));
  // Fixed: a map made today is carried by a browser that hashes the same text tomorrow.
  expect(blockHash('Alpha beta')).toBe(blockHash(String.raw`Alpha beta`));
});

test('SyncTeX read by hand, without its boxes, is refused rather than guessed at', () => {
  expect(() =>
    lineMap({ revision: 'r', sync: { inputs: [], records: [] }, pages: [], texts: {} }),
  ).toThrow(/parseSyncTeX/);
});
