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
  typing,
  worst,
} from './frames.ts';
import type { Caret, Frame, Marks, Row } from './record.ts';
import { type Held, nextAnswer, said } from './answers.ts';
import { paragraphGap, pdfLines, rest } from './rest.ts';
import { type Baseline, better, kept, worse, zero } from './score.ts';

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
