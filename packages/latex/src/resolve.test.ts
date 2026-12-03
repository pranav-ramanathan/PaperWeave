import { describe, expect, test } from 'vitest';
import { resolvePoint, type Resolved, type TextItem } from './resolve.ts';
import type { SyncRecord, SyncTeX } from './synctex.ts';

// A page laid out by hand: rows of words, each word its own text item and its own SyncTeX glue
// record tagged with the source line that made it. Rows are 14 points apart from 100 points
// down; a word is 6 points a character wide, 3 points from the next.
const HEIGHT = 792;
type Word = { w: string; line: number; file?: number };

function layout(rows: Word[][], inputs = ['main.tex']) {
  const records: SyncRecord[] = [];
  const items: TextItem[] = [];
  const places: { x: number; y: number }[][] = [];
  rows.forEach((row, r) => {
    const y = 100 + 14 * r;
    const rec = (kind: string, file: number, line: number, x: number, w = 0, h = 0, d = 0) =>
      records.push({ page: 1, file, line, x, y, w, h, d, box: kind === '(', kind, stale: false });
    rec('(', row[0]?.file ?? 0, row[0]?.line ?? 1, 72, 450, 8, 2);
    let x = 72;
    places.push(
      row.map(({ w, line, file = 0 }) => {
        const width = 6 * [...w].length;
        rec('g', file, line, x);
        items.push({ str: w, transform: [10, 0, 0, 10, x, HEIGHT - y], width, height: 10 });
        const at = { x: x + width / 2, y: y - 3 };
        x += width + 3;
        return at;
      }),
    );
  });
  const sync: SyncTeX = { inputs, records };
  /** Resolve a click on the middle of word `i` of row `r`. */
  const click = (r: number, i: number, sources: Record<string, string>) =>
    resolvePoint(sync, 1, places[r][i].x, places[r][i].y, items, sources, { pageHeight: HEIGHT });
  return { sync, items, click };
}

const MAIN = [
  /* 1 */ '\\documentclass{article}',
  /* 2 */ '\\title{A Study}',
  /* 3 */ '\\begin{document}',
  /* 4 */ '\\maketitle',
  /* 5 */ '\\section{Intro}\\label{sec:intro}',
  /* 6 */ 'We use $x+y$ here, e.g. in Fig.~\\ref{fig:a}. See \\cite{knuth} now.',
  /* 7 */ 'The cat sat. The dog ran on the mat. The cat ran on the rug.',
  /* 8 */ 'A final word on hyphenation.',
  /* 9 */ '',
  /* 10 */ '\\begin{equation}',
  /* 11 */ '  E = mc^2',
  /* 12 */ '\\end{equation}',
  /* 13 */ '\\begin{figure}',
  /* 14 */ '  \\caption{A nice caption here.}',
  /* 15 */ '\\end{figure}',
  /* 16 */ 'Twice twice here.',
  /* 17 */ '\\end{document}',
  '',
].join('\n');
const SOURCES = { 'main.tex': MAIN };

const words = (line: number, ...ws: string[]): Word[] => ws.map((w) => ({ w, line }));
const PAGE = layout([
  /* 0 */ words(4, 'A', 'Study'),
  /* 1 */ words(5, '1', 'Intro'),
  /* 2 */ words(
    6,
    'We',
    'use',
    'x',
    '+',
    'y',
    'here,',
    'e.g.',
    'in',
    'Fig.',
    '3.',
    'See',
    '[1]',
    'now.',
  ),
  /* 3 */ words(7, 'The', 'cat', 'sat.', 'The', 'dog', 'ran', 'on', 'the', 'mat.'),
  /* 4 */ words(7, 'The', 'cat', 'ran', 'on', 'the', 'rug.'),
  /* 5 */ words(8, 'A', 'ﬁnal', 'word', 'on', 'hy-'),
  /* 6 */ words(8, 'phenation.'),
  /* 7 */ words(11, 'E', '=', 'mc', '2', '(1)'),
  /* 8 */ words(14, 'Figure', '1:', 'A', 'nice', 'caption', 'here.'),
]);
const click = (r: number, i: number, sources: Record<string, string> = SOURCES) =>
  PAGE.click(r, i, sources);

const piece = (r: Resolved) => ('refused' in r ? r : { kind: r.kind, text: r.text });
const refused = (r: Resolved) => ('refused' in r ? r.why : `resolved: ${r.kind} ${r.text}`);

describe('each kind of piece', () => {
  test('inline maths', () => {
    expect(piece(click(2, 2))).toEqual({ kind: 'math', text: '$x+y$' });
    expect(piece(click(2, 3))).toEqual({ kind: 'math', text: '$x+y$' });
  });

  test('displayed maths', () => {
    expect(piece(click(7, 2))).toEqual({
      kind: 'display',
      text: '\\begin{equation}\n  E = mc^2\n\\end{equation}',
    });
  });

  test('a citation, from the number it printed and the words around it', () => {
    expect(piece(click(2, 11))).toEqual({ kind: 'cite', text: '\\cite{knuth}' });
  });

  test('a reference, likewise', () => {
    expect(piece(click(2, 9))).toEqual({ kind: 'ref', text: '\\ref{fig:a}' });
  });

  test('a heading: its title', () => {
    const r = click(1, 1);
    expect(piece(r)).toEqual({ kind: 'heading', text: 'Intro' });
    // Offsets are into the file's text.
    if (!('refused' in r)) expect(MAIN.slice(r.from, r.to)).toBe('Intro');
    expect(r).toMatchObject({ file: 'main.tex' });
  });

  test('a caption', () => {
    expect(piece(click(8, 3))).toEqual({ kind: 'caption', text: 'A nice caption here.' });
  });

  test('a sentence of prose, not split at e.g. or Fig.', () => {
    expect(piece(click(3, 4))).toEqual({ kind: 'sentence', text: 'The dog ran on the mat.' });
    expect(piece(click(2, 0))).toEqual({
      kind: 'sentence',
      text: 'We use $x+y$ here, e.g. in Fig.~\\ref{fig:a}.',
    });
    expect(piece(click(2, 12))).toEqual({ kind: 'sentence', text: 'See \\cite{knuth} now.' });
  });
});

describe('finding the word', () => {
  test('a word twice on its line is told apart by its neighbours', () => {
    expect(piece(click(3, 1))).toEqual({ kind: 'sentence', text: 'The cat sat.' });
    expect(piece(click(4, 1))).toEqual({ kind: 'sentence', text: 'The cat ran on the rug.' });
    expect(piece(click(4, 0))).toEqual({ kind: 'sentence', text: 'The cat ran on the rug.' });
  });

  test('a word cut by a hyphen at the end of a line, from either half', () => {
    const whole = { kind: 'sentence', text: 'A final word on hyphenation.' };
    expect(piece(click(5, 4))).toEqual(whole);
    expect(piece(click(6, 0))).toEqual(whole);
  });

  test('a ligature is the letters it stands for', () => {
    expect(piece(click(5, 1))).toEqual({ kind: 'sentence', text: 'A final word on hyphenation.' });
  });

  test('an accent typed as a command matches the accented letter', () => {
    const page = layout([words(2, 'The', 'café', 'opened.')]);
    const src = "\\begin{document}\nThe caf\\'e opened.\n\\end{document}\n";
    expect(piece(page.click(0, 1, { 'main.tex': src }))).toEqual({
      kind: 'sentence',
      text: "The caf\\'e opened.",
    });
  });

  test('a heading set in capitals still matches', () => {
    const page = layout([words(2, '2', 'RELATED', 'WORK')]);
    const src = '\\begin{document}\n\\section{Related Work}\n\\end{document}\n';
    expect(piece(page.click(0, 1, { 'main.tex': src }))).toEqual({
      kind: 'heading',
      text: 'Related Work',
    });
  });

  test('the page height can be left to be worked out', () => {
    const r = resolvePoint(PAGE.sync, 1, 72 + 3, 100 + 14 * 3 - 3, PAGE.items, SOURCES);
    expect(piece(r)).toEqual({ kind: 'sentence', text: 'The cat sat.' });
  });
});

describe('refusals', () => {
  test('nothing of SyncTeX near the point', () => {
    const r = resolvePoint(PAGE.sync, 1, 300, 700, PAGE.items, SOURCES, { pageHeight: HEIGHT });
    expect(refused(r)).toBe('no SyncTeX record near the point');
    expect(refused(resolvePoint(PAGE.sync, 2, 80, 97, PAGE.items, SOURCES))).toBe(
      'no SyncTeX record near the point',
    );
  });

  test('a line of text with no word at the point', () => {
    const r = resolvePoint(PAGE.sync, 1, 500, 139, PAGE.items, SOURCES, { pageHeight: HEIGHT });
    expect(refused(r)).toBe('no text at the point');
  });

  test('the bibliography BibTeX wrote', () => {
    const page = layout([[{ w: 'Knuth', line: 3, file: 1 }]], ['main.tex', 'main.bbl']);
    const r = page.click(0, 0, SOURCES);
    expect(r).toEqual({ refused: true, why: 'generated: bibliography', file: 'main.bbl', line: 3 });
  });

  test('a word the line does not hold: macro output', () => {
    expect(refused(click(8, 0))).toBe('word not on its source line (macro output)');
  });

  test('a number LaTeX worked out: a section or equation number', () => {
    const number =
      'number or label rendering (\\ref or \\cite output, or a section or equation number)';
    expect(refused(click(1, 0))).toBe(number);
    expect(refused(click(7, 4))).toBe(number);
  });

  test('the preamble', () => {
    const page = layout([words(2, 'A', 'Study')]);
    expect(refused(page.click(0, 1, SOURCES))).toBe('preamble');
  });

  test('what \\maketitle set', () => {
    expect(refused(click(0, 1))).toBe('title block (\\maketitle output)');
    // A title typed after \begin{document} is not prose either.
    const src = '\\begin{document}\n\\title{A Study}\n\\maketitle\n\\end{document}\n';
    const page = layout([words(2, 'A', 'Study')]);
    expect(refused(page.click(0, 1, { 'main.tex': src }))).toBe('title block (\\maketitle output)');
  });

  test('the same word twice with nothing beside it to tell which', () => {
    const page = layout([words(2, 'twice')]);
    const src = '\\begin{document}\nTwice twice here.\n\\end{document}\n';
    expect(refused(page.click(0, 0, { 'main.tex': src }))).toBe('ambiguous');
    // With its neighbours on the page, the same word is found.
    const both = layout([words(2, 'Twice', 'twice', 'here.')]);
    expect(piece(both.click(0, 1, { 'main.tex': src }))).toEqual({
      kind: 'sentence',
      text: 'Twice twice here.',
    });
  });
});

describe('where a sentence ends: a comment or a command after the full stop ends it', () => {
  const sentenceAt = (src: string, rows: Word[][], r: number, i: number) =>
    piece(layout(rows).click(r, i, { 'main.tex': src }));

  test('a comment after the period, on the same line, then the next sentence', () => {
    const src = [
      '\\begin{document}',
      'We compare two types \\cite{nicolaescu2016,shapiro2011}. % TODO: add a third citation',
      'We call our prototype Weave.',
      '\\end{document}',
      '',
    ].join('\n');
    const rows = [
      words(2, 'We', 'compare', 'two', 'types', '[1,', '2].'),
      words(3, 'We', 'call', 'our', 'prototype', 'Weave.'),
    ];
    expect(sentenceAt(src, rows, 0, 1)).toEqual({
      kind: 'sentence',
      text: 'We compare two types \\cite{nicolaescu2016,shapiro2011}.',
    });
    expect(sentenceAt(src, rows, 1, 3)).toEqual({
      kind: 'sentence',
      text: 'We call our prototype Weave.',
    });
  });

  test('a comment after a sentence that ends the line, then a sentence on the next line', () => {
    const src = [
      '\\begin{document}',
      'Edits are lost in whitespace changes. % This is the problem statement; keep it short.',
      'Reviewers then see a diff of everything.',
      '\\end{document}',
      '',
    ].join('\n');
    const rows = [
      words(2, 'Edits', 'are', 'lost', 'in', 'whitespace', 'changes.'),
      words(3, 'Reviewers', 'then', 'see', 'a', 'diff', 'of', 'everything.'),
    ];
    expect(sentenceAt(src, rows, 0, 4)).toEqual({
      kind: 'sentence',
      text: 'Edits are lost in whitespace changes.',
    });
    expect(sentenceAt(src, rows, 1, 4)).toEqual({
      kind: 'sentence',
      text: 'Reviewers then see a diff of everything.',
    });
  });

  test('the last sentence of an abstract, without the \\keywords after it', () => {
    const src = [
      '\\begin{document}',
      '\\begin{abstract}',
      'We study merging. The method is fast.',
      '\\keywords{merging \\and editing}',
      '\\end{abstract}',
      '\\end{document}',
      '',
    ].join('\n');
    const rows = [words(3, 'We', 'study', 'merging.', 'The', 'method', 'is', 'fast.')];
    expect(sentenceAt(src, rows, 0, 4)).toEqual({ kind: 'sentence', text: 'The method is fast.' });
  });

  test('a sentence followed by a block of comments, then more prose', () => {
    const src = [
      '\\begin{document}',
      'A sequence is a finite list.',
      '% A note to the authors:',
      '% check the definition below.',
      'Its length is the number of entries.',
      '\\end{document}',
      '',
    ].join('\n');
    const rows = [
      words(2, 'A', 'sequence', 'is', 'a', 'finite', 'list.'),
      words(5, 'Its', 'length', 'is', 'the', 'number', 'of', 'entries.'),
    ];
    expect(sentenceAt(src, rows, 0, 1)).toEqual({
      kind: 'sentence',
      text: 'A sequence is a finite list.',
    });
    expect(sentenceAt(src, rows, 1, 1)).toEqual({
      kind: 'sentence',
      text: 'Its length is the number of entries.',
    });
  });
});
