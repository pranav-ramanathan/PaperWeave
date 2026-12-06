// The stretch of the file's text under a selection on the page (stretch.ts, G1-F30): the source
// range under the selected words exactly, or a refusal in words. Never another place.
import { model, projector, schema } from '@paperweave/bridge';
import { parse } from '@paperweave/latex';
import type { Node as PMNode } from '@tiptap/pm/model';
import { expect, test } from 'vitest';
import { refusedWords, stretchOf } from './stretch';

const project = projector(schema);

function paper(body: string) {
  const src = `\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}\n`;
  const m = model(parse(src));
  return { src, m, doc: project(m) };
}

/** Where `words` stand in the page's document (they must be in one run of text). */
function on(doc: PMNode, words: string): { from: number; to: number } {
  let found: { from: number; to: number } | null = null;
  doc.descendants((node, pos) => {
    if (found || !node.isText) return !found;
    const i = node.text!.indexOf(words);
    if (i >= 0) found = { from: pos + i, to: pos + i + words.length };
    return false;
  });
  if (!found) throw new Error(`"${words}" is not on the page`);
  return found;
}

/** The source under a selection of `words` on the page, or the refusal. */
function under(body: string, words: string, end?: string) {
  const { src, m, doc } = paper(body);
  const a = on(doc, words);
  const b = end ? on(doc, end) : a;
  const got = stretchOf(m, doc, a.from, b.to);
  return 'refused' in got ? got : src.slice(got.from, got.to);
}

test('words selected in a paragraph are the same words in the source, at their place', () => {
  const body =
    'Predicting how tumour cells respond.\nA small population of stem-like cells in mice.';
  const { src, m, doc } = paper(body);
  const { from, to } = on(doc, 'stem-like cells in mice');
  const got = stretchOf(m, doc, from, to);
  expect(got).toEqual({
    from: src.indexOf('stem-like cells in mice'),
    to: src.indexOf('stem-like cells in mice') + 'stem-like cells in mice'.length,
  });
});

test('words in the abstract map to the abstract, not to its start', () => {
  const body = [
    '\\begin{abstract}',
    'Predicting how tumour cells respond to a drug remains difficult. Our results suggest that',
    'resistance is associated with a small population of stem-like cells in mice.',
    '\\end{abstract}',
  ].join('\n');
  expect(under(body, 'stem-like cells in mice')).toBe('stem-like cells in mice');
});

test('words after inline maths in the same paragraph are found past the formula', () => {
  const body = 'With $n = 214$ samples the rate holds at $p < 0.05$ for the held-out patients.';
  expect(under(body, 'the held-out patients')).toBe('the held-out patients');
  expect(under(body, ' samples the rate')).toBe(' samples the rate');
});

test('a caret is a place in the source, after the character it follows', () => {
  const body = 'Before $x$ after the formula.';
  const { src, m, doc } = paper(body);
  const at = on(doc, ' after').from + ' after'.length;
  const got = stretchOf(m, doc, at, at);
  const want = src.indexOf(' after the') + ' after'.length;
  expect(got).toEqual({ from: want, to: want });
});

test('a selection that takes in a formula, a citation or a reference is refused, saying why', () => {
  const body =
    'The error falls as $1/\\sqrt{n}$ grows, as shown~\\cite{a} and in Section~\\ref{s}.';
  expect(under(body, 'The error falls as ', ' grows')).toEqual({
    refused: refusedWords.built('a formula'),
  });
  expect(under(body, ' grows, as shown', ' and in Section')).toEqual({
    refused: refusedWords.built('a citation'),
  });
  expect(under(body, ' and in Section', '.')).toEqual({
    refused: refusedWords.built('a cross-reference'),
  });
});

test('a selection across a display formula is refused', () => {
  const body = 'First paragraph ends here.\n\\[ E = mc^2 \\]\nSecond paragraph starts here.';
  expect(under(body, 'ends here', 'Second paragraph')).toEqual({
    refused: refusedWords.built('a formula'),
  });
});

test('a selection from paragraph to paragraph is the source between them, blank line and all', () => {
  const body = 'First paragraph ends here.\n\nSecond paragraph starts here.';
  expect(under(body, 'ends here.', 'Second paragraph')).toBe('ends here.\n\nSecond paragraph');
});

test('a selection from a paragraph into a heading is refused: its markup is not on the page', () => {
  const body = 'A paragraph ends here.\n\n\\section{Method}\nWe start.';
  expect(under(body, 'ends here.', 'Method')).toEqual({ refused: refusedWords.blocks });
});

test('a style around the selected words stays outside, unless only part of it is selected', () => {
  const body = 'We see foo \\emph{bar} baz in it.';
  // Inside the style: the words alone, so a change keeps the emphasis.
  expect(under(body, 'bar')).toBe('bar');
  // All of the styled words and more: the style's command comes whole.
  expect(under(body, 'foo ', 'bar')).toBe('foo \\emph{bar}');
  expect(under(body, 'bar', ' baz')).toBe('\\emph{bar} baz');
  // Part of the styled words and more: the braces would be split.
  expect(under(body, 'ar', ' ba')).toEqual({ refused: refusedWords.split });
});

test('a selection on the abstract set small is its words, not \\small', () => {
  const body = [
    '\\begin{abstract}',
    '\\small',
    'Our results suggest a small population of stem-like cells in mice.',
    '\\end{abstract}',
  ].join('\n');
  expect(under(body, 'stem-like cells in mice')).toBe('stem-like cells in mice');
});
