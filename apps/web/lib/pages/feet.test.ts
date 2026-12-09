// Footnotes at the foot (feet.ts, P15c): a note's words from its LaTeX alone, its lines' ends read
// from the PDF's lines, and how the notes are set by the body's size.
import { expect, test } from 'vitest';
import type { Bridge } from '@paperweave/bridge';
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
