import { schema } from '@paperweave/bridge';
import { EditorState } from '@tiptap/pm/state';
import { expect, test } from 'vitest';
import type { Rect } from './crops';
import { cropPositions, historyPins, keepUnchangedPins, restoredCrop } from './history-pins';
import type { Pin } from './settle';

const docOf = (...text: string[]) =>
  schema.topNodeType.create(
    null,
    text.map((line) => schema.nodes.paragraph!.create(null, schema.text(line))),
  );

const pin: Pin = {
  build: 'original',
  ends: [],
  lines: [{ page: 1, x: 100, y: 220, width: 300 }],
};

test('an exact undo rebinds the old pin to a newly projected paragraph', () => {
  const history = historyPins();
  const original = docOf('Unchanged paragraph.');
  const live = {
    pins: new WeakMap([[original.child(0), pin]]),
    built: new WeakSet([original.child(0)]),
  };
  history.remember('original source', original, live);

  const moved = { ...pin, build: 'intermediate', lines: [{ ...pin.lines![0]!, y: 240 }] };
  live.pins.set(original.child(0), moved);
  live.built.delete(original.child(0));
  const restored = docOf('Unchanged paragraph.');
  const restoredPins = history.restore('original source', restored);
  expect(restoredPins?.pins.get(restored.child(0))).toBe(pin);
  expect(restoredPins?.built.has(restored.child(0))).toBe(true);
  expect(live.pins.get(original.child(0))).toBe(moved);
  expect(history.restore('different source', restored)).toBeUndefined();
  expect(history.restore('original source', docOf('Different projection.'))).toBeUndefined();
});

test('history keeps the three latest proved states and can invalidate all of them', () => {
  const history = historyPins();
  const doc = docOf('Unchanged paragraph.');
  const drawing = { pins: new WeakMap([[doc.child(0), pin]]), built: new WeakSet<typeof doc>() };
  for (const source of ['one', 'two', 'three', 'four']) history.remember(source, doc, drawing);
  expect(history.restore('one', doc)).toBeUndefined();
  expect(history.restore('two', doc)).toBeDefined();
  history.clear();
  expect(history.restore('four', doc)).toBeUndefined();
});

test('typing below a restored paragraph drops only the changed paragraph’s proof', () => {
  const doc = docOf('Restored paragraph.', 'Later paragraph.');
  const first = doc.child(0);
  const later = doc.child(1);
  const drawing = {
    pins: new WeakMap([
      [first, pin],
      [later, pin],
    ]),
    built: new WeakSet([first, later]),
  };
  const tr = EditorState.create({ doc }).tr.insertText('Edited ', first.nodeSize + 1);

  expect(keepUnchangedPins(drawing, doc, tr.doc, tr.mapping)).toBe(true);
  expect(drawing.pins.get(tr.doc.child(0))).toBe(pin);
  expect(drawing.built.has(tr.doc.child(0))).toBe(true);
  expect(drawing.pins.has(later)).toBe(false);
  expect(drawing.built.has(later)).toBe(false);
  expect(drawing.pins.has(tr.doc.child(1))).toBe(false);
});

test('undo places a source-matching crop below the restored rows', () => {
  const old: Rect = {
    file: 'main.tex',
    from: 50,
    to: 100,
    hash: 'verbatim-source',
    env: 'verbatim',
    n: 0,
    page: 1,
    x: 300,
    y: 660,
    w: 220,
    h: 18,
  };
  const live = { ...old, from: 65, to: 115, y: 610 };
  const history = historyPins();
  const doc = docOf('Restored paragraph.');
  history.remember('original', doc, {
    pins: new WeakMap([[doc.child(0), pin]]),
    built: new WeakSet([doc.child(0)]),
    crops: cropPositions([old]),
  });
  const crops = history.restore('original', doc)?.crops;

  expect(restoredCrop(crops, live)?.y).toBe(660);
  expect(live.y).toBe(610);
  expect(restoredCrop(crops, { ...live, hash: 'different' })).toBeUndefined();
  expect(restoredCrop(crops, { ...live, h: 20 })).toBeUndefined();
  expect(restoredCrop(cropPositions([old, { ...old, y: 100 }]), live)).toBeUndefined();
});
