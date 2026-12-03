import { expect, test } from 'vitest';
import { makeEditMap } from './editmap.ts';

test('joins decoded offsets and retains only matching pages with plain items', () => {
  const item = { str: 'x', transform: [10, 0, 0, 10, 20, 30], width: 5, height: 10 };
  const page = { view: [0, 0, 100, 100] as [number, number, number, number], items: [item] };
  const map = makeEditMap(
    [
      {
        id: 7,
        kind: 'math',
        page: 1,
        box: { x0: 20, y0: 30, x1: 25, y1: 30 },
        thepage: '1',
        dupes: 0,
        start: { page: 1, x: 20, y: 30 },
        end: { page: 1, x: 25, y: 30 },
        multiline: false,
      },
    ],
    [{ id: 7, kind: 'math', file: 'sections/body.tex', from: 12, to: 15 }],
    [page, page, page],
    [structuredClone(page), { ...page, items: [{ ...item, width: 6 }] }],
  );
  expect(map.marks[0]).toMatchObject({ file: 'sections/body.tex', from: 12, to: 15 });
  expect(Object.keys(map.pages)).toEqual(['1']);
  expect(map.pages['1']).toEqual(page);
});

test('leaves out a rotated or scaled page, and stores no rotation on a page it keeps', () => {
  const item = { str: 'x', transform: [10, 0, 0, 10, 20, 30], width: 5, height: 10 };
  const page = { view: [0, 0, 100, 100] as [number, number, number, number], items: [item] };
  const map = makeEditMap(
    [],
    [],
    [
      { ...page, rotate: 0, userUnit: 1 },
      { ...page, rotate: 90, userUnit: 1 },
      { ...page, rotate: 360, userUnit: 1 },
      { ...page, rotate: 0, userUnit: 2 },
      { ...page, rotate: 270 },
    ],
    [page, page, page, page, page],
  );
  expect(Object.keys(map.pages)).toEqual(['1', '3']);
  expect(map.pages['1']).toEqual(page);
  expect(Object.keys(map.pages['3'])).toEqual(['view', 'items']);
});
