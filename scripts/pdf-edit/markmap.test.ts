import { expect, test } from 'vitest';
import * as markmap from './markmap.ts';

test('re-exports the markmap library', () => {
  expect(typeof markmap.lookup).toBe('function');
  expect(typeof markmap.pageMatches).toBe('function');
  expect(typeof markmap.comparePage).toBe('function');
});
