// How a display is given its room (math.ts, G1-F3): the box KaTeX drew, in whole body lines, and
// measured again once the faces change, so that a display measured before its fonts arrived does
// not keep the room it was given then.
import { expect, test } from 'vitest';
import { reservedRows, sizeCache } from './math';

test('a display reserves whole lines, never less than the box KaTeX drew', () => {
  expect(reservedRows(40.2, 27)).toBe(2);
  expect(reservedRows(54, 27)).toBe(2);
  expect(reservedRows(54.01, 27)).toBe(3);
  expect(reservedRows(0, 27)).toBe(1);
  for (const h of [1, 26.9, 27, 27.1, 80, 81.5, 300])
    expect(reservedRows(h, 27) * 27).toBeGreaterThanOrEqual(h);
});

test('a size is measured once for as long as the faces are the same', () => {
  const sized = sizeCache(() => 0);
  let measured = 0;
  const make = () => ++measured * 10;
  expect(sized('h', 'x^2', make)).toBe(10);
  expect(sized('h', 'x^2', make)).toBe(10);
  expect(sized('w', 'x^2', make)).toBe(20);
  expect(measured).toBe(2);
});

test('a size measured before a face arrived is measured again after it', () => {
  let version = 0;
  let katex = 'fallback face';
  const sized = sizeCache(() => version);
  const height = () => sized('h', 'L = t', () => (katex === 'fallback face' ? 31 : 44));
  expect(height()).toBe(31);
  // The face loads: the page is told (`loadingdone`), and the version moves on.
  katex = 'KaTeX face';
  expect(height()).toBe(31);
  version++;
  expect(height()).toBe(44);
  expect(reservedRows(height(), 27)).toBe(2);
});

test('the cache keeps to its limit', () => {
  const sized = sizeCache(() => 0, 3);
  for (let i = 0; i < 10; i++) sized('h', `s${i}`, () => i);
  let again = 0;
  sized('h', 's0', () => ++again);
  expect(again).toBe(1);
});
