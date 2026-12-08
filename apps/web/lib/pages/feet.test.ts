// Footnotes at the foot (feet.ts, P15c): a note's words from its LaTeX alone, its lines' ends read
// from the PDF's lines, and how the notes are set by the body's size.
import { expect, test } from 'vitest';
import { noteDocOf, noteEnds, noteRulesOf, noteTypeOf } from './feet';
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
