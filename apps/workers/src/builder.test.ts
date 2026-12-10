import { PRELUDE } from '@paperweave/latex';
import { expect, test } from 'vitest';
import { buildKey } from './builder.ts';

test('a build made with another prelude is not reused: the cache key holds the prelude', () => {
  // A build is reused for every later request with its key, its log with it, and a paper's look
  // is made from that log (apps/workers/src/pagesjobs.ts makeLook). A build made before the
  // prelude printed the list lengths has none in its log: the look made from it after the change
  // would set half a line around every list, and keep it through every body edit (the look's key
  // holds no body). So the prelude TeX runs is part of what a build is cached under.
  const older = PRELUDE.replace(/\|topsep=[^|]*/, '');
  expect(older).not.toBe(PRELUDE);
  expect(buildKey('content', 'image', older)).not.toBe(buildKey('content', 'image'));
  // The same prelude, content and image: the same key.
  expect(buildKey('content', 'image', PRELUDE)).toBe(buildKey('content', 'image'));
  expect(buildKey('other', 'image')).not.toBe(buildKey('content', 'image'));
  expect(buildKey('content', 'other')).not.toBe(buildKey('content', 'image'));
});
