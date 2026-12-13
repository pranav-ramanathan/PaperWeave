import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

// The component needs the app's router and project data to render, so the rule is read from its
// source: a filename breaks at natural separators (`_`, `.`, `-`, `/`) via `<wbr />` rather than
// mid-word (`overflow-wrap:anywhere`), and never clips with `truncate` so 200% text resize keeps
// every character visible (WCAG 1.4.4).
test('a file name in the sidebar wraps at separators without mid-word breaks or clipping', () => {
  const source = readFileSync(new URL('./file-sidebar.tsx', import.meta.url), 'utf8');
  const name = source.match(/<span className="([^"]*\bfiles-name\b[^"]*)">/)?.[1] ?? '';
  expect(name.split(' ')).toEqual(
    expect.arrayContaining([
      'min-w-0',
      'flex-1',
      'whitespace-normal',
      '[overflow-wrap:break-word]',
    ]),
  );
  expect(name).not.toMatch(/anywhere|truncate/);
  expect(source).toContain('<wbr />');
  expect(source).toMatch(/title=\{f\.path\}/);
});
