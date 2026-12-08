// Theorems as one block, and footnotes (regions.ts, G1-F8).
import { schema } from '@paperweave/bridge';
import type { Node as PMNode } from '@tiptap/pm/model';
import { expect, test } from 'vitest';
import {
  closesTheorem,
  footMark,
  isFootnote,
  opens,
  regionsOf,
  theoremRegions,
  theoremsOf,
} from './regions';

const raw = (src: string) => schema.nodes.raw_block!.create({ src });
const para = (text: string) => schema.nodes.paragraph!.create(null, schema.text(text));
const doc = (...blocks: PMNode[]) => schema.nodes.doc!.create(null, blocks);
const T = theoremsOf(['observation']);

test('a theorem the parser reads through is opened by its \\begin line alone', () => {
  expect(opens(raw('\\begin{lemma}'), T)).toBe('lemma');
  expect(opens(raw('\\begin{theorem}[Uniform bound]'), T)).toBe('theorem');
  expect(opens(raw('\\begin{observation}'), T)).toBe('observation');
  // Kept whole by the parser: a hard block like any other.
  expect(opens(raw('\\begin{lemma}\nx\n\\end{lemma}'), T)).toBeNull();
  expect(opens(raw('\\begin{abstract}'), T)).toBeNull();
  expect(opens(raw('\\begin{tikzpicture}'), T)).toBeNull();
  expect(opens(para('\\begin{lemma}'), T)).toBeNull();
});

test('the theorems of a document: their \\begin and \\end, outermost only, closed only', () => {
  const d = doc(
    para('Before.'),
    raw('\\begin{lemma}'),
    para('Body.'),
    raw('\\end{lemma}'),
    raw('\\begin{theorem}'),
    raw('\\begin{proof}'),
    para('Inside.'),
    raw('\\end{proof}'),
    raw('\\end{theorem}'),
    raw('\\begin{remark}'),
    para('Never closed.'),
  );
  expect(regionsOf(d, T)).toEqual([
    { env: 'lemma', first: 1, last: 3 },
    { env: 'theorem', first: 4, last: 8 },
  ]);
});

test('a footnote is an inline atom, and its mark is the one its text starts with in the PDF', () => {
  const atom = (src: string) => schema.nodes.raw_inline!.create({ src });
  expect(isFootnote(atom('\\footnote{The noise.}'))).toBe(true);
  expect(isFootnote(atom('\\footnote[3]{x}'))).toBe(true);
  expect(isFootnote(atom('\\footnotesize'))).toBe(false);
  expect(isFootnote(atom('\\thanks{x}'))).toBe(false);
  expect(footMark('1 The noise is Gaussian.')).toBe('1');
  expect(footMark('12 Twelve.')).toBe('12');
  expect(footMark('* A star.')).toBe('*');
  expect(footMark('The noise, with no mark.')).toBeNull();
  expect(footMark('')).toBeNull();
});

test('every theorem of a document, nested ones too, and their \\end lines (P32)', () => {
  const d = doc(
    para('Before.'),
    raw('\\begin{theorem}'),
    raw('\\begin{proof}'),
    para('Inside.'),
    raw('\\end{proof} % checked'),
    raw('\\end{theorem}'),
    raw('\\end{lemma}'),
    raw('\\begin{remark}'),
    para('Never closed.'),
  );
  expect(theoremRegions(d, T)).toEqual([
    { env: 'proof', first: 2, last: 4 },
    { env: 'theorem', first: 1, last: 5 },
  ]);
  expect(closesTheorem(raw('\\end{proof} % checked'), T)).toBe(true);
  expect(closesTheorem(raw('\\end{observation}'), T)).toBe(true);
  expect(closesTheorem(raw('\\end{tikzpicture}'), T)).toBe(false);
  expect(closesTheorem(para('\\end{lemma}'), T)).toBe(false);
});
