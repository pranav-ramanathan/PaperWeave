// Pages, no line of text hidden (G1-F26, covered.ts): which rows of what is drawn the reader
// cannot see, and what the status says of them. The case is the third G1 run's: the Results
// paragraph of the reviewer's paper after her co-author's edit, a box of three rows with a fourth
// row drawn below it, in the place of the table.
import { describe, expect, test } from 'vitest';
import { type BlockSeen, hiddenRows, hiddenWords, rowWords, STILL, whenToRead } from './covered';
import { AHEAD, approximately, FAILED, type PageFacts, pageStatus } from './honest';

const LH = 18;
/** A block of `n` rows from `top`, in a box of `counted` rows. */
const block = (
  id: number,
  top: number,
  counted: number,
  texts: string[],
  more: Partial<BlockSeen<number>> = {},
): BlockSeen<number> => ({
  id,
  top,
  bottom: top + counted * LH,
  split: false,
  rows: texts.map((text, i) => ({
    top: top + i * LH - 1,
    bottom: top + (i + 1) * LH + 1,
    text,
    under: false,
  })),
  ...more,
});

const RESULTS = [
  'Table 1',
  ' reports the area under the ROC curve on held-out patients. CellFormer',
  'reaches 0.87 (n = 214), which is higher than every baseline, and the gain is',
  'largest for lung tumours, where the AUROC rises from 0.74 to 0.85.',
];

describe('hiddenRows', () => {
  test('a block drawn in the rows the layout counted has none', () => {
    expect(hiddenRows([block(0, 100, 3, RESULTS.slice(1)), block(1, 154, 1, ['Next.'])])).toEqual(
      [],
    );
  });

  test('a row the browser wrapped below the box the layout made is cut off, and named', () => {
    // Three rows counted, four drawn: the fourth is below the box (where the table is drawn).
    expect(hiddenRows([block(7, 100, 3, RESULTS)])).toEqual([
      { id: 7, text: RESULTS[3], why: 'cut' },
    ]);
  });

  test('a row above its box is cut off too', () => {
    const b = block(2, 100, 2, ['one', 'two']);
    expect(hiddenRows([{ ...b, top: 100 + LH }])).toEqual([{ id: 2, text: 'one', why: 'cut' }]);
  });

  test('a row that only reaches a little outside its box is not (a line box is taller than its ink)', () => {
    const b = block(3, 100, 2, ['one', 'two']);
    expect(hiddenRows([{ ...b, bottom: b.bottom - 6 }])).toEqual([]);
  });

  test('a block split over two slices shows lines outside its box on purpose', () => {
    expect(hiddenRows([block(4, 100, 3, RESULTS, { split: true })])).toEqual([]);
  });

  test('a row with another block drawn over its middle is under it', () => {
    const b = block(5, 100, 2, ['seen', 'under the table']);
    const rows = b.rows.map((r, i) => ({ ...r, under: i === 1 }));
    expect(hiddenRows([{ ...b, rows }])).toEqual([
      { id: 5, text: 'under the table', why: 'under' },
    ]);
  });

  test('a row not looked at (outside the window) is not said to be under anything', () => {
    const b = block(6, 100, 1, ['far']);
    expect(hiddenRows([{ ...b, rows: b.rows.map((r) => ({ ...r, under: null })) }])).toEqual([]);
  });
});

describe('what is said of a hidden line', () => {
  const hidden = [{ page: 2, text: RESULTS[3]!, pos: 1200 }];

  // Said on the page's root for tests (`data-hidden`), never to the person, and never with a
  // reload: a hidden line is a fault for the tests to catch, not a state to explain (the owner's
  // decision of 9 December: notes leave the sheet).
  test('it is named by its page and first words, and nobody is told to reload', () => {
    expect(rowWords(RESULTS[3]!)).toBe('“largest for lung tumours, where…”');
    expect(hiddenWords(hidden)).toBe(
      'A line is hidden on page 2: “largest for lung tumours, where…”.',
    );
    expect(hiddenWords([...hidden, { page: 3, text: 'Another line of it.', pos: 1500 }])).toBe(
      '2 lines are hidden, the first on page 2: “largest for lung tumours, where…”.',
    );
    expect(hiddenWords(hidden)).not.toMatch(/reload/i);
  });

  const facts = (more: Partial<PageFacts>): PageFacts => ({
    pdf: 'current',
    latest: 'b1',
    settled: 'b1',
    caughtUp: true,
    reading: false,
    unlike: [],
    ...more,
  });
  const part = {
    pos: 0,
    page: 2,
    what: 'the paragraph “Table 1 reports the…” may break its lines differently',
  };

  test('never counted as "Approximate", and the status is not taken over by it', () => {
    // As the tester's page was: one part approximate, and a line hidden.
    expect(pageStatus(facts({ unlike: [part] }))).toEqual({
      state: 'approximate',
      words: approximately(1),
    });
    expect(pageStatus({ ...facts({ unlike: [part] }), hidden } as PageFacts)).toEqual({
      state: 'approximate',
      words: approximately(1),
    });
  });

  test('in every state of the build, the status says what it says without it', () => {
    expect(pageStatus(facts({ pdf: 'ahead' })).words).toBe(AHEAD);
    expect(pageStatus(facts({ pdf: 'failed' })).words).toBe(FAILED);
    for (const pdf of ['ahead', 'building', 'failed', 'none', 'unknown', 'current'] as const)
      expect(pageStatus({ ...facts({ pdf }), hidden } as PageFacts), pdf).toEqual(
        pageStatus(facts({ pdf })),
      );
    expect(pageStatus(facts({ reading: true })).state).toBe('reading');
  });
});

describe('whenToRead', () => {
  test('not between keys: it waits until the keys have stopped, and while an input method composes', () => {
    expect(whenToRead(0, false, false)).toBe(STILL);
    expect(whenToRead(STILL - 200, false, false)).toBe(200);
    // Never sooner than 50 ms: a timer of a millisecond or two would come round again at once.
    expect(whenToRead(STILL - 10, false, false)).toBe(50);
    expect(whenToRead(STILL + 1000, true, false)).toBe(50);
  });

  test('not while a page is behind: every step that brings the pages out of sight up to date is a transaction, and the screen is read once they are done, not after each', () => {
    expect(whenToRead(STILL + 1000, false, true)).toBe('behind');
    // The keys come first: until they have stopped, it waits for them as before.
    expect(whenToRead(0, false, true)).toBe(STILL);
  });

  test('read now once the keys have stopped, nothing composes and no page is behind', () => {
    expect(whenToRead(STILL, false, false)).toBe('now');
    expect(whenToRead(STILL + 1000, false, false)).toBe('now');
  });
});
