import { describe, expect, test } from 'vitest';
import {
  type Anchor,
  type Block,
  type Pagination,
  paginate,
  type Rules,
  type Shape,
  sliceOfLine,
} from './paginate.ts';
import { anchorsOf, floatsOf, paginateSettled } from './settled.ts';
import { INF_PENALTY } from './types.ts';

const RULES: Rules = { leading: 10, club: 150, widow: 150 };
const SHAPE: Shape = { first: [], rest: { x: 72, y: 72, height: 100 } };

const text = (id: string, lines: number, more: Partial<Block> = {}): Block => ({
  id,
  kind: 'text',
  lines,
  ...more,
});
const heading = (id: string, more: Partial<Block> = {}): Block => ({
  id,
  kind: 'heading',
  lines: 1,
  space: 12,
  penalty: -300,
  ...more,
});
/** Rows `count` lines apart from `top` on slice `slice`, `step` apart. */
const rows = (slice: number, top: number, count: number, step = 10): Anchor[] =>
  Array.from({ length: count }, (_, i) => ({ slice, top: top + i * step }));

/** Where each block's first row is: its slice and its top there. */
const where = (pag: Pagination, blocks: readonly Block[]) =>
  blocks.map((b, i) => {
    const s = pag.places[i].slice;
    return `${b.id}@${s}/${+(pag.tops[i] - pag.slices[s].top).toFixed(6)}`;
  });

describe('column-head headings that rejoin a proved paragraph', () => {
  const opening = (path: 'flow' | 'waiting') =>
    path === 'flow'
      ? [text('printed', 4, { at: rows(0, 0, 4) }), text('edit', 6, { changed: true })]
      : [text('printed', 10, { at: rows(0, 0, 10) })];
  const noteRules: Rules = {
    ...RULES,
    notes: { skip: 10, sep: 8, leading: 10, depth: 2, split: 100, stretch: 0, shrink: 0 },
  };

  test.each([
    { top: 26, placed: 7, fixed: undefined },
    { top: 36, placed: 6, fixed: 0 },
  ])('checks the room for unproved body rows below a signed heading (pin: $top)', (c) => {
    const blocks = [
      heading('heading', { columnStart: -3 }),
      text('body', 4, { at: [...rows(0, 6, 1), null, null, ...rows(0, c.top, 1)] }),
    ];
    const page = paginateSettled(blocks, RULES, SHAPE);
    expect(where(page, blocks)).toEqual(['heading@0/-3', `body@0/${c.placed}`]);
    expect(page.places[1]?.fixed).toBe(c.fixed);
    expect(page.slices[0].bottom).toBe(c.fixed === 0 ? c.top + 10 : 47);
  });

  test.each(['flow', 'waiting'] as const)(
    '%s keeps the heading at the signed column origin',
    (path) => {
      const blocks = [
        ...opening(path),
        heading('heading', { columnStart: -3 }),
        text('following', 2, { at: rows(1, 7, 2) }),
      ];
      const page = paginateSettled(blocks, RULES, SHAPE);
      expect(where(page, blocks).slice(-2)).toEqual(['heading@1/-3', 'following@1/7']);
      expect(page.places.at(-1)?.fixed).toBe(0);
    },
  );

  test.each(['flow', 'waiting'] as const)(
    '%s keeps a confirmed heading and the build’s one-row split at the signed origin',
    (path) => {
      const blocks: Block[] = [
        ...opening(path),
        heading('heading', { columnStart: -3 }),
        { id: 'label', kind: 'box', height: 0 },
        text('following', 3, { at: [...rows(1, 7, 1), ...rows(2, 0, 2)] }),
      ];
      const page = paginateSettled(blocks, RULES, SHAPE);
      expect(where(page, blocks).slice(-3)).toEqual(['heading@1/-3', 'label@1/7', 'following@1/7']);
      expect(page.places.at(-1)).toMatchObject({ fixed: 0, splits: [1] });
    },
  );

  test.each(['flow', 'waiting'] as const)(
    '%s includes a positive origin when checking a pin',
    (path) => {
      const blocks = [
        ...opening(path),
        heading('heading', { columnStart: 3 }),
        text('following', 2, { at: rows(1, 8, 2) }),
      ];
      const page = paginateSettled(blocks, RULES, SHAPE);
      expect(where(page, blocks).slice(-2)).toEqual(['heading@1/3', 'following@1/13']);
      expect(page.places.at(-1)?.fixed).toBeUndefined();
    },
  );

  describe.each(['flow', 'waiting'] as const)('%s overlap limit', (path) => {
    test.each([
      { lineHeight: 10, pin: 10, fixed: undefined },
      { lineHeight: 10, pin: 10.5, fixed: 0 },
      { lineHeight: 6, pin: 7, fixed: undefined },
      { lineHeight: 6, pin: 7.5, fixed: 0 },
    ])('a $lineHeight px heading and a pin at $pin px', ({ lineHeight, pin, fixed }) => {
      const blocks = [
        ...opening(path),
        heading('heading', { lineHeight, columnStart: 3 }),
        text('following', 2, { at: rows(1, pin, 2) }),
      ];
      const page = paginateSettled(blocks, RULES, SHAPE);
      const top = fixed === 0 ? pin : 3 + lineHeight;
      expect(where(page, blocks).slice(-2)).toEqual(['heading@1/3', `following@1/${top}`]);
      expect(page.places.at(-1)?.fixed).toBe(fixed);
    });

    test.each([
      { lineHeight: 10, pin: 10, fixed: undefined },
      { lineHeight: 10, pin: 10.5, fixed: 0 },
      { lineHeight: 6, pin: 7.5, fixed: 0 },
      { lineHeight: 1, pin: 3.625, fixed: undefined },
    ])(
      'ignores an unprinted label after a $lineHeight px heading at pin $pin',
      ({ lineHeight, pin, fixed }) => {
        const blocks: Block[] = [
          ...opening(path),
          heading('heading', { lineHeight, columnStart: 3 }),
          { id: 'label', kind: 'box', height: 0 },
          text('following', 2, { at: rows(1, pin, 2) }),
        ];
        const page = paginateSettled(blocks, RULES, SHAPE);
        expect(where(page, blocks).at(-1)).toBe(
          `following@1/${fixed === 0 ? pin : 3 + lineHeight}`,
        );
        expect(page.places.at(-1)?.fixed).toBe(fixed);
      },
    );

    test('keeps the space on an empty box above a pin with clearance', () => {
      const blocks: Block[] = [
        ...opening(path),
        heading('heading', { columnStart: 3 }),
        { id: 'spacer', kind: 'box', height: 0, space: 2 },
        text('following', 2, { at: rows(1, 16, 2) }),
      ];
      const page = paginateSettled(blocks, RULES, SHAPE);
      expect(where(page, blocks).slice(-3)).toEqual([
        'heading@1/3',
        'spacer@1/15',
        'following@1/16',
      ]);
      expect(page.places.at(-1)?.fixed).toBe(0);
    });
  });

  describe.each([
    { path: 'same slice', before: [], slice: 0, top: 6 },
    { path: 'next slice', before: opening('waiting'), slice: 1, top: 7 },
  ])('$path note budget', ({ before, slice, top }) => {
    test.each([
      { count: 9, note: true, splits: [7], fixed: undefined },
      { count: 7, note: true, splits: [], fixed: 0 },
      { count: 9, note: false, splits: [], fixed: 0 },
    ])('$count following rows with note=$note', ({ count, note, splits, fixed }) => {
      const blocks = [
        ...before,
        heading('heading', { columnStart: -3 }),
        text('following', count, {
          at: rows(slice, top, count),
          notes: note ? [{ row: 0, lines: 1 }] : undefined,
        }),
      ];
      const page = paginateSettled(blocks, noteRules, SHAPE);
      expect(where(page, blocks).slice(-2)).toEqual([
        `heading@${slice}/-3`,
        `following@${slice}/${fixed === 0 ? top : 7}`,
      ]);
      expect(page.places.at(-1)?.splits).toEqual(splits);
      expect(page.places.at(-1)?.fixed).toBe(fixed);
      expect(page.columns[slice].feet ?? []).toEqual(
        note ? [{ block: blocks.length - 1, note: 0, from: 0, to: 1 }] : [],
      );
      const { bottom, top: sliceTop } = page.slices[slice];
      expect(bottom - sliceTop + (note ? 20 : 0)).toBeLessThanOrEqual(SHAPE.rest.height);
    });

    test.each([
      { tail: 7, mark: 'following', splits: [5], fixed: undefined },
      { tail: 7, mark: 'tail', splits: [5], fixed: undefined },
      { tail: 5, mark: 'following', splits: [], fixed: 0 },
      { tail: 5, mark: 'tail', splits: [], fixed: 0 },
      { tail: 7, mark: 'neither', splits: [], fixed: 0 },
    ])('$tail trailing rows with the note on $mark', ({ tail, mark, splits, fixed }) => {
      const notes = [{ row: 0, lines: 1 }];
      const blocks = [
        ...before,
        heading('heading', { columnStart: -3 }),
        text('following', 2, {
          at: rows(slice, top, 2),
          notes: mark === 'following' ? notes : undefined,
        }),
        text('tail', tail, {
          at: rows(slice, top + 20, tail),
          notes: mark === 'tail' ? notes : undefined,
        }),
      ];
      const page = paginateSettled(blocks, noteRules, SHAPE);
      expect(where(page, blocks).slice(-3)).toEqual([
        `heading@${slice}/-3`,
        `following@${slice}/${top}`,
        `tail@${slice}/${top + 20}`,
      ]);
      expect(page.places.at(-2)?.fixed).toBe(0);
      expect(page.places.at(-1)?.splits).toEqual(splits);
      expect(page.places.at(-1)?.fixed).toBe(fixed);
      const marked = blocks.length - (mark === 'following' ? 2 : 1);
      expect(page.columns[slice].feet ?? []).toEqual(
        mark === 'neither' ? [] : [{ block: marked, note: 0, from: 0, to: 1 }],
      );
      const { bottom, top: sliceTop } = page.slices[slice];
      expect(bottom - sliceTop + (mark === 'neither' ? 0 : 20)).toBeLessThanOrEqual(
        SHAPE.rest.height,
      );
    });
  });

  test.each([
    { lines: 1, count: 8, splits: [6], fixed: undefined },
    { lines: 3, count: 6, splits: [4], fixed: undefined },
    { lines: 0, count: 8, splits: [], fixed: 0 },
  ])(
    'budgets a $lines-line note on the continued row before $count trailing rows',
    ({ lines, count, splits, fixed }) => {
      const blocks = [
        heading('heading', { columnStart: -3 }),
        text('following', 11, {
          at: [...rows(0, 6, 9), ...rows(1, 0, 2)],
          notes: lines ? [{ row: 9, lines }] : undefined,
        }),
        text('tail', count, { at: rows(1, 20, count) }),
      ];
      const page = paginateSettled(blocks, noteRules, SHAPE);
      expect(where(page, blocks)).toEqual(['heading@0/-3', 'following@0/6', 'tail@1/20']);
      expect(page.places[1]).toMatchObject({ fixed: 0, splits: [9] });
      expect(page.places[2].splits).toEqual(splits);
      expect(page.places[2].fixed).toBe(fixed);
      expect(page.columns[1].feet ?? []).toEqual(
        lines ? [{ block: 1, note: 0, from: 0, to: lines }] : [],
      );
      const { bottom, top } = page.slices[1];
      expect(bottom - top + (lines ? 10 * (lines + 1) : 0)).toBe(SHAPE.rest.height);
    },
  );

  test('a heading note leaves a later column without notes on its own anchors', () => {
    const blocks = [
      heading('heading', { columnStart: -3 }),
      text('with note', 2, { at: rows(0, 7, 2), notes: [{ row: 0, lines: 1 }] }),
      text('middle', 1, { at: rows(1, 0, 1) }),
      text('later', 10, { at: rows(2, 1, 10) }),
    ];
    const page = paginateSettled(blocks, noteRules, SHAPE);
    expect(where(page, blocks)).toEqual([
      'heading@0/-3',
      'with note@0/7',
      'middle@1/0',
      'later@2/1',
    ]);
    expect(page.columns[0].feet).toEqual([{ block: 1, note: 0, from: 0, to: 1 }]);
    expect(page.columns[2].feet).toBeUndefined();
    expect(page.places[3]).toMatchObject({ fixed: 0, splits: [] });
  });

  test('a pinned row can split one insertion when there is room for the other notes', () => {
    const shape = { ...SHAPE, rest: { ...SHAPE.rest, height: 120 } };
    const long = { row: 0, lines: 7 };
    const short = { row: 0, lines: 1 };
    const body = (notes: Block['notes']) => [
      heading('heading', { columnStart: -3 }),
      text('body', 1, { at: rows(0, 49, 1), notes }),
    ];
    const split = body([long]);
    const kept = paginateSettled(split, noteRules, shape);
    expect(where(kept, split)).toEqual(['heading@0/-3', 'body@0/49']);
    expect(kept.columns.map((c) => c.feet)).toEqual([
      [{ block: 1, note: 0, from: 0, to: 5 }],
      [{ block: 1, note: 0, from: 5, to: 7 }],
    ]);

    const crowded = body([long, short]);
    const flowed = paginateSettled(crowded, noteRules, shape);
    expect(where(flowed, crowded)).toEqual(['heading@0/-3', 'body@0/7']);
    expect(flowed.places[1]?.fixed).toBeUndefined();
    expect(flowed.columns[0].feet).toEqual([
      { block: 1, note: 0, from: 0, to: 7 },
      { block: 1, note: 1, from: 0, to: 1 },
    ]);
  });

  test.each([
    { count: 8, fixed: 0, placed: 6 },
    { count: 9, fixed: undefined, placed: 7 },
  ])('checks an unproved continuation row after $count pinned rows', ({ count, fixed, placed }) => {
    const at = [...rows(0, 6, 1), ...rows(1, 0, count), null, ...rows(2, 10, 1)];
    const blocks: Block[] = [
      heading('heading', { columnStart: -3 }),
      { id: 'figure', kind: 'box', height: 10, float: true, at: rows(1, 90, 1) },
      text('following', at.length, { at }),
    ];
    const page = paginateSettled(blocks, RULES, SHAPE);
    expect(where(page, blocks)).toEqual(['heading@0/-3', 'figure@1/90', `following@0/${placed}`]);
    expect(page.places[1]?.apart).toBe(true);
    expect(page.places[2]?.fixed).toBe(fixed);
    const { bottom, top } = page.slices[1];
    expect(bottom - top).toBeLessThanOrEqual(90);
  });

  test.each([
    { leadingTop: 0, count: 8, fixed: 9 },
    { leadingTop: 6, count: 9, fixed: undefined },
  ])('checks an unproved row when rejoining at a column break ($count pinned rows)', (c) => {
    const at = [...rows(0, c.leadingTop, 9), ...rows(1, 0, c.count), null, ...rows(2, 10, 1)];
    const blocks: Block[] = [
      heading('heading', { columnStart: -3 }),
      { id: 'figure', kind: 'box', height: 10, float: true, at: rows(1, 90, 1) },
      text('following', at.length, { at }),
    ];
    const page = paginateSettled(blocks, RULES, SHAPE);
    expect(where(page, blocks)).toEqual(['heading@0/-3', 'figure@1/90', 'following@0/7']);
    expect(page.places[1]?.apart).toBe(true);
    expect(page.places[2]?.fixed).toBe(c.fixed);
    expect(page.places[2]?.splits).toEqual([9, 18]);
    const { bottom, top } = page.slices[1];
    expect(bottom - top).toBe(90);
  });

  describe.each([
    { path: 'same slice', before: [], slice: 0 },
    { path: 'next slice', before: opening('waiting'), slice: 1 },
  ])('$path held figure', ({ before, slice }) => {
    test.each([
      { prefix: 0, split: 5 },
      { prefix: 2, split: 3 },
    ])('keeps the figure clear after $prefix pinned rows', ({ prefix, split }) => {
      const following = [
        ...(prefix ? [text('near', prefix, { at: rows(slice, 7, prefix) })] : []),
        text('following', 6 - prefix, { at: rows(slice, 7 + 10 * prefix, 6 - prefix) }),
      ];
      const blocks: Block[] = [
        ...before,
        heading('heading', { columnStart: -3 }),
        {
          id: 'figure',
          kind: 'box',
          height: 30,
          float: true,
          preserveHeight: true,
          at: rows(slice, 64, 1),
        },
        ...following,
      ];
      const page = paginateSettled(blocks, RULES, SHAPE);
      const figure = blocks.length - following.length - 1;
      expect(where(page, blocks).at(figure)).toBe(`figure@${slice}/64`);
      expect(where(page, blocks).at(-1)).toBe(`following@${slice}/${7 + 10 * prefix}`);
      if (prefix) expect(page.places.at(-2)?.fixed).toBe(0);
      expect(page.places.at(-1)?.splits).toEqual([split]);
      expect(page.places.at(-1)?.fixed).toBeUndefined();
      expect(page.places[figure]?.apart).toBe(true);
    });

    test.each([
      { count: 3, fixed: 0, placed: 6, splits: [] },
      { count: 5, fixed: undefined, placed: 7, splits: [3] },
    ])(
      'keeps a flowing note above the figure after $count body rows',
      ({ count, fixed, placed, splits }) => {
        const blocks: Block[] = [
          ...before,
          heading('heading', { columnStart: -3 }),
          { id: 'figure', kind: 'box', height: 30, float: true, at: rows(slice, 64, 1) },
          text('following', count, { at: rows(slice, 6, count), notes: [{ row: 0, lines: 1 }] }),
        ];
        const page = paginateSettled(blocks, noteRules, SHAPE);
        const body = blocks.length - 1;
        expect(where(page, blocks).slice(-2)).toEqual([
          `figure@${slice}/64`,
          `following@${slice}/${placed}`,
        ]);
        expect(page.places[body - 1]?.apart).toBe(true);
        expect(page.places[body]?.splits).toEqual(splits);
        expect(page.places[body]?.fixed).toBe(fixed);
        expect(page.columns[slice].feet).toEqual([{ block: body, note: 0, from: 0, to: 1 }]);
        const { bottom, top } = page.slices[slice];
        expect(bottom - top + 20).toBeLessThanOrEqual(64);
      },
    );
  });

  test('a printed note below a held figure keeps the body pinned', () => {
    const blocks: Block[] = [
      heading('heading', { columnStart: -3 }),
      { id: 'figure', kind: 'box', height: 20, float: true, at: rows(0, 64, 1) },
      text('following', 5, {
        at: rows(0, 7, 5),
        notes: [{ row: 0, lines: 1, slices: [0], baselines: [98] }],
      }),
    ];
    const page = paginateSettled(blocks, noteRules, SHAPE);
    expect(where(page, blocks)).toEqual(['heading@0/-3', 'figure@0/64', 'following@0/7']);
    expect(page.places[1]?.apart).toBe(true);
    expect(page.places[2]).toMatchObject({ fixed: 0, splits: [] });
    expect(page.slices[0].bottom - page.slices[0].top).toBe(57);
    expect(page.columns[0].feet).toEqual([{ block: 2, note: 0, from: 0, to: 1 }]);
  });

  test('waiting below a held float keeps its fitted clearance and following pin', () => {
    const blocks: Block[] = [
      ...opening('waiting'),
      heading('heading', { columnStart: -3 }),
      text('following', 2, { space: 4, at: rows(1, 44, 2) }),
      { id: 'figure', kind: 'box', float: true, height: 30, at: rows(1, 0, 1) },
    ];
    const page = paginateSettled(blocks, RULES, SHAPE);
    expect(where(page, blocks).slice(-3)).toEqual(['heading@1/33', 'following@1/44', 'figure@1/0']);
    expect(page.places.at(-2)?.fixed).toBe(0);
    expect(page.places.at(-1)?.apart).toBe(true);
  });
});

describe.each([false, true])('heading keeps during live rejoin (label: %s)', (label) => {
  test.each([
    { proof: 'live', changed: true, cut: 1, split: 2, fixed: undefined },
    { proof: 'current build', changed: false, cut: 1, split: 1, fixed: 0 },
    { proof: 'live', changed: true, cut: 2, split: 2, fixed: 0 },
  ])('a $proof heading with a pin that breaks after $cut row(s)', (c) => {
    const blocks = [
      text('prefix', 5, { at: rows(0, 0, 5) }),
      heading('heading', { changed: c.changed }),
      ...(label ? [{ id: 'label', kind: 'box' as const, height: 0 }] : []),
      text('body', 3, { at: [...rows(0, 100 - 10 * c.cut, c.cut), ...rows(1, 0, 3 - c.cut)] }),
    ];
    const page = paginateSettled(blocks, RULES, SHAPE);
    const body = blocks.length - 1;
    expect(page.places[1].slice).toBe(0);
    expect(page.places[body]).toMatchObject({ slice: 0, splits: [c.split] });
    expect(page.places[body].fixed).toBe(c.fixed);
    expect(sliceOfLine(page, body, 1)).toBe(c.split === 1 ? 1 : 0);
  });

  test.each([
    { top: 80, placed: 80, fixed: 0 },
    { top: 90, placed: 72, fixed: undefined },
  ])(
    'keeps an unpinned second body row within the column (pin: $top)',
    ({ top, placed, fixed }) => {
      const blocks = [
        text('prefix', 5, { at: rows(0, 0, 5) }),
        heading('heading', { changed: true }),
        ...(label ? [{ id: 'label', kind: 'box' as const, height: 0 }] : []),
        text('body', 3, { at: [{ slice: 0, top }, null, { slice: 1, top: 0 }] }),
      ];
      const page = paginateSettled(blocks, RULES, SHAPE);
      const body = blocks.length - 1;
      expect(where(page, blocks).at(-1)).toBe(`body@0/${placed}`);
      expect(page.places[body]).toMatchObject({ slice: 0, splits: [2] });
      expect(page.places[body].fixed).toBe(fixed);
      expect(sliceOfLine(page, body, 1)).toBe(0);
      expect(page.slices[0].bottom - page.slices[0].top).toBeLessThanOrEqual(SHAPE.rest.height);
    },
  );

  test.each([
    { top: 70, placed: 70, fixed: 0 },
    { top: 80, placed: 62, fixed: undefined },
  ])('keeps an unpinned second body row above a held float (pin: $top)', (c) => {
    const blocks: Block[] = [
      text('prefix', 4, { at: rows(0, 0, 4) }),
      { id: 'figure', kind: 'box', float: true, height: 10, at: rows(0, 90, 1) },
      heading('heading', { changed: true }),
      ...(label ? [{ id: 'label', kind: 'box' as const, height: 0 }] : []),
      text('body', 3, { at: [{ slice: 0, top: c.top }, null, { slice: 1, top: 10 }] }),
    ];
    const page = paginateSettled(blocks, RULES, SHAPE);
    const body = blocks.length - 1;
    expect(page.places[1]).toMatchObject({ slice: 0, apart: true });
    expect(where(page, blocks).at(-1)).toBe(`body@0/${c.placed}`);
    expect(page.places[body]).toMatchObject({ slice: 0, splits: [2] });
    expect(page.places[body].fixed).toBe(c.fixed);
    expect(page.slices[0].bottom - page.slices[0].top).toBeLessThanOrEqual(90);
  });
});

describe('rejoining around a held figure', () => {
  const figure: Block = {
    id: 'figure',
    kind: 'box',
    height: 30,
    float: true,
    at: rows(0, 50, 1),
  };
  const edited = { changed: true, built: 3 };
  const noteRules: Rules = {
    ...RULES,
    notes: { skip: 10, sep: 8, leading: 10, depth: 2, split: 100, stretch: 0, shrink: 0 },
  };
  const blocksAroundFigure = (edit: Partial<Block>) => [
    figure,
    text('before', 1, { at: rows(0, 0, 1) }),
    text('edited', 3, { space: 10, ...edit }),
    text('waiting', 1),
    text('following', 1, { at: rows(0, 80, 1) }),
  ];
  const waitingOnNextSlice = [
    'figure@0/50',
    'before@0/0',
    'edited@0/20',
    'waiting@1/0',
    'following@1/10',
  ];

  test('the build placed the waiting row above the figure and the proved row below it', () => {
    const blocks = blocksAroundFigure({ at: rows(0, 10, 3) });
    const page = paginateSettled(blocks, RULES, SHAPE);
    expect(page.places[0].apart).toBe(true);
    expect(where(page, blocks)).toEqual([
      'figure@0/50',
      'before@0/0',
      'edited@0/10',
      'waiting@0/40',
      'following@0/80',
    ]);
    expect(page.places[4].fixed).toBe(0);
  });

  test('an edit that keeps its lines cannot rejoin through the figure even without notes', () => {
    const blocks = blocksAroundFigure(edited);
    const page = paginateSettled(blocks, RULES, SHAPE);
    expect(page.places[0].apart).toBe(true);
    expect(where(page, blocks)).toEqual(waitingOnNextSlice);
    expect(page.places[4].fixed).toBeUndefined();
  });

  test('a note on a later slice does not let a waiting row enter the figure', () => {
    const blocks = [
      ...blocksAroundFigure(edited),
      text('later', 1, { at: rows(1, 20, 1), notes: [{ row: 0, lines: 1, slices: [1] }] }),
    ];
    const page = paginateSettled(blocks, noteRules, SHAPE);
    expect(page.places[0].apart).toBe(true);
    expect(where(page, blocks)).toEqual([...waitingOnNextSlice, 'later@1/20']);
    expect(page.columns[0].feet).toBeUndefined();
    expect(page.columns[1].feet).toEqual([{ block: 5, note: 0, from: 0, to: 1 }]);
  });

  test('without a build count the builder keeps the same break before the figure', () => {
    const blocks = blocksAroundFigure({ changed: true });
    const page = paginateSettled(blocks, RULES, SHAPE);
    expect(where(page, blocks)).toEqual(waitingOnNextSlice);
  });

  test('without the figure the waiting row can stay on the same slice', () => {
    const blocks = blocksAroundFigure(edited).slice(1);
    const page = paginateSettled(blocks, RULES, SHAPE);
    expect(where(page, blocks)).toEqual([
      'before@0/0',
      'edited@0/20',
      'waiting@0/50',
      'following@0/80',
    ]);
    expect(page.places[3].fixed).toBe(0);
  });

  test('a proved row below the figure can rejoin with nothing waiting above it', () => {
    const blocks = blocksAroundFigure(edited).filter((b) => b.id !== 'waiting');
    const page = paginateSettled(blocks, RULES, SHAPE);
    expect(where(page, blocks)).toEqual([
      'figure@0/50',
      'before@0/0',
      'edited@0/20',
      'following@0/80',
    ]);
    expect(page.places[3].fixed).toBe(0);
  });

  test('a proved row and its note can fit below the figure', () => {
    const blocks = [
      ...blocksAroundFigure(edited).slice(0, 3),
      text('following', 1, { at: rows(0, 80, 1), notes: [{ row: 0, lines: 1, slices: [0] }] }),
    ];
    const shape = { ...SHAPE, rest: { ...SHAPE.rest, height: 110 } };
    const page = paginateSettled(blocks, noteRules, shape);
    expect(where(page, blocks)).toEqual([
      'figure@0/50',
      'before@0/0',
      'edited@0/20',
      'following@0/80',
    ]);
    expect(page.places[3].fixed).toBe(0);
    expect(page.columns[0].feet).toEqual([{ block: 3, note: 0, from: 0, to: 1 }]);
    expect(page.slices[0].bottom - page.slices[0].top).toBe(90);
  });

  test('a waiting row may end at the figure when the proved row is below it', () => {
    const blocks = blocksAroundFigure({ ...edited, space: 0 });
    const page = paginateSettled(blocks, RULES, SHAPE);
    expect(where(page, blocks)).toEqual([
      'figure@0/50',
      'before@0/0',
      'edited@0/10',
      'waiting@0/40',
      'following@0/80',
    ]);
    expect(page.places[4].fixed).toBe(0);
  });

  test('a fitted waiting box can rejoin above the figure', () => {
    const edited = { changed: true, built: 2 };
    const blocks = [
      { ...figure, at: rows(0, 55, 1) },
      text('before', 1, { at: rows(0, 0, 1) }),
      text('edited', 2, edited),
      { id: 'waiting', kind: 'box', height: 13, space: 14 } satisfies Block,
      text('following', 1, { at: rows(0, 40, 1) }),
    ];
    const page = paginateSettled(blocks, RULES, SHAPE);
    expect(where(page, blocks)).toEqual([
      'figure@0/55',
      'before@0/0',
      'edited@0/10',
      'waiting@0/30',
      'following@0/40',
    ]);
    expect(page.places[3].room).toBe(10);
    expect(page.places[4].fixed).toBe(0);
  });
});

describe('rejoining at an exact pin after a line count changes', () => {
  const figure: Block = {
    id: 'figure',
    kind: 'box',
    height: 8,
    float: true,
    at: rows(0, 52, 1),
  };
  const before = text('before', 1, { at: rows(0, 0, 1) });
  const edit = { changed: true, built: 4, space: 10 };
  const edited = text('edited', 3, edit);
  const following = text('following', 1, { space: 10, at: rows(0, 62, 1) });
  const noteRules: Rules = {
    ...RULES,
    notes: { skip: 10, sep: 8, leading: 10, depth: 2, split: 100, stretch: 0, shrink: 0 },
  };

  test('deleting one line can keep the original pin below the figure', () => {
    const built = [figure, before, text('edited', 4, { space: 10, at: rows(0, 10, 4) }), following];
    const settled = paginateSettled(built, RULES, SHAPE);
    expect(where(settled, built)).toEqual([
      'figure@0/52',
      'before@0/0',
      'edited@0/10',
      'following@0/62',
    ]);
    expect(settled.places[3].fixed).toBe(0);

    const blocks = [figure, before, edited, following];
    const page = paginateSettled(blocks, RULES, SHAPE);
    expect(page.places[0].apart).toBe(true);
    expect(where(page, blocks)).toEqual([
      'figure@0/52',
      'before@0/0',
      'edited@0/20',
      'following@0/62',
    ]);
    expect(page.places[3].fixed).toBe(0);
  });

  test.each([
    { glue: 10, waitingAt: 'waiting@0/50', followingAt: 'following@0/80', fixed: 0 },
    { glue: 12, waitingAt: 'waiting@1/0', followingAt: 'following@1/28', fixed: undefined },
  ])('keeps the builder’s boundary for waiting rows with $glue px of glue', (c) => {
    const blocks = [
      { ...figure, height: 20, at: rows(0, 60, 1) },
      before,
      text('edited', 3, { ...edit, space: c.glue }),
      text('waiting', 1),
      text('following', 1, { space: 30 - c.glue, at: rows(0, 80, 1) }),
    ];
    const page = paginateSettled(blocks, RULES, SHAPE);
    expect(where(page, blocks)).toEqual([
      'figure@0/60',
      'before@0/0',
      `edited@0/${10 + c.glue}`,
      c.waitingAt,
      c.followingAt,
    ]);
    expect(page.places[4].fixed).toBe(c.fixed);
  });

  test('rejects a pin that starts inside the figure', () => {
    const blocks = [{ ...figure, height: 14 }, before, edited, following];
    const page = paginateSettled(blocks, RULES, SHAPE);
    expect(where(page, blocks)).toEqual([
      'figure@0/52',
      'before@0/0',
      'edited@0/20',
      'following@1/0',
    ]);
    expect(page.places[3].fixed).toBeUndefined();
  });

  test.each([
    { slice: 0, top: 76 },
    { slice: 1, top: 30 },
  ])('checks the later fixed row against a second figure on slice $slice', ({ slice, top }) => {
    const blocks = [
      figure,
      { ...figure, id: 'second figure', at: rows(slice, top, 1) },
      before,
      edited,
      text('following', 2, {
        space: 10,
        at: [
          { slice: 0, top: 62 },
          { slice, top: top - 1 },
        ],
      }),
    ];
    const page = paginateSettled(blocks, RULES, SHAPE);
    expect(page.places.slice(0, 2).map((p) => p.apart)).toEqual([true, true]);
    expect(where(page, blocks)).toEqual([
      'figure@0/52',
      `second figure@${slice}/${top}`,
      'before@0/0',
      'edited@0/20',
      'following@1/0',
    ]);
    expect(page.places[4].fixed).toBeUndefined();
  });

  test.each([
    { height: 90, headingAt: 'heading@0/60', linesAt: 'lines@0/70', fixed: 0 },
    { height: 75, headingAt: 'heading@1/0', linesAt: 'lines@1/10', fixed: undefined },
  ])('a heading at the figure’s edge keeps both lines with it in $height px', (c) => {
    const blocks = [
      figure,
      before,
      edited,
      heading('heading', { space: 10, at: rows(0, 60, 1) }),
      text('lines', 2),
    ];
    const shape = { ...SHAPE, rest: { ...SHAPE.rest, height: c.height } };
    const page = paginateSettled(blocks, RULES, shape);
    expect(where(page, blocks)).toEqual([
      'figure@0/52',
      'before@0/0',
      'edited@0/20',
      c.headingAt,
      c.linesAt,
    ]);
    expect(page.places[3].fixed).toBe(c.fixed);
    expect(page.places[4].splits).toEqual([]);
  });

  test.each([
    { height: 110, at: 'following@0/80', slice: 0, fixed: 0 },
    { height: 100, at: 'following@1/0', slice: 1, fixed: undefined },
  ])('checks the note marked below a figure against the $height px column', (c) => {
    const blocks = [
      { ...figure, height: 30, at: rows(0, 50, 1) },
      before,
      edited,
      text('following', 1, { space: 30, at: rows(0, 80, 1), notes: [{ row: 0, lines: 1 }] }),
    ];
    const shape = { ...SHAPE, rest: { ...SHAPE.rest, height: c.height } };
    const page = paginateSettled(blocks, noteRules, shape);
    expect(where(page, blocks)).toEqual(['figure@0/50', 'before@0/0', 'edited@0/20', c.at]);
    expect(page.places[3].fixed).toBe(c.fixed);
    expect(page.columns[c.slice].feet).toEqual([{ block: 3, note: 0, from: 0, to: 1 }]);
  });

  test('does not squeeze away the waiting box’s space to keep an exact pin', () => {
    const blocks = [
      { ...figure, height: 20, at: rows(0, 60, 1) },
      before,
      edited,
      { id: 'waiting', kind: 'box', height: 10, space: 5 } satisfies Block,
      text('following', 1, { space: 20, at: rows(0, 80, 1) }),
    ];
    const page = paginateSettled(blocks, RULES, SHAPE);
    expect(where(page, blocks)).toEqual([
      'figure@0/60',
      'before@0/0',
      'edited@0/20',
      'waiting@1/0',
      'following@1/30',
    ]);
    expect(page.places[3].room).toBeUndefined();
    expect(page.places[4].fixed).toBeUndefined();
  });
});

describe('paginateSettled', () => {
  test('without a block a build set, it is the paginator', () => {
    const blocks = [text('a', 6), heading('h'), text('b', 9), text('c', 4)];
    const plain = paginate(blocks, RULES, SHAPE);
    expect(paginateSettled(blocks, RULES, SHAPE)).toEqual(plain);
  });

  test.each([
    { top: 30, placed: 0, fixed: undefined, bottom: 40 },
    { top: 38, placed: 10, fixed: 0, bottom: 48 },
    { top: 40, placed: 10, fixed: 0, bottom: 50 },
  ])('checks the room for a wrapped command between two pins (last pin: $top)', (c) => {
    const blocks = [text('body', 4, { at: [...rows(0, 10, 1), null, null, ...rows(0, c.top, 1)] })];
    const page = paginateSettled(blocks, RULES, SHAPE);
    expect(where(page, blocks)).toEqual([`body@0/${c.placed}`]);
    expect(page.places[0]?.fixed).toBe(c.fixed);
    expect(page.slices[0].bottom).toBe(c.bottom);
  });

  test('a gap check leaves consecutive pins on their measured baselines', () => {
    const blocks = [text('body', 4, { at: rows(0, 10, 4, 6) })];
    const page = paginateSettled(blocks, RULES, SHAPE);
    expect(where(page, blocks)).toEqual(['body@0/10']);
    expect(page.places[0]?.fixed).toBe(0);
    expect(page.slices[0].bottom).toBe(38);
  });

  test.each([
    { count: 1, next: 20, fixed: 0, splits: [2], bottom: 90 },
    { count: 3, next: 20, fixed: 0, splits: [3], bottom: 100 },
    { count: 3, next: 0, fixed: undefined, splits: [], bottom: 50 },
  ])('turns an overflowing gap only when there is room before the next pin', (c) => {
    const at = [...rows(0, 70, 1), ...Array<null>(c.count).fill(null), ...rows(1, c.next, 1)];
    const page = paginateSettled([text('body', at.length, { at })], RULES, SHAPE);
    expect(page.places[0]?.fixed).toBe(c.fixed);
    expect(page.places[0]?.splits).toEqual(c.splits);
    expect(page.slices[0].bottom).toBe(c.bottom);
  });

  test.each([false, true])('many gap turns keep a bounded probe (last gap fits: %s)', (fits) => {
    const count = 12;
    const anchors = Array.from({ length: count }, (_, slice) => [
      ...rows(slice, 20, 7),
      null,
      null,
    ]).flat();
    if (fits) anchors.pop();

    let reads = 0;
    const at = new Proxy(anchors, {
      get(target, key, receiver) {
        if (typeof key === 'string' && /^\d+$/.test(key)) reads++;
        return Reflect.get(target, key, receiver);
      },
    });
    const page = paginateSettled([text('body', at.length, { at })], RULES, SHAPE);
    expect(reads).toBeLessThan(2_048);
    if (fits) {
      expect(page.places[0]).toMatchObject({
        slice: 0,
        fixed: 0,
        splits: Array.from({ length: count - 1 }, (_, slice) => 8 + slice * 9),
      });
    } else {
      expect(page.places[0]).toMatchObject({
        slice: 0,
        splits: Array.from({ length: 10 }, (_, slice) => 10 + slice * 10),
      });
      expect(page.places[0]?.fixed).toBeUndefined();
    }
  });

  test.each([false, true])('a trailing gap fits the column (distant pin: %s)', (distant) => {
    const body = (top: number) => {
      const at = [...rows(0, top, 1), null, null, ...(distant ? rows(2, 20, 1) : [])];
      return text('body', at.length, { at });
    };
    const kept = paginateSettled([body(70)], RULES, SHAPE);
    expect(kept.places[0]?.fixed).toBe(0);
    expect(kept.slices[0].bottom).toBe(100);

    const flowed = paginateSettled([body(80)], RULES, SHAPE);
    expect(flowed.places[0]?.fixed).toBeUndefined();
    expect(flowed.slices[0].bottom).toBe(distant ? 40 : 30);
  });

  test.each([
    { top: 50, fixed: 0, bottom: 80 },
    { top: 60, fixed: undefined, bottom: 30 },
  ])('a trailing gap leaves room for a note anchored above it (pin: $top)', (c) => {
    const rules: Rules = {
      ...RULES,
      notes: { skip: 10, sep: 8, leading: 10, depth: 2, split: 100, stretch: 0, shrink: 0 },
    };
    const body = text('body', 3, {
      at: [...rows(0, c.top, 1), null, null],
      notes: [{ row: 0, lines: 1 }],
    });
    const page = paginateSettled([body], rules, SHAPE);
    expect(page.places[0]?.fixed).toBe(c.fixed);
    expect(page.slices[0].bottom).toBe(c.bottom);
    expect(page.columns[0].feet).toEqual([{ block: 0, note: 0, from: 0, to: 1 }]);
  });

  test.each([
    { count: 6, figure: false, fixed: 0, splits: [] },
    { count: 8, figure: false, fixed: undefined, splits: [6] },
    { count: 5, figure: true, fixed: undefined, splits: [4] },
  ])('later pins leave room for the note carried by a turned list row', (c) => {
    const rules: Rules = {
      ...RULES,
      notes: { skip: 10, sep: 8, leading: 10, depth: 2, split: 100, stretch: 0, shrink: 0 },
    };
    const blocks: Block[] = [
      text('list', 3, {
        at: [...rows(0, 90, 1), null, ...rows(1, 10, 1)],
        notes: [{ row: 1, lines: 1 }],
      }),
      ...(c.figure
        ? [{ id: 'figure', kind: 'box' as const, height: 10, float: true, at: rows(1, 84, 1) }]
        : []),
      text('tail', c.count, { at: rows(1, 20, c.count) }),
    ];
    const page = paginateSettled(blocks, rules, SHAPE);
    expect(page.places[0]).toEqual({ slice: 0, fixed: 0, splits: [1] });
    if (c.figure) expect(page.places[1]?.apart).toBe(true);
    expect(page.places.at(-1)?.fixed).toBe(c.fixed);
    expect(page.places.at(-1)?.splits).toEqual(c.splits);
    expect(page.columns[1].feet).toEqual([{ block: 0, note: 0, from: 0, to: 1 }]);
    const { bottom, top } = page.slices[1];
    expect(bottom - top + 20).toBeLessThanOrEqual(c.figure ? 84 : 100);
  });

  test.each([
    { top: 0, fixed: undefined, splits: [], apart: undefined },
    { top: 10, fixed: 0, splits: [1], apart: true },
  ])('does not turn a list row through a later apart box (box top: $top)', (c) => {
    const blocks: Block[] = [
      text('list', 3, { at: [...rows(0, 90, 1), null, ...rows(1, 20, 1)] }),
      { id: 'aside', kind: 'box', height: 10, at: rows(1, c.top, 1) },
    ];
    const page = paginateSettled(blocks, RULES, SHAPE);
    expect(page.places[0]?.fixed).toBe(c.fixed);
    expect(page.places[0]?.splits).toEqual(c.splits);
    expect(page.places[1]?.apart).toBe(c.apart);
  });

  describe('a box that has moved inline since the build', () => {
    const edited = text('edit', 1, { changed: true, built: 1 });
    const aside = (top: number): Block => ({
      id: 'aside',
      kind: 'box',
      height: 10,
      at: rows(0, top, 1),
    });

    test('an unproved row can use the old box position', () => {
      const blocks = [edited, aside(35), text('list', 2, { at: [...rows(0, 25, 1), null] })];
      const page = paginateSettled(blocks, RULES, SHAPE);
      expect(where(page, blocks)).toEqual(['edit@0/0', 'aside@0/10', 'list@0/25']);
      expect(page.places[1]?.apart).toBeUndefined();
      expect(page.places[2]).toMatchObject({ fixed: 0, splits: [] });
      expect(page.slices[0].bottom - page.slices[0].top).toBe(45);
    });

    test('a flowing note can use the old box position', () => {
      const rules: Rules = {
        ...RULES,
        notes: { skip: 10, sep: 8, leading: 10, depth: 2, split: 100, stretch: 0, shrink: 0 },
      };
      const blocks = [
        edited,
        aside(45),
        text('body', 1, { at: rows(0, 25, 1), notes: [{ row: 0, lines: 1 }] }),
      ];
      const page = paginateSettled(blocks, rules, SHAPE);
      expect(where(page, blocks)).toEqual(['edit@0/0', 'aside@0/10', 'body@0/25']);
      expect(page.places[1]?.apart).toBeUndefined();
      expect(page.places[2]?.fixed).toBe(0);
      expect(page.columns[0].feet).toEqual([{ block: 2, note: 0, from: 0, to: 1 }]);
    });

    test('a measured list prefix can use the old box position', () => {
      const blocks = [
        edited,
        aside(45),
        text('body', 1, { at: rows(0, 25, 1) }),
        text('list', 2, { changed: true, atPrefix: rows(0, 45, 1) }),
      ];
      const page = paginateSettled(blocks, RULES, SHAPE);
      expect(where(page, blocks)).toEqual(['edit@0/0', 'aside@0/10', 'body@0/25', 'list@0/45']);
      expect(page.places[1]?.apart).toBeUndefined();
      expect(page.places[2]?.fixed).toBe(0);
      expect(page.places[3]).toMatchObject({ fixed: 0, splits: [] });
    });
  });

  test('a gap turn cannot split the first two rows after a heading', () => {
    const blocks = [
      heading('heading', { columnStart: -3 }),
      text('body', 4, { at: [...rows(0, 90, 1), null, null, ...rows(1, 50, 1)] }),
    ];
    const page = paginateSettled(blocks, RULES, SHAPE);
    expect(where(page, blocks)).toEqual(['heading@0/-3', 'body@0/7']);
    expect(page.places[1]).toEqual({ slice: 0, splits: [] });
  });

  test('a changed list with the only remaining anchors flows as one block', () => {
    const list = text('list', 8, { changed: true, atPrefix: rows(0, 50, 3, 20) });
    const pag = paginateSettled([list], RULES, { ...SHAPE, cols: 2 });
    expect(pag.settled).toBeUndefined();
    expect(pag.places[0]).toEqual({ slice: 0, splits: [] });
    expect(pag.tops[0]).toBe(0);
  });

  test('a full-width title leaves room in both columns', () => {
    const title = {
      id: 'title',
      kind: 'box',
      height: 30,
      at: rows(0, 0, 1),
      span: 2,
    } satisfies Block;
    const blocks = [
      title,
      text('left', 7, { at: rows(0, 30, 7) }),
      text('right', 2),
      text('right anchor', 1, { at: rows(1, 55, 1) }),
    ];
    const pag = paginateSettled(blocks, RULES, SHAPE);
    expect(pag.places[0].apart).toBe(true);
    expect(where(pag, blocks)).toEqual([
      'title@0/0',
      'left@0/30',
      'right@1/35',
      'right anchor@1/55',
    ]);
  });

  test('a proven prefix uses its measured column room while later rows and notes flow', () => {
    const shape: Shape = { ...SHAPE, cols: 2 };
    const rules: Rules = {
      ...RULES,
      notes: { skip: 5, stretch: 0, shrink: 0, sep: 7, leading: 8, depth: 0, split: 100 },
    };
    const title: Block = { id: 'title', kind: 'box', height: 30, at: rows(0, 0, 1), span: 2 };
    const lead = text('lead', 1, { at: rows(0, 30, 1) });
    const list = text('list', 8, {
      changed: true,
      atPrefix: rows(0, 50, 3, 20),
      notes: [{ row: 3, lines: 1 }],
    });
    const pag = paginateSettled([title, lead, list], rules, shape);
    expect(pag.places[2]).toEqual({ slice: 0, splits: [3], fixed: 0 });
    expect(pag.columnHeads?.[1]).toBe(30);
    expect(pag.columns[0].feet).toBeUndefined();
    expect(pag.columns[1].feet).toEqual([{ block: 2, note: 0, from: 0, to: 1 }]);

    const less = text('list', 8, { changed: true, atPrefix: rows(0, 50, 3) });
    const fits = paginateSettled([title, lead, less], rules, shape);
    expect(fits.places[2]).toEqual({ slice: 0, splits: [5], fixed: 0 });

    const short: Shape = { ...shape, first: [{ ...shape.rest, height: 90 }] };
    const tooTall = paginateSettled([title, lead, list], rules, short);
    expect(tooTall.places[2].fixed).toBeUndefined();
    const earlierEdit = paginateSettled([title, { ...lead, changed: true }, list], rules, shape);
    expect(earlierEdit.places[2].fixed).toBeUndefined();
    const priorNote = { ...lead, notes: [{ row: 0, lines: 1, slices: [0] }] };
    const withNote = paginateSettled([title, priorNote, list], rules, shape);
    expect(withNote.places[2].fixed).toBeUndefined();
  });

  test.each([
    { height: 0, note: false, fixed: 0 },
    { height: 1, note: false, fixed: undefined },
    { height: 0, note: true, fixed: undefined },
  ])('a box of height $height and note=$note before a measured negative column origin', (c) => {
    const rules: Rules = {
      ...RULES,
      leading: 15.9375,
      notes: { skip: 10, sep: 8, leading: 10, depth: 2, split: 100, stretch: 0, shrink: 0 },
    };
    const shape = { ...SHAPE, cols: 2, rest: { ...SHAPE.rest, height: 195.234375 } };
    const blocks: Block[] = [
      { id: 'before', kind: 'box', height: c.height, notes: c.note ? [{ row: 0, lines: 1 }] : [] },
      text('lead', 1, { at: rows(0, -1.046875, 1) }),
      text('list', 9, {
        changed: true,
        atPrefix: [22.359375, 74.34375, 126.3125, 178.28125].map((top) => ({ slice: 0, top })),
      }),
    ];

    const page = paginateSettled(blocks, rules, shape);
    expect(page.places[1].fixed).toBe(c.fixed);
    expect(page.places[2].fixed).toBe(c.fixed);
    if (c.fixed === 0) {
      expect(where(page, blocks)).toEqual(['before@0/0', 'lead@0/-1.046875', 'list@0/22.359375']);
      expect(page.places[2].splits).toEqual([4]);
      expect(page.columns[1]).toMatchObject({ block: 2, line: 4 });
    }
  });

  test('a full-width title keeps its room when text must flow before the first known line', () => {
    const blocks: Block[] = [
      { id: 'preamble', kind: 'box', height: 0, changed: true },
      { id: 'title', kind: 'box', height: 40, span: 2, at: [{ slice: 0, top: 20 }] },
      text('left', 4),
      text('right', 2),
    ];
    const pag = paginateSettled(blocks, RULES, SHAPE);
    expect(pag.places[1].apart).toBe(true);
    expect(where(pag, blocks).slice(1)).toEqual(['title@0/20', 'left@0/60', 'right@1/60']);
  });

  test('a figure LaTeX set at the head of the next column stays there while the paragraph written after it is typed in (P15b)', () => {
    // DAWN's page 1: the abstract ends low in the left column, the teaser figure (written after
    // it, `[t]`) heads the right column, and the Introduction goes on in the left column under the
    // abstract, then on in the right column under the figure.
    const fig: Block = { id: 'fig', kind: 'box', height: 50, float: true, at: rows(1, 0, 1) };
    const built = [
      text('a', 4, { at: rows(0, 0, 4) }),
      fig,
      heading('h'),
      text('p', 7, { at: [...rows(0, 62, 3), ...rows(1, 50, 4)] }),
      text('q', 1, { at: rows(1, 90, 1) }),
    ];
    const settled = paginateSettled(built, RULES, SHAPE);
    expect(settled.places[1].apart).toBe(true);
    expect(where(settled, built)).toEqual(['a@0/0', 'fig@1/0', 'h@0/52', 'p@0/62', 'q@1/90']);
    // A word typed in "p": it is new, and where its rows go is the page builder's until the next
    // build. The figure is still where the build set it, and "h" and "p" go on where the abstract
    // ended, not under the figure in the right column (its next proven text, "q", is below it).
    const typed = [...built.slice(0, 3), text('p', 7, { changed: true }), built[4]];
    const pag = paginateSettled(typed, RULES, SHAPE);
    expect(pag.places[1].apart).toBe(true);
    expect(where(pag, typed)).toEqual(['a@0/0', 'fig@1/0', 'h@0/52', 'p@0/62', 'q@1/90']);
    expect(pag.places[3].splits).toEqual([3]);
    // A box that is no float (a display LaTeX could not move) is set in reading order, as before:
    // the paragraph after it goes on under it.
    const box: Block = { ...fig, float: undefined };
    const fixed = [built[0], box, ...typed.slice(2)];
    const inOrder = paginateSettled(fixed, RULES, SHAPE);
    expect(inOrder.places[1].apart).toBeUndefined();
    expect(where(inOrder, fixed).slice(0, 3)).toEqual(['a@0/0', 'fig@1/0', 'h@1/62']);
  });

  test('a figure LaTeX set at the head of the next column stays there when the paragraph written after it is one the build could not prove, though no one typed in it', () => {
    // As above, but "p" is as the build saw it: its rows are as unknown as a typed paragraph's
    // (it has none the build proved), and nothing in it changed. Whether a paragraph after the
    // figure is not proven, or not proven and also typed in, the figure is where LaTeX set it.
    // (A paragraph of commands only, `\nocite{...}`, used to read as typed in, and only that set
    // the figures before it apart: as built, they were laid out again in reading order.)
    const fig: Block = { id: 'fig', kind: 'box', height: 50, float: true, at: rows(1, 0, 1) };
    const blocks = [
      text('a', 4, { at: rows(0, 0, 4) }),
      fig,
      heading('h'),
      text('p', 7),
      text('q', 1, { at: rows(1, 90, 1) }),
    ];
    expect(floatsOf(blocks)).toEqual([false, true, false, false, false]);
    const pag = paginateSettled(blocks, RULES, SHAPE);
    expect(pag.places[1].apart).toBe(true);
    expect(where(pag, blocks)).toEqual(['a@0/0', 'fig@1/0', 'h@0/52', 'p@0/62', 'q@1/90']);
  });

  test('a figure LaTeX set at the head of the page stays there while the paragraph written before it is typed in (one column)', () => {
    // The figure is written after "p" but LaTeX set it at the page's head, above "x". "p" is typed
    // in: it flows on under "x", and the figure keeps its place, not laid out again after "p".
    const fig: Block = { id: 'fig', kind: 'box', height: 50, float: true, at: rows(0, 0, 1) };
    const blocks = [
      text('x', 2, { at: rows(0, 60, 2) }),
      text('p', 2, { changed: true }),
      fig,
      text('q', 2, { at: rows(1, 0, 2) }),
    ];
    const pag = paginateSettled(blocks, RULES, SHAPE);
    expect(pag.places[2].apart).toBe(true);
    expect(where(pag, blocks)).toEqual(['x@0/60', 'p@0/80', 'fig@0/0', 'q@1/0']);
  });

  test('text typed in carries on into the next column below a float the build set there above its text, though not at its very top (P15b)', () => {
    // As above, the figure heading the right column, but set 10 down: the column's text, typed in
    // since the build, starts below the figure, not at the column's top under it.
    const fig: Block = { id: 'fig', kind: 'box', height: 40, float: true, at: rows(1, 10, 1) };
    const blocks = [
      text('a', 4, { at: rows(0, 0, 4) }),
      fig,
      heading('h'),
      text('p', 7, { changed: true }),
      text('q', 1, { at: rows(1, 90, 1) }),
    ];
    const pag = paginateSettled(blocks, RULES, SHAPE);
    expect(pag.places[1].apart).toBe(true);
    expect(where(pag, blocks)).toEqual(['a@0/0', 'fig@1/10', 'h@0/52', 'p@0/62', 'q@1/90']);
    expect(pag.places[3].splits).toEqual([3]);
    expect(pag.columnHeads?.[1]).toBe(50);
  });

  test('a figure at the head of the right column under a title stays above the column’s text when the build proved none of that text', () => {
    // An ICML first page: the title across the columns (to 30), both columns' text from 45 (the
    // room \twocolumn[...] leaves under the title), a `[t]` figure heading the right column, and
    // below it the right column's text, none of whose rows the build proved here (typed in since,
    // or not proven). Before, that text started under the title: its first line in the room
    // between the title and the figure, above the figure, and the rest a column later.
    const title: Block = {
      id: 'title',
      kind: 'box',
      height: 30,
      span: 2,
      at: [{ slice: 0, top: 0 }],
    };
    const fig: Block = {
      id: 'fig',
      kind: 'box',
      height: 60,
      float: true,
      at: [{ slice: 1, top: 45 }],
    };
    const shape: Shape = { ...SHAPE, cols: 2, rest: { ...SHAPE.rest, height: 200 } };
    const page = (right: Partial<Block>) => [
      title,
      text('abstract', 5, { at: rows(0, 45, 5) }),
      text('intro', 3, { at: rows(0, 100, 3) }),
      fig,
      text('more', 7, { at: rows(0, 130, 7) }),
      text('cite', 4, { at: rows(1, 115, 4), ...right }),
      text('last', 3, { at: rows(1, 160, 3), ...right }),
    ];
    const placed = (blocks: Block[]) => where(paginateSettled(blocks, RULES, shape), blocks);
    expect(placed(page({}))).toEqual([
      'title@0/0',
      'abstract@0/45',
      'intro@0/100',
      'fig@1/45',
      'more@0/130',
      'cite@1/115',
      'last@1/160',
    ]);
    for (const right of [{ at: undefined }, { changed: true }]) {
      const blocks = page(right);
      const pag = paginateSettled(blocks, RULES, shape);
      expect(where(pag, blocks).slice(3)).toEqual([
        'fig@1/45',
        'more@0/130',
        'cite@1/105',
        'last@1/145',
      ]);
      expect(pag.places[5].splits).toEqual([]);
      expect(pag.columnHeads?.[1]).toBe(105);
    }
  });

  test('proven rows are where the build set them, the glue and line heights aside', () => {
    // TeX's lines are 9.5 apart, not the look's 10, and the build put "b" lower than the glue
    // would: the rows are the build's all the same.
    const blocks = [
      text('a', 3, { at: rows(0, 0, 3, 9.5) }),
      text('b', 4, { space: 2, at: rows(0, 33, 4, 9.5) }),
      text('c', 5, { at: [...rows(0, 75, 2, 9.5), ...rows(1, 0, 3, 9.5)] }),
    ];
    const pag = paginateSettled(blocks, RULES, SHAPE);
    expect(pag.settled).toBe(true);
    expect(pag.places).toEqual([
      { slice: 0, splits: [], fixed: 0 },
      { slice: 0, splits: [], fixed: 0 },
      { slice: 0, splits: [2], fixed: 0 },
    ]);
    expect(pag.columns.map((c) => [c.block, c.line])).toEqual([
      [0, 0],
      [2, 2],
    ]);
    expect(where(pag, blocks)).toEqual(['a@0/0', 'b@0/33', 'c@0/75']);
  });

  test('proven rows are never put under a block between them that needs more room (G1-F8)', () => {
    // A box of 30 (a place-holder, a picture) between two proven paragraphs the build set 12
    // apart: "b" is not put under it, where the build put it, but laid out below it.
    const box: Block = { id: 'x', kind: 'box', height: 30, space: 0 };
    const blocks = [
      text('a', 2, { at: rows(0, 0, 2) }),
      box,
      text('b', 2, { at: rows(0, 32, 2) }),
      text('c', 1, { at: rows(0, 60, 1) }),
    ];
    const pag = paginateSettled(blocks, RULES, SHAPE);
    expect(where(pag, blocks)).toEqual(['a@0/0', 'x@0/20', 'b@0/50', 'c@0/70']);
    expect(pag.places[0].fixed).toBe(0);
    expect(pag.places[2].fixed).toBeUndefined();
    // Room enough for it (the build's "b" at 50): every row where the build set it.
    const roomy = [...blocks.slice(0, 2), text('b', 2, { at: rows(0, 50, 2) })];
    expect(where(paginateSettled(roomy, RULES, SHAPE), roomy)).toEqual([
      'a@0/0',
      'x@0/20',
      'b@0/50',
    ]);
    // Over it by less than a quarter of the smaller row (a line box is taller than its ink): the
    // build's place stands.
    const close = [...blocks.slice(0, 2), text('b', 2, { at: rows(0, 48, 2) })];
    expect(where(paginateSettled(close, RULES, SHAPE), close)).toEqual([
      'a@0/0',
      'x@0/20',
      'b@0/48',
    ]);
    // A proven box is a row of its own: what comes after it is not put under it either.
    const fixedBox = [
      text('a', 1, { at: rows(0, 0, 1) }),
      { ...box, at: [{ slice: 0, top: 15 }] },
      text('b', 1, { at: rows(0, 30, 1) }),
    ];
    expect(where(paginateSettled(fixedBox, RULES, SHAPE), fixedBox)).toEqual([
      'a@0/0',
      'x@0/15',
      'b@0/45',
    ]);
  });

  test('a PDF crop keeps its height when a pinned row leaves too little room', () => {
    const picture: Block = { id: 'picture', kind: 'box', height: 30, preserveHeight: true };
    const blocks = [
      text('a', 2, { at: rows(0, 0, 2) }),
      picture,
      text('b', 2, { at: rows(0, 45, 2) }),
    ];
    const pag = paginateSettled(blocks, RULES, SHAPE);
    expect(where(pag, blocks)).toEqual(['a@0/0', 'picture@0/20', 'b@0/50']);
    expect(pag.places[1].room).toBeUndefined();

    const withGlue = [blocks[0], { ...picture, space: 8 }, text('b', 2, { at: rows(0, 53, 2) })];
    const fitted = paginateSettled(withGlue, RULES, SHAPE);
    expect(where(fitted, withGlue)).toEqual(['a@0/0', 'picture@0/23', 'b@0/53']);
    expect(fitted.places[1].room).toBeUndefined();
  });

  test('text before a picture is never under it either (G1-F16)', () => {
    // A picture TeX floated above the end of the paragraph that comes before it in the source
    // (the build set the picture at 20, the paragraph's last rows at 50 to 70): the picture is
    // where the build set it, in the room the build left for it above those rows (G1-F22), and
    // no row is under it.
    const box: Block = { id: 'x', kind: 'box', height: 15, space: 0, at: [{ slice: 0, top: 20 }] };
    const floated = [
      text('a', 2, { at: rows(0, 0, 2) }),
      text('p', 3, { at: rows(0, 50, 3) }),
      box,
    ];
    const pag = paginateSettled(floated, RULES, SHAPE);
    expect(where(pag, floated)).toEqual(['a@0/0', 'p@0/50', 'x@0/20']);
    expect(pag.places[2]).toEqual({ slice: 0, splits: [], fixed: 0, apart: true });
    // A paragraph the build did not prove, longer than the room the build left above the picture
    // (as the PI reviewer's results were, a line longer on the page): the picture goes below it.
    // "b" is where the build set it, below the picture: the room above it is the picture's, which
    // the page cannot say is less than TeX's.
    const longer = [
      text('a', 2, { at: rows(0, 0, 2) }),
      text('p', 4),
      { ...box, at: [{ slice: 0, top: 50 }] },
      text('b', 1, { at: rows(0, 80, 1) }),
    ];
    expect(where(paginateSettled(longer, RULES, SHAPE), longer)).toEqual([
      'a@0/0',
      'p@0/20',
      'x@0/60',
      'b@0/80',
    ]);
  });

  test('text before a picture at the head of the next page is never set past the column’s foot (G1-F16)', () => {
    // The page holds 80 (a footnote's picture takes the rest of its 100: `Shape.first`), the
    // build's paragraph "a" takes 60 of it, and "p" (4 rows, not proven) waits before a picture the
    // build set at the head of page 2. Two rows of "p" fit on page 1 and the other two do not fit
    // above the picture: "p" is not kept whole on page 1, past the foot (under the footnote), but
    // laid out by the page builder, and the picture after it.
    const shape: Shape = { first: [{ x: 72, y: 72, height: 80 }], rest: SHAPE.rest };
    const box: Block = { id: 'x', kind: 'box', height: 30, space: 0, at: [{ slice: 1, top: 0 }] };
    const blocks = [
      text('a', 6, { at: rows(0, 0, 6) }),
      text('p', 4),
      box,
      text('b', 1, { at: rows(1, 40, 1) }),
    ];
    const pag = paginateSettled(blocks, RULES, shape);
    expect(where(pag, blocks)).toEqual(['a@0/0', 'p@0/60', 'x@1/20', 'b@1/50']);
    expect(pag.places[1].splits).toEqual([2]);
    expect(pag.places[2].fixed).toBeUndefined();
    for (const s of pag.slices)
      expect(s.bottom - s.top).toBeLessThanOrEqual(s.page === 0 ? 80 : 100);
    // Room enough above the picture for the rows that do not fit on page 1: the build's place
    // stands.
    const room = [
      ...blocks.slice(0, 2),
      { ...box, at: [{ slice: 1, top: 20 }] },
      text('b', 1, { at: rows(1, 50, 1) }),
    ];
    const fits = paginateSettled(room, RULES, shape);
    expect(where(fits, room)).toEqual(['a@0/0', 'p@0/60', 'x@1/20', 'b@1/50']);
    expect(fits.places[2].fixed).toBe(0);
    expect(fits.places[3].fixed).toBe(0);
  });

  test('a block after a proven one flows from its real bottom, its glue kept', () => {
    const blocks = [text('a', 3, { at: rows(0, 4, 3, 9.5) }), text('b', 2, { space: 3 })];
    const pag = paginateSettled(blocks, RULES, SHAPE);
    // a's last row: top 23, bottom 33; b below it after its glue.
    expect(pag.tops[1] - pag.slices[0].top).toBeCloseTo(36);
    expect(pag.places[1].fixed).toBeUndefined();
  });

  test('a heading between two proven paragraphs on two pages goes to the later page', () => {
    // The build put "b" on page 2, under the heading: room above it for the heading.
    const blocks = [
      text('a', 8, { at: rows(0, 0, 8) }),
      heading('h'),
      text('b', 3, { space: 6, at: rows(1, 16, 3) }),
    ];
    const pag = paginateSettled(blocks, RULES, SHAPE);
    expect(pag.places[1]).toEqual({ slice: 1, splits: [] });
    expect(pag.columns[1]).toMatchObject({ block: 1, line: 0 });
    expect(where(pag, blocks)).toContain('h@1/0');
  });

  test('a display between them stays with the text before it, which it may not leave', () => {
    const blocks = [
      text('a', 6, { at: rows(0, 0, 6) }),
      { id: 'd', kind: 'box', height: 20, space: 5, penalty: 10_000 } as Block,
      text('b', 3, { space: 5, at: rows(1, 0, 3) }),
    ];
    const pag = paginateSettled(blocks, RULES, SHAPE);
    expect(pag.places[1]).toEqual({ slice: 0, splits: [] });
    expect(where(pag, blocks)).toContain('d@0/65');
    expect(pag.columns[1]).toMatchObject({ block: 2, line: 0 });
  });

  test('a changed block, and every block after it, flows; the build holds again from a page that starts where its did', () => {
    // c starts a page of its own (a forced break, as \newpage makes). b grew by a few lines:
    // the pages after it are the page builder's, and the one c starts is the build's page 3
    // again, so c and d are in step with the build.
    const build = (bLines: number) => [
      text('a', 9, { at: rows(0, 0, 9) }),
      text('b', bLines, { changed: true }),
      text('c', 9, { penalty: -10_000, at: rows(2, 0, 9) }),
      text('d', 9, { at: rows(3, 0, 9) }),
    ];
    const grown = paginateSettled(build(9), RULES, SHAPE);
    expect(grown.places.map((p) => p.fixed)).toEqual([0, undefined, 0, 0]);
    expect(grown.places[1]).toEqual({ slice: 0, splits: [1] });
    // b grew onto a page more: c starts page 4, not the build's page 3, and so on.
    const tooLong = paginateSettled(build(15), RULES, SHAPE);
    expect(tooLong.places.map((p) => p.fixed)).toEqual([0, undefined, undefined, undefined]);
    expect(tooLong.places[2].slice).toBe(3);
  });

  test('after \\onecolumn, text that flows starts a sheet and keeps to its first column; the build holds again there', () => {
    // Two columns a sheet, ten lines each. b changed; c and d are set across the whole text.
    const TWO: Shape = { ...SHAPE, cols: 2 };
    const blocks = [
      text('a', 9, { at: rows(0, 0, 9) }),
      text('b', 1, { changed: true }),
      text('c', 4, { whole: true, at: rows(2, 0, 4) }),
      text('d', 15, { whole: true, changed: true }),
    ];
    // b ends in the first column of sheet 0: c starts sheet 1, where the build set it.
    const pag = paginateSettled(blocks, RULES, TWO);
    expect(where(pag, blocks)).toEqual(['a@0/0', 'b@0/90', 'c@2/0', 'd@2/40']);
    expect(pag.places[2].fixed).toBe(0);
    // d, typed in, goes on in the first column of sheet 2; sheet 1's second column is empty.
    expect(pag.places[3]).toEqual({ slice: 2, splits: [6, 6] });
    expect(sliceOfLine(pag, 3, 6)).toBe(4);
    expect(pag.columns.map((c) => [c.block, c.line])).toEqual([
      [0, 0],
      [2, 0],
      [2, 0],
      [3, 6],
      [3, 6],
    ]);
  });

  test('a page \\onecolumn starts is where the build holds again, though what came before it flowed', () => {
    // ICML's `\newpage \appendix \onecolumn`: a paragraph of commands (b) the build has no line
    // of, so the page builder sets it. The appendix's heading (h) is taller here than TeX set it,
    // and TeX's last row of c on sheet 1 is at its column's foot: the page builder, setting h and
    // c from the head of sheet 1, ended the sheet a row earlier, and the walk never held again.
    const TWO: Shape = { ...SHAPE, cols: 2 };
    const blocks = [
      text('a', 9, { at: rows(0, 0, 9) }),
      text('b', 1, { changed: true }),
      heading('h', { whole: true, lineHeight: 15 }),
      text('c', 12, { whole: true, at: [...rows(2, 12, 9), ...rows(4, 0, 3)] }),
      text('d', 2, { whole: true, at: rows(4, 30, 2) }),
    ];
    const pag = paginateSettled(blocks, RULES, TWO);
    expect(where(pag, blocks)).toEqual(['a@0/0', 'b@0/90', 'h@2/0', 'c@2/12', 'd@4/30']);
    expect(pag.places[3]).toEqual({ slice: 2, splits: [9, 9], fixed: 0 });
    expect(pag.places[4].fixed).toBe(0);
  });

  test('the first block of a page \\onecolumn or \\twocolumn starts, edited, starts that page though the rest would fit before it', () => {
    // a's rows are on sheet 0's first column; what follows is short enough to fit under them.
    const TWO: Shape = { ...SHAPE, cols: 2 };
    const plain = (blocks: Block[]) =>
      paginate(
        blocks.map(({ at: _at, changed: _changed, ...b }) => b),
        RULES,
        TWO,
      );
    const one = [text('a', 3, { at: rows(0, 0, 3) }), text('c', 2, { whole: true, changed: true })];
    expect(where(plain(one), one)).toEqual(['a@0/0', 'c@2/0']);
    expect(where(paginateSettled(one, RULES, TWO), one)).toEqual(['a@0/0', 'c@2/0']);
    // A run across the whole text up to `\\twocolumn`, and back.
    const back: Block[] = [
      text('a', 3, { at: rows(0, 0, 3) }),
      { id: 'table', kind: 'box', height: 40, whole: true, changed: true },
      text('d', 4, { at: rows(4, 0, 4) }),
    ];
    expect(where(plain(back), back)).toEqual(['a@0/0', 'table@2/0', 'd@4/0']);
    expect(where(paginateSettled(back, RULES, TWO), back)).toEqual(['a@0/0', 'table@2/0', 'd@4/0']);
  });

  test('text before \\onecolumn made shorter: the page it starts is the next sheet, not the build’s, and no sheet is left blank', () => {
    // The build: b ran onto sheet 1, so the appendix (h, c) started sheet 2. Three lines of b are
    // deleted: b now ends on sheet 0, and the appendix starts sheet 1, as the page builder sets it.
    const TWO: Shape = { ...SHAPE, cols: 2 };
    const built: Block[] = [
      text('a', 9),
      text('b', 13),
      { id: 'one', kind: 'box', height: 0, space: 0 },
      heading('h', { whole: true }),
      text('c', 4, { whole: true }),
    ];
    const build = paginate(built, RULES, TWO);
    expect(where(build, built)).toEqual(['a@0/0', 'b@0/90', 'one@2/20', 'h@4/0', 'c@4/10']);
    const anchors = (i: number) =>
      Array.from({ length: built[i].lines! }, (_, l): Anchor => {
        const s = sliceOfLine(build, i, l);
        return { slice: s, top: build.tops[i] + l * RULES.leading - build.slices[s].top };
      });
    const blocks = [
      { ...built[0], at: anchors(0) },
      { ...built[1], lines: 10, changed: true },
      built[2],
      built[3],
      { ...built[4], at: anchors(4) },
    ];
    const fresh = paginate(
      built.map((b, i) => (i === 1 ? { ...b, lines: 10 } : b)),
      RULES,
      TWO,
    );
    expect(where(fresh, blocks)).toEqual(['a@0/0', 'b@0/90', 'one@1/90', 'h@2/0', 'c@2/10']);
    const pag = paginateSettled(blocks, RULES, TWO);
    expect(where(pag, blocks)).toEqual(['a@0/0', 'b@0/90', 'one@1/90', 'h@2/0', 'c@2/10']);
    // Two sheets, as the page builder makes them: sheet 1 is the appendix's, not a blank one.
    expect(pag.columns.map((c) => [c.block, c.line])).toEqual(
      fresh.columns.map((c) => [c.block, c.line]),
    );
    expect(pag.slices).toHaveLength(3);
  });

  test('blocks before the changed one keep the build places; it flows from the last one set', () => {
    const blocks = [
      text('a', 4, { at: rows(0, 0, 4, 9.5) }),
      text('b', 3, { changed: true, space: 1 }),
      text('c', 2, { at: rows(0, 80, 2) }),
    ];
    const pag = paginateSettled(blocks, RULES, SHAPE);
    expect(pag.places[0].fixed).toBe(0);
    // a ends at 28.5 + 10; b's glue, then its rows.
    expect(pag.tops[1] - pag.slices[0].top).toBeCloseTo(39.5);
    expect(pag.places[2].fixed).toBeUndefined();
  });

  test('a row the build did not prove goes under the one before it; the rows after are the build’s', () => {
    // A list: its first item proven (2 rows), its second not (1 row), its third proven again.
    const at = [...rows(0, 10, 2, 9.5), null, ...rows(0, 50, 2, 9.5)];
    const blocks = [text('l', 5, { at }), text('p', 1)];
    expect(anchorsOf(blocks[0])).toBe(at);
    const pag = paginateSettled(blocks, RULES, SHAPE);
    expect(pag.places[0]).toEqual({ slice: 0, splits: [], fixed: 0 });
    // The block after it is below its last row, the build's.
    expect(pag.tops[1] - pag.slices[0].top).toBeCloseTo(69.5);
    // A block whose first row the build did not prove is not set by it.
    expect(anchorsOf(text('l', 2, { at: [null, { slice: 0, top: 5 }] }))).toBeNull();
  });

  test('anchors that cannot be used are not', () => {
    expect(anchorsOf(text('a', 3, { at: rows(0, 0, 2) }))).toBeNull();
    expect(
      anchorsOf(
        text('a', 2, {
          at: [
            { slice: 0, top: 5 },
            { slice: 0, top: 5 },
          ],
        }),
      ),
    ).toBeNull();
    expect(
      anchorsOf(
        text('a', 2, {
          at: [
            { slice: 1, top: 0 },
            { slice: 0, top: 50 },
          ],
        }),
      ),
    ).toBeNull();
    expect(anchorsOf(text('a', 2, { at: rows(0, 0, 2), changed: true }))).toBeNull();
    expect(anchorsOf(text('a', 2, { at: rows(0, 0, 2) }))).toHaveLength(2);
  });

  test('a proven block the pages so far have passed flows', () => {
    // "b" grew past where the build put "c" on the same page: "c" cannot go back up, and is not
    // put under "b" either (G1-F8): it is laid out below it.
    const blocks = [
      text('a', 2, { at: rows(0, 0, 2) }),
      text('b', 3),
      text('c', 2, { at: rows(0, 30, 2) }),
    ];
    const pag = paginateSettled(blocks, RULES, SHAPE);
    expect(pag.places[2].fixed).toBeUndefined();
    expect(where(pag, blocks)).toEqual(['a@0/0', 'b@0/20', 'c@0/50']);
    const later = paginateSettled(
      [
        blocks[0],
        blocks[1],
        text('c', 2, { at: rows(0, 15, 2) }),
        text('d', 1, { at: rows(0, 5, 1) }),
      ],
      RULES,
      SHAPE,
    );
    expect(later.places[3].fixed).toBeUndefined();
  });
});

// ------------------------------------------------------------------ The build's own pages

/** Seeded randomness: a failure names its seed and replays exactly. */
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (n: number) => Math.floor(next() * n) };
}

/** The rows of a plain pagination, as a build that made exactly those pages would give them. */
function anchorsFrom(pag: Pagination, blocks: readonly Block[], i: number): Anchor[] {
  const b = blocks[i];
  const n = b.kind === 'box' ? 1 : b.lines!;
  const h = b.kind === 'box' ? b.height! : (b.lineHeight ?? RULES.leading);
  return Array.from({ length: n }, (_, l) => {
    const slice = sliceOfLine(pag, i, l);
    return { slice, top: pag.tops[i] + l * h - pag.slices[slice].top };
  });
}

describe('paginateSettled on the pages the page builder makes', () => {
  // Where the build's pages are the page builder's own (no glue that stretches), a settled paper
  // is paginated exactly as the paginator would; and with blocks changed but no taller, as well:
  // the page builder takes over from each, and the build's places hold again from the next page
  // that starts where it did.
  const N = Number(process.env.FUZZ ?? 400);
  test(`${N} papers, the same pages`, () => {
    // Blocks set where the build set them after a changed one: the build's places held again.
    let again = 0;
    for (let seed = 1; seed <= N; seed++) {
      const r = rng(seed);
      const blocks: Block[] = Array.from({ length: 5 + r.int(60) }, (_, i) => {
        const space = r.int(3) ? [0, 0, 3, 6, 12][r.int(5)] : undefined;
        const kind = (['text', 'text', 'text', 'heading', 'box'] as const)[r.int(5)];
        if (kind === 'box') return { id: `b${i}`, kind, height: 5 + r.next() * 60, space };
        const lines = kind === 'heading' ? 1 : 1 + r.int(r.int(4) ? 8 : 25);
        return { id: `b${i}`, kind, lines, space, penalty: kind === 'heading' ? -300 : undefined };
      });
      const shape: Shape = { first: [], rest: { x: 0, y: 0, height: [100, 240, 480][r.int(3)] } };
      const plain = paginate(blocks, RULES, shape);
      const settledBlocks = blocks.map((b, i) =>
        r.int(6) ? { ...b, at: anchorsFrom(plain, blocks, i) } : { ...b, changed: true },
      );
      const settled = paginateSettled(settledBlocks, RULES, shape);
      const say = `seed ${seed}`;
      expect(
        settled.columns.map((c) => [c.block, c.line]),
        say,
      ).toEqual(plain.columns.map((c) => [c.block, c.line]));
      expect(
        settled.places.map((p) => ({ slice: p.slice, splits: p.splits })),
        say,
      ).toEqual(plain.places);
      expect(where(settled, settledBlocks), say).toEqual(where(plain, blocks));
      const first = settledBlocks.findIndex((b) => b.changed);
      if (first >= 0) again += settled.places.slice(first).filter((p) => p.fixed === 0).length;
    }
    expect(again).toBeGreaterThan(N);
  });

  test(`${N} papers of two columns with runs across the whole text (\\onecolumn), the same pages`, () => {
    for (let seed = 1; seed <= N; seed++) {
      const r = rng(seed + 900);
      let whole = false;
      const blocks: Block[] = Array.from({ length: 5 + r.int(60) }, (_, i) => {
        if (!r.int(7)) whole = !whole;
        const space = r.int(3) ? [0, 0, 3, 6, 12][r.int(5)] : undefined;
        const kind = (['text', 'text', 'text', 'heading', 'box'] as const)[r.int(5)];
        const id = `b${i}`;
        if (kind === 'box')
          return { id, kind, height: Math.round(5 + r.next() * 60), space, whole };
        const lines = kind === 'heading' ? 1 : 1 + r.int(r.int(4) ? 8 : 25);
        return { id, kind, lines, space, penalty: kind === 'heading' ? -300 : undefined, whole };
      });
      const height = [100, 240, 480][r.int(3)];
      const shape: Shape = { first: [], rest: { x: 0, y: 0, height }, cols: 2 };
      const plain = paginate(blocks, RULES, shape);
      const settledBlocks = blocks.map((b, i) =>
        r.int(6) ? { ...b, at: anchorsFrom(plain, blocks, i) } : { ...b, changed: true },
      );
      const settled = paginateSettled(settledBlocks, RULES, shape);
      const say = `seed ${seed}`;
      expect(
        settled.columns.map((c) => [c.block, c.line]),
        say,
      ).toEqual(plain.columns.map((c) => [c.block, c.line]));
      expect(where(settled, settledBlocks), say).toEqual(where(plain, blocks));
    }
  });
});

// G1-F22: once a build has settled, the pages break where the PDF breaks. The second G1 run found
// three ways they did not, on plain `article` papers; each is a case here, with the numbers of the
// paper it was seen on, scaled to rows of 10 on pages of 100.
describe('settled pages break where the build’s do (G1-F22)', () => {
  /** The slice each block's first row is in. */
  const slicesOf = (pag: Pagination) => pag.places.map((p) => p.slice);
  /** A block that prints nothing: a `\label` on a line of its own. */
  const label = (id: string): Block => ({ id, kind: 'box', height: 0, space: 0 });

  test('a display taller on the page than in the PDF takes the room the build left: the line after it stays on its page', () => {
    // The PI reviewer's paper: an equation the page draws in whole lines (40, glue 5 above) where
    // TeX left 32 between the paragraph before it and "We train…", the last line of page 1. Laid
    // out below it, that line did not fit the page any more and went to page 2.
    const blocks = [
      text('a', 5, { at: rows(0, 0, 5) }),
      { id: 'eq', kind: 'box', height: 40, space: 5 } as Block,
      text('train', 1, { space: 5, at: rows(0, 82, 1) }),
      heading('results'),
      text('b', 3, { at: rows(1, 30, 3) }),
    ];
    const pag = paginateSettled(blocks, RULES, SHAPE);
    expect(slicesOf(pag)).toEqual([0, 0, 0, 1, 1]);
    // The display is in the build's room, the glue let go and the box given a little less than
    // its height; "We train" is where the build set it.
    expect(pag.places[1]).toEqual({ slice: 0, splits: [], set: 50, room: 32 });
    expect(pag.places[2]).toEqual({ slice: 0, splits: [], fixed: 0 });
    expect(pag.columns.map((c) => [c.block, c.line])).toEqual([
      [0, 0],
      [3, 0],
    ]);
    expect(where(pag, blocks)).toEqual(['a@0/0', 'eq@0/50', 'train@0/82', 'results@1/0', 'b@1/30']);
  });

  test('only the glue gives where that is enough, by the same share above and below', () => {
    // The mathematician's paper: a display of 20 with glue of 8 above it and 8 above the line
    // after it, in a room of 24: 2 of glue on each side, and the box whole.
    const blocks = [
      text('a', 2, { at: rows(0, 0, 2) }),
      { id: 'eq', kind: 'box', height: 20, space: 8 } as Block,
      text('b', 2, { space: 8, at: rows(0, 44, 2) }),
    ];
    const pag = paginateSettled(blocks, RULES, SHAPE);
    expect(pag.places[1]).toEqual({ slice: 0, splits: [], set: 22 });
    expect(pag.places[2].fixed).toBe(0);
  });

  test('a display the build set at the foot of a page stays there when a third of it is a hair less than it must give', () => {
    // The phd-student paper (pages-fidelity.spec.ts): display (1), drawn in three lines, is the
    // last thing on page 1, in a room of two lines less a fifth of a pixel. Where a row's baseline
    // is in its box is the face's rounding: drawn with each glyph at its design width, the rows
    // above it were set a pixel lower in their boxes, the display could not give that pixel, and
    // went to page 2 with everything after it, 47 pt below the PDF there.
    const blocks = [
      text('a', 8, { at: rows(0, 0.2, 8) }),
      { id: 'eq', kind: 'box', height: 30, space: 0 } as Block,
      text('b', 2, { at: rows(1, 0, 2) }),
    ];
    const pag = paginateSettled(blocks, RULES, SHAPE);
    expect(slicesOf(pag)).toEqual([0, 0, 1]);
    // Given the room left, 19.8, kept to the 1/64 the page is laid out in.
    expect(pag.places[1].room).toBe(1267 / 64);
    expect(pag.places[2].fixed).toBe(0);
    // A full pixel short is more than the third, as before: the display goes to page 2.
    const short = [text('a', 8, { at: rows(0, 1, 8) }), blocks[1], blocks[2]];
    expect(slicesOf(paginateSettled(short, RULES, SHAPE))).toEqual([0, 1, 1]);
  });

  test('a box is never given more than a line less than its height', () => {
    // A place-holder of 30 in a room of 12 would lose its last rows: the rows after it are laid
    // out below it, as before (G1-F8).
    const blocks = [
      text('a', 2, { at: rows(0, 0, 2) }),
      { id: 'x', kind: 'box', height: 30, space: 0 } as Block,
      text('b', 2, { at: rows(0, 32, 2) }),
    ];
    const pag = paginateSettled(blocks, RULES, SHAPE);
    expect(pag.places[1].room).toBeUndefined();
    expect(pag.places[2].fixed).toBeUndefined();
    expect(where(pag, blocks)).toEqual(['a@0/0', 'x@0/20', 'b@0/50']);
    // Nor more than a third of it: a box of one line (the abstract's heading) in a room of half a
    // line would lose its only line.
    const small = [
      text('a', 2, { at: rows(0, 0, 2) }),
      { id: 'x', kind: 'box', height: 10, space: 0 } as Block,
      text('b', 2, { at: rows(0, 25, 2) }),
    ];
    const kept = paginateSettled(small, RULES, SHAPE);
    expect(kept.places[1].room).toBeUndefined();
    expect(where(kept, small)).toEqual(['a@0/0', 'x@0/20', 'b@0/30']);
  });

  test('a heading with a label after it goes to the page of its paragraph, not to the foot of the page before', () => {
    // The Overleaf user's paper: `\section{Design}` and `\label{sec:design}` on the next line, a
    // box of no height. The paragraph is the first the build set on page 2; the heading was left
    // at the foot of page 1, as if the label parted them.
    const blocks = [
      text('a', 6, { at: rows(0, 0, 6) }),
      heading('design'),
      label('l'),
      text('b', 3, { space: 4, at: rows(1, 14, 3) }),
    ];
    const pag = paginateSettled(blocks, RULES, SHAPE);
    expect(slicesOf(pag)).toEqual([0, 1, 1, 1]);
    expect(pag.columns[1]).toMatchObject({ block: 1, line: 0 });
    expect(pag.places[3].fixed).toBe(0);
    // Without a build, too: the page builder keeps the heading with the paragraph past the label.
    const live = [text('a', 8), heading('design'), label('l'), text('b', 3)];
    expect(slicesOf(paginate(live, RULES, SHAPE))).toEqual([0, 1, 1, 1]);
  });

  test('a float is set once, where the build set it, and the blocks around it as if it were not among them', () => {
    // The Overleaf user's paper: a table written in Section 4 that TeX set at the top of page 2,
    // above "3 Design". The page left a blank band there and drew the table after Section 4, and
    // every block after it was laid out again, off the build's places.
    const table: Block = {
      id: 'table',
      kind: 'box',
      height: 25,
      space: 5,
      at: [{ slice: 1, top: 0 }],
    };
    const blocks = [
      text('a', 8, { at: rows(0, 0, 8) }),
      heading('design'),
      label('l'),
      text('b', 2, { space: 4, at: rows(1, 50, 2) }),
      heading('evaluation'),
      text('c', 1, { space: 4, at: rows(1, 80, 1) }),
      table,
      text('d', 1, { at: rows(1, 90, 1) }),
      text('e', 2, { at: rows(2, 0, 2) }),
    ];
    expect(floatsOf(blocks)).toEqual(blocks.map((b) => b.id === 'table'));
    const pag = paginateSettled(blocks, RULES, SHAPE);
    expect(pag.places[6]).toEqual({ slice: 1, splits: [], fixed: 0, apart: true });
    expect(where(pag, blocks)[6]).toBe('table@1/0');
    // Every proven block is where the build set it, the ones after the float too.
    for (const b of [0, 3, 5, 7, 8]) expect(pag.places[b].fixed, blocks[b].id).toBe(0);
    expect(slicesOf(pag)).toEqual([0, 1, 1, 1, 1, 1, 1, 1, 2]);
    // The heading is on page 2, below the float and down to its paragraph (not under the float).
    expect(pag.places[1]).toEqual({ slice: 1, splits: [], set: 36 });
    expect(pag.columns.map((c) => [c.block, c.line])).toEqual([
      [0, 0],
      [1, 0],
      [8, 0],
    ]);
  });

  test('a float the build set at the head of the first page, above a heading written before it (INV-1)', () => {
    // The invariant suite's `top` paper: "1 Introduction", three paragraphs, then a `[t]` table,
    // which TeX set at the top of page 1, above the heading. No slice was opened below it (the
    // walk starts on page 1), so the heading, which waits for its paragraph, was set at the
    // page's head: under the table's picture.
    const table: Block = { id: 'table', kind: 'box', height: 25, at: [{ slice: 0, top: 0 }] };
    const blocks = [
      heading('intro'),
      label('l'),
      text('a', 2, { space: 4, at: rows(0, 54, 2) }),
      text('b', 1, { at: rows(0, 74, 1) }),
      table,
      text('c', 1, { at: rows(0, 84, 1) }),
    ];
    expect(floatsOf(blocks)).toEqual(blocks.map((b) => b.id === 'table'));
    const pag = paginateSettled(blocks, RULES, SHAPE);
    expect(pag.places[4]).toEqual({ slice: 0, splits: [], fixed: 0, apart: true });
    // The heading is below the float and down to its paragraph, as at the head of a later page.
    expect(where(pag, blocks)).toEqual([
      'intro@0/40',
      'l@0/50',
      'a@0/54',
      'b@0/74',
      'table@0/0',
      'c@0/84',
    ]);
    for (const b of [2, 3, 5]) expect(pag.places[b].fixed, blocks[b].id).toBe(0);
    // And with the paragraph changed (typed in), the page builder's column: the table where it
    // is written, the heading at the head of the page.
    const typed = blocks.map((b) => (b.id === 'a' ? { ...b, changed: true } : b));
    expect(where(paginateSettled(typed, RULES, SHAPE), typed).slice(0, 5)).toEqual([
      'intro@0/0',
      'l@0/10',
      'a@0/14',
      'b@0/34',
      'table@0/44',
    ]);
  });

  test('blocks waiting under a float at the head of the first page take the room the build left, or flow', () => {
    const table: Block = { id: 'table', kind: 'box', height: 25, at: [{ slice: 0, top: 0 }] };
    const paper = (top: number, box: number): Block[] => [
      heading('intro'),
      { id: 'x', kind: 'box', height: box, space: 4 },
      text('a', 2, { space: 4, at: rows(0, top, 2) }),
      table,
    ];
    // Room for all of it between the float and the paragraph: set down to the paragraph.
    let blocks = paper(70, 20);
    expect(where(paginateSettled(blocks, RULES, SHAPE), blocks)).toEqual([
      'intro@0/32',
      'x@0/46',
      'a@0/70',
      'table@0/0',
    ]);
    // Less room than they take: the glue gives, and the box by less than a line, from the
    // float's foot (never above it).
    blocks = paper(58, 24);
    let pag = paginateSettled(blocks, RULES, SHAPE);
    expect(where(pag, blocks)).toEqual(['intro@0/25', 'x@0/35', 'a@0/58', 'table@0/0']);
    expect(pag.places[1].room).toBeLessThan(24);
    expect(pag.places[2].fixed).toBe(0);
    // No room for their lines of text: the page builder lays the paper out, the table where it
    // is written.
    blocks = paper(30, 0);
    pag = paginateSettled(blocks, RULES, SHAPE);
    expect(where(pag, blocks)).toEqual(['intro@0/0', 'x@0/14', 'a@0/18', 'table@0/38']);
    expect(pag.places[3].apart).toBeUndefined();
  });

  test('a float the build moved to a later page is there, and the text after it stays on its page', () => {
    // A figure written on page 1 that TeX set at the top of page 2 (`[t]`), and one on a page of
    // floats after the last of the text.
    const figure: Block = { id: 'fig', kind: 'box', height: 30, at: [{ slice: 1, top: 0 }] };
    const last: Block = { id: 'last', kind: 'box', height: 60, at: [{ slice: 2, top: 20 }] };
    const blocks = [
      text('a', 4, { at: rows(0, 0, 4) }),
      figure,
      text('b', 5, { at: rows(0, 40, 5) }),
      text('c', 3, { at: rows(1, 40, 3) }),
      last,
      text('d', 2, { at: rows(1, 70, 2) }),
    ];
    expect(floatsOf(blocks)).toEqual([false, true, false, false, true, false]);
    const pag = paginateSettled(blocks, RULES, SHAPE);
    expect(where(pag, blocks)).toEqual([
      'a@0/0',
      'fig@1/0',
      'b@0/40',
      'c@1/40',
      'last@2/20',
      'd@1/70',
    ]);
    expect(pag.places.map((p) => !!p.apart)).toEqual([false, true, false, false, true, false]);
    // A slice for the page of floats, with no text on it.
    expect(pag.slices).toHaveLength(3);
    expect(pag.columns[2]).toMatchObject({ block: blocks.length, line: 0 });
  });

  test('a box the build set in reading order is not a float', () => {
    const blocks = [
      text('a', 2, { at: rows(0, 0, 2) }),
      { id: 'x', kind: 'box', height: 20, at: [{ slice: 0, top: 25 }] } as Block,
      text('b', 2, { at: rows(0, 50, 2) }),
    ];
    expect(floatsOf(blocks)).toEqual([false, false, false]);
    expect(paginateSettled(blocks, RULES, SHAPE).places[1]).toEqual({
      slice: 0,
      splits: [],
      fixed: 0,
    });
  });

  test('after an edit the page builder lays the text out below a float set at the head of its page', () => {
    // The build moved the table to the head of page 2, past "b". "c" has changed since: it and
    // what follows are the page builder's again, from below the float, never under it.
    const table: Block = { id: 'table', kind: 'box', height: 30, at: [{ slice: 1, top: 0 }] };
    const blocks = [
      text('a', 8, { at: rows(0, 0, 8) }),
      table,
      text('b', 2, { at: rows(0, 80, 2) }),
      text('c', 2, { changed: true }),
      text('d', 2, { at: rows(1, 60, 2) }),
    ];
    const pag = paginateSettled(blocks, RULES, SHAPE);
    expect(where(pag, blocks)).toEqual(['a@0/0', 'table@1/0', 'b@0/80', 'c@1/30', 'd@1/50']);
    expect(pag.places[1].apart).toBe(true);
    expect(pag.places[3].set).toBe(30);
    expect(pag.places[4].fixed).toBeUndefined();
  });

  // G1-F26. The PhD student's paper: a table and a figure, both set by TeX at the head of page 2,
  // one under the other, and the text after them laid out by the page builder (a block before
  // it had no room where the build had it; or, after a failed build, a block had changed).
  const stacked = (tableH: number): Block[] => [
    text('a', 8, { at: rows(0, 0, 8) }),
    { id: 'table', kind: 'box', height: tableH, at: [{ slice: 1, top: 0 }] },
    { id: 'figure', kind: 'box', height: 40, at: [{ slice: 1, top: 22 }] },
    text('b', 2, { at: rows(0, 80, 2) }),
    text('c', 2, { changed: true }),
    text('d', 1, { at: rows(1, 85, 1) }),
  ];
  /** Every two blocks whose rooms overlap on a slice, by their ids. */
  const overlapping = (pag: Pagination, blocks: readonly Block[]) => {
    const rooms = blocks.map((b, i) => {
      const s = pag.places[i].slice;
      const top = pag.tops[i] - pag.slices[s].top;
      const h = b.kind === 'box' ? b.height! : b.lines! * RULES.leading;
      return { id: b.id, s, top, bottom: top + h, split: pag.places[i].splits.length > 0 };
    });
    return rooms.flatMap((a, i) =>
      rooms
        .slice(i + 1)
        .filter((b) => !a.split && !b.split && a.s === b.s && a.top < b.bottom && b.top < a.bottom)
        .map((b) => `${a.id} and ${b.id}`),
    );
  };

  test('the page builder lays the text out below every float stacked at the head of a page', () => {
    // The column on page 2 starts below the figure, not in the 2 px between the table and the
    // figure: with only that much room, the page builder put nothing on page 2 at all, and the
    // text went to page 3 (the floats alone on their page). "d" is where the build set it, below
    // where "c" ends.
    const blocks = stacked(20);
    expect(floatsOf(blocks)).toEqual([false, true, true, false, false, false]);
    const pag = paginateSettled(blocks, RULES, SHAPE);
    expect(where(pag, blocks)).toEqual([
      'a@0/0',
      'table@1/0',
      'figure@1/22',
      'b@0/80',
      'c@1/62',
      'd@1/85',
    ]);
    expect(overlapping(pag, blocks)).toEqual([]);
    expect(pag.slices).toHaveLength(2);
  });

  test('a float taller than the room the build gave it: the colliding float moves down and text starts below it', () => {
    // The table grew taller than its build rectangle (height 30 vs figure at 22): instead of
    // overlapping the figure by 8 px, the colliding figure moves down to 30..70, and the flowing
    // text starts cleanly below the shifted figure with zero overlaps.
    const blocks = stacked(30);
    const pag = paginateSettled(blocks, RULES, SHAPE);
    expect(where(pag, blocks)).toEqual([
      'a@0/0',
      'table@1/0',
      'figure@1/30',
      'b@0/80',
      'c@1/70',
      'd@1/90',
    ]);
    expect(overlapping(pag, blocks)).toEqual([]);
  });

  test('text laid out down to a float in the middle of a page goes on below it', () => {
    // "b" is where the build set it, on page 2 down to 30. "c" has changed. The figure, written
    // before them, was set by the build at 35: half a line under "b", where no row fits. The
    // column ended there, and "c" went to page 3 with most of page 2 empty.
    const figure: Block = { id: 'figure', kind: 'box', height: 30, at: [{ slice: 1, top: 35 }] };
    const blocks = [
      text('a', 10, { at: rows(0, 0, 10) }),
      figure,
      text('b', 3, { at: rows(1, 0, 3) }),
      text('c', 2, { changed: true, space: 4 }),
      text('d', 1, { at: rows(1, 20, 1) }),
    ];
    expect(floatsOf(blocks)).toEqual([false, true, false, false, false]);
    const pag = paginateSettled(blocks, RULES, SHAPE);
    expect(where(pag, blocks)).toEqual(['a@0/0', 'figure@1/35', 'b@1/0', 'c@1/69', 'd@1/89']);
    expect(overlapping(pag, blocks)).toEqual([]);
  });
});

// The owner's ICML paper, untouched and settled: pages 1 to 3 were not where the PDF has them. Its
// \parskip is 6pt, and the page's own glue between two paragraphs is none, so every paragraph the
// page builder lays out is 6pt higher than TeX's than the one before. It laid them out because of
// one paragraph at the top of page 1 that TeX prints nothing for (`\printAffiliationsAndNotice{}`:
// a footnote only): the build has no line of it, so it counts as changed, and the walk went out of
// step there and came back only at a column that started where the build's did, on page 3. Each
// case here is that paper's, scaled to rows of 10 in columns of 200.
describe('a settled paper is where the build set it, at rest (ICML)', () => {
  /** Two columns a sheet, 200 high; the first sheet's columns start below a title of 40. */
  const ICML: Shape = { first: [], rest: { x: 72, y: 72, height: 200 }, cols: 2 };
  const title: Block = { id: 'title', kind: 'box', height: 40, span: 2, at: rows(0, 0, 1) };
  /** The blocks the build proved: every one is set where the build set it, every row. */
  const asBuilt = (pag: Pagination, blocks: readonly Block[]) =>
    blocks.flatMap((b, i) =>
      b.at && !pag.places[i].apart && pag.places[i].fixed !== 0 ? [b.id] : [],
    );

  test('a paragraph TeX prints nothing for does not take the rest of the page out of step', () => {
    // TeX's page: the abstract and the paragraphs 6pt apart (its \parskip), a heading's room
    // above "p1". The page's glue between paragraphs is none, as the look has it.
    const blocks: Block[] = [
      title,
      text('notice', 1, { changed: true, space: 5 }),
      { id: 'abstract head', kind: 'box', height: 10, space: 5 },
      text('abstract', 3, { space: 5, at: rows(0, 76, 3) }),
      heading('h1'),
      text('p1', 3, { space: 4, at: rows(0, 134, 3) }),
      text('p2', 1, { at: rows(0, 170, 1) }),
      text('p3', 2, {
        at: [
          { slice: 0, top: 186 },
          { slice: 1, top: 40 },
        ],
      }),
      text('p4', 2, { at: rows(1, 56, 2) }),
      text('p5', 3, { at: rows(1, 82, 3) }),
      text('p6', 2, { at: rows(1, 118, 2) }),
      text('p7', 3, { at: rows(1, 144, 3) }),
      text('p8', 2, { at: rows(1, 180, 2) }),
    ];
    const pag = paginateSettled(blocks, RULES, ICML);
    expect(asBuilt(pag, blocks)).toEqual([]);
    expect(where(pag, blocks)).toEqual([
      'title@0/0',
      'notice@0/45',
      'abstract head@0/60',
      'abstract@0/76',
      'h1@0/120',
      'p1@0/134',
      'p2@0/170',
      'p3@0/186',
      'p4@1/56',
      'p5@1/82',
      'p6@1/118',
      'p7@1/144',
      'p8@1/180',
    ]);
    expect(pag.places[7].splits).toEqual([1]);
    expect(pag.columns.map((c) => [c.block, c.line])).toEqual([
      [1, 0],
      [7, 1],
    ]);
  });

  test('TeX’s room under a title is its own: a paragraph that prints nothing above it moves nothing', () => {
    // TeX's skip under the title is more than the page's glue there, by more than a row: the
    // abstract is 15 below where the page builder would set it. The notice is a row on the page
    // and nothing in TeX. That room is not an edit's (the text above it is not shorter than the
    // build's): the abstract, and all after it, are where the build set them.
    const blocks: Block[] = [
      title,
      text('notice', 1, { changed: true, space: 5 }),
      { id: 'abstract head', kind: 'box', height: 10, space: 5 },
      text('abstract', 3, { space: 5, at: rows(0, 90, 3) }),
      text('p1', 2, { space: 5, at: rows(0, 126, 2) }),
    ];
    const pag = paginateSettled(blocks, RULES, ICML);
    expect(asBuilt(pag, blocks)).toEqual([]);
    expect(where(pag, blocks)).toEqual([
      'title@0/0',
      'notice@0/45',
      'abstract head@0/60',
      'abstract@0/90',
      'p1@0/126',
    ]);
  });

  test('a `\\begin{center}` and `\\end{center}` that draw nothing take only the room the build left', () => {
    // "at:" and the URL under it: the page holds two rows for `\begin{center}` and one for
    // `\end{center}` (the room TeX leaves around what it centres, in the live flow), more than
    // TeX's room between the lines the build proved. They draw nothing (`Block.blank`): they give
    // their room, as glue, and every proven row is where the build set it.
    const begin: Block = { id: 'begin', kind: 'box', height: 20, space: 5, blank: true };
    const end: Block = { id: 'end', kind: 'box', height: 10, space: 5, blank: true };
    const blocks: Block[] = [
      text('p', 4, { at: rows(0, 0, 4) }),
      begin,
      text('url', 1, { space: 5, at: rows(0, 48, 1) }),
      end,
      text('q', 2, { space: 5, at: rows(0, 66, 2) }),
      text('r', 3, { at: rows(0, 92, 3) }),
    ];
    const pag = paginateSettled(blocks, RULES, SHAPE);
    expect(asBuilt(pag, blocks)).toEqual([]);
    expect(where(pag, blocks)).toEqual([
      'p@0/0',
      'begin@0/41.328125',
      'url@0/48',
      'end@0/60',
      'q@0/66',
      'r@0/92',
    ]);
    // Each in the room the build left it, none of it under a proven row.
    expect(pag.places[1].room).toBeLessThan(20);
    expect(pag.places[1].set! + pag.places[1].room!).toBeLessThanOrEqual(48);
    expect(pag.places[3].set! + pag.places[3].room!).toBeLessThanOrEqual(66);
    // A box that draws something still gives no more than a third of its height: the rows after
    // it are laid out below it, never under it (G1-F8).
    const drawn = blocks.map((b) => (b.blank ? { ...b, blank: undefined } : b));
    const below = paginateSettled(drawn, RULES, SHAPE);
    expect(below.places[1].room).toBeUndefined();
    expect(below.places[2].fixed).toBeUndefined();
  });

  test('an edit that keeps its paragraph’s lines moves nothing after it, a `\\begin{center}` between them', () => {
    // "p" is typed in: the build has not seen it, and the page breaks it in as many lines as the
    // build did. The link under it, in `\begin{center}` and `\end{center}` that draw nothing,
    // is where the build set it, and so is everything after it: what is typed moves only itself.
    const blocks: Block[] = [
      text('p', 4, { changed: true }),
      { id: 'begin', kind: 'box', height: 20, space: 5, blank: true },
      text('url', 1, { space: 5, at: rows(0, 48, 1) }),
      { id: 'end', kind: 'box', height: 10, space: 5, blank: true },
      text('q', 2, { space: 5, at: rows(0, 66, 2) }),
      text('r', 3, { at: rows(0, 92, 3) }),
    ];
    const pag = paginateSettled(blocks, RULES, SHAPE);
    expect(asBuilt(pag, blocks)).toEqual([]);
    expect(where(pag, blocks)).toEqual([
      'p@0/0',
      'begin@0/41.328125',
      'url@0/48',
      'end@0/60',
      'q@0/66',
      'r@0/92',
    ]);
  });

  test('a paragraph shorter than the build’s closes up: what is after it is laid out under it', () => {
    // A sentence is deleted from "p": the build set it in 4 lines, it is 2 now. TeX will set
    // what follows it under it: the page does too, rather than leave a gap of two lines.
    const blocks: Block[] = [
      text('p0', 2, { at: rows(0, 0, 2) }),
      text('p', 2, { changed: true }),
      text('q', 2, { at: rows(0, 60, 2) }),
      text('r', 3, { at: rows(0, 80, 3) }),
    ];
    const pag = paginateSettled(blocks, RULES, SHAPE);
    expect(where(pag, blocks)).toEqual(['p0@0/0', 'p@0/20', 'q@0/40', 'r@0/60']);
  });

  test('a paragraph the build could not prove, as tall as TeX set it, moves nothing after it', () => {
    // "v" is `\\verb|...|` on a line of its own: TeX prints it, but its line cannot be read, so it
    // counts as changed. The page lays it out with its own glue (none) where TeX had 6 above and
    // below it: "q" would be 12 higher than TeX's, more than half a row, as if "v" were shorter.
    // It is not: the room is the glue the page lacks between paragraphs, and "q" and what
    // follows are where the build set them.
    const blocks: Block[] = [
      text('p', 4, { at: rows(0, 0, 4) }),
      text('v', 1, { changed: true }),
      text('q', 2, { at: rows(0, 62, 2) }),
      text('r', 2, { at: rows(0, 88, 2) }),
      text('s', 2, { at: rows(0, 114, 2) }),
    ];
    const pag = paginateSettled(blocks, RULES, ICML);
    expect(asBuilt(pag, blocks)).toEqual([]);
    expect(where(pag, blocks)).toEqual(['p@0/0', 'v@0/40', 'q@0/62', 'r@0/88', 's@0/114']);
  });

  test('a heading with less room than its line moves the paragraphs under it only until TeX’s gaps between them make up for it', () => {
    // TeX set "h" in 12 between "p1" and "p2"; the page draws it as a line of 14, with 12 of glue
    // above and 4 below. A line of text cannot give, so "p2" is laid out below it, 18 lower than
    // the PDF's. Each paragraph after it is 6 under the one before in TeX (its \parskip) and right
    // under it here: "p3" is 12 lower, "p4" 6, and "p5" is where the build set it again, as is
    // everything after it.
    const blocks: Block[] = [
      text('p1', 3, { at: rows(0, 0, 3) }),
      heading('h', { lineHeight: 14 }),
      text('p2', 2, { space: 4, at: rows(0, 42, 2) }),
      text('p3', 2, { at: rows(0, 68, 2) }),
      text('p4', 2, { at: rows(0, 94, 2) }),
      text('p5', 2, { at: rows(0, 120, 2) }),
      text('p6', 2, { at: rows(0, 146, 2) }),
    ];
    const pag = paginateSettled(blocks, RULES, ICML);
    expect(where(pag, blocks)).toEqual([
      'p1@0/0',
      'h@0/42',
      'p2@0/60',
      'p3@0/80',
      'p4@0/100',
      'p5@0/120',
      'p6@0/146',
    ]);
    expect(pag.places.map((p) => p.fixed)).toEqual([
      0,
      undefined,
      undefined,
      undefined,
      undefined,
      0,
      0,
    ]);
  });
});

// A paragraph typed in since the build: the page knows how many lines the build set it in
// (`Block.built`, from its pin before the first key). Out of step from it, the walk decides from
// that alone whether what follows goes back to the build's places, not from the room left above
// the next block the build proved (a heading's, a display's or a picture's room is TeX's, which
// the page only guesses at). Each case is in rows of 10, in a column of 200.
describe('a paragraph typed in, whose lines the build counted (REST-IN-STEP, after review)', () => {
  const TALL: Shape = { first: [], rest: { x: 72, y: 72, height: 200 } };
  const display = (id: string, height: number): Block => ({ id, kind: 'box', height, space: 5 });
  /** The blocks whose rows are drawn into each other's on a slice. */
  const overlaps = (pag: Pagination, blocks: readonly Block[]) => {
    const rooms = blocks.map((b, i) => {
      const s = pag.places[i].slice;
      const top = pag.tops[i] - pag.slices[s].top;
      const h = pag.places[i].room ?? (b.kind === 'box' ? b.height! : b.lines! * RULES.leading);
      return { id: b.id, s, top, bottom: top + h };
    });
    return rooms.flatMap((a, i) =>
      rooms
        .slice(i + 1)
        .filter((b) => a.s === b.s && a.top < b.bottom && b.top < a.bottom)
        .map((b) => `${a.id} and ${b.id}`),
    );
  };

  describe('a sentence deleted: what follows closes up at once, whatever is around it', () => {
    test('the first paragraph under a heading', () => {
      // TeX set "p" in 4 lines; 2 are left. "q" and "r" go up under it, as TeX will set them,
      // and leave no hole of two lines between "p" and "q" until the build lands.
      const blocks: Block[] = [
        text('p0', 2, { at: rows(0, 0, 2) }),
        heading('h'),
        text('p', 2, { space: 4, changed: true, built: 4 }),
        text('q', 2, { at: rows(0, 86, 2) }),
        text('r', 2, { at: rows(0, 106, 2) }),
      ];
      const pag = paginateSettled(blocks, RULES, TALL);
      expect(where(pag, blocks)).toEqual(['p0@0/0', 'h@0/32', 'p@0/46', 'q@0/66', 'r@0/86']);
    });

    test('the paragraph above a heading: the heading and its paragraph go up together', () => {
      const blocks: Block[] = [
        text('p0', 2, { at: rows(0, 0, 2) }),
        text('p', 2, { changed: true, built: 4 }),
        heading('h'),
        text('q', 2, { space: 4, at: rows(0, 86, 2) }),
        text('r', 2, { at: rows(0, 106, 2) }),
      ];
      const pag = paginateSettled(blocks, RULES, TALL);
      expect(where(pag, blocks)).toEqual(['p0@0/0', 'p@0/20', 'h@0/52', 'q@0/66', 'r@0/86']);
    });

    test('the paragraph above a display: the display and the text under it go up together', () => {
      const blocks: Block[] = [
        text('p0', 2, { at: rows(0, 0, 2) }),
        text('p', 2, { changed: true, built: 4 }),
        display('disp', 30),
        text('q', 2, { space: 5, at: rows(0, 100, 2) }),
        text('r', 2, { at: rows(0, 120, 2) }),
      ];
      const pag = paginateSettled(blocks, RULES, TALL);
      expect(where(pag, blocks)).toEqual(['p0@0/0', 'p@0/20', 'disp@0/45', 'q@0/80', 'r@0/100']);
    });

    test('the first paragraph under a picture', () => {
      const blocks: Block[] = [
        { id: 'pic', kind: 'box', height: 30, at: rows(0, 0, 1) },
        text('p', 2, { space: 5, changed: true, built: 4 }),
        text('q', 2, { space: 10, at: rows(0, 85, 2) }),
        text('r', 2, { at: rows(0, 105, 2) }),
      ];
      const pag = paginateSettled(blocks, RULES, TALL);
      expect(where(pag, blocks)).toEqual(['pic@0/0', 'p@0/35', 'q@0/65', 'r@0/85']);
    });

    test('on a paper with 6 between paragraphs that the page does not draw, under a heading', () => {
      // TeX: "q", "r" and "s" are 6 under the paragraph before each (its \parskip); the page's
      // glue between them is none. "p" lost one of its 3 lines: what follows goes up by that
      // line, each where the build set it less a line (before, the build's places were kept;
      // laid out with the page's glue they went up 16, 22 and 28, by no whole number of lines).
      const blocks: Block[] = [
        heading('h'),
        text('p', 2, { space: 4, changed: true, built: 3 }),
        text('q', 2, { at: rows(0, 50, 2) }),
        text('r', 2, { at: rows(0, 76, 2) }),
        text('s', 2, { at: rows(0, 102, 2) }),
      ];
      const pag = paginateSettled(blocks, RULES, TALL);
      expect(where(pag, blocks)).toEqual(['h@0/0', 'p@0/14', 'q@0/40', 'r@0/66', 's@0/92']);
    });
  });

  test('a sentence deleted from a paragraph the page sets lower than TeX did: what follows stays a whole number of lines from its place', () => {
    // TeX set the heading 7 under "p0" and "p" 4 under the heading; the page's glue above the
    // heading is 12, so "p", laid out by the page builder, starts 5 lower than TeX set it. It
    // lost one of its 3 lines. One line up, "q" would be set over the last row of "p"; where the
    // page builder sets it, under "p", it would be 5 up, by no whole number of lines. It stays
    // where the build set it, and so does "r": no line below moves until the build lands.
    const blocks: Block[] = [
      text('p0', 2, { at: rows(0, 0, 2) }),
      heading('h'),
      text('p', 2, { space: 4, changed: true, built: 3 }),
      text('q', 2, { space: 6, at: rows(0, 77, 2) }),
      text('r', 2, { at: rows(0, 97, 2) }),
    ];
    const pag = paginateSettled(blocks, RULES, TALL);
    expect(where(pag, blocks)).toEqual(['p0@0/0', 'h@0/32', 'p@0/46', 'q@0/77', 'r@0/97']);
    expect(overlaps(pag, blocks)).toEqual([]);
  });

  test('an edit that keeps its lines goes back to the build’s places, whatever room is left', () => {
    // TeX set "p" 8 below "p0" and "q" 8 below "p"; the page's glue is none, and the build shows
    // that gap only once ("q" to "r"), so the page cannot tell it is the paper's. Two lines then,
    // two lines now: "q" and "r" are where the build set them, not closed up into the 8.
    const blocks: Block[] = [
      text('p0', 2, { at: rows(0, 0, 2) }),
      text('p', 2, { changed: true, built: 2 }),
      text('q', 2, { at: rows(0, 56, 2) }),
      text('r', 2, { at: rows(0, 84, 2) }),
    ];
    const pag = paginateSettled(blocks, RULES, TALL);
    expect(where(pag, blocks)).toEqual(['p0@0/0', 'p@0/20', 'q@0/56', 'r@0/84']);
  });

  describe('a line typed: what follows is pushed down, never fitted into TeX’s old room', () => {
    test('a display under it keeps its glue: it goes down with the text after it', () => {
      // "p" was 3 lines, it is 4. Fitted into TeX's room, the display lost the glue on both
      // sides (it touched the text above and below) and "q" did not move.
      const blocks: Block[] = [
        text('p', 4, { changed: true, built: 3 }),
        display('disp', 30),
        text('q', 2, { space: 5, at: rows(0, 70, 2) }),
        text('r', 2, { at: rows(0, 90, 2) }),
      ];
      const pag = paginateSettled(blocks, RULES, TALL);
      expect(where(pag, blocks)).toEqual(['p@0/0', 'disp@0/45', 'q@0/80', 'r@0/100']);
      expect(pag.places[1].room).toBeUndefined();
      expect(overlaps(pag, blocks)).toEqual([]);
    });

    test('a display under it is drawn whole, never in less room than its height', () => {
      // "p" was 3 lines, it is 5: in TeX's room the 40 of the display was drawn in 30.
      const blocks: Block[] = [
        text('p', 5, { changed: true, built: 3 }),
        display('disp', 40),
        text('q', 2, { space: 5, at: rows(0, 80, 2) }),
      ];
      const pag = paginateSettled(blocks, RULES, TALL);
      expect(where(pag, blocks)).toEqual(['p@0/0', 'disp@0/55', 'q@0/100']);
      expect(pag.places[1].room).toBeUndefined();
      expect(overlaps(pag, blocks)).toEqual([]);
    });

    test('on a paper with 6 between paragraphs that the page does not draw, what follows goes down by the lines typed', () => {
      // "p" was 2 lines, it is 4. "r" went back to the build's place 2 into the last row of "q",
      // which the page builder had set below it. Then (REST-IN-STEP, after review) "q" and "r"
      // were laid out with the page's glue, 8 and 2 below their places, and "s" was where the
      // build set it: no row over another, but none of them two lines down. Each is now two lines
      // below the build's place, as TeX will set it.
      const blocks: Block[] = [
        text('p0', 2, { at: rows(0, 0, 2) }),
        text('p', 4, { changed: true, built: 2 }),
        text('q', 2, { at: rows(0, 52, 2) }),
        text('r', 2, { at: rows(0, 78, 2) }),
        text('s', 2, { at: rows(0, 104, 2) }),
      ];
      const pag = paginateSettled(blocks, RULES, TALL);
      expect(overlaps(pag, blocks)).toEqual([]);
      expect(where(pag, blocks)).toEqual(['p0@0/0', 'p@0/20', 'q@0/72', 'r@0/98', 's@0/124']);
    });

    test('lines typed past the foot of the slice: on the next slice, what follows is whole lines from its place', () => {
      // Two slices of 100. "p" was 6 lines, it is 9: the last line of "q" goes on into the next
      // slice, above "r". TeX set the heading 7 under "r" and "s" 4 under the heading; the page's
      // glue above the heading is 12. Laid out by the page builder, "s" and "t" went down 15, by
      // no whole number of lines. "r" goes down the line of "q" above it, "s" and "t" two lines
      // (one, and one more for the heading's glue), and nothing is set over anything.
      const TWO: Shape = { first: [], rest: { x: 72, y: 72, height: 100 } };
      const blocks: Block[] = [
        text('p', 9, { changed: true, built: 6 }),
        text('q', 2, { at: rows(0, 66, 2) }),
        text('r', 2, { at: rows(1, 0, 2) }),
        heading('h'),
        text('s', 2, { space: 4, at: rows(1, 41, 2) }),
        text('t', 2, { at: rows(1, 61, 2) }),
      ];
      const pag = paginateSettled(blocks, RULES, TWO);
      expect(where(pag, blocks).slice(2)).toEqual(['r@1/10', 'h@1/42', 's@1/61', 't@1/81']);
      expect(overlaps(pag, blocks)).toEqual([]);
    });

    test('a heading under it whose glue is more than TeX’s: what follows goes down by whole lines', () => {
      // TeX set the heading 7 under "p" and "q" 4 under the heading; the page's glue above the
      // heading is 12. "p" was 2 lines, it is 3. Fitted into TeX's old room, the heading's glue
      // was taken and "q" did not move; laid out by the page builder, "q" went down 15, by no
      // whole number of lines. It goes down 20: the line typed, and the one more the heading's
      // glue needs. Nothing is set in less room than it takes.
      const blocks: Block[] = [
        text('p', 3, { changed: true, built: 2 }),
        heading('h'),
        text('q', 2, { space: 4, at: rows(0, 41, 2) }),
        text('r', 2, { at: rows(0, 61, 2) }),
      ];
      const pag = paginateSettled(blocks, RULES, TALL);
      expect(where(pag, blocks)).toEqual(['p@0/0', 'h@0/42', 'q@0/61', 'r@0/81']);
      expect(pag.places.map((p) => p.room)).toEqual([undefined, undefined, undefined, undefined]);
      expect(overlaps(pag, blocks)).toEqual([]);
    });
  });
});

describe('line counts across pitches and column starts', () => {
  const two: Shape = { ...SHAPE, cols: 2 };

  test.each([0, 1, -1])('keeps a proved column break after a %i-row edit fits', (delta) => {
    const blocks = [
      text('left', 1, { at: rows(0, 40, 1) }),
      text('edited', 3 + delta, { changed: true, built: 3 }),
      text('right head', 4, { at: rows(1, 0, 4) }),
      text('right tail', 2, { space: 6, at: rows(1, 58, 2) }),
    ];
    const page = paginateSettled(blocks, RULES, two);
    expect(where(page, blocks)).toEqual([
      'left@0/40',
      'edited@0/50',
      'right head@1/0',
      'right tail@1/58',
    ]);
    expect(page.places.map((place) => place.splits)).toEqual([[], [], [], []]);
  });

  test.each([
    { floatTop: undefined, built: 9, position: 'following@0/70' },
    { floatTop: 0, built: 3, position: 'following@1/40' },
    { floatTop: 20, built: 7, position: 'following@0/70' },
  ])('checks what filled the next column head before a deletion (float: $floatTop)', (c) => {
    const blocks = [
      text('left', 1, { at: rows(0, 40, 1) }),
      text('edited', 2, { changed: true, built: c.built }),
      text('following', 2, { at: rows(1, 40, 2) }),
    ];
    if (c.floatTop !== undefined) {
      blocks.push({
        id: 'figure',
        kind: 'box',
        height: 40 - c.floatTop,
        float: true,
        at: rows(1, c.floatTop, 1),
      });
    }
    const page = paginateSettled(blocks, RULES, two);
    expect(where(page, blocks).slice(0, 3)).toEqual(['left@0/40', 'edited@0/50', c.position]);
    expect(page.places[2].splits).toEqual([]);
  });

  test('shortening a smaller-pitch paragraph keeps the following body on its grid', () => {
    const shape = { ...SHAPE, rest: { ...SHAPE.rest, height: 200 } };
    const blocks = [
      text('abstract heading', 1, { at: rows(0, 0, 1) }),
      text('abstract', 2, { lineHeight: 9, space: 4, changed: true, built: 3 }),
      heading('introduction', { space: 5 }),
      text('body', 3, { space: 4, at: rows(0, 63, 3) }),
      text('following', 2, { space: 6, at: rows(0, 99, 2) }),
    ];
    const page = paginateSettled(blocks, RULES, shape);
    expect(where(page, blocks)).toEqual([
      'abstract heading@0/0',
      'abstract@0/14',
      'introduction@0/37',
      'body@0/63',
      'following@0/99',
    ]);
    expect(page.places.slice(3).map((p) => p.fixed)).toEqual([0, 0]);
  });

  test('an abstract edit that keeps its line count keeps the following pins', () => {
    const rules = { ...RULES, leading: 15.9375 };
    const shape = { ...two, rest: { ...two.rest, height: 200 } };
    const lineHeight = 14.34375;
    const blocks = [
      text('abstract opening', 2, { lineHeight, at: rows(0, 20, 2, rules.leading) }),
      text('edited abstract', 2, { lineHeight, space: 10.40625, changed: true, built: 2 }),
      text('abstract following', 2, { lineHeight, at: rows(0, 101.375, 2, rules.leading) }),
      text('abstract tail', 1, { lineHeight, space: 7.1875, at: rows(0, 137.25, 1) }),
    ];
    const page = paginateSettled(blocks, rules, shape);
    expect(where(page, blocks)).toEqual([
      'abstract opening@0/20',
      'edited abstract@0/60.6875',
      'abstract following@0/101.375',
      'abstract tail@0/137.25',
    ]);
    expect(page.places.slice(2).map((p) => p.fixed)).toEqual([0, 0]);
  });

  test('a list that grows within the left column keeps the proved rows on the right', () => {
    const blocks = [
      text('left', 1, { at: rows(0, 50, 1) }),
      text('list', 3, { changed: true, built: 2 }),
      heading('right heading', { space: 5 }),
      text('right paragraph', 6, { space: 4, at: rows(1, 11, 6) }),
      text('right tail', 2, { space: 4, at: rows(1, 75, 2) }),
    ];
    const page = paginateSettled(blocks, RULES, two);
    expect(where(page, blocks).slice(2)).toEqual([
      'right heading@1/0',
      'right paragraph@1/11',
      'right tail@1/75',
    ]);
    expect(page.places.slice(3).map((p) => p.splits)).toEqual([[], []]);
    expect(page.places.slice(3).map((p) => p.fixed)).toEqual([0, 0]);
  });

  test.each([
    { proof: 'proved', opening: { slice: 1, top: 0 } },
    { proof: 'unproved', opening: null },
  ])('an existing continuation with a $proof opening keeps its rejoin', ({ opening }) => {
    const blocks = [
      text('left', 1, { at: rows(0, 30, 1) }),
      text('prior edit', 4, { changed: true, built: 3 }),
      text('existing split', 4, {
        at: [{ slice: 0, top: 70 }, null, opening, { slice: 1, top: 10 }],
      }),
      heading('right heading', { space: 5 }),
      text('right paragraph', 4, { space: 4, at: rows(1, 36, 4) }),
      text('right tail', 2, { space: 4, at: rows(1, 82, 2) }),
    ];
    const page = paginateSettled(blocks, RULES, two);
    expect(page.places[2].splits).toEqual([2]);
    expect(where(page, blocks).slice(3)).toEqual([
      'right heading@1/25',
      'right paragraph@1/36',
      'right tail@1/82',
    ]);
    expect(page.places.slice(4).map((p) => p.fixed)).toEqual([0, 0]);
  });

  test('a newly carried row restores the old column head paragraph’s glue', () => {
    const blocks = [
      text('left', 1, { at: rows(0, 30, 1) }),
      text('longer', 7, { changed: true, built: 6 }),
      text('old head', 4, { space: 6, at: rows(1, 0, 4) }),
      text('following', 2, { space: 6, at: rows(1, 67, 2) }),
    ];
    const page = paginateSettled(blocks, RULES, two);
    expect(page.places[1].splits).toEqual([6]);
    expect(where(page, blocks).slice(2)).toEqual(['old head@1/16', 'following@1/62']);
  });

  describe('a heading after a carried row and restored paragraph space', () => {
    const shape = { ...two, first: [SHAPE.rest], rest: { ...SHAPE.rest, height: 120 } };
    const blocks = [
      text('prefix', 1, { at: rows(0, 30, 1) }),
      text('edited', 7, { changed: true, built: 6 }),
      text('old head', 4, { space: 6, at: rows(1, 0, 4) }),
      heading('waiting', { space: 13, penalty: 0 }),
      text('body', 3, { space: 6, at: rows(1, 68, 3) }),
      text('tail', 2, { space: 2, at: rows(1, 100, 2) }),
      text('next head', 4, { space: 6, at: rows(2, 0, 4) }),
      text('next body', 4, { space: 6, at: rows(2, 46, 4) }),
    ];

    test.each([
      { space: 13, top: 57.375, label: false },
      { space: 13, top: 57.375, label: true },
      { space: 4, top: 56.796875, label: false },
      { space: 4, top: 56.796875, label: true },
    ])(
      'fits $space units of heading space before the proved body (label: $label)',
      ({ space, top, label }) => {
        const withHeading = [...blocks.slice(0, 3), { ...blocks[3], space }];
        const paper = label
          ? [...withHeading, { id: 'label', kind: 'box' as const, height: 0 }, ...blocks.slice(4)]
          : [...withHeading, ...blocks.slice(4)];
        const page = paginateSettled(paper, RULES, shape);
        const body = paper.findIndex((block) => block.id === 'body');
        expect(page.places[1].splits).toEqual([6]);
        expect(where(page, paper).slice(2, 4)).toEqual(['old head@1/16', `waiting@1/${top}`]);
        expect(where(page, paper).slice(body)).toEqual([
          'body@1/68',
          'tail@1/100',
          'next head@2/0',
          'next body@2/46',
        ]);
        expect(page.places.slice(body).map((place) => place.fixed)).toEqual([0, 0, 0, 0]);
      },
    );

    test.each([1, 2])('checks a cut after %i proved body lines while fitting a heading', (cut) => {
      const body = { ...blocks[4], at: [...rows(1, 68, cut), ...rows(2, 0, 3 - cut)] };
      const paper = [...blocks.slice(0, 4), body];
      const page = paginateSettled(paper, RULES, shape);
      if (cut === 1) expect(page.places[4].fixed).toBeUndefined();
      else expect(page.places[4]).toMatchObject({ slice: 1, fixed: 0, splits: [2] });
    });

    test.each([
      { proof: 'same count', built: 4, headingTop: 57.375, bodyTop: 68, fixed: [0, 0, 0, 0] },
      { proof: 'unknown count', built: undefined, headingTop: 69, bodyTop: 85, fixed: [] },
    ])('fits a heading after a local edit with $proof where possible', (edit) => {
      const local = text('old head', 4, { space: 6, changed: true, built: edit.built });
      const paper = [...blocks.slice(0, 2), local, ...blocks.slice(3)];
      const page = paginateSettled(paper, RULES, shape);
      expect(where(page, paper).slice(2, 5)).toEqual([
        'old head@1/16',
        `waiting@1/${edit.headingTop}`,
        `body@1/${edit.bodyTop}`,
      ]);
      expect(
        page.places
          .slice(4)
          .map((place) => place.fixed)
          .filter((fixed) => fixed !== undefined),
      ).toEqual(edit.fixed);
    });

    test.each([-2, -1, 1, 2])('fits the heading after a proved %i-row local change', (delta) => {
      const room = { ...shape, rest: { ...shape.rest, height: 160 } };
      const local = text('old head', 4 + delta, { space: 6, changed: true, built: 4 });
      const paper = [...blocks.slice(0, 2), local, ...blocks.slice(3)];
      const page = paginateSettled(paper, RULES, room);
      const shift = delta * RULES.leading;
      expect(page.places[1].splits).toEqual([6]);
      expect(where(page, paper).slice(2, 6)).toEqual([
        'old head@1/16',
        `waiting@1/${57.375 + shift}`,
        `body@1/${68 + shift}`,
        `tail@1/${100 + shift}`,
      ]);
    });

    test.each([0, -1])(
      'keeps the body when a %i-row change leaves room below the heading',
      (delta) => {
        const room = { ...shape, rest: { ...shape.rest, height: 140 } };
        const local = text('old head', 4 + delta, { space: 6, changed: true, built: 4 });
        const body = { ...blocks[4], at: rows(1, 84, 3) };
        const tail = { ...blocks[5], at: rows(1, 116, 2) };
        const paper = [...blocks.slice(0, 2), local, blocks[3], body, tail, ...blocks.slice(6)];
        const page = paginateSettled(paper, RULES, room);
        expect(where(page, paper).slice(4, 6)).toEqual(['body@1/84', 'tail@1/116']);
      },
    );

    test('keeps a local line gain below the heading after an earlier carry', () => {
      const room = { ...shape, rest: { ...shape.rest, height: 140 } };
      const local = text('old head', 5, { space: 6, changed: true, built: 4 });
      const body = { ...blocks[4], at: rows(1, 84, 3) };
      const tail = { ...blocks[5], at: rows(1, 116, 2) };
      const paper = [...blocks.slice(0, 2), local, blocks[3], body, tail, ...blocks.slice(6)];
      const page = paginateSettled(paper, RULES, room);
      expect(page.places[1].splits).toEqual([6]);
      expect(where(page, paper).slice(2, 5)).toEqual([
        'old head@1/16',
        'waiting@1/79',
        'body@1/95',
      ]);
      expect(page.places[4].fixed).toBeUndefined();
    });

    test('keeps a local gain and loss in flow even when their counts add to zero', () => {
      const room = { ...shape, rest: { ...shape.rest, height: 170 } };
      const gain = text('old head', 5, { space: 6, changed: true, built: 4 });
      const loss = text('local edit', 2, { space: 6, changed: true, built: 3 });
      const body = { ...blocks[4], at: rows(1, 105, 3) };
      const tail = { ...blocks[5], at: rows(1, 137, 2) };
      const paper = [...blocks.slice(0, 2), gain, loss, blocks[3], body, tail, ...blocks.slice(6)];
      const page = paginateSettled(paper, RULES, room);
      expect(where(page, paper).slice(2, 6)).toEqual([
        'old head@1/16',
        'local edit@1/72',
        'waiting@1/105',
        'body@1/121',
      ]);
      expect(page.places[5].fixed).toBeUndefined();
    });

    test.each([
      text('waiting', 1, { space: 13 }),
      { id: 'waiting', kind: 'box' as const, height: 10, space: 13 },
      heading('waiting', { space: 13, lineHeight: 17, penalty: 0 }),
    ])('keeps a waiting $kind whose glue or row cannot be fitted', (waiting) => {
      const paper = [...blocks.slice(0, 3), waiting, ...blocks.slice(4)];
      const page = paginateSettled(paper, RULES, shape);
      expect(where(page, paper).slice(2, 4)).toEqual(['old head@1/16', 'waiting@1/69']);
      expect(page.places[4].fixed).toBeUndefined();
    });

    test('keeps a fitted heading and body out of a held figure’s room', () => {
      const figure: Block = {
        id: 'figure',
        kind: 'box',
        height: 15,
        float: true,
        at: rows(1, 65, 1),
      };
      const paper = [...blocks, figure];
      const page = paginateSettled(paper, RULES, shape);
      expect(page.places.at(-1)).toMatchObject({ apart: true, fixed: 0, slice: 1 });
      expect(page.places[3]).toMatchObject({ slice: 2 });
      expect(page.places[4].fixed).toBeUndefined();
    });

    test('checks a proved body’s note before fitting the heading', () => {
      const rules: Rules = {
        ...RULES,
        notes: { skip: 10, sep: 12, depth: 1, leading: 10, split: 100, stretch: 0, shrink: 0 },
      };
      const body = { ...blocks[4], notes: [{ row: 0, lines: 1, slices: [1] }] };
      const paper = [...blocks.slice(0, 4), body, ...blocks.slice(5)];
      const page = paginateSettled(paper, rules, shape);
      expect(page.places[3]).toMatchObject({ slice: 2 });
      expect(page.places[4].fixed).toBeUndefined();
      expect(page.columns[2].feet).toEqual([{ block: 4, note: 0, from: 0, to: 1 }]);
    });
  });

  test.each([0, 1, -1])(
    'editing the displaced column head keeps its glue with a %i-row change',
    (delta) => {
      const before = [
        text('left', 1, { at: rows(0, 30, 1) }),
        text('longer', 7, { changed: true, built: 6 }),
        text('old head', 4, { space: 6, at: rows(1, 0, 4) }),
        text('following', 2, { space: 6, at: rows(1, 67, 2) }),
      ];
      const edited = [
        ...before.slice(0, 2),
        text('old head', 4 + delta, { space: 6, changed: true, built: 4 }),
        before[3],
      ];
      const control = paginateSettled(before, RULES, two);
      const page = paginateSettled(edited, RULES, two);
      expect(page.places[1].splits).toEqual(control.places[1].splits);
      expect(where(control, before).slice(2)).toEqual(['old head@1/16', 'following@1/62']);
      expect(where(page, edited).slice(2)).toEqual([
        'old head@1/16',
        `following@1/${62 + delta * RULES.leading}`,
      ]);
    },
  );

  test('an edit after a proved column-head continuation keeps the following rows in place', () => {
    const before = [
      text('earlier edit', 9, { changed: true, built: 6 }),
      text('continuation', 3, { at: [...rows(0, 66, 2), ...rows(1, 0, 1)] }),
      text('local paragraph', 4, { space: 6, at: rows(1, 16, 4) }),
      text('following', 2, { space: 6, at: rows(1, 67, 2) }),
    ];
    const edited = [
      ...before.slice(0, 2),
      text('local paragraph', 4, { space: 6, changed: true, built: 4 }),
      before[3],
    ];
    const control = paginateSettled(before, RULES, two);
    const page = paginateSettled(edited, RULES, two);
    expect(control.places[1].splits).toEqual([1]);
    expect(page.places[1].splits).toEqual([1]);
    expect(where(control, before).slice(2)).toEqual(['local paragraph@1/26', 'following@1/77']);
    expect(where(page, edited)).toEqual(where(control, before));
  });

  test.each([
    { count: 'known', built: 6, box: false, first: [30, 40, 20] },
    { count: 'unknown', built: undefined, box: false, first: [30, 40, 20] },
    { count: 'known', built: 6, box: true, first: [40, 50, 30] },
    { count: 'unknown', built: undefined, box: true, first: [50, 50, 50] },
  ])('a local edit after a $count carry places its followers with box=$box', (example) => {
    const blocksWith = (delta?: number) => [
      text('earlier edit', 9, { changed: true, built: example.built }),
      text('carried paragraph', 2, { at: rows(0, 66, 2) }),
      text(
        'local paragraph',
        delta === undefined ? 2 : 2 + delta,
        delta === undefined ? { at: rows(1, 0, 2) } : { changed: true, built: 2 },
      ),
      ...(example.box ? [{ id: 'display', kind: 'box' as const, height: 4 }] : []),
      ...rows(1, 50, 5).map((at, i) => text(`follower ${i + 1}`, 1, { at: [at] })),
    ];
    const followers = (delta?: number) => {
      const blocks = blocksWith(delta);
      const page = paginateSettled(blocks, RULES, two);
      expect(page.places[1].splits).toEqual([1]);
      const placed = where(page, blocks);
      expect(placed.slice(0, 3)).toEqual([
        'earlier edit@0/0',
        'carried paragraph@0/90',
        'local paragraph@1/10',
      ]);
      if (example.box) expect(placed[3]).toBe(`display@1/${30 + (delta ?? 0) * RULES.leading}`);
      return placed.slice(example.box ? 4 : 3);
    };
    const expected = (top: number) =>
      Array.from({ length: 5 }, (_, i) => `follower ${i + 1}@1/${top + i * RULES.leading}`);
    const unchanged = followers();
    expect(unchanged).toEqual(expected(example.first[0]));
    expect(followers(0)).toEqual(unchanged);
    expect(followers(1)).toEqual(expected(example.first[1]));
    expect(followers(-1)).toEqual(expected(example.first[2]));
  });

  test('a later edit can use whole-line shifts after the column rejoins', () => {
    const shape = { ...two, first: [SHAPE.rest], rest: { ...SHAPE.rest, height: 200 } };
    const blocks = [
      text('left', 1, { at: rows(0, 30, 1) }),
      text('longer', 7, { changed: true, built: 6 }),
      text('old head', 2, { space: 6, at: rows(1, 0, 2) }),
      heading('heading', { space: 5 }),
      text('rejoin', 1, { space: 4, at: rows(1, 58, 1) }),
      text('later edit', 3, { space: 4, changed: true, built: 2 }),
      text('following', 2, { space: 4, at: rows(1, 104, 2) }),
    ];
    const page = paginateSettled(blocks, RULES, shape);
    expect(page.places[1].splits).toEqual([6]);
    expect(page.places[4].fixed).toBe(0);
    expect(where(page, blocks).slice(2)).toEqual([
      'old head@1/16',
      'heading@1/41',
      'rejoin@1/58',
      'later edit@1/72',
      'following@1/114',
    ]);
  });

  test.each([
    { built: 3, change: 'keeps its count' },
    { built: 2, change: 'grows' },
    { built: 4, change: 'shrinks' },
  ])('a right-column edit uses its own count when the left edit $change', ({ built }) => {
    const blocks = [
      text('left proof', 1, { at: rows(0, 50, 1) }),
      text('left edit', 3, { changed: true, built }),
      heading('right heading', { space: 5 }),
      text('right edit', 3, { space: 4, changed: true, built: 2 }),
      text('right following', 1, { at: rows(1, 40, 1) }),
      text('right tail', 1, { space: 8, at: rows(1, 66, 1) }),
    ];
    const page = paginateSettled(blocks, RULES, two);
    expect(where(page, blocks)).toEqual([
      'left proof@0/50',
      'left edit@0/60',
      'right heading@1/0',
      'right edit@1/14',
      'right following@1/50',
      'right tail@1/76',
    ]);
    expect(page.places.map((p) => p.splits)).toEqual([[], [], [], [], [], []]);
  });
});

describe('keeping the measured foot of a flush-bottom column', () => {
  const flush = { ...RULES, flushBottom: true };
  const crop: Block = {
    id: 'verbatim',
    kind: 'box',
    height: 10,
    preserveHeight: true,
    at: rows(0, 61.25, 1),
  };
  const before = [
    text('before', 1, { at: rows(0, 0, 1) }),
    text('edited', 4, { changed: true, built: 5 }),
    crop,
  ];
  const continued = text('continued', 4, {
    space: 5,
    at: [...rows(0, 80.125, 2), ...rows(1, 0, 2)],
  });

  test('pins the terminal rows when the live split is unchanged after shifting the crop', () => {
    const blocks = [...before, continued];
    const ragged = paginateSettled(blocks, RULES, SHAPE);
    expect(where(ragged, blocks)).toEqual([
      'before@0/0',
      'edited@0/10',
      'verbatim@0/51.25',
      'continued@0/70.125',
    ]);
    expect(ragged.places[3]).toMatchObject({ fixed: 2, splits: [2] });

    const page = paginateSettled(blocks, flush, SHAPE);
    expect(where(page, blocks)).toEqual([
      'before@0/0',
      'edited@0/10',
      'verbatim@0/51.25',
      'continued@0/80.125',
    ]);
    expect(page.places[3]).toMatchObject({ fixed: 0, splits: [2] });
    expect(page.columns[1]).toMatchObject({ block: 3, line: 2 });
  });

  test('accepts a different break when the live flow fits another line', () => {
    const at = [...rows(0, 82.125, 2, 9), ...rows(1, 0, 2, 9)];
    const blocks = [...before, { ...continued, lineHeight: 9, at }];
    const page = paginateSettled(blocks, flush, SHAPE);
    expect(page.places[3]).toMatchObject({ set: 72.125, splits: [3] });
    expect(page.places[3].fixed).toBeUndefined();
    expect(page.columns[1]).toMatchObject({ block: 3, line: 3 });
  });

  test.each([
    {
      name: 'unproved continuation',
      at: [...rows(0, 80.125, 2), ...rows(1, 0, 1), null],
      top: 70.125,
    },
    { name: 'foot below the column', at: [...rows(0, 80.75, 2), ...rows(1, 0, 2)], top: 70.75 },
  ])('keeps flowing with $name', ({ at, top }) => {
    const blocks = [...before, { ...continued, at }];
    const page = paginateSettled(blocks, flush, SHAPE);
    expect(page.places[3]).toMatchObject({ set: top, fixed: 2, splits: [2] });
  });

  test('keeps the reflow when the old column break is forbidden', () => {
    const at = [...rows(0, 90, 1), ...rows(1, 0, 3)];
    const blocks = [...before, { ...continued, at }];
    const rules = { ...flush, club: INF_PENALTY };
    const page = paginateSettled(blocks, rules, SHAPE);
    expect(page.places[3]).toMatchObject({ set: 80 });
    expect(page.places[3].splits[0]).toBeGreaterThan(1);
  });

  test('leaves the reserved room for a note marked on the terminal paragraph', () => {
    const blocks = [...before, { ...continued, notes: [{ row: 0, lines: 1 }] }];
    const rules = {
      ...RULES,
      notes: { skip: 10, sep: 7, leading: 10, depth: 2, split: 100, stretch: 0, shrink: 0 },
    };
    const ragged = paginateSettled(blocks, rules, SHAPE);
    const page = paginateSettled(blocks, { ...rules, flushBottom: true }, SHAPE);
    expect(page.places[3]).toMatchObject({ set: 70.125, splits: [1] });
    expect(page.columns[0].feet).toEqual([{ block: 3, note: 0, from: 0, to: 1 }]);
    expect(page.places).toEqual(ragged.places);
    expect(page.columns).toEqual(ragged.columns);
  });

  test('leaves a column that opened with carried rows on its live grid', () => {
    const blocks = [
      text('before', 4, { at: [...rows(0, 80, 2), ...rows(1, 0, 2)] }),
      text('edited', 2, { changed: true, built: 3 }),
      { ...crop, at: rows(1, 51.25, 1) },
      { ...continued, space: 15, at: [...rows(1, 80.125, 2), ...rows(2, 0, 2)] },
    ];
    const page = paginateSettled(blocks, flush, SHAPE);
    expect(page.columns[1]).toMatchObject({ block: 0, line: 2 });
    expect(where(page, blocks)).toEqual([
      'before@0/80',
      'edited@1/20',
      'verbatim@1/41.25',
      'continued@1/70.125',
    ]);
    expect(page.places[3]).toMatchObject({ fixed: 2, splits: [2] });
  });

  test('centers the crop between measured gaps after an existing continuation and a fixed paragraph', () => {
    const blocks = [
      text('opening', 4, { at: [...rows(0, 80, 2), ...rows(1, 0, 2)] }),
      text('pinned', 1, { at: rows(1, 20, 1) }),
      text('edited', 1, { changed: true, built: 2 }),
      text('following', 1, { at: rows(1, 51.25, 1) }),
      { ...crop, space: 2, at: rows(1, 66.25, 1) },
      { ...continued, space: 2.5, at: [...rows(1, 80.125, 2), ...rows(2, 0, 2)] },
    ];
    const page = paginateSettled(blocks, flush, SHAPE);
    expect(page.columns[1]).toMatchObject({ block: 0, line: 2 });
    expect(page.places[1].fixed).toBe(0);
    expect(where(page, blocks)).toEqual([
      'opening@0/80',
      'pinned@1/20',
      'edited@1/30',
      'following@1/41.25',
      'verbatim@1/61.25',
      'continued@1/80.125',
    ]);
    expect(page.places[5]).toMatchObject({ fixed: 0, splits: [2] });
    expect(page.columns[2]).toMatchObject({ block: 5, line: 2 });

    const noExtraGap = [...blocks.slice(0, 4), { ...blocks[4], space: 5 }, blocks[5]];
    const flowing = paginateSettled(noExtraGap, flush, SHAPE);
    expect(where(flowing, noExtraGap).slice(3)).toEqual([
      'following@1/41.25',
      'verbatim@1/56.25',
      'continued@1/70.125',
    ]);
    expect(flowing.places[5]).toMatchObject({ fixed: 2, splits: [2] });

    const beside = [
      ...blocks,
      { id: 'aside', kind: 'box', height: 2, at: rows(1, 68, 1) } satisfies Block,
    ];
    const avoided = paginateSettled(beside, flush, SHAPE);
    expect(where(avoided, beside).slice(4)).toEqual([
      'verbatim@1/56.25',
      'continued@1/70.125',
      'aside@1/68',
    ]);
    expect(avoided.places[5]).toMatchObject({ fixed: 2, splits: [2] });
    expect(avoided.places[6]?.apart).toBe(true);
  });

  test('moves directly adjacent text by whole lines even when the live cut is unchanged', () => {
    const blocks = [
      before[0],
      text('edited', 5, { changed: true, built: 6 }),
      { ...continued, space: 0 },
    ];
    const page = paginateSettled(blocks, flush, SHAPE);
    expect(where(page, blocks)).toEqual(['before@0/0', 'edited@0/10', 'continued@0/70.125']);
    expect(page.places[2]).toMatchObject({ fixed: 2, splits: [2] });
  });

  test('keeps normal whole-line flow when an edit removes more than one row', () => {
    const blocks = [before[0], { ...before[1], built: 6 }, crop, continued];
    const page = paginateSettled(blocks, flush, SHAPE);
    expect(where(page, blocks).slice(2)).toEqual(['verbatim@0/51.25', 'continued@0/70.125']);
    expect(page.places[3]).toMatchObject({ fixed: 2, splits: [2] });
  });
});

describe('a paragraph moved by whole lines still fits its column', () => {
  const noteRules: Rules = {
    ...RULES,
    notes: { skip: 10, sep: 8, leading: 10, depth: 2, split: 100, stretch: 0, shrink: 0 },
  };

  const waitingNote = (
    height: number,
    built: number,
    following: number,
    note: 'none' | 'unmapped' | number,
    tail = false,
  ) => {
    const blocks = [
      text('before', 1, { at: rows(0, 0, 1) }),
      text('edited', 6, { changed: true, built, space: 10 }),
      text('waiting', 2, {
        notes:
          note === 'none'
            ? []
            : [{ row: 1, lines: 1, slices: note === 'unmapped' ? undefined : [note] }],
      }),
      text('following', 1, { at: rows(0, following, 1) }),
    ];
    if (tail) blocks.push(text('tail', 1, { at: rows(0, 116, 1) }));
    const page = paginateSettled(blocks, noteRules, { ...SHAPE, rest: { ...SHAPE.rest, height } });
    return { page, positions: where(page, blocks) };
  };

  test('the following paragraph stays clear of a held figure', () => {
    const blocks = [
      { id: 'figure', kind: 'box', height: 30, float: true, at: rows(0, 50, 1) } satisfies Block,
      text('edited', 5, { changed: true, built: 2 }),
      text('following', 1, { at: rows(0, 26, 1) }),
    ];
    const page = paginateSettled(blocks, RULES, SHAPE);
    expect(page.places[0].apart).toBe(true);
    expect(where(page, blocks)).toEqual(['figure@0/50', 'edited@0/0', 'following@1/0']);
  });

  test('the following paragraph leaves the room already reserved for its column’s footnote', () => {
    const blocks = [
      text('edited', 5, {
        changed: true,
        built: 2,
        notes: [{ row: 0, lines: 4, slices: [0, 0, 0, 0] }],
      }),
      text('following', 1, { at: rows(0, 26, 1) }),
    ];
    const page = paginateSettled(blocks, noteRules, SHAPE);
    expect(page.columns[0].feet).toEqual([{ block: 0, note: 0, from: 0, to: 4 }]);
    expect(where(page, blocks)).toEqual(['edited@0/0', 'following@1/0']);
  });

  test('the row being moved leaves room for the note it marks', () => {
    const blocks = [
      text('edited', 5, { changed: true, built: 2 }),
      text('following', 1, { at: rows(0, 26, 1), notes: [{ row: 0, lines: 1 }] }),
    ];
    const short = { ...SHAPE, rest: { ...SHAPE.rest, height: 80 } };
    const page = paginateSettled(blocks, noteRules, short);
    expect(where(page, blocks)).toEqual(['edited@0/0', 'following@0/50']);
    expect(page.columns[0].feet).toEqual([{ block: 1, note: 0, from: 0, to: 1 }]);
  });

  describe('a row with footnotes that can split', () => {
    const shape = { ...SHAPE, rest: { ...SHAPE.rest, height: 120 } };
    const long = { row: 0, lines: 7 };
    const short = { row: 0, lines: 1 };

    test.each([
      { name: 'moved by whole lines', built: 1, top: 19 },
      { name: 'rejoined at its built position', built: 3, top: 39 },
    ])('a row $name can split one note but cannot defer a second', ({ built, top }) => {
      const edited = text('edited', 3, { changed: true, built });
      const following = text('following', 1, { at: rows(0, top, 1), notes: [long] });
      const legal = [edited, following];
      const split = paginateSettled(legal, noteRules, shape);
      expect(where(split, legal)).toEqual(['edited@0/0', 'following@0/39']);
      expect(split.columns.map((column) => column.feet)).toEqual([
        [{ block: 1, note: 0, from: 0, to: 6 }],
        [{ block: 1, note: 0, from: 6, to: 7 }],
      ]);

      const crowded = [edited, { ...following, notes: [long, short] }];
      const deferred = paginateSettled(crowded, noteRules, shape);
      expect(where(deferred, crowded)).toEqual(['edited@0/0', 'following@1/0']);
      expect(deferred.columns.map((column) => column.feet)).toEqual([
        undefined,
        [
          { block: 1, note: 0, from: 0, to: 7 },
          { block: 1, note: 1, from: 0, to: 1 },
        ],
      ]);
    });

    test('a rejoined row can keep the note positions the build proved across columns', () => {
      const blocks = [
        text('edited', 3, { changed: true, built: 3 }),
        text('following', 1, {
          at: rows(0, 39, 1),
          notes: [
            { ...long, slices: [0, 0, 0, 0, 0, 0, 1] },
            { ...short, slices: [1] },
          ],
        }),
      ];
      const page = paginateSettled(blocks, noteRules, shape);
      expect(where(page, blocks)).toEqual(['edited@0/0', 'following@0/39']);
      expect(page.places[1].fixed).toBe(0);
      expect(page.columns.map((column) => column.feet)).toEqual([
        [{ block: 1, note: 0, from: 0, to: 6 }],
        [
          { block: 1, note: 0, from: 6, to: 7 },
          { block: 1, note: 1, from: 0, to: 1 },
        ],
      ]);
    });

    test('a rejoin across columns cannot leave a waiting row with an illegal note split', () => {
      const first = [
        text('edited', 3, { changed: true, built: 3 }),
        text('rejoined', 1, { at: rows(0, 30, 1) }),
      ];
      const waiting = text('waiting', 1, { notes: [long] });
      const next = text('next', 1, { at: rows(1, 0, 1) });
      const legal = [...first, waiting, next];
      const split = paginateSettled(legal, noteRules, shape);
      expect(where(split, legal)).toEqual([
        'edited@0/0',
        'rejoined@0/30',
        'waiting@0/40',
        'next@1/0',
      ]);
      expect(split.columns.map((column) => column.feet)).toEqual([
        [{ block: 2, note: 0, from: 0, to: 6 }],
        [{ block: 2, note: 0, from: 6, to: 7 }],
      ]);

      const crowded = [...first, { ...waiting, notes: [long, short] }, next];
      const deferred = paginateSettled(crowded, noteRules, shape);
      expect(where(deferred, crowded)).toEqual([
        'edited@0/0',
        'rejoined@0/30',
        'waiting@1/0',
        'next@1/10',
      ]);
      expect(deferred.columns.map((column) => column.feet)).toEqual([
        undefined,
        [
          { block: 2, note: 0, from: 0, to: 7 },
          { block: 2, note: 1, from: 0, to: 1 },
        ],
      ]);
    });
  });

  test('the blocks waiting above the moved row also reserve footnote room', () => {
    const blocks = [
      text('edited', 5, { changed: true, built: 2 }),
      text('waiting', 1, { notes: [{ row: 0, lines: 1 }] }),
      text('following', 1, { at: rows(0, 36, 1) }),
    ];
    const short = { ...SHAPE, rest: { ...SHAPE.rest, height: 90 } };
    const page = paginateSettled(blocks, noteRules, short);
    expect(where(page, blocks)).toEqual(['edited@0/0', 'waiting@0/50', 'following@0/60']);
    expect(page.columns[0].feet).toEqual([{ block: 1, note: 0, from: 0, to: 1 }]);
  });

  test.each([120, 136])('a zero-shift rejoin leaves room for waiting notes in %i px', (height) => {
    const { page, positions } = waitingNote(height, 7, 106, 1);
    expect(positions).toEqual([
      'before@0/0',
      'edited@0/20',
      'waiting@0/80',
      height === 120 ? 'following@1/0' : 'following@0/106',
    ]);
    expect(page.columns[0].feet).toEqual([{ block: 2, note: 0, from: 0, to: 1 }]);
    const textBottom = height === 120 ? page.tops[2] + 20 : page.tops[3] + 10;
    expect(textBottom - page.slices[0].top + 20).toBe(height);
  });

  test('an unchanged line count still leaves room for a note on the waiting rows', () => {
    const { page, positions } = waitingNote(120, 6, 106, 1);
    expect(positions).toEqual(['before@0/0', 'edited@0/20', 'waiting@0/80', 'following@1/0']);
    expect(page.columns[0].feet).toEqual([{ block: 2, note: 0, from: 0, to: 1 }]);
    expect(page.slices[0].bottom - page.slices[0].top).toBe(100);
  });

  test('an unchanged line count can keep the pin when the fitted rows and note fit exactly', () => {
    const blocks = [
      text('before', 1, { at: rows(0, 0, 1) }),
      text('edited', 6, { changed: true, built: 6, space: 10 }),
      text('waiting', 2, { space: 10, notes: [{ row: 1, lines: 1, slices: [0] }] }),
      text('following', 1, { at: rows(0, 102, 1) }),
    ];
    const shape = { ...SHAPE, rest: { ...SHAPE.rest, height: 132 } };
    const page = paginateSettled(blocks, noteRules, shape);
    expect(where(page, blocks)).toEqual([
      'before@0/0',
      'edited@0/20',
      'waiting@0/82',
      'following@0/102',
    ]);
    expect(page.places[3].fixed).toBe(0);
    expect(page.columns[0].feet).toEqual([{ block: 2, note: 0, from: 0, to: 1 }]);
  });

  test('a later pin still leaves room for the note reserved during a zero-shift rejoin', () => {
    const { page, positions } = waitingNote(136, 7, 106, 1, true);
    expect(positions).toEqual([
      'before@0/0',
      'edited@0/20',
      'waiting@0/80',
      'following@0/106',
      'tail@1/0',
    ]);
    expect(page.places[3].fixed).toBe(0);
    expect(page.columns[0].feet).toEqual([{ block: 2, note: 0, from: 0, to: 1 }]);
    expect(page.slices[0].bottom - page.slices[0].top).toBe(116);
  });

  test.each([
    { height: 136, built: 6, following: 106, note: 'none', tail: 'tail@0/116' },
    { height: 146, built: 6, following: 106, note: 0, tail: 'tail@0/116' },
    { height: 136, built: 6, following: 106, note: 'unmapped', tail: 'tail@1/0' },
    { height: 136, built: 5, following: 96, note: 1, tail: 'tail@1/0' },
    { height: 136, built: 8, following: 116, note: 1, tail: 'tail@1/0' },
  ] as const)('budgets a pinned continuation with $built built lines and note $note', (c) => {
    const { page, positions } = waitingNote(c.height, c.built, c.following, c.note, true);
    expect(positions.slice(3)).toEqual(['following@0/106', c.tail]);
    expect(page.columns[0].feet ?? []).toEqual(
      c.note === 'none' ? [] : [{ block: 2, note: 0, from: 0, to: 1 }],
    );
    for (const s of page.slices) {
      const noteRoom = page.columns[s.page].feet?.length ? 20 : 0;
      expect(s.bottom - s.top + noteRoom).toBeLessThanOrEqual(c.height);
    }
  });

  test('a fixed paragraph leaves room for note parts carried into its later slice', () => {
    const blocks = [
      text('before', 1, { at: rows(0, 0, 1) }),
      text('edited', 6, { changed: true, built: 7, space: 10 }),
      text('waiting', 2, { notes: [{ row: 1, lines: 4, slices: [0, 1, 1, 1] }] }),
      text('following', 2, {
        at: [
          { slice: 0, top: 106 },
          { slice: 1, top: 96 },
        ],
      }),
    ];
    const shape = { ...SHAPE, rest: { ...SHAPE.rest, height: 136 } };
    const page = paginateSettled(blocks, noteRules, shape);
    expect(where(page, blocks)).toEqual([
      'before@0/0',
      'edited@0/20',
      'waiting@0/80',
      'following@1/0',
    ]);
    expect(page.columns.map((c) => c.feet)).toEqual([
      [{ block: 2, note: 0, from: 0, to: 1 }],
      [{ block: 2, note: 0, from: 1, to: 4 }],
    ]);
    expect(page.slices[1].bottom - page.slices[1].top).toBe(20);
  });

  test('a zero-shift rejoin budgets all fixed rows and the notes the build proved for them', () => {
    const blocks = [
      text('before', 1, { at: rows(0, 0, 1) }),
      text('edited', 6, { changed: true, built: 7, space: 10 }),
      text('waiting', 2),
      text('following', 2, {
        at: rows(0, 106, 2),
        notes: [{ row: 1, lines: 3, slices: [0, 0, 0] }],
      }),
    ];
    const shape = { ...SHAPE, rest: { ...SHAPE.rest, height: 152 } };
    const page = paginateSettled(blocks, noteRules, shape);
    expect(where(page, blocks)).toEqual([
      'before@0/0',
      'edited@0/20',
      'waiting@0/80',
      'following@0/100',
    ]);
    expect(page.places[3].fixed).toBeUndefined();
    expect(page.columns[0].feet).toEqual([{ block: 3, note: 0, from: 0, to: 2 }]);
    expect(page.columns[1].feet).toEqual([{ block: 3, note: 0, from: 2, to: 3 }]);
  });

  test('a zero-shift rejoin budgets the notes on both rows kept with a heading', () => {
    const blocks = [
      text('before', 1, { at: rows(0, 0, 1) }),
      text('edited', 6, { changed: true, built: 7, space: 10 }),
      text('waiting', 2),
      heading('heading', { space: 0, at: rows(0, 106, 1) }),
      text('following', 2, { notes: [{ row: 1, lines: 1 }] }),
    ];
    const shape = { ...SHAPE, rest: { ...SHAPE.rest, height: 150 } };
    const page = paginateSettled(blocks, noteRules, shape);
    expect(where(page, blocks)).toEqual([
      'before@0/0',
      'edited@0/20',
      'waiting@0/80',
      'heading@0/100',
      'following@0/110',
    ]);
    expect(page.columns[0].feet).toEqual([{ block: 4, note: 0, from: 0, to: 1 }]);
  });

  const underNotice = (
    baselines?: readonly number[],
    { tail = 88, moved = false, repeated = false } = {},
  ) => {
    const note = { row: 1, lines: 2, slices: moved ? [1, 1] : [0, 0], baselines };
    const blocks = [
      text('notice', 1, { changed: true }),
      text('begin', 1, { at: rows(0, 10, 1) }),
      text('mark', 2, {
        space: 38,
        at: rows(0, 58, 2),
        notes: repeated ? [note, note] : [note],
        changed: moved,
      }),
      text('tail', 1, { space: 10, at: rows(0, tail, 1) }),
      text('next column', 1, { at: rows(1, 0, 1) }),
    ];
    // The pictured notice reserves everything below 100 on the first slice. Its unproved
    // source at the start makes the walk flow before it resumes on the PDF's rows.
    const shape = { first: [SHAPE.rest], rest: { ...SHAPE.rest, height: 150 }, cols: 2 };
    return { blocks, page: paginateSettled(blocks, noteRules, shape) };
  };

  test('a note printed below a pictured notice shares its reserved room', () => {
    const { blocks, page } = underNotice([118, 128], { tail: 90 });
    expect(where(page, blocks)).toEqual([
      'notice@0/0',
      'begin@0/10',
      'mark@0/58',
      'tail@0/90',
      'next column@1/0',
    ]);
    expect(page.places.slice(1).map((place) => place.fixed)).toEqual([0, 0, 0, 0]);
    expect(page.columns.map((column) => column.feet ?? [])).toEqual([
      [{ block: 2, note: 0, from: 0, to: 2 }],
      [],
    ]);
  });

  test.each([
    { baselines: [106, 116], tail: 88, boundary: 'printed note' },
    { baselines: [128, 138], tail: 100, boundary: 'pictured notice' },
  ])('exact rows stay above the $boundary', ({ baselines, tail }) => {
    const { page } = underNotice(baselines, { tail });
    expect(page.places[2].fixed).toBe(0);
    expect(page.places[3].fixed).toBeUndefined();
    expect(page.places[3].slice).toBe(1);
    expect(page.columns[0].feet).toEqual([{ block: 2, note: 0, from: 0, to: 2 }]);
  });

  test.each([
    { baselines: undefined, name: 'unknown' },
    { baselines: [89, 99], name: 'outside the pictured region' },
    { baselines: [119, 129], moved: true, name: 'moved' },
    { baselines: [119, 129], repeated: true, name: 'duplicated' },
  ])('a note with $name positions cannot release the pictured room', (fixture) => {
    const { page } = underNotice(fixture.baselines, fixture);
    expect(page.places[2].fixed).toBeUndefined();
    expect(page.places[3].slice).toBe(1);
  });

  test.each([100, 106])('both lines kept with a heading fit in a %i px column', (height) => {
    const blocks = [
      text('edited', 7, { changed: true, built: 4 }),
      heading('heading', { space: 0 }),
      text('following', 3, { at: rows(0, 56, 3) }),
    ];
    const page = paginateSettled(blocks, RULES, { ...SHAPE, rest: { ...SHAPE.rest, height } });
    const top = height === 100 ? 80 : 86;
    expect(where(page, blocks)).toEqual(['edited@0/0', 'heading@0/70', `following@0/${top}`]);
    expect(page.places[2].splits).toEqual([2]);
    expect(page.slices[0].bottom).toBe(page.slices[1].top);
  });

  test('mid-column headings before a proven paragraph align to the paragraph’s below gap, keeping extra room above', () => {
    const tall: Shape = { first: [], rest: { x: 72, y: 72, height: 300 } };
    const blocks: Block[] = [
      text('abstract', 3, { at: rows(0, 0, 3) }),
      { id: 'end-abstract', kind: 'box', height: 0, space: 0 },
      heading('sec1', { space: 12, lineHeight: 19 }),
      { id: 'label', kind: 'box', height: 0, space: 0 },
      text('p1', 2, { space: 8, at: rows(0, 90, 2) }),
      heading('sec2', { space: 12, lineHeight: 19 }),
      heading('sub2', { space: 10, lineHeight: 15 }),
      text('p2', 2, { space: 6, at: rows(0, 190, 2) }),
    ];
    const page = paginateSettled(blocks, RULES, tall);
    // sec1 sits 8 px above p1 (90 - 8 - 19 = 63), putting the extra gap above sec1 instead of below it.
    // sec2 + sub2 sit together 6 px above p2 (sub2 at 190 - 6 - 15 = 169, sec2 at 169 - 10 - 19 = 140).
    expect(where(page, blocks)).toEqual([
      'abstract@0/0',
      'end-abstract@0/30',
      'sec1@0/63',
      'label@0/82',
      'p1@0/90',
      'sec2@0/140',
      'sub2@0/169',
      'p2@0/190',
    ]);
    expect(page.places[4].fixed).toBe(0);
    expect(page.places[7].fixed).toBe(0);
  });

  test('stacked held floats resolve collisions cleanly when an upper float grows', () => {
    const tall: Shape = { first: [], rest: { x: 72, y: 72, height: 200 } };
    // Lower float listed before upper float in document order, plus a third cascading float.
    const blocks: Block[] = [
      text('a', 20, { at: rows(0, 0, 20) }),
      { id: 'middle', kind: 'box', height: 30, float: true, at: [{ slice: 1, top: 22 }] },
      { id: 'upper', kind: 'box', height: 30, float: true, at: [{ slice: 1, top: 0 }] },
      { id: 'lower', kind: 'box', height: 20, float: true, at: [{ slice: 1, top: 55 }] },
      text('b', 2, { changed: true }),
      text('c', 2, { at: rows(1, 120, 2) }),
    ];
    const page = paginateSettled(blocks, RULES, tall);
    // upper stays at 0..30, middle shifts from 22 -> 30..60, lower shifts from 55 -> 60..80,
    // and flowing text b starts clear below lower at 80.
    expect(where(page, blocks)).toEqual([
      'a@0/0',
      'middle@1/30',
      'upper@1/0',
      'lower@1/60',
      'b@1/80',
      'c@1/100',
    ]);
    expect(page.places[1]).toMatchObject({ slice: 1, apart: true, set: 30 });
    expect(page.places[2]).toMatchObject({ slice: 1, apart: true });
    expect(page.places[2].set).toBeUndefined();
    expect(page.places[3]).toMatchObject({ slice: 1, apart: true, set: 60 });
  });
});

describe('a box open for editing (Block.open)', () => {
  const table = (more: Partial<Block>): Block => ({
    id: 'table',
    kind: 'box',
    float: true,
    open: true,
    ...more,
  });

  test('a float LaTeX set apart stays where the build set it, not where it is written', () => {
    // Written after `after`'s first rows, set by the build at the head of the page after next.
    const blocks: Block[] = [
      text('before', 8, { at: rows(0, 0, 8) }),
      table({ height: 60, at: rows(2, 0, 1) }),
      text('after', 2, { at: rows(0, 80, 2) }),
    ];
    const page = paginateSettled(blocks, RULES, SHAPE);
    expect(where(page, blocks)).toEqual(['before@0/0', 'table@2/0', 'after@0/80']);
    expect(page.places[1]?.apart).toBe(true);
  });

  test('one set in reading order is laid out from the block before it, as one the build did not prove', () => {
    const blocks: Block[] = [
      text('before', 3, { at: rows(0, 0, 3) }),
      table({ height: 50, at: rows(0, 30, 1) }),
      text('after', 2, { at: rows(0, 50, 2) }),
    ];
    const unproven = blocks.map((b) => (b.id === 'table' ? { ...b, at: undefined } : b));
    const page = paginateSettled(blocks, RULES, SHAPE);
    const flowed = paginateSettled(unproven, RULES, SHAPE);
    expect([page.places, page.tops, page.slices]).toEqual([
      flowed.places,
      flowed.tops,
      flowed.slices,
    ]);
    expect(where(page, blocks)).toEqual(['before@0/0', 'table@0/30', 'after@0/80']);
    expect(page.places[1]?.apart).toBeUndefined();
    // Closed, it is where the build set it.
    const closed = paginateSettled(
      blocks.map((b) => (b.id === 'table' ? { ...b, open: undefined, height: 20 } : b)),
      RULES,
      SHAPE,
    );
    expect(closed.places[1]?.fixed).toBe(0);
  });
});

describe('a walk out of step to the end', () => {
  test('reads each block for a change a bounded number of times, not once per later block', () => {
    // One line typed in at the top, and 400 proved paragraphs set row after row with no room to
    // spare: the walk stays out of step to the end, and `rejoins` asks at every block.
    let row = 2;
    const blocks = [
      text('edit', 3, { built: 2, changed: true }),
      ...Array.from({ length: 400 }, (_, p) => {
        const at = [0, 1, 2].map((r) => ({
          slice: Math.floor((row + r) / 10),
          top: ((row + r) % 10) * 10,
        }));
        row += 3;
        return text(`p${p}`, 3, { at });
      }),
    ];
    let reads = 0;
    const counted = blocks.map(
      (b) =>
        new Proxy(b, {
          get: (block, key) => {
            if (key === 'changed') reads++;
            return block[key as keyof Block];
          },
        }),
    );
    paginateSettled(counted, RULES, SHAPE);
    expect(reads).toBeLessThan(10 * blocks.length);
  });
});
