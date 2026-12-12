// Footnotes at the foot (feet.ts, P15c): a note's words from its LaTeX alone, its lines' ends read
// from the PDF's lines, and how the notes are set by the body's size.
import { expect, test } from 'vitest';
import type { Bridge } from '@paperweave/bridge';
import { type Block, paginateSettled } from '@paperweave/layout';
import { cropState, matchRects, type Rect } from './crops';
import {
  drawnNotes,
  noteDocOf,
  noteEnds,
  noteRulesOf,
  noteTypeOf,
  onPrinted,
  type PrintedNote,
  printedBuild,
  printedNotes,
  setDrawn,
  setPrinted,
  ruledFeet,
} from './feet';
import type { Frame } from './sheets';

const PT = 96 / 72.27;

test("a note's words are read as running text; a list in one is not", () => {
  const doc = noteDocOf('\\footnote{Counted \\emph{after} compression, 100\\% of it.}');
  expect(doc?.type.name).toBe('paragraph');
  expect(doc?.textContent).toBe('Counted after compression, 100% of it.');
  expect(doc?.child(1).marks.map((m) => m.type.name)).toEqual(['emph']);
  expect(noteDocOf('\\footnote{\\begin{itemize}\\item one\\end{itemize}}')).toBeNull();
});

test("a note's line ends, as the PDF printed it: after spaces, inside a word with TeX's hyphen, or after the text's own", () => {
  const text =
    'The order need not be the order in which the edits were typed; it is a well-known order.';
  // The first line starts with the mark ("1"); "typed;" ends a line; "well-" is the text's hyphen.
  expect(
    noteEnds(text, [
      '1The order need not be the or-',
      'der in which the edits were typed;',
      'it is a well-',
      'known order.',
    ]),
  ).toEqual([
    { to: text.indexOf('der in'), hyphen: true },
    { to: text.indexOf('it is'), hyphen: false },
    { to: text.indexOf('known'), hyphen: false },
  ]);
  // Lines whose letters are not the note's, or a note with an atom in it: not told.
  expect(noteEnds(text, ['1The order need not be', 'something else.'])).toBeNull();
  expect(noteEnds('Size ￼ here.', ['1Size x here.'])).toBeNull();
});

test("the notes are set by LaTeX's size files: 10pt's \\footnotesize, \\skip\\footins and \\footnotesep", () => {
  const f = { size: 10 * (96 / 72) } as Frame;
  const rules = noteRulesOf(f);
  expect(rules.skip).toBeCloseTo(9 * PT, 6);
  expect(rules.sep).toBeCloseTo(6.65 * PT, 6);
  expect(rules.leading).toBeCloseTo(9.5 * PT, 6);
  // A note's first baseline is `sep` below its top and it ends on a strut's depth: k lines are k
  // leadings, as TeX stacks them.
  expect(rules.sep + rules.depth).toBeCloseTo(rules.leading, 6);
  const type = noteTypeOf(f);
  expect(type.size).toBeCloseTo(8 * PT, 6);
  // \@makefntext's 1.8em box, in cmr8's em.
  expect(type.indent).toBeCloseTo(1.8 * 1.062515 * 8 * PT, 6);
  expect(noteRulesOf({ size: 11 * (96 / 72) } as Frame).leading).toBeCloseTo(11 * PT, 6);
});

test('what the build printed of the notes: the same map until it changes, and which build it is from', () => {
  const bridge = {} as Bridge;
  // Nothing read yet: one map, asked twice. A new one at every asking is a change at every layout,
  // and the notes were set and the pages laid out again and again until the build was read.
  expect(printedNotes(bridge)).toBe(printedNotes(bridge));
  expect(printedBuild(bridge)).toBe('');
  let told = 0;
  const stop = onPrinted(bridge, () => told++);
  const note: PrintedNote = { pieces: [{ page: 1, x: 0, lines: [{ y: 600, text: '1A note.' }] }] };
  setPrinted(bridge, 'b1', new Map([['\\footnote{A note.}', note]]));
  const read = printedNotes(bridge);
  expect([printedBuild(bridge), read.size, told]).toEqual(['b1', 1, 1]);
  // A later build that printed the notes as the one before: the same lines, of that build now.
  setPrinted(bridge, 'b2', new Map([['\\footnote{A note.}', { ...note }]]));
  expect([printedBuild(bridge), printedNotes(bridge) === read, told]).toEqual(['b2', true, 1]);
  setPrinted(bridge, 'b3', new Map());
  expect([printedBuild(bridge), printedNotes(bridge).size, told]).toEqual(['b3', 0, 2]);
  stop();
});

test('a repeated note source retains its lines but has no unique baseline proof', () => {
  const bridge = {} as Bridge;
  const source = '\\footnote{Repeated text.}';
  const note: PrintedNote = {
    pieces: [{ page: 1, x: 0, lines: [{ y: 600, text: '2Repeated text.' }] }],
  };
  const available = new Map([[source, note]]);
  let told = 0;
  const stop = onPrinted(bridge, () => told++);
  const mark = { source, hash: 'note' };
  const unique = { file: 'main.tex', marks: [mark], rects: [] };
  const shared = { ...unique, marks: [mark, mark] };
  setPrinted(bridge, 'unique', available, unique);
  expect(printedNotes(bridge).get(source)).toEqual(note);

  // A second occurrence may be present even though only one could be read from this build.
  setPrinted(bridge, 'first', available, shared);
  const repeated = printedNotes(bridge);
  expect(repeated.get(source)).toEqual({ ...note, sharedSource: true });
  expect(available.get(source)).toBe(note);

  setPrinted(bridge, 'second', available, shared);
  expect(printedNotes(bridge)).toBe(repeated);
  expect(printedBuild(bridge)).toBe('second');
  expect(told).toBe(2);

  setPrinted(bridge, 'third', available, unique);
  expect(printedNotes(bridge).get(source)).toEqual(note);
  expect(told).toBe(3);
  stop();
});

test('a later identical note cannot prove room for a partially pinned list', () => {
  const bridge = {} as Bridge;
  const source = '\\footnote{Repeated text.}';
  // The earlier note was printed at 116 and 126 px. The text-key lookup kept the note printed
  // later at 164 and 174 px. The earlier note's first baseline leaves room for the original
  // two rows of the list at 67, but not for the five rows the view needs now.
  const lines = [164, 174].map((y) => ({ y: y * 0.75, text: 'Repeated text.' }));
  const found = { source, hash: 'note' };
  setPrinted(bridge, 'build', new Map([[source, { pieces: [{ page: 1, x: 0, lines }] }]]), {
    file: 'main.tex',
    marks: [found, found],
    rects: [],
  });
  const note = printedNotes(bridge).get(source)!;
  const baselines = note.sharedSource ? undefined : note.pieces[0].lines.map((l) => l.y / 0.75);
  const mark = { row: 0, lines: 2, slices: [0, 0], baselines };
  const at = (top: number) => ({ slice: 0, top });
  const blocks: Block[] = [
    { id: 'edited', kind: 'text', lines: 1, changed: true, built: 1 },
    { id: 'begin', kind: 'text', lines: 1, at: [at(10)] },
    { id: 'first mark', kind: 'text', lines: 1, at: [at(20)], notes: [mark] },
    { id: 'list', kind: 'text', lines: 5, at: [at(67), null, null, null, null], space: 4 },
    { id: 'second mark', kind: 'text', lines: 1, at: [at(87)], notes: [mark] },
    { id: 'next column', kind: 'text', lines: 1, at: [{ slice: 1, top: 0 }] },
  ];
  const page = paginateSettled(
    blocks,
    {
      leading: 10,
      club: 150,
      widow: 150,
      notes: { skip: 10, sep: 8, leading: 10, depth: 2, split: 100, stretch: 0, shrink: 0 },
    },
    { first: [{ x: 0, y: 0, height: 130 }], rest: { x: 100, y: 0, height: 176 }, cols: 2 },
  );
  expect(page.places[3].fixed).toBeUndefined();
  expect(page.tops[3]).toBe(34);
  expect(page.slices[0].bottom - page.slices[0].top).toBe(84);
  expect(page.columns.map((column) => column.feet)).toEqual([
    [{ block: 2, note: 0, from: 0, to: 2 }],
    [{ block: 4, note: 0, from: 0, to: 2 }],
  ]);
});

test('one remaining mark cannot prove which identical note it matched in an older build', () => {
  const bridge = {} as Bridge;
  const source = '\\footnote{Repeated text.}';
  const file = 'main.tex';
  const hash = 'note';
  const env = 'footnote';
  const a: Rect = {
    file,
    hash,
    env,
    n: 1,
    from: 100,
    to: 120,
    page: 1,
    x: 0,
    y: 116,
    w: 90,
    h: 20,
  };
  const b = { ...a, n: 2, from: 300, to: 320, y: 164 };
  const rects = [a, b];
  // The second mark was deleted and comments moved the first mark nearer the second old crop.
  // The hash still matches, but what the crop calls fresh is the other occurrence.
  const [pieces] = matchRects([{ file, hash, env, from: 250 }], rects);
  expect(pieces).toEqual([b]);
  expect(cropState({ pieces, hash, build: 'building' })).toBe('fresh');
  const note = { pieces: [{ page: 1, x: b.x, lines: [{ y: b.y, text: '2Repeated text.' }] }] };
  setPrinted(bridge, 'older', new Map([[source, note]]), {
    file,
    marks: [{ source, hash }],
    rects,
  });
  expect(printedNotes(bridge).get(source)).toEqual({ ...note, sharedSource: true });
});

test('two pieces of one printed note still prove its positions', () => {
  const bridge = {} as Bridge;
  const source = '\\footnote{Continued text.}';
  const file = 'main.tex';
  const hash = 'note';
  const env = 'footnote';
  const a: Rect = {
    file,
    hash,
    env,
    n: 1,
    from: 100,
    to: 120,
    page: 1,
    x: 0,
    y: 600,
    w: 90,
    h: 20,
  };
  const b = { ...a, page: 2, y: 610 };
  const otherFile = { ...a, file: 'other.tex', n: 2 };
  const otherKind = { ...a, env: 'footnotetext', n: 3 };
  const rects = [a, b, otherFile, otherKind];
  const note = {
    pieces: [a, b].map(({ page, x, y }) => ({ page, x, lines: [{ y, text: 'Continued text.' }] })),
  };
  setPrinted(bridge, 'build', new Map([[source, note]]), {
    file,
    marks: [{ source, hash }],
    rects,
  });
  expect(printedNotes(bridge).get(source)).toEqual(note);
});

test('what the notes at the foot were last drawn from: nothing, until they are drawn', () => {
  const bridge = {} as Bridge;
  expect(drawnNotes(bridge)).toEqual({ printed: null, asText: false });
  const printed = printedNotes(bridge);
  setDrawn(bridge, { printed, asText: true });
  expect(drawnNotes(bridge).printed).toBe(printed);
});

test("a column's notes have article's rule above them, but for a class whose \\footnoterule is empty", () => {
  // IEEEtran.cls: \def\footnoterule{}, in a conference paper and a journal one.
  expect(ruledFeet('\\documentclass[conference]{IEEEtran}\n\\begin{document}\n')).toBe(false);
  expect(ruledFeet('% IEEE\n\\documentclass[journal, 10pt]{IEEEtran}\n')).toBe(false);
  // Article and the classes built on it (ICML's paper is an article) keep the rule.
  expect(ruledFeet('\\documentclass{article}\n\\usepackage{icml2026}\n')).toBe(true);
  expect(ruledFeet('\\documentclass[sigconf]{acmart}\n')).toBe(true);
  // A class line put out of use is not the class; a file with none (a section) keeps the rule.
  expect(ruledFeet('% \\documentclass{IEEEtran}\n\\documentclass{article}\n')).toBe(true);
  expect(ruledFeet('\\section{Method}\nText.\n')).toBe(true);
});
