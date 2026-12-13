import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

// The component needs the app's router and project data to render, so the rule is read from its
// source: a filename is never broken inside a word across two rows (`example_pape` / `r.tex`). It
// is one row, cut with an ellipsis, and the row's `title` (the whole path) says the rest.
test('a file name in the sidebar is one row, never broken inside a word', () => {
  const source = readFileSync(new URL('./file-sidebar.tsx', import.meta.url), 'utf8');
  const name = source.match(/<span className="([^"]*\bfiles-name\b[^"]*)">/)?.[1] ?? '';
  expect(name.split(' ')).toEqual(expect.arrayContaining(['min-w-0', 'flex-1', 'truncate']));
  expect(name).not.toMatch(/overflow-wrap|break-/);
  expect(source).toMatch(/title=\{f\.path\}/);
});
