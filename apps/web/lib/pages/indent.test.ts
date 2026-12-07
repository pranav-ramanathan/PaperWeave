// Pages: a paragraph after a display (G1-F27, phd-student 4). The source had a blank line after
// `\end{equation}`, so the PDF indented "where" as a new paragraph; the page drew it flush and
// said it matched. TeX's own reading of the source between them decides.
import type { Node as PMNode } from '@tiptap/pm/model';
import { expect, test } from 'vitest';
import { startsParagraph } from './features/maths';
import { flushOf } from './indent';

test('a blank line or \\par between a display and the text starts a paragraph', () => {
  expect(startsParagraph('\n\n', 'where $d$ is')).toBe(true);
  expect(startsParagraph('\n  \t\n', 'where')).toBe(true);
  expect(startsParagraph(' \\par ', 'where')).toBe(true);
  // A comment's line end is eaten with it; the blank line after it is still one.
  expect(startsParagraph('% note\n\n', 'where')).toBe(true);
});

test('the display’s sentence going on is not a new paragraph', () => {
  expect(startsParagraph('\n', 'where')).toBe(false);
  expect(startsParagraph('%\n', 'where')).toBe(false);
  // A line with only a comment on it is not an empty line.
  expect(startsParagraph('\n% note\n', 'where')).toBe(false);
  expect(startsParagraph('% \\par\n', 'where')).toBe(false);
  expect(startsParagraph(' ', 'where')).toBe(false);
  expect(startsParagraph('\n', '\\parbox')).toBe(false);
  // `\noindent` sets it flush however it starts.
  expect(startsParagraph('\n\n', '\\noindent where')).toBe(false);
});

// F27-INDENT: \noindent, and the text after a list, are flush as TeX prints them.
const node = (name: string, first?: { name: string; src?: string }) =>
  ({
    type: { name },
    firstChild: first && { type: { name: first.name }, attrs: { src: first.src ?? '' } },
  }) as unknown as PMNode;
const after = (name: string) => ({ kind: 'text', node: node(name) });
const para = node('paragraph', { name: 'text' });

test('a paragraph that opens with \\noindent is flush wherever it is', () => {
  const noindent = node('paragraph', { name: 'raw_inline', src: '\\noindent' });
  expect(flushOf(after('paragraph'), noindent, () => true)).toBe(true);
  expect(
    flushOf(
      after('paragraph'),
      node('paragraph', { name: 'raw_inline', src: '\\noindentx' }),
      () => true,
    ),
  ).toBe(false);
});

test('after a list the text goes on flush, unless the source starts a paragraph there', () => {
  expect(flushOf(after('list'), para, () => false)).toBe(true);
  expect(flushOf(after('list'), para, () => true)).toBe(false);
  // As before: after a display the same; after a paragraph, indented; first and after a heading, flush.
  expect(flushOf(after('math_block'), para, () => false)).toBe(true);
  expect(flushOf(after('paragraph'), para, () => false)).toBe(false);
  expect(flushOf(null, para, () => false)).toBe(true);
  expect(flushOf({ kind: 'heading', node: node('heading') }, para, () => false)).toBe(true);
});

test('a list followed by text with a blank line between starts a paragraph', () => {
  expect(startsParagraph('\n\n', 'Then')).toBe(true);
  expect(startsParagraph('\n', 'which')).toBe(false);
});
