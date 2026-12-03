import { expect, test } from 'vitest';
import { pagesEnabled } from './index';

test('Pages is off unless PAGES is 1', () => {
  expect(pagesEnabled({})).toBe(false);
  expect(pagesEnabled({ PAGES: '' })).toBe(false);
  expect(pagesEnabled({ PAGES: '0' })).toBe(false);
  expect(pagesEnabled({ PAGES: ' 1 ' })).toBe(true);
  expect(() => pagesEnabled({ PAGES: 'yes' })).toThrow(/PAGES must be 1 or 0/);
});
