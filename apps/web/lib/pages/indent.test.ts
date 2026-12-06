// Pages: a paragraph after a display (G1-F27, phd-student 4). The source had a blank line after
// `\end{equation}`, so the PDF indented "where" as a new paragraph; the page drew it flush and
// said it matched. TeX's own reading of the source between them decides.
import { expect, test } from 'vitest';
import { startsParagraph } from './features/maths';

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
