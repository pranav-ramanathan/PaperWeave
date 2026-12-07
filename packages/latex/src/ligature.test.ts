import { expect, test } from 'vitest';
import { ligatures } from './ligature.ts';

/** What the run prints: each ligature as its one character, plain text as it is. */
const printed = (src: string, straight = false) =>
  ligatures(src, 0, src.length, straight)
    .map(([s, e, ch]) => ch ?? src.slice(s, e))
    .join('');

test("single quotes and apostrophes print curly, as TeX sets ` and ' (QUOTES)", () => {
  expect(printed("don't")).toBe('don’t');
  expect(printed("`word'")).toBe('‘word’');
  // Doubled, they are still the double quotes; in T1 too.
  expect(printed("``a'' and `b'")).toBe('“a” and ‘b’');
  expect(printed("it's `x'", true)).toBe('it’s ‘x’');
});
