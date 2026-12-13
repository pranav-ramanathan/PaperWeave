// The feel check's counting, on frames made by hand: each criterion counts what it should and
// nothing a person would not see (tests/e2e/pages-feel.spec.ts records real frames).
import { describe, expect, it } from 'vitest';
import type { LineMapPage } from '../../../packages/latex/src/linemap.ts';
import {
  across,
  editedBlocks,
  type Geometry,
  landing,
  newParagraphGap,
  outside,
  overlaps,
  hidden,
  spaces,
  typedBlocks,
  typing,
  worst,
} from './frames.ts';
import type { Caret, Frame, Marks, Row } from './record.ts';
import { type Held, nextAnswer, said } from './answers.ts';
import { paragraphGap, pdfLines, rest } from './rest.ts';
import { type Baseline, better, fewer, kept, worse, zero } from './score.ts';

const ONE: Geometry = { columns: [{ left: 72, right: 540 }], lineH: 12, paraGap: 0 };
const TWO: Geometry = {
  columns: [
    { left: 54, right: 288 },
    { left: 306, right: 540 },
  ],
  lineH: 12,
  paraGap: 6,
};

type R = Partial<Row> & { text: string; base: number };
const row = (r: R): Row => ({
  block: 0,
  kind: 'line',
  sheet: 1,
  left: 72,
  right: 540,
  size: 10,
  bw: 468,
  top: r.base - 8,
  bottom: r.base + 2,
  ...r,
});
const MARKS: Marks = {
  settled: 'a',
  newest: 'a',
  printed: '',
  notes: '',
  look: 'final',
  pending: 'false',
  crops: [],
};
const frame = (rows: Row[], extra: Partial<Frame> = {}): Frame => ({
  t: 0,
  label: '',
  rows,
  caret: null,
  marks: MARKS,
  foreign: [],
  sheets: [1, 2],
  ...extra,
});
const caret = (c: Partial<Caret>): Caret => ({
  sheet: 1,
  x: 100,
  top: 0,
  bottom: 0,
  inWindow: true,
  before: '',
  block: 0,
  charRight: null,
  charMid: null,
  ...c,
});
/** Each row moved down by dy where `which` says so. */
const shift = (rows: Row[], dy: (r: Row) => number) =>
  rows.map((r) => ({ ...r, base: r.base + dy(r), top: r.top + dy(r), bottom: r.bottom + dy(r) }));

describe('frame criteria (1, 2, 3, 4, 7)', () => {
  it('1: two lines drawn into each other, not two lines a line apart', () => {
    const a = row({ text: 'first line', base: 100 });
    expect(overlaps(frame([a, row({ text: 'next line', base: 112 })]))).toEqual([]);
    expect(overlaps(frame([a, row({ text: 'over it', base: 104 })]))).toHaveLength(1);
    // A title's words over its own picture are how it is drawn.
    const pic = row({
      kind: 'picture',
      text: '',
      base: 130,
      top: 90,
      bottom: 130,
      block: 0,
      size: 0,
    });
    expect(overlaps(frame([a, pic]))).toEqual([]);
    expect(overlaps(frame([a, { ...pic, block: 1 }]))).toHaveLength(1);
  });

  it('2: a line with something on top of it, or clipped', () => {
    expect(hidden(frame([row({ text: 'seen', base: 100, covered: 0 })]))).toEqual([]);
    expect(hidden(frame([row({ text: 'under a note', base: 100, covered: 2 })]))).toHaveLength(1);
    expect(
      hidden(frame([row({ text: 'under', base: 100, covered: 1, coveredBy: 'li.pg-b' })])),
    ).toEqual(['p1 covered by li.pg-b: "under"']);
    expect(hidden(frame([row({ text: 'cut', base: 100, clipped: true })]))).toHaveLength(1);
  });

  it('3: a line past its column by more than 1.5 pt, or in the gutter; not one set across', () => {
    const g = TWO;
    expect(outside(frame([row({ text: 'fits', base: 100, left: 54, right: 289 })]), g)).toEqual([]);
    expect(
      outside(frame([row({ text: 'past it', base: 100, left: 54, right: 290 })]), g),
    ).toHaveLength(1);
    expect(
      outside(frame([row({ text: 'gutter', base: 100, left: 295, right: 300 })]), g),
    ).toHaveLength(1);
    const title = row({ text: 'A title across the page', base: 100, left: 100, right: 500 });
    expect(across(title, g)).toBe(true);
    expect(outside(frame([title]), g)).toEqual([]);
    // A reference list's line drawn from the PDF's runs, which the PDF itself prints 1.7 pt past
    // the column (its last hyphen hung into the margin): where the PDF has it, it is not past it.
    // Drawn wider than the PDF prints it, it is.
    const printed = { left: 54, right: 289.7 };
    expect(
      outside(frame([row({ text: 'Classifi-', base: 100, left: 54, right: 289.7, printed })]), g),
    ).toEqual([]);
    expect(
      outside(frame([row({ text: 'Classifi-', base: 100, left: 54, right: 291.5, printed })]), g),
    ).toHaveLength(1);
  });

  it('4: word spaces under two thirds or over twice the face’s, beyond rounding', () => {
    expect(spaces(frame([row({ text: 'a b', base: 100, space: 0.665, spaceMax: 1.2 })]))).toEqual(
      [],
    );
    expect(spaces(frame([row({ text: 'a b', base: 100, space: 0.6, spaceMax: 1 })]))).toHaveLength(
      1,
    );
    expect(spaces(frame([row({ text: 'a b', base: 100, space: 1, spaceMax: 2.2 })]))).toHaveLength(
      1,
    );
  });

  it('a moment counts as its worst frame', () => {
    const ok = frame([row({ text: 'a', base: 100 }), row({ text: 'b', base: 112 })]);
    const bad = frame([row({ text: 'a', base: 100 }), row({ text: 'b', base: 103 })], {
      foreign: [{ sheet: 1, what: 'div.note', text: 'a note' }],
    });
    const w = worst([ok, bad, ok], ONE);
    expect(w[1].n).toBe(1);
    expect(w[7].n).toBe(1);
    expect(w[2].n).toBe(0);
  });
});

describe('typing (9, 10, 11) and a new paragraph (12)', () => {
  // Three paragraphs: the caret is in the second.
  const rows = [
    row({ block: 0, text: 'above one', base: 100 }),
    row({ block: 0, text: 'above two', base: 112 }),
    row({ block: 1, text: 'typed in here', base: 124 }),
    row({ block: 2, text: 'below one', base: 136 }),
    row({ block: 2, text: 'below two', base: 148 }),
  ];
  const at = (before: string) =>
    caret({ block: 1, top: 116, bottom: 126, x: 150, charRight: 150, charMid: 121, before });
  const rest = frame(rows, { caret: at('typed in') });

  it('nothing counted when only the typed line changes', () => {
    const now = frame(
      [
        ...rows.slice(0, 2),
        row({ block: 1, text: 'typed in here, more', base: 124 }),
        ...rows.slice(3),
      ],
      {
        caret: at('typed in here, more'),
      },
    );
    const t = typing(rest, [now], ONE);
    expect([t.above.n, t.below.n, t.caret.n]).toEqual([0, 0, 0]);
  });

  it('9: a line above the caret that moves; 10: lines below moved by less than a line', () => {
    const moved = shift(rows, (r) =>
      r.block === 0 && r.base === 100 ? 0.8 : r.block === 2 ? 0.8 : 0,
    );
    const t = typing(rest, [frame(moved, { caret: at('typed in') })], ONE);
    expect(t.above.n).toBe(1);
    expect(t.below.n).toBe(2);
  });

  it('9: looks up rows by text with linear reads and keeps the first equally near match', () => {
    const prefix = Array.from({ length: 40 }, (_, i) =>
      row({ text: `Line ${i}`, base: 100 + 12 * i }),
    );
    const edited = row({ block: 1, text: 'typing here', base: 580 });
    const atEdit = caret({ block: 1, top: edited.top, bottom: edited.bottom });
    const before = frame([...prefix, edited], { caret: atEdit });
    let textReads = 0;
    const next = [
      row({ text: 'LÍNE 0!', base: 99 }),
      row({ text: 'line 0', base: 101 }),
      ...prefix.slice(1),
      edited,
    ].map(({ text, ...fields }) => ({
      ...fields,
      get text() {
        textReads++;
        return text;
      },
    }));
    const result = typing(before, [frame(next, { caret: atEdit })], ONE);
    expect(result.above).toEqual({ n: 1, what: ['p1 moved -1.00 pt: "Line 0"'] });
    expect(textReads).toBeLessThanOrEqual(3 * next.length);
  });

  it('9: counts no movement when identical rows stay at the same height in both columns', () => {
    const left = row({ block: 0, text: 'Same words', base: 100, left: 54, right: 288 });
    const right = { ...left, block: 1, left: 306, right: 540 };
    const edited = row({ block: 2, text: 'typing here', base: 112, left: 306, right: 540 });
    const atEdit = caret({ block: 2, x: 320, top: edited.top, bottom: edited.bottom });
    const before = frame([left, right, edited], { caret: atEdit });
    const after = frame([left, right, { ...edited, text: 'typed here' }], { caret: atEdit });

    expect(typing(before, [after], TWO).above).toEqual({ n: 0, what: [] });
  });

  it('10: lines below moved by a whole line as the paragraph gains one are not counted', () => {
    const grown = [
      ...rows.slice(0, 2),
      row({ block: 1, text: 'typed in here and', base: 124 }),
      row({ block: 1, text: 'a line more', base: 136 }),
      ...shift(rows.slice(3), () => 12),
    ];
    const t = typing(
      rest,
      [
        frame(grown, {
          caret: caret({
            block: 1,
            top: 128,
            bottom: 138,
            x: 120,
            charRight: 120,
            charMid: 133,
            before: 'a line more',
          }),
        }),
      ],
      ONE,
    );
    expect(t.below.n).toBe(0);
    expect(t.above.n).toBe(0);
  });

  it('11: the caret away from the character just typed, or out of the window', () => {
    const off = frame(rows, { caret: { ...at('typed in x'), x: 160 } });
    expect(typing(rest, [off], ONE).caret.n).toBe(1);
    const out = frame(rows, { caret: { ...at('typed in y'), inWindow: false } });
    expect(typing(rest, [out], ONE).caret.n).toBe(1);
  });

  it('9: lines above that move in a frame where the caret is not drawn', () => {
    const moved = shift(rows, (r) => (r.block === 0 ? 0.8 : 0));
    expect(typing(rest, [frame(moved)], ONE).above.n).toBe(2);
  });

  it('9: a later click in the same paragraph scores against the already typed rows', () => {
    const prefix = rows.slice(0, 2);
    const first = row({ block: 1, text: 'First click.', base: 124 });
    const middle = row({ block: 1, text: 'The middle line.', base: 136 });
    const second = row({ block: 1, text: 'Second click.', base: 148 });
    const atRow = (r: Row) => caret({ block: r.block, top: r.top, bottom: r.bottom });
    const before = frame([...prefix, first, middle, second], { caret: atRow(first) });
    const typed = { ...first, text: 'First click, typed.' };
    const firstTyped = frame([...prefix, typed, middle, second], {
      t: 10,
      caret: atRow(first),
    });
    const secondTarget = { ...firstTyped, t: 20, caret: atRow(second) };
    const secondTyped = {
      ...secondTarget,
      t: 30,
      rows: shift(secondTarget.rows, (r) => (r === typed ? 1 : 0)),
    };
    const score = (...frames: Frame[]) =>
      typing(before, frames, ONE, undefined, { secondTarget }).above;
    expect(score({ ...before, t: 5 }, firstTyped, secondTarget)).toEqual({ n: 0, what: [] });
    expect(score(firstTyped, secondTarget, secondTyped)).toEqual({
      n: 1,
      what: ['p1 moved 1.00 pt: "First click, typed."'],
    });

    const earlier = { ...firstTyped, rows: shift(firstTyped.rows, (r) => (r.block === 0 ? 1 : 0)) };
    expect(score(earlier, secondTarget, secondTyped)).toEqual({
      n: 2,
      what: ['p1 moved 1.00 pt: "above one"', 'p1 moved 1.00 pt: "above two"'],
    });
  });

  it('9, 10: a frame that draws no sheet loses every line', () => {
    const blank = frame([], { sheets: [] });
    const t = typing(rest, [blank], ONE);
    expect(t.above.n).toBe(2);
    expect(t.below.n).toBe(2);
  });

  it('10: the paragraph below the caret broken into other lines', () => {
    const rebroken = [
      ...rows.slice(0, 3),
      row({ block: 2, text: 'below one below', base: 136 }),
      row({ block: 2, text: 'two', base: 148 }),
    ];
    const t = typing(rest, [frame(rebroken, { caret: at('typed in') })], ONE);
    expect(t.below.n).toBe(2);
    expect(t.below.what[0]).toContain('below one below');
  });

  it('10: lines below that vanish, unless pushed off the last sheet by a new line', () => {
    // Its last line gone, the paragraph's first still where it was.
    const gone = frame(rows.slice(0, 4), { caret: at('typed in') });
    expect(typing(rest, [gone], ONE).below.n).toBe(1);
    // The typed paragraph gains a line: the last line below goes on past the sheet's foot onto
    // the next sheet, which is not in the window. Nothing is lost.
    const pushed = frame(
      [
        ...rows.slice(0, 2),
        row({ block: 1, text: 'typed in here and', base: 124 }),
        row({ block: 1, text: 'a line more', base: 136 }),
        ...shift(rows.slice(3, 4), () => 12),
      ],
      { caret: at('typed in here and'), sheets: [1] },
    );
    expect(typing({ ...rest, sheets: [1] }, [pushed], ONE).below.n).toBe(0);
  });

  it('10: a line pulled up from a sheet out of the window is not one broken anew', () => {
    const two = [
      row({ block: 1, text: 'typed in here', base: 124 }),
      row({ block: 1, text: 'and a second line', base: 136 }),
      row({ block: 2, text: 'below one', base: 148 }),
    ];
    const before = frame(two, { caret: at('typed in'), sheets: [1] });
    // The snapshot at rest has every sheet; the window had only the first.
    const all = frame([...two, row({ block: 3, text: 'from the next page', base: 100, sheet: 2 })]);
    // A word deleted: the paragraph loses a line, and the next page's first line comes up.
    const shorter = frame(
      [
        row({ block: 1, text: 'typed in here and a second', base: 124 }),
        row({ block: 2, text: 'below one', base: 136 }),
        row({ block: 3, text: 'from the next page', base: 148 }),
      ],
      { caret: at('typed in here and a second'), sheets: [1] },
    );
    expect(typing(before, [shorter], ONE, all).below.n).toBe(0);
    // Without the snapshot, it would be taken for a line broken anew.
    expect(typing(before, [shorter], ONE).below.n).toBe(1);
  });

  const oneLineSplit = (base: number) => {
    const following = { text: 'Unrelated follow-up.', right: 171 };
    const before = frame(
      [
        row({ block: 1, text: 'First second.', base, right: 129 }),
        row({ ...following, block: 2, base: base + 12 }),
      ],
      {
        t: 10,
        sheets: [1],
        blockCount: 3,
        caret: caret({ block: 1, top: base - 8, bottom: base + 2 }),
      },
    );
    const split = frame(
      [
        row({ block: 1, text: 'First', base, right: 94 }),
        row({ block: 2, text: 'second.', base: base + 12, right: 105 }),
        row({ ...following, block: 3, base: base + 24 }),
      ],
      {
        t: 20,
        sheets: [1],
        blockCount: 4,
        caret: caret({ block: 2, x: 72, top: base + 4, bottom: base + 14 }),
      },
    );
    const joined = { ...before, t: 40 };
    const evidence = { split: { t: 30, caret: split.caret } };
    return { before, split, joined, evidence };
  };

  it('10: both halves of Enter can add a line and push the next paragraph by one line', () => {
    const { before, split, joined, evidence } = oneLineSplit(100);
    expect(typing(before, [split, joined], ONE, undefined, evidence).below).toEqual({
      n: 0,
      what: [],
    });
  });

  it('10: a join restores the original block indices even when the caret is not drawn', () => {
    const { before, split, joined, evidence } = oneLineSplit(100);
    const hidden = { ...joined, caret: null };
    expect(typing(before, [split, hidden], ONE, undefined, evidence).below).toEqual({
      n: 0,
      what: [],
    });

    const moved = { ...hidden, rows: shift(hidden.rows, (r) => (r.block === 2 ? 5 : 0)) };
    expect(typing(before, [split, moved], ONE, undefined, evidence).below).toEqual({
      n: 1,
      what: ['p1 moved 5.00 pt: "Unrelated follow-up."'],
    });
  });

  it('10: a split that adds one line still counts a five-point shift with zero paragraph gap', () => {
    const { before, split, joined, evidence } = oneLineSplit(100);
    const moved = { ...split, rows: shift(split.rows, (r) => (r.block === 3 ? -7 : 0)) };
    expect(typing(before, [moved, joined], ONE, undefined, evidence).below).toEqual({
      n: 1,
      what: ['p1 moved 5.00 pt: "Unrelated follow-up."'],
    });
  });

  it('10: one line gained by splitting can displace only one tail row from the window', () => {
    const { before, split, joined } = oneLineSplit(688);
    const window = { ...split, rows: split.rows.slice(0, 2) };
    const settledSplit = frame(
      [...window.rows, row({ ...split.rows[2]!, sheet: 2, base: 88, top: 80, bottom: 90 })],
      { t: 30, sheets: [1, 2], allSheets: true, caret: split.caret },
    );
    const evidence = { split: { t: settledSplit.t, caret: settledSplit.caret } };
    expect.soft(typing(before, [window, joined], ONE, undefined, evidence).below.n).toBe(0);
    const hidden = { ...window, t: 25, caret: null };
    expect.soft(typing(before, [window, hidden, joined], ONE, undefined, evidence).below.n).toBe(0);

    const twoTail = oneLineSplit(676);
    const original = {
      ...twoTail.before,
      rows: [...twoTail.before.rows, row({ block: 2, text: 'Final line.', base: 700, right: 124 })],
    };
    const lost = { ...twoTail.split, rows: twoTail.split.rows.slice(0, 2) };
    expect(typing(original, [lost], ONE, undefined, twoTail.evidence).below).toEqual({
      n: 1,
      what: ['p1 gone below the caret: "Unrelated follow-up."'],
    });
  });

  it('10: a split that keeps its line count permits the paper’s paragraph gap', () => {
    const first = row({ block: 1, text: 'First half.', base: 100, right: 124 });
    const second = row({ block: 1, text: 'Second half.', base: 112, right: 130 });
    const following = row({ block: 2, text: 'Following paragraph.', base: 130, right: 170 });
    const before = frame([first, second, following], {
      t: 10,
      caret: caret({ block: 1, top: 104, bottom: 114 }),
    });
    const split = frame(
      [first, ...shift([second, following], () => 6).map((r) => ({ ...r, block: r.block + 1 }))],
      { t: 20, caret: caret({ block: 2, x: 72, top: 110, bottom: 120 }) },
    );
    const joined = { ...before, t: 40 };
    const evidence = { split: { t: 30, caret: split.caret } };
    const g = { ...ONE, paraGap: 6 };
    expect(typing(before, [split, joined], g, undefined, evidence).below.n).toBe(0);
    const moved = { ...split, rows: shift(split.rows, (r) => (r.block === 3 ? 6 : 0)) };
    expect(typing(before, [moved, joined], g, undefined, evidence).below).toEqual({
      n: 1,
      what: ['p1 moved 12.00 pt: "Following paragraph."'],
    });
  });

  describe('10: a same-count split at the foot of a plain column', () => {
    const leading = TWO.lineH;
    const gap = TWO.paraGap;
    const head = 88;
    // 48 flowing prefix lines, two edited rows and one following row, with two paragraph gaps.
    const height = 51 * leading + 2 * gap;
    const foot = head + height - leading;
    const g = { ...TWO, columnBaselines: { first: head, last: foot } };
    const left = (block: number, text: string, base: number) =>
      row({ block, text, base, left: 54, right: 140 });
    const right = (block: number, text: string, base: number) =>
      row({ block, text, base, left: 306, right: 392 });
    const at = (block: number, base: number) =>
      caret({ block, x: 54, top: base - 8, bottom: base + 2 });
    const prefix = Array.from({ length: 48 }, (_, i) => left(0, `Prefix ${i}`, head + i * leading));
    const first = left(1, 'First half.', foot - 2 * leading - gap);
    const second = left(1, 'Second half.', foot - leading - gap);
    const tail = left(2, 'Following paragraph.', foot);
    const next = right(3, 'Old right head.', head);
    const last = right(3, 'Another right row.', head + leading);
    const before = frame([...prefix, first, second, tail, next, last], {
      t: 10,
      caret: at(1, second.base),
    });
    // The extra gap takes A over the 624 pt capacity. The next paragraph starts one row plus
    // its paragraph glue later, and the rest of that paragraph shifts by the same amount.
    const carried = right(3, tail.text, head);
    const shifted = right(4, next.text, head + leading + gap);
    const end = right(4, last.text, shifted.base + leading);
    const split = frame(
      [...prefix, first, left(2, second.text, second.base + gap), carried, shifted, end],
      { t: 20, caret: at(2, second.base + gap) },
    );
    const evidence = { split: { t: 30, caret: split.caret } };
    const below = (during = split, geometry = g, original = before) =>
      typing(original, [during, { ...original, t: 40 }], geometry, undefined, evidence).below;

    it('allows the last line to reach the right head and push its ordered rows', () => {
      expect(below()).toEqual({ n: 0, what: [] });
    });

    it('charges the same transfer if 706 pt still fits, the foot is unknown, or no gap opens', () => {
      const changedColumn = 'p1->p1 changed column: "Following paragraph."';
      expect(
        below(split, { ...g, columnBaselines: { first: head, last: foot + gap } }).what,
      ).toContain(changedColumn);
      expect(typing(before, [split], TWO, undefined, evidence).below.what).toContain(changedColumn);
      expect(below(split, { ...g, paraGap: 0 }).what).toContain(changedColumn);
    });

    it('charges an interior row or an arrival after the old right head', () => {
      const survivor = left(2, last.text, foot + leading);
      const original = { ...before, rows: [...before.rows.slice(0, -1), survivor] };
      const withSurvivor = {
        ...split,
        rows: [...split.rows.slice(0, -1), left(3, last.text, survivor.base)],
      };
      const taller = { ...g, columnBaselines: { first: head, last: survivor.base } };
      const changedColumn = 'p1->p1 changed column: "Following paragraph."';
      expect(below(withSurvivor, taller, original).what).toContain(changedColumn);
      const late = { ...split, rows: shift(split.rows, (r) => (r === carried ? 24 : 0)) };
      expect(below(late).what).toContain(changedColumn);
    });

    it('charges a backward move or one that skips the right column', () => {
      const back = {
        ...split,
        rows: split.rows.map((r) => (r === shifted ? left(4, r.text, foot) : r)),
      };
      expect(below(back).what).toContain('p1->p1 changed column: "Old right head."');
      const skip = {
        ...split,
        rows: split.rows.map((r) => (r === carried ? { ...r, sheet: 2 } : r)),
      };
      expect(below(skip).what).toContain('p1->p2 changed column: "Following paragraph."');
    });

    it('charges a wrong destination shift or a missing row', () => {
      const moved = { ...split, rows: shift(split.rows, (r) => (r === shifted ? -1 : 0)) };
      expect(below(moved).what).toContain('p1 moved 17.00 pt: "Old right head."');
      const lost = { ...split, rows: split.rows.filter((r) => r !== carried) };
      expect(below(lost).what).toContain('p1 gone below the caret: "Following paragraph."');
    });

    it('counts an ordered right row when its displacement would overfill that column', () => {
      const rightBody = Array.from({ length: 50 }, (_, i) =>
        right(3, `Right row ${i}`, head + (i + 2) * leading),
      );
      const original = { ...before, rows: [...before.rows, ...rightBody] };
      const during = {
        ...split,
        rows: [
          ...split.rows,
          ...shift(rightBody, () => leading + gap).map((r) => ({ ...r, block: 4 })),
        ],
      };
      expect(below(during, g, original).what).toContain('p1 moved 18.00 pt: "Right row 49"');
    });

    it('requires observed split glue and unobstructed columns', () => {
      const differentGap = { ...split, rows: shift(split.rows, (r) => (r.block === 2 ? -2 : 0)) };
      const notes = { ...split, marks: { ...split.marks, notes: 'a' } };
      const crop = { ...split, marks: { ...split.marks, crops: ['a'] } };
      const changedColumn = 'p1->p1 changed column: "Following paragraph."';
      expect(below(differentGap).what).toContain(changedColumn);
      expect(below(notes).what).toContain(changedColumn);
      expect(below(crop).what).toContain(changedColumn);
    });
  });

  it('10: Enter keeps the old following paragraph in scope as its index changes', () => {
    const original = [
      row({ block: 0, text: 'Prior paragraph', base: 82 }),
      row({ block: 1, text: 'First half', base: 100 }),
      row({ block: 1, text: 'Second half', base: 112 }),
      row({ block: 2, text: 'Following first line', base: 130 }),
      row({ block: 2, text: 'Hidden line', base: 142 }),
      row({ block: 2, text: 'Following last line', base: 154 }),
    ];
    const before = frame(original, { caret: caret({ block: 1, top: 104, bottom: 114 }) });
    const split = frame(
      [
        ...original.slice(0, 2),
        ...shift(original.slice(2), () => 6).map((r) => ({ ...r, block: r.block + 1 })),
      ],
      { t: 20, caret: caret({ block: 2, top: 110, bottom: 120 }) },
    );
    const joined = { ...before, t: 40 };
    const g = { ...ONE, paraGap: 6 };
    expect(typing(before, [split, joined], g, undefined, { split }).below.n).toBe(0);
    const missing = { ...split, rows: split.rows.filter((r) => r.text !== 'Hidden line') };
    expect(typing(before, [missing, joined], g, undefined, { split }).below).toEqual({
      n: 1,
      what: ['p1 gone below the caret: "Hidden line"'],
    });
  });

  it('10: a second paragraph receiving keys stays out of scope once its only line changes', () => {
    const before = { ...rest, rows: rows.slice(0, 4) };
    const later = frame(before.rows, { t: 20, caret: caret({ block: 2, top: 128, bottom: 138 }) });
    const changed = {
      ...later,
      t: 30,
      rows: later.rows.map((r) => (r.block === 2 ? { ...r, text: 'below one changed' } : r)),
    };
    const typed = [later, changed];
    expect(typing(before, typed, ONE, undefined, { secondTarget: later }).below.n).toBe(0);
    expect.soft(typing(before, [changed], ONE, undefined, { secondTarget: later }).below.n).toBe(0);
    const gone = { n: 1, what: ['p1 gone below the caret: "below one"'] };
    expect.soft(typing(before, typed, ONE).below).toEqual(gone);
    const wrongClick = { ...later, caret: { ...later.caret!, block: 3 } };
    expect
      .soft(typing(before, typed, ONE, undefined, { secondTarget: wrongClick }).below)
      .toEqual(gone);
    const lateClick = { ...later, t: 40 };
    expect(typing(before, typed, ONE, undefined, { secondTarget: lateClick }).below).toEqual(gone);
  });

  it('10: clicking a longer second paragraph cannot hide an unrelated missing tail row', () => {
    const first = row({ block: 1, text: 'A short paragraph.', base: 100 });
    const second = [
      row({ block: 2, text: 'A longer paragraph', base: 112 }),
      row({ block: 2, text: 'with two lines.', base: 124 }),
    ];
    const tail = row({ block: 3, text: 'An unrelated tail.', base: 136 });
    const before = frame([first, ...second, tail], {
      sheets: [1],
      caret: caret({ block: 1, top: 92, bottom: 102 }),
    });
    const secondTarget = {
      ...before,
      t: 20,
      caret: caret({ block: 2, top: 116, bottom: 126 }),
    };
    const missing = { ...secondTarget, rows: [first, ...second] };
    const below = (after: Frame) => typing(before, [after], ONE, undefined, { secondTarget }).below;
    expect(below(secondTarget).n).toBe(0);
    expect(below(missing)).toEqual({
      n: 1,
      what: ['p1 gone below the caret: "An unrelated tail."'],
    });
    const shiftedTail = { ...secondTarget, rows: [first, ...second, ...shift([tail], () => 12)] };
    expect(below(shiftedTail)).toEqual({
      n: 1,
      what: ['p1 moved 12.00 pt: "An unrelated tail."'],
    });
    const grownFirst = {
      ...secondTarget,
      caret: { ...secondTarget.caret, top: 128, bottom: 138 },
      rows: [
        first,
        row({ block: 1, text: 'A gained line.', base: 112 }),
        ...shift([...second, tail], () => 12),
      ],
    };
    expect(below(grownFirst).n).toBe(0);
  });

  it('10: returning to the same paragraph allows displacement for each gained row once', () => {
    const first = row({ block: 1, text: 'A short paragraph.', base: 100 });
    const next = row({ block: 2, text: 'The following line.', base: 112 });
    const tail = row({ block: 3, text: 'The last line.', base: 124 });
    const before = frame([first, next, tail], {
      sheets: [1],
      caret: caret({ block: 1, top: 92, bottom: 102 }),
    });
    const secondTarget = { ...before, t: 20 };
    const after = {
      ...secondTarget,
      rows: [first, row({ block: 1, text: 'A new line.', base: 112 })],
    };
    expect(typing(before, [after], ONE, undefined, { secondTarget }).below).toEqual({
      n: 1,
      what: ['p1 gone below the caret: "The following line."'],
    });
  });

  it('10: a repeated Enter suffix cannot hide losses in the following paragraph', () => {
    const following = [
      row({ block: 2, text: 'Observations change.', base: 136 }),
      row({ block: 2, text: 'Measurements explain variance.', base: 148 }),
      row({ block: 2, text: 'Replication reduces noise.', base: 160 }),
    ];
    const original = [
      row({ block: 1, text: 'Our initial measurements suggest', base: 88 }),
      row({ block: 1, text: 'an effect. Observations change.', base: 100 }),
      row({ block: 1, text: 'Counterexamples also matter.', base: 112 }),
      row({ block: 1, text: 'Replication improves confidence.', base: 124 }),
      ...following,
    ];
    const before = frame(original, {
      caret: caret({ block: 1, top: 92, bottom: 102, before: 'an effect. ' }),
    });
    const split = frame(
      [
        original[0]!,
        row({ block: 1, text: 'an effect.', base: 100 }),
        row({ block: 2, text: 'Observations change.', base: 112 }),
        ...shift(original.slice(2), () => 12).map((r) => ({ ...r, block: r.block + 1 })),
      ],
      { t: 20, caret: caret({ block: 2, top: 104, bottom: 114 }) },
    );
    const joined = { ...before, t: 60 };
    const missing = {
      ...split,
      rows: split.rows.filter((r) => r.block !== 3 || r.base === 172),
      t: 30,
    };
    const recovered = { ...split, t: 40 };
    const typed = [split, missing, recovered, joined];
    expect(typing(before, [split, joined], ONE, before, { split }).below.n).toBe(0);
    expect.soft(typing(before, typed, ONE, before, { split }).below).toEqual({
      n: 2,
      what: [
        'p1 gone below the caret: "Observations change."',
        'p1 gone below the caret: "Measurements explain variance."',
      ],
    });
    const gone = { n: 1, what: ['p1 gone below the caret: "Measurements explain variance."'] };
    expect.soft(typing(before, typed, ONE, before).below).toEqual(gone);
    const wrongSplit = { ...split, caret: { ...split.caret!, block: 3 } };
    expect(typing(before, typed, ONE, before, { split: wrongSplit }).below).toEqual(gone);
  });

  it('12: the gap a new paragraph opens, against the paper’s', () => {
    const split = (base: number) =>
      frame(
        [
          row({ block: 0, text: 'end of the one before', base: 100 }),
          row({ block: 1, text: 'new paragraph', base, left: 72 }),
        ],
        {
          caret: caret({ block: 1, x: 72, top: base - 8, bottom: base + 2 }),
        },
      );
    expect(newParagraphGap(split(118), TWO.columns.length ? { ...ONE, paraGap: 6 } : ONE)).toBe(0);
    expect(newParagraphGap(split(112), { ...ONE, paraGap: 6 })).toBe(-6);
  });
});

describe('landing (14, 15, 17)', () => {
  const held = frame(
    [
      row({ block: 0, text: 'a line before', base: 100 }),
      row({ block: 1, text: 'the edited one', base: 112 }),
      row({ block: 2, text: 'a line after', base: 124, left: 54, right: 288 }),
    ],
    { sheets: [1] },
  );

  it('14: lines outside the edited block that move when it lands; the edited block may rebreak', () => {
    const landed = frame(
      [
        row({ block: 0, text: 'a line before', base: 100.8 }),
        row({ block: 1, text: 'the edited', base: 112 }),
        row({ block: 2, text: 'a line after', base: 124, left: 54, right: 288 }),
      ],
      { sheets: [1] },
    );
    const l = landing(held, [landed], new Set([1]), TWO);
    expect(l.moved.n).toBe(1);
    expect(l.jumped.n).toBe(0);
    expect(l.mixed.n).toBe(0);
  });

  it('15: a line in another column once landed; 17: two builds on the page in one frame', () => {
    const landed = frame(
      [
        row({ block: 0, text: 'a line before', base: 100 }),
        row({ block: 1, text: 'the edited one', base: 112 }),
        row({ block: 2, text: 'a line after', base: 76, left: 306, right: 540 }),
      ],
      { sheets: [1], marks: { ...MARKS, settled: 'b', printed: 'a' } },
    );
    // The citations catch up a frame later and draw something else: two builds were seen.
    const caught = {
      ...landed,
      rows: [
        landed.rows[0]!,
        { ...landed.rows[1]!, text: 'the edited one (Marlow, 2019)' },
        landed.rows[2]!,
      ],
      marks: { ...MARKS, settled: 'b', printed: 'b' },
    };
    const l = landing(held, [landed, caught], new Set([1]), TWO);
    expect(l.jumped.n).toBe(1);
    expect(l.mixed.n).toBe(1);
    expect(l.mixed.what[0]).toContain('citations of a');
    // They catch up and draw the same: nothing was seen of the older build.
    const same = { ...landed, marks: { ...MARKS, settled: 'b', printed: 'b' } };
    expect(landing(held, [landed, same], new Set([1]), TWO).mixed.n).toBe(0);
  });

  it('14: a landing that draws nothing for a moment loses every line outside the edited block', () => {
    const blank = frame([], { sheets: [] });
    const empty = frame([], { sheets: [1] });
    expect(landing(held, [blank, held], new Set([1]), TWO).moved.n).toBe(2);
    expect(landing(held, [empty, held], new Set([1]), TWO).moved.n).toBe(2);
    // Nor are the frame criteria anything but 0 for it: 14 is where it shows.
    expect(worst([blank, empty], TWO)[1].n).toBe(0);
  });

  const four = (dy = 0, n = 4) =>
    [124, 136, 148, 160]
      .slice(0, n)
      .map((base, i) =>
        row({ block: 2, text: `after ${i + 1}`, base: base + dy, left: 54, right: 288 }),
      );
  const heldFour = frame(
    [
      row({ block: 0, text: 'a line before', base: 100 }),
      row({ block: 1, text: 'the edited one', base: 112, left: 54, right: 288 }),
      ...four(),
    ],
    { sheets: [1] },
  );

  it('14: lines outside the edited block that are gone once it lands', () => {
    const landed = frame([...heldFour.rows.slice(0, 2), ...four(0, 1)], { sheets: [1] });
    const l = landing(heldFour, [landed], new Set([1]), TWO);
    expect(l.moved.n).toBe(3);
    expect(l.moved.what).toContain('p1 gone: "after 4"');
  });

  it('14: not a line pushed past the last sheet shown by a line more in the edited block', () => {
    const landed = frame(
      [
        heldFour.rows[0]!,
        row({ block: 1, text: 'the edited', base: 112, left: 54, right: 288 }),
        row({ block: 1, text: 'one', base: 124, left: 54, right: 288 }),
        ...four(12, 3),
      ],
      { sheets: [1] },
    );
    expect(landing(heldFour, [landed], new Set([1]), TWO).moved.n).toBe(0);
  });

  it('14: a displaced tail line must still be drawn somewhere in the all-sheet snapshot', () => {
    const window = frame(
      [
        ...heldFour.rows.slice(0, 2),
        row({ block: 1, text: 'a gained line', base: 124, left: 54, right: 288 }),
        ...four(12, 3),
      ],
      { sheets: [1] },
    );
    const lost = { ...window, allSheets: true };
    const repaginated = {
      ...lost,
      sheets: [1, 2],
      rows: [...lost.rows, { ...four()[3]!, sheet: 2 }],
    };
    const edited = new Set([1]);
    expect(landing(heldFour, [window, repaginated], edited, TWO).moved.n).toBe(0);
    expect(landing(heldFour, [window, lost], edited, TWO).moved).toEqual({
      n: 1,
      what: ['p1 gone: "after 4"'],
    });
  });

  const grownWindow = frame(
    [
      ...heldFour.rows.slice(0, 2),
      row({ block: 1, text: 'a gained line', base: 124, left: 54, right: 288 }),
      ...four(12, 3),
    ],
    { sheets: [1] },
  );
  const offWindowCopy = row({
    block: 8,
    text: 'after 4',
    sheet: 2,
    base: 90,
    left: 54,
    right: 288,
  });
  const settledWithCopy = (rows: Row[]) =>
    frame([...rows, offWindowCopy], { sheets: [1, 2], allSheets: true });

  it('14, 15: an existing copy off-window cannot mask a lost tail or turn it into a jump', () => {
    const edited = new Set([1]);
    const landed = landing(heldFour, [grownWindow, settledWithCopy(grownWindow.rows)], edited, TWO);
    expect.soft(landed.moved).toEqual({ n: 1, what: ['p1 gone: "after 4"'] });
    expect(landed.jumped.n).toBe(0);
  });

  it('14, 15: a tail that truly moves off-window is followed even alongside an existing copy', () => {
    const movedTail = { ...four()[3]!, sheet: 2 };
    const edited = new Set([1]);
    const partial = landing(heldFour, [grownWindow], edited, TWO);
    expect([partial.moved.n, partial.jumped.n]).toEqual([0, 0]);
    const settled = settledWithCopy([...grownWindow.rows, movedTail]);
    const landed = landing(heldFour, [grownWindow, settled], edited, TWO);
    expect(landed.moved.n).toBe(0);
    expect(landed.jumped).toEqual({ n: 1, what: ['p1 col 0 -> p2 col 0: "after 4"'] });
    const rightColumn = settledWithCopy([
      { ...movedTail, left: 306, right: 540 },
      ...grownWindow.rows,
    ]);
    const jumpedRight = landing(heldFour, [grownWindow, rightColumn], edited, TWO);
    expect.soft(jumpedRight.moved.n).toBe(0);
    expect(jumpedRight.jumped).toEqual({ n: 1, what: ['p1 col 0 -> p2 col 1: "after 4"'] });
  });

  it('14, 15: an identical survivor cannot stand in for a displaced or lost occurrence', () => {
    const survivor = row({ block: 1, text: 'Repeated words.', base: 100, left: 54, right: 288 });
    const tail = { ...survivor, block: 2, left: 306, right: 540 };
    const held = frame([survivor, tail], { sheets: [1] });
    const settled = (rows: Row[]) => frame(rows, { sheets: [1, 2], allSheets: true });
    const edited = new Set<number>();
    const displaced = landing(held, [settled([survivor, { ...tail, sheet: 2 }])], edited, TWO);
    expect.soft(displaced.moved.n).toBe(0);
    expect(displaced.jumped).toEqual({
      n: 1,
      what: ['p1 col 1 -> p2 col 1: "Repeated words."'],
    });
    const lost = landing(held, [settled([survivor])], edited, TWO);
    expect.soft(lost.moved).toEqual({ n: 1, what: ['p1 gone: "Repeated words."'] });
    expect(lost.jumped.n).toBe(0);
  });

  it('14, 15: follows a repeated row past the window when its copy takes its old position', () => {
    const edited = row({ block: 1, text: 'Edited line', base: 112 });
    const first = row({ block: 2, text: 'Repeated words.', base: 124 });
    const tail = row({ block: 3, text: first.text, base: 136 });
    const held = frame([edited, first, tail], { sheets: [1] });
    const added = row({ block: 1, text: 'New line', base: 124 });
    const shifted = shift([first], () => 12);
    const window = frame([edited, added, ...shifted], { sheets: [1] });
    const settled = frame(
      [...window.rows, row({ block: tail.block, text: tail.text, base: 76, sheet: 2 })],
      { sheets: [1, 2], allSheets: true },
    );

    const result = landing(held, [window, settled], new Set([1]), ONE);
    expect.soft(result.moved).toEqual({ n: 0, what: [] });
    expect(result.jumped).toEqual({ n: 1, what: ['p1 col 0 -> p2 col 0: "Repeated words."'] });
  });

  it('14, 15: follows repeated rows in the held window after their block indices change', () => {
    const first = row({ block: 2, text: 'Repeated words.', base: 100, left: 54, right: 288 });
    const second = row({ ...first, block: 3, base: 112, top: 104, bottom: 114 });
    const held = frame([first, second], { sheets: [1] });
    const settled = frame(
      [
        { ...first, block: 4 },
        { ...second, block: 5, left: 306, right: 540 },
      ],
      { sheets: [1], allSheets: true },
    );

    const result = landing(held, [settled], new Set(), TWO);
    expect(result.moved).toEqual({ n: 1, what: ['p1->p1 moved 0.00 pt: "Repeated words."'] });
    expect(result.jumped).toEqual({ n: 1, what: ['p1 col 0 -> p1 col 1: "Repeated words."'] });
  });

  it.each([
    { allSheets: false, capture: 'live frame' },
    { allSheets: true, capture: 'snapshot' },
  ])('14: repeated text only pairs within or outside the edit in a $capture', ({ allSheets }) => {
    const edited = new Set([1]);
    const line = row({ block: 1, text: 'Alpha Beta', base: 112, left: 54, right: 288 });
    const halves = [
      { ...line, text: 'Alpha' },
      row({ block: 1, text: 'Beta', base: 124, left: 54, right: 288 }),
    ];
    const copy = row({ block: 2, text: line.text, base: 136, left: 54, right: 288 });
    const stable = row({ block: 3, text: 'kept', base: 148, left: 54, right: 288 });
    const lost = landing(
      frame([...halves, copy, stable], { sheets: [1] }),
      [frame([line, stable], { sheets: [1], allSheets })],
      edited,
      TWO,
    );
    expect(lost.moved).toEqual({ n: 1, what: ['p1 gone: "Alpha Beta"'] });
    expect(lost.jumped.n).toBe(0);

    const gained = landing(
      frame([line, stable], { sheets: [1] }),
      [frame([...halves, copy, stable], { sheets: [1], allSheets })],
      edited,
      TWO,
    );
    expect(gained.moved).toEqual({ n: 1, what: ['p1 drawn anew: "Alpha Beta"'] });
    expect(gained.jumped.n).toBe(0);
  });

  it('14, 15: an existing copy cannot hide an off-window rebreak of the same source words', () => {
    const beforeBreak = grownWindow.rows.slice(0, -1);
    const rebroken = frame(
      [...beforeBreak, row({ block: 2, text: 'after 3 after', base: 160, left: 54, right: 288 })],
      { sheets: [1] },
    );
    const last = row({ block: 2, text: '4', sheet: 2, base: 84, left: 54, right: 288 });
    const settled = settledWithCopy([...rebroken.rows, last]);
    const withoutCopy = { ...settled, rows: settled.rows.filter((r) => r !== offWindowCopy) };
    const edited = new Set([1]);
    const moved = { n: 2, what: ['p1 gone: "after 3"', 'p1 gone: "after 4"'] };
    expect(landing(heldFour, [rebroken, withoutCopy], edited, TWO).moved).toEqual(moved);
    const landed = landing(heldFour, [rebroken, settled], edited, TWO);
    expect.soft(landed.moved).toEqual(moved);
    expect(landed.jumped.n).toBe(0);
  });

  it('14: a paragraph rebroken while typing and put back when the build lands', () => {
    const rebroken = frame(
      [
        ...heldFour.rows.slice(0, 2),
        row({ block: 2, text: 'after 1 after', base: 124, left: 54, right: 288 }),
        row({ block: 2, text: '2', base: 136, left: 54, right: 288 }),
      ],
      { sheets: [1] },
    );
    const back = frame(
      [
        ...heldFour.rows.slice(0, 2),
        row({ block: 2, text: 'after 1', base: 124.8, left: 54, right: 288 }),
        row({ block: 2, text: 'after 2', base: 136.8, left: 54, right: 288 }),
      ],
      { sheets: [1] },
    );
    // Where the keys went is the edited block, not the paragraph below that the page rebroke.
    const typed = [
      frame(rebroken.rows, { caret: caret({ block: 1 }) }),
      frame(rebroken.rows, { caret: caret({ block: 1 }) }),
    ];
    expect([...typedBlocks(typed)]).toEqual([1]);
    expect(landing(rebroken, [back], typedBlocks(typed), TWO).moved.n).toBe(2);
    // As it was counted, with every block that has new words: nothing.
    expect(landing(rebroken, [back], editedBlocks(heldFour, rebroken), TWO).moved.n).toBe(0);
  });

  it('the blocks typed in: where the caret starts and ends, not where Enter took it for a moment', () => {
    const at = (block: number) => frame([], { caret: caret({ block }) });
    // Enter, then Backspace: the new paragraph is the next block for a moment.
    expect([...typedBlocks([at(1), at(2), at(1)])]).toEqual([1]);
    // After a citation in one paragraph, then after maths in the next one.
    expect([...typedBlocks([frame([]), at(1), at(1), at(3)], frame([]))].sort()).toEqual([1, 3]);
    expect(typedBlocks([frame([])]).size).toBe(0);
  });

  it.each([
    { capturesStart: true, capture: 'before Enter' },
    { capturesStart: false, capture: 'after Enter' },
  ])(
    '14: the following block counts when the first typing frame is $capture',
    ({ capturesStart }) => {
      const aim = [
        frame(held.rows, { label: 'aim', caret: caret({ block: 0 }) }),
        frame(held.rows, { label: 'aim', caret: caret({ block: 1 }) }),
      ];
      const split = frame(
        [
          held.rows[0]!,
          { ...held.rows[1]!, text: 'the edited' },
          row({ block: 2, text: 'one', base: 130 }),
          row({ block: 3, text: 'a line after', base: 148, left: 54, right: 288 }),
        ],
        { label: 'typing', t: 1, caret: caret({ block: 2 }) },
      );
      const joined = frame(held.rows, { label: 'typing', t: 2, caret: caret({ block: 1 }) });
      const typed = capturesStart ? [{ ...joined, t: 0 }, split, joined] : [split, joined];
      const edited = typedBlocks(typed, aim.at(-1));
      expect([...edited]).toEqual([1]);
      const landed = frame(
        shift(held.rows, (row) => (row.block === 2 ? 1 : 0)),
        {
          sheets: [1],
        },
      );
      expect(landing(held, [landed], edited, TWO).moved).toEqual({
        n: 1,
        what: ['p1->p1 moved 1.00 pt: "a line after"'],
      });
    },
  );

  it('15: a line with the words of one on a sheet out of the window has not jumped', () => {
    const settled = frame(
      [
        ...heldFour.rows,
        row({ sheet: 2, block: 9, text: 'after 2', base: 100, left: 54, right: 288 }),
        row({ sheet: 2, block: 9, text: 'after 2', base: 112, left: 306, right: 540 }),
      ],
      { sheets: [1, 2] },
    );
    const l = landing(heldFour, [settled], new Set([1]), TWO);
    expect(l.jumped.n).toBe(0);
    expect(l.moved.n).toBe(0);
  });

  it('the edited blocks are those with a line the page did not have before', () => {
    const before = frame([
      row({ block: 0, text: 'kept', base: 100 }),
      row({ block: 1, text: 'was', base: 112 }),
    ]);
    const after = frame([
      row({ block: 0, text: 'kept', base: 100 }),
      row({ block: 1, text: 'was not', base: 112 }),
    ]);
    expect([...editedBlocks(before, after)]).toEqual([1]);
  });
});

describe('vanished occurrences while typing and landing (10, 14)', () => {
  const at = caret({ block: 1, top: 92, bottom: 102 });
  const onSheet = (rows: Row[]) => frame(rows, { caret: at, sheets: [1] });
  const first = row({ block: 1, text: 'edited', base: 100 });
  const second = row({ block: 1, text: 'paragraph', base: 112 });
  const interior = row({ block: 2, text: 'an unrelated line', base: 124 });
  const tail = row({ block: 3, text: 'the following line', base: 136 });
  const scoresOf = (before: Frame, after: Frame) => ({
    below: typing(before, [after], ONE, before).below,
    moved: landing(before, [after, before], new Set([1]), ONE).moved,
  });
  const expectLoss = (before: Frame, after: Frame, text: string) => {
    const { below, moved } = scoresOf(before, after);
    expect.soft(below).toEqual({ n: 1, what: [`p1 gone below the caret: "${text}"`] });
    expect(moved).toEqual({ n: 1, what: [`p1 gone: "${text}"`] });
  };

  it('10, 14: a shrinking edit cannot hide the loss of the next unrelated line', () => {
    const before = onSheet([first, second, interior, tail]);
    const shorter = { ...first, text: 'edited paragraph' };
    expectLoss(before, onSheet([shorter, ...shift([tail], () => -12)]), interior.text);
    const intact = scoresOf(before, onSheet([shorter, ...shift([interior, tail], () => -12)]));
    expect([intact.below.n, intact.moved.n]).toEqual([0, 0]);
  });

  it('10, 14: a growing edit cannot push an interior line past a surviving line', () => {
    const before = onSheet([first, interior, tail]);
    expectLoss(before, onSheet([first, second, ...shift([tail], () => 12)]), interior.text);
  });

  it('10, 14: one gained line can account for at most one lost tail line', () => {
    const following = row({ block: 4, text: 'the final line', base: 148 });
    const before = onSheet([first, interior, tail, following]);
    expectLoss(before, onSheet([first, second, ...shift([interior], () => 12)]), tail.text);
  });

  it('10, 14: a surviving copy cannot account for a separately drawn occurrence', () => {
    const duplicate = { ...tail, text: interior.text };
    const before = onSheet([first, interior, duplicate]);
    expectLoss(before, onSheet([first, duplicate]), interior.text);
    const intact = scoresOf(before, onSheet([first, interior, duplicate]));
    expect([intact.below.n, intact.moved.n]).toEqual([0, 0]);
  });

  it('10, 14: a new copy leaves the nearer occurrence in place', () => {
    const duplicate = { ...tail, text: interior.text };
    const { below, moved } = scoresOf(
      onSheet([first, duplicate]),
      onSheet([first, interior, duplicate]),
    );
    expect.soft(below).toEqual({
      n: 1,
      what: [`p1 broken anew below the caret: "${interior.text}"`],
    });
    expect(moved).toEqual({ n: 1, what: [`p1 drawn anew: "${interior.text}"`] });
  });

  it('10: completing a line in the edit cannot hide the identical line that disappears below it', () => {
    const partial = { ...first, text: 'Alpha Be' };
    const completed = { ...first, text: 'Alpha Beta' };
    const duplicate = { ...interior, text: completed.text };
    const before = onSheet([partial, duplicate, tail]);
    expect(typing(before, [onSheet([completed, tail])], ONE).below).toEqual({
      n: 1,
      what: ['p1 gone below the caret: "Alpha Beta"'],
    });
    expect(typing(before, [onSheet([completed, duplicate, tail])], ONE).below.n).toBe(0);
  });

  it('10: an earlier line in the edit cannot account for an identical new line below it', () => {
    const editedLine = { ...second, text: 'Alpha Beta' };
    const duplicate = { ...editedLine, block: 2 };
    const before = onSheet([first, editedLine, tail]);
    expect(typing(before, [onSheet([first, duplicate, tail])], ONE).below).toEqual({
      n: 1,
      what: ['p1 broken anew below the caret: "Alpha Beta"'],
    });
  });

  it('10: after a confirmed second click, both edits are distinct from the unchanged tail', () => {
    const partial = { ...first, text: 'Alpha Be' };
    const completed = { ...first, text: 'Alpha Beta' };
    const duplicate = { ...tail, text: completed.text };
    const stable = row({ block: 4, text: 'the final line', base: 148 });
    const before = onSheet([partial, interior, duplicate, stable]);
    const secondTarget = {
      ...before,
      t: 20,
      caret: caret({ block: 2, top: interior.top, bottom: interior.bottom }),
    };
    const below = (rows: Row[]) =>
      typing(before, [{ ...secondTarget, rows }], ONE, undefined, { secondTarget }).below;
    expect(below([completed, interior, stable])).toEqual({
      n: 1,
      what: ['p1 gone below the caret: "Alpha Beta"'],
    });
    expect(below([completed, interior, duplicate, stable]).n).toBe(0);
  });

  it('10: an off-window copy in the edit does not account for a new unrelated line', () => {
    const copy = { ...interior, text: 'Alpha Beta' };
    const before = onSheet([first, tail]);
    const after = onSheet([first, second, copy, ...shift([tail], () => 12)]);
    const outside = { ...copy, block: 1, sheet: 2 };
    const snapshot = (rows: Row[]) =>
      frame([...before.rows, ...rows], { sheets: [1, 2], allSheets: true });
    expect(typing(before, [after], ONE, snapshot([outside])).below).toEqual({
      n: 1,
      what: ['p1 broken anew below the caret: "Alpha Beta"'],
    });
    expect(
      typing(before, [after], ONE, snapshot([outside, { ...outside, block: 2 }])).below.n,
    ).toBe(0);
  });
});

describe('frame geometry on marked pages and across builds', () => {
  const mixed = { ...TWO, columnChanges: [2] };
  const marksB = { ...MARKS, settled: 'b', newest: 'b' };
  const byBuild = new Map([
    ['a', TWO],
    ['b', mixed],
  ]);
  const g = { ...TWO, byBuild };

  it('3: uses the full text block on a marked page and the body columns elsewhere', () => {
    const appendix = row({ text: 'appendix line', sheet: 2, base: 100, left: 54, right: 295 });
    const body = { ...appendix, text: 'body line', sheet: 1 };
    const overflow = { ...appendix, text: 'past the text block', base: 112, right: 542 };
    expect(outside(frame([appendix, body, overflow]), mixed)).toEqual([
      'p1 past its column by 7.0 pt: "body line"',
      'p2 past its column by 2.0 pt: "past the text block"',
    ]);
  });

  it('3: uses the geometry of the build drawing each frame in a landing', () => {
    const line = row({ text: 'appendix line', sheet: 2, base: 100, left: 54, right: 295 });
    const held = frame([line], { marks: { ...MARKS, newest: 'b' } });
    const settled = frame([line], { marks: marksB });
    expect(worst([held], g)[3].n).toBe(1);
    expect(worst([held, settled], g)[3].n).toBe(1);
    expect(worst([settled], g)[3].n).toBe(0);
  });

  it('9, 10, 14: a wide row lower on a marked page follows a short edited row', () => {
    const short = row({ block: 1, text: 'typed here', sheet: 2, base: 100, left: 54, right: 140 });
    const wide = row({ block: 2, text: 'one wide line below', sheet: 2, base: 150, left: 54 });
    const at = caret({ block: 1, sheet: 2, top: 92, bottom: 102 });
    const before = frame([short, wide], { caret: at });
    const grown = frame(
      [
        short,
        row({ ...short, text: 'new line', base: 112, top: 104, bottom: 114 }),
        ...shift([wide], () => 12),
      ],
      { caret: at },
    );
    expect(typing(before, [grown], TWO).above.n).toBe(1);
    const typed = typing(before, [grown], mixed);
    expect.soft([typed.above.n, typed.below.n]).toEqual([0, 0]);
    expect(landing(before, [grown], new Set([1]), mixed).moved.n).toBe(0);
  });

  it('12: finds the previous paragraph in the column of the split frame’s build', () => {
    const split = frame(
      [
        row({ block: 0, text: 'previous ending', sheet: 2, base: 100, left: 54, right: 288 }),
        row({ block: 1, text: 'new paragraph', sheet: 2, base: 118, left: 306 }),
      ],
      { marks: marksB, caret: caret({ block: 1, sheet: 2, top: 110, bottom: 120, x: 306 }) },
    );
    expect(newParagraphGap(split, TWO)).toBeNull();
    expect(newParagraphGap(split, g)).toBe(0);
  });

  it('15: compares the held and settled columns using their own builds', () => {
    const line = row({ text: 'same words', sheet: 2, base: 100, left: 306 });
    const held = frame([line], { marks: { ...MARKS, newest: 'b' } });
    const settled = frame([line], { marks: marksB });
    const edited = new Set<number>();
    expect(landing(held, [settled], edited, TWO).jumped.n).toBe(0);
    expect(landing(held, [settled], edited, g).jumped).toEqual({
      n: 1,
      what: ['p2 col 1 -> p2 col 0: "same words"'],
    });
  });
});

describe('at rest against the PDF (5, 6, 8)', () => {
  // A letter page in two columns: one item a line, pdf.js style (y from the page's foot).
  const item = (x: number, y: number, w: number, str: string, size = 10) => ({
    str,
    transform: [size, 0, 0, size, x, 792 - y],
    width: w,
    height: size,
  });
  const page: LineMapPage = {
    view: [0, 0, 612, 792],
    items: [
      item(150, 60, 300, 'A Title Across The Page', 14),
      item(54, 100, 234, 'left column first line'),
      item(306, 100, 234, 'right column first line'),
      item(54, 112, 120, 'left column last.'),
      item(470, 112, 10, 'x'),
      item(480, 108, 4, '1', 6),
    ],
  } as unknown as LineMapPage;
  const g = TWO;
  const lines = pdfLines([page], g);

  it('reads lines by column: two on one baseline apart, a title across, a superscript on its line', () => {
    expect(lines.map((l) => [l.col, l.text])).toEqual([
      [-1, 'A Title Across The Page'],
      [0, 'left column first line'],
      [0, 'left column last.'],
      [1, 'right column first line'],
      [1, 'x1'],
    ]);
  });

  const drawn = (dy = 0) =>
    frame([
      row({
        kind: 'field',
        block: 0,
        text: 'A Title Across The Page',
        base: 60,
        left: 150,
        right: 450,
        size: 14,
      }),
      row({ block: 1, text: 'left column first line', base: 100 + dy, left: 54, right: 288 }),
      row({ block: 1, text: 'left column last.', base: 112, left: 54, right: 174 }),
      row({ block: 2, text: 'right column first line', base: 100, left: 306, right: 540 }),
      row({ block: 2, text: 'x1', base: 112, left: 470, right: 484 }),
    ]);
  const block = { first: 100, last: 700 };

  it('counts nothing where every line is drawn where the PDF has it', () => {
    const r = rest(drawn(), lines, g, block, null);
    expect([r.placed.n, r.starts.n, r.missing.n]).toEqual([0, 0, 0]);
  });

  it('5: a line drawn a point low; 6: a column that starts otherwise; 8: words not on the sheet', () => {
    expect(rest(drawn(1), lines, g, block, null).placed.n).toBe(1);
    const f = drawn();
    const without = { ...f, rows: f.rows.filter((r) => r.text !== 'right column first line') };
    const r = rest(without, lines, g, block, null);
    expect(r.starts.n).toBe(1);
    expect(r.missing.n).toBe(1);
    expect(r.placed.n).toBe(1);
  });

  it('6: a column that starts with a picture drawn where the PDF has it starts as the PDF’s', () => {
    // The right column starts with a figure (its words, a label, are in the PDF's text), drawn as
    // a picture of the PDF; the column's first line of text comes under it.
    const f = drawn();
    const pic = row({
      kind: 'picture',
      block: 3,
      text: '',
      base: 104,
      top: 90,
      bottom: 104,
      left: 306,
      right: 540,
      size: 0,
    });
    const figure = { ...f, rows: [...f.rows.filter((r) => r.block !== 2), pic, f.rows[4]!] };
    const rect = (y: number) => [{ page: 1, x: 306, y, w: 234, h: 14 }];
    expect(rest(figure, lines, g, block, rect(90)).starts.n).toBe(0);
    const withoutRects = rest(figure, lines, g, block, null);
    expect(withoutRects.starts).toEqual({
      n: 1,
      of: 2,
      ofByPage: { 1: 2, 2: 0 },
      what: [`p1 column 2 starts "x1", the PDF's "right column first line"`],
    });
    expect(rest(figure, lines, g, block, []).starts).toEqual(withoutRects.starts);
    expect(withoutRects.placed.n).toBe(0);
    // Drawn 10 pt off the build's rectangle: the column starts with the PDF's line, not drawn.
    const off = rest(figure, lines, g, block, rect(80));
    expect(off.starts.n).toBe(1);
    expect(off.placed.n).toBe(1);
  });

  it('6: counts a full-width opener with the columns of its own page', () => {
    const mixed = { ...g, columnChanges: [2] };
    const opener = 'Full-width appendix opener';
    const pdf = pdfLines(
      [page, { ...page, items: [item(54, 100, 486, opener)] }, { ...page, items: [] }],
      mixed,
    );
    const drawnMain = { ...drawn(), sheets: [1, 2, 3] };
    const missing = rest(drawnMain, pdf, mixed, block, null);
    expect(missing.starts.of).toBe(3);
    expect(missing.starts.what).toEqual([`p2 column 1 starts "(nothing)", the PDF's "${opener}"`]);
    expect(missing.starts).toMatchObject({ ofByPage: { 1: 2, 2: 1, 3: 0 } });
    drawnMain.rows.push(row({ text: opener, sheet: 2, base: 100, left: 54, right: 540 }));
    const intact = rest(drawnMain, pdf, mixed, block, null);
    expect([intact.starts.of, intact.starts.n]).toEqual([3, 0]);
  });

  const atSize = (size: number) => {
    const f = drawn();
    return {
      ...f,
      rows: f.rows.map((r) => (r.text === 'left column last.' ? { ...r, size } : r)),
    };
  };

  it('5: a line drawn in smaller letters between the PDF’s edges, more than 3% smaller', () => {
    const r = rest(atSize(6), lines, g, block, null);
    expect(r.placed.n).toBe(1);
    expect(r.placed.what[0]).toContain('drawn at 6 pt, the PDF’s 10 pt');
    expect(rest(atSize(9.75), lines, g, block, null).placed.n).toBe(0);
    expect(rest(atSize(9.6), lines, g, block, null).placed.n).toBe(1);
    // A line's size is that of most of its text, not of a superscript on it (`x1`).
    expect(lines.find((l) => l.text === 'x1')?.body).toBe(10);
  });

  it.each([
    [9.7, 9.69],
    [10.3, 10.31],
  ])('5: accepts a 10 pt line drawn at %s pt and rejects %s pt', (limit, outside) => {
    expect(rest(atSize(limit), lines, g, block, null).placed.n).toBe(0);
    expect(rest(atSize(outside), lines, g, block, null).placed.n).toBe(1);
  });

  it('the paragraph gap is read from the line map', () => {
    const line = (y: number) => ({ page: 1, x: 54, y, width: 200 });
    const b = (ys: number[]) => ({ lines: ys.map(line) }) as never;
    expect(paragraphGap([b([100, 112]), b([130, 142]), b([160])], 12)).toBe(6);
  });
});

describe('the scorecard', () => {
  const base: Baseline = {
    papers: { p: Object.fromEntries(Object.entries(zero()).map(([k]) => [k, 2])) },
  };
  it('fails a number above the baseline, and names one below it', () => {
    const got = { ...zero(), 1: 2, 5: 3, 9: 1 };
    expect(worse('p', got, base)).toEqual([expect.stringMatching(/^p 5 /)]);
    expect(better('p', got, base)).toHaveLength(15);
    expect(worse('q', got, base)).toEqual(['q: not in the baseline']);
  });
  it('names the first lines of every page, not only those of the first pages', () => {
    // 20 lines on page 1, then 3 on page 6: the first 12 overall would all be page 1's.
    const p1 = Array.from({ length: 20 }, (_, i) => `p1 off by ${i}.00 down: "line ${i}"`);
    const p6 = ['p6: "Langley, P."', 'p6 not drawn as a line: "Mitchell"', 'p6: "Samuel"'];
    const { pages, what } = kept([...p1, 'p2->p3 moved 12.00 pt: "x"', ...p6], 2);
    expect(pages).toEqual({ 1: 20, 2: 1, 6: 3 });
    expect(what).toEqual([p1[0], p1[1], 'p2->p3 moved 12.00 pt: "x"', p6[0], p6[1]]);
    // Lines that name no page are kept as before, the first 12.
    const caret = Array.from({ length: 14 }, (_, i) => `out of the window after "${i}"`);
    expect(kept(caret)).toEqual({ pages: {}, what: caret.slice(0, 12) });
    expect(kept(['p6: "a"', 'p6: "b"', 'p6: "c"', 'p6: "d"']).what).toHaveLength(3);
  });
});

describe('what the numbers are counted over', () => {
  const base: Baseline = { papers: {}, measured: { p: { 5: 300, 6: 40, 16: 17 } } };
  it('fails when less is measured than the baseline’s (a number may fall for that alone)', () => {
    expect(fewer('p', { 5: 300, 6: 40, 16: 17 }, base)).toEqual([]);
    expect(fewer('p', { 5: 310, 6: 40, 16: 17 }, base)).toEqual([]);
    expect(fewer('p', { 5: 300, 6: 40, 16: 11 }, base)).toEqual([
      'p 16: 11 body paragraphs compared, the baseline 17',
    ]);
    expect(fewer('q', { 5: 1, 6: 1, 16: 1 }, base)).toEqual(['q: not in the baseline']);
  });
});

describe('the order a build is answered in', () => {
  /** Answers every request held, as the spec does, and says the order. */
  const answer = (held: Held[]) => {
    const out: string[] = [];
    for (let i = nextAnswer(held); i >= 0; i = nextAnswer(held))
      out.push(said(held.splice(i, 1)[0]));
    return out;
  };
  const ask = (build: number, what: string, pictures = false): Held => ({ build, what, pictures });

  it('is the same whether the picture feed asked first or last', () => {
    // The two orders the page asked for twocol's edit 2 in, in two runs of the same check.
    const pollFirst = [ask(0, 'lines', true), ask(0, 'look'), ask(0, 'lines'), ask(0, 'lines')];
    const paneFirst = [ask(0, 'look'), ask(0, 'lines'), ask(0, 'lines'), ask(0, 'lines', true)];
    expect(answer([...pollFirst, ask(0, 'labels')])).toEqual(
      answer([...paneFirst, ask(0, 'labels')]),
    );
    expect(answer(pollFirst)).toEqual(['look', 'lines', 'lines', 'pictures lines']);
  });

  it("answers an older build's requests before a newer one's", () => {
    expect(answer([ask(0, 'labels'), ask(1, 'look'), ask(0, 'pdf'), ask(1, 'lines')])).toEqual([
      'labels',
      'pdf',
      'look (build 2)',
      'lines (build 2)',
    ]);
    expect(nextAnswer([])).toBe(-1);
  });
});
