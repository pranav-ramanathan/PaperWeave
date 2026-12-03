import { expect, test } from 'vitest';
import * as markers from './markers.ts';

test('re-exports the marker library', () => {
  expect(typeof markers.markProject).toBe('function');
  expect(typeof markers.readMarks).toBe('function');
  expect(typeof markers.markSource).toBe('function');
});
