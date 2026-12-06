import { expect, test } from 'vitest';
import { displayed, loadsAmsmath, manyLines } from './aligned';

test('a line break or an alignment at the top level is more than one line', () => {
  expect(manyLines('a &= b \\\\\n  &= c')).toBe(true);
  expect(manyLines('a = b \\\\ c = d')).toBe(true);
  expect(manyLines('a &= b')).toBe(true);
});

test('one line is one line, whatever is inside its braces and environments', () => {
  expect(manyLines('K = P H^\\top S^{-1}')).toBe(false);
  expect(manyLines('A = \\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}')).toBe(false);
  expect(manyLines('f(x) = \\begin{cases} 1 & x > 0 \\\\ 0 & \\text{else} \\end{cases}')).toBe(
    false,
  );
  expect(manyLines('\\text{R\\&D} = 5\\%')).toBe(false);
  expect(manyLines('x = \\frac{a \\\\ b}{c}')).toBe(false);
  expect(manyLines('x = 1 % a & in a comment \\\\\n')).toBe(false);
});

test('a display goes in as equation, or as align when it has more than one line', () => {
  expect(displayed(' x = 1 ')).toBe('\\begin{equation}\n  x = 1\n\\end{equation}');
  expect(displayed('a &= b \\\\\n  &= c')).toBe(
    '\\begin{align}\n  a &= b \\\\\n  &= c\n\\end{align}',
  );
});

test('whether the preamble loads amsmath, where the file has one', () => {
  const doc = (pre: string) => `\\documentclass{article}\n${pre}\n\\begin{document}\nText\n`;
  expect(loadsAmsmath(doc('\\usepackage{amsmath}'))).toBe(true);
  expect(loadsAmsmath(doc('\\usepackage[fleqn]{amsthm, amsmath}'))).toBe(true);
  expect(loadsAmsmath(doc('\\usepackage{mathtools}'))).toBe(true);
  expect(loadsAmsmath('\\documentclass[11pt]{amsart}\n\\begin{document}')).toBe(true);
  expect(loadsAmsmath(doc('\\usepackage{graphicx}'))).toBe(false);
  expect(loadsAmsmath(doc('% \\usepackage{amsmath}'))).toBe(false);
  expect(loadsAmsmath(doc('') + '\\usepackage{amsmath}')).toBe(false);
  expect(loadsAmsmath('\\section{Method}\nAn input file.')).toBeNull();
});
