// The comments and proposals panels read their lists only when the build pane's poll says the
// paper's marks have moved (builds.ts), not on a timer of their own: an editor left open asks
// for them once, and again only when someone comments or proposes.
import { afterEach, expect, test } from 'vitest';
import { setMarks, whenMarked } from './builds';

const settled = () => new Promise<void>((r) => setTimeout(r, 0));
afterEach(() => setMarks(null));

test('a list is read once, and not again at polls that find the marks as they were', async () => {
  setMarks({ edits: 'e1', review: 'r1' });
  let reads = 0;
  const stop = whenMarked(async () => void reads++);
  await settled();
  // Six polls, thirty seconds of a paper nobody touches.
  for (let i = 0; i < 6; i++) {
    setMarks({ edits: 'e1', review: 'r1' });
    await settled();
  }
  expect(reads).toBe(1);
  // Someone comments: the review mark moves, and the list is read again, once.
  setMarks({ edits: 'e1', review: 'r2' });
  await settled();
  setMarks({ edits: 'e1', review: 'r2' });
  await settled();
  expect(reads).toBe(2);
  // The text moves (an edit can move what a comment is anchored to): read again.
  setMarks({ edits: 'e2', review: 'r2' });
  await settled();
  expect(reads).toBe(3);
  stop();
  setMarks({ edits: 'e3', review: 'r3' });
  await settled();
  expect(reads).toBe(3);
});

test('a read that got no answer is tried again at the next poll, though nothing moved', async () => {
  setMarks({ edits: 'e1', review: 'r1' });
  const answers = [false, true];
  let reads = 0;
  const stop = whenMarked(async () => answers[reads++]);
  await settled();
  expect(reads).toBe(1);
  setMarks({ edits: 'e1', review: 'r1' });
  await settled();
  expect(reads).toBe(2);
  setMarks({ edits: 'e1', review: 'r1' });
  await settled();
  expect(reads).toBe(2);
  stop();
});

test('a mark that moves while a read is under way is read straight after it', async () => {
  setMarks({ edits: 'e1', review: 'r1' });
  let reads = 0;
  let answer: () => void = () => {};
  const stop = whenMarked(
    () =>
      new Promise<void>((done) => {
        reads++;
        answer = done;
      }),
  );
  await settled();
  setMarks({ edits: 'e1', review: 'r2' });
  await settled();
  expect(reads).toBe(1);
  answer();
  await settled();
  expect(reads).toBe(2);
  answer();
  await settled();
  setMarks({ edits: 'e1', review: 'r2' });
  await settled();
  expect(reads).toBe(2);
  stop();
});
