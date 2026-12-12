import { expect, test } from 'vitest';
import * as Y from 'yjs';
import { replica, textblocks } from './harness.ts';
import { checkInterleavings, interleavings, N } from './interleavings.testing.ts';

if (process.env.SEED === undefined) {
  test(`${interleavings} (odd seeds)`, () => {
    checkInterleavings(1, N, 2);
  });
}

test('a command never splits an emoji, so both replicas keep the same text', () => {
  const a = replica('ab\u{1F600}cd\n');
  const b = replica('', a.ydoc);
  const start = textblocks(a)[0].start;
  // A selection that ends between the two halves of the emoji (the editor counts UTF-16 units).
  for (const [from, to] of [
    [0, 3],
    [3, 5],
    [3, 3],
  ]) {
    a.select(start + from, start + to);
    const c = a.bridge.emphCommand(a.state);
    if (c) expect(a.bridge.applyCommand(c)).toBe('applied');
    a.check();
    Y.applyUpdate(b.ydoc, Y.encodeStateAsUpdate(a.ydoc), 'net');
    expect(b.src, `${from}-${to}`).toBe(a.src);
    expect(a.src).not.toMatch(
      /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/,
    );
  }
  // The caret between the halves: an insertion there is refused as well.
  a.select(start + 3);
  expect(a.bridge.insertCommand(a.state, '\\x')).toBeNull();
  expect(a.bridge.headingCommand(a.state, 'section', 'T')).toBeNull();
});
