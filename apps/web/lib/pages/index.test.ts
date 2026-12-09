import { expect, test } from 'vitest';
import { pagesEnabled } from './index';

test('Pages is on unless PAGES is 0', () => {
  expect(pagesEnabled({})).toBe(true);
  expect(pagesEnabled({ PAGES: '' })).toBe(true);
  expect(pagesEnabled({ PAGES: '0' })).toBe(false);
  expect(pagesEnabled({ PAGES: ' 0 ' })).toBe(false);
  expect(pagesEnabled({ PAGES: '1' })).toBe(true);
  expect(pagesEnabled({ PAGES: ' 1 ' })).toBe(true);
  expect(() => pagesEnabled({ PAGES: 'yes' })).toThrow(/PAGES must be 1 or 0/);
});
