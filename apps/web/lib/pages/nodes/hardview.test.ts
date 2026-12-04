// Which raw blocks are hard blocks (hardview.ts, P31): the environments and printing commands the
// build draws a rectangle for, not the paper's setup.
import { schema } from '@paperweave/bridge';
import { expect, test } from 'vitest';
import { envOf, isHard } from './hardview';

const raw = (src: string) => schema.nodes.raw_block!.create({ src });

test('the environment or command a block starts with', () => {
  expect(envOf('\\begin{tikzpicture}[scale=2]\n\\end{tikzpicture}')).toBe('tikzpicture');
  expect(envOf('  \\begin{algorithm*}\n\\end{algorithm*}')).toBe('algorithm*');
  expect(envOf('\\maketitle')).toBe('maketitle');
  expect(envOf('plain words')).toBe('');
});

test('environments and printing commands are hard; the preamble and the end are not', () => {
  expect(isHard(raw('\\begin{tikzpicture}\n\\end{tikzpicture}'))).toBe(true);
  expect(isHard(raw('\\begin{callout}\nx\n\\end{callout}'))).toBe(true);
  expect(isHard(raw('\\maketitle'))).toBe(true);
  expect(isHard(raw('\\bibliography{refs}'))).toBe(true);
  expect(isHard(raw('\\documentclass{article}\n\\usepackage{tikz}\n\\begin{document}'))).toBe(
    false,
  );
  expect(isHard(raw('\\end{document}\n'))).toBe(false);
  expect(isHard(raw('\\begin{document}'))).toBe(false);
  expect(
    isHard(schema.nodes.math_block!.create({ src: '\\begin{equation}x\\end{equation}' })),
  ).toBe(false);
});
