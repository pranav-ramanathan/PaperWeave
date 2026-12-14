// The even seeds, in a file of their own (as the odd ones are, odd.bridge.test.ts): CI gives each
// of the bridge's long fuzz files its own runner (ci.yml, check-unit).
import { test } from 'vitest';
import { checkInterleavings, interleavings, N } from './interleavings.testing.ts';

test(interleavings, () => {
  const seed = process.env.SEED;
  if (seed === undefined) checkInterleavings(0, N, 2);
  else {
    const only = Number(seed);
    checkInterleavings(only, only + 1, 1);
  }
});
