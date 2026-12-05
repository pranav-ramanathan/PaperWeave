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
import { anchorsOf, paginateSettled } from './settled.ts';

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

describe('paginateSettled', () => {
  test('without a block a build set, it is the paginator', () => {
    const blocks = [text('a', 6), heading('h'), text('b', 9), text('c', 4)];
    const plain = paginate(blocks, RULES, SHAPE);
    expect(paginateSettled(blocks, RULES, SHAPE)).toEqual(plain);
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

  test('text before a picture is never under it either (G1-F16)', () => {
    // A picture TeX floated above the end of the paragraph that comes before it in the source
    // (the build set the picture at 20, the paragraph's last rows at 50 to 70): the picture is
    // not put over those rows, where the build put it, but after them.
    const box: Block = { id: 'x', kind: 'box', height: 15, space: 0, at: [{ slice: 0, top: 20 }] };
    const floated = [
      text('a', 2, { at: rows(0, 0, 2) }),
      text('p', 3, { at: rows(0, 50, 3) }),
      box,
    ];
    const pag = paginateSettled(floated, RULES, SHAPE);
    expect(where(pag, floated)).toEqual(['a@0/0', 'p@0/50', 'x@0/80']);
    expect(pag.places[2].fixed).toBeUndefined();
    // A paragraph the build did not prove, longer than the room the build left above the picture
    // (as the PI reviewer's results were, a line longer on the page): the picture goes below it.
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
      'b@0/75',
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
});
