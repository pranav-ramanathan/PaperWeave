import { describe, expect, test } from 'vitest';
import { looks } from './fixtures/index.ts';
import {
  type Block,
  type NoteRules,
  type Pagination,
  type Rules,
  type Shape,
  badness,
  noteHeight,
  paginate,
  pageCost,
  sliceOfLine,
} from './paginate.ts';
import { paginateSettled } from './settled.ts';
import { type HeadingStyle, INF_PENALTY } from './types.ts';

const N = Number(process.env.FUZZ ?? 1500);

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
  const int = (n: number) => Math.floor(next() * n);
  return { next, int, pick: <T>(xs: readonly T[]) => xs[int(xs.length)] };
}
type Rng = ReturnType<typeof rng>;

const RULES: Rules = { leading: 12, club: 150, widow: 150 };
const EPS = 1e-6;

let made = 0;
function randomBlock(r: Rng): Block {
  const id = `b${made++}`;
  const space = r.int(3) ? r.pick([0, 0, 3, 6, 12, 20.5]) : undefined;
  const stretch = r.int(2) ? r.next() * 6 : undefined;
  const penalty = r.int(6)
    ? undefined
    : r.pick([-INF_PENALTY, -300, -51, 51, 150, INF_PENALTY, -20_000, 20_000]);
  const kind = r.pick(['text', 'text', 'text', 'text', 'heading', 'box'] as const);
  if (kind === 'box') {
    const height = r.int(25) ? r.next() * 220 : 400 + r.next() * 500; // some taller than a page
    return { id, kind, height, space, stretch, penalty };
  }
  const lines = kind === 'heading' ? 1 + r.int(2) : 1 + r.int(r.int(4) ? 9 : 60);
  const lineHeight = r.int(5) ? undefined : r.pick([10, 13.6, 14.35]);
  return { id, kind, lines, lineHeight, space, stretch, penalty };
}

function randomCase(r: Rng) {
  const blocks = Array.from({ length: r.int(r.int(4) ? 60 : 250) }, () => randomBlock(r));
  const rules: Rules = {
    leading: 12,
    club: r.pick([0, 150, 150, 10_000]),
    widow: r.pick([0, 150, 150, 10_000]),
  };
  const rest = { x: 72, y: 60, height: r.pick([100, 300, 480, 480, 655.5]) };
  const shape: Shape = {
    first: r.int(2) ? [] : [{ x: 72, y: 220, height: rest.height * r.pick([0.4, 0.75]) }],
    rest,
  };
  return { blocks, rules, shape };
}

// --------------------------------------------------------------- the rules, stated for the test

/** The galley as the test sees it: each row of each block, `[top, bottom)`. */
function rows(blocks: readonly Block[], rules: Rules) {
  const out: { block: number; line: number; top: number; bottom: number }[] = [];
  let y = 0;
  for (const [i, b] of blocks.entries()) {
    y += b.space ?? 0;
    const h = b.kind === 'box' ? b.height! : (b.lineHeight ?? rules.leading);
    for (let l = 0; l < (b.kind === 'box' ? 1 : b.lines!); l++) {
      out.push({ block: i, line: l, top: y, bottom: y + h });
      y += h;
    }
  }
  return out;
}

/** Whether LaTeX forbids a page break just before line `line` of block `b`. */
function forbidden(blocks: readonly Block[], b: number, line: number, rules: Rules) {
  const afterHeading = blocks[b - 1]?.kind === 'heading';
  if (line === 0) return afterHeading || (blocks[b].penalty ?? 0) >= INF_PENALTY;
  if (blocks[b].kind !== 'text') return true;
  if (line === 1 && afterHeading) return true;
  const club = line === 1 ? rules.club : 0;
  const widow = line === blocks[b].lines! - 1 ? rules.widow : 0;
  return club + widow >= INF_PENALTY;
}

/** Every invariant of a pagination, thrown with `what` (the seed) when one fails. */
function holds(
  what: string,
  blocks: readonly Block[],
  rules: Rules,
  shape: Shape,
  pag: Pagination,
) {
  const fail = (why: string) => {
    throw new Error(`${what}: ${why}`);
  };
  const { slices } = pag;
  if (!blocks.length) {
    if (slices.length) fail('an empty document has pages');
    return;
  }
  for (const [i, s] of slices.entries()) {
    const want = shape.first[i] ?? shape.rest;
    if (s.page !== i || s.x !== want.x || s.y !== want.y) fail(`slice ${i} is not page ${i}`);
    if (!(s.bottom >= s.top)) fail(`slice ${i} runs backwards`);
    if (i && s.top < slices[i - 1].bottom - EPS) fail(`slice ${i} overlaps the one before`);
  }
  // Every line is in exactly one slice, and the slices follow the document's order.
  const all = rows(blocks, rules);
  const used = new Array(slices.length).fill(0);
  let last = 0;
  for (const row of all) {
    const ins = slices.flatMap((s, i) =>
      row.top >= s.top - EPS && row.bottom <= s.bottom + EPS ? [i] : [],
    );
    // A row of no height sits on a boundary and may touch two slices; it belongs to the one
    // its place says, which must be one of them.
    const at = sliceOfLine(pag, row.block, row.line);
    if (row.bottom - row.top > EPS ? ins.length !== 1 : !ins.includes(at))
      fail(`line ${row.line} of block ${row.block} is in slices [${ins}]`);
    if (ins.length === 1 && ins[0] !== at) fail(`block ${row.block}'s place disagrees`);
    if (at < last) fail(`line ${row.line} of block ${row.block} is out of order`);
    last = at;
    used[at]++;
  }
  // (A page past the text holds the notes held over to it, and no line: LaTeX's \clearpage.)
  if (used.some((u, i) => u === 0 && !pag.columns[i].feet?.length)) fail('a slice holds no line');
  // Where each page starts is a legal breakpoint; a page is over its height only when it could
  // not end sooner; a forced break starts a page.
  for (const [i, c] of pag.columns.entries()) {
    const height = (shape.first[i] ?? shape.rest).height;
    if (i && c.block < blocks.length && forbidden(blocks, c.block, c.line, rules))
      fail(`page ${i} starts where a break is forbidden`);
    if (slices[i].bottom - slices[i].top > height + EPS) {
      const next = pag.columns[i + 1] ?? { block: blocks.length, line: 0 };
      const inside = all.filter(
        (r) =>
          (r.block > c.block || (r.block === c.block && r.line > c.line)) &&
          (r.block < next.block || (r.block === next.block && r.line < next.line)),
      );
      if (inside.some((r) => !forbidden(blocks, r.block, r.line, rules)))
        fail(`page ${i} is overfull but could have ended sooner`);
    }
  }
  for (const [b, block] of blocks.entries()) {
    if ((block.penalty ?? 0) > -INF_PENALTY || blocks[b - 1]?.kind === 'heading') continue;
    const at = pag.places[b].slice;
    if (Math.abs(slices[at].top - pag.tops[b]) > EPS) fail(`forced break before ${b} ignored`);
  }
}

// --------------------------------------------------------------- tests

describe('badness and cost, as TeX has them', () => {
  test('badness is about 100 r³, 0 for a full page and 10000 with nothing to stretch', () => {
    expect(badness(0, 0)).toBe(0);
    expect(badness(5, 10)).toBe(13);
    expect(badness(10, 10)).toBe(100);
    expect(badness(30, 10)).toBe(2700);
    expect(badness(1, 0)).toBe(10_000);
    expect(badness(1000, 1)).toBe(10_000);
  });
  test('cost: badness plus penalty, deplorable past 10000, awful when overfull', () => {
    expect(pageCost(100, 100, 0, 150)).toBe(150);
    expect(pageCost(90, 100, 10, -300)).toBe(-200);
    expect(pageCost(50, 100, 0, 0)).toBe(100_000);
    expect(pageCost(101, 100, 50, -10_000)).toBe(0x3fffffff);
    expect(pageCost(50, 100, 0, -10_000)).toBe(-10_000);
  });
});

describe('pages', () => {
  const shape: Shape = { first: [], rest: { x: 72, y: 72, height: 120 } }; // ten lines a page
  const text = (id: string, lines: number, more: Partial<Block> = {}): Block => ({
    id,
    kind: 'text',
    lines,
    ...more,
  });
  const starts = (pag: Pagination) => pag.columns.map((c) => [c.block, c.line]);

  test('lines fill a page to its height, and the slices are windows on the galley', () => {
    const pag = paginate([text('a', 25)], RULES, shape);
    expect(starts(pag)).toEqual([
      [0, 0],
      [0, 10],
      [0, 20],
    ]);
    expect(pag.slices).toEqual([
      { top: 0, bottom: 120, page: 0, x: 72, y: 72 },
      { top: 120, bottom: 240, page: 1, x: 72, y: 72 },
      { top: 240, bottom: 300, page: 2, x: 72, y: 72 },
    ]);
    expect(pag.places).toEqual([{ slice: 0, splits: [10, 20] }]);
    expect(sliceOfLine(pag, 0, 9)).toBe(0);
    expect(sliceOfLine(pag, 0, 10)).toBe(1);
  });

  test('the glue above a block is dropped at the top of a page', () => {
    const pag = paginate([text('a', 10), text('b', 5, { space: 30 })], RULES, shape);
    expect(starts(pag)).toEqual([
      [0, 0],
      [1, 0],
    ]);
    expect(pag.slices[0].bottom).toBe(120);
    expect(pag.slices[1].top).toBe(150);
  });

  test('club and widow lines are avoided when the page can stretch, kept when it cannot', () => {
    // Nine lines, then a paragraph of five: one more line fits, a club line. With glue on the
    // page that can stretch over the short line, the page ends before the paragraph instead.
    const stretchy = [text('a', 5), text('a2', 4, { stretch: 12 }), text('b', 5)];
    expect(starts(paginate(stretchy, RULES, shape))).toEqual([
      [0, 0],
      [2, 0],
    ]);
    // With nothing to stretch, a page a line short is as bad as can be: the club line is cheaper.
    const stiff = [text('a', 9), text('b', 5)];
    expect(starts(paginate(stiff, RULES, shape))).toEqual([
      [0, 0],
      [1, 1],
    ]);
    // A club penalty of 10000 forbids it.
    expect(starts(paginate(stiff, { ...RULES, club: 10_000 }, shape))).toEqual([
      [0, 0],
      [1, 0],
    ]);
    // Six lines then a paragraph of five, widows forbidden: four would fit, so three go.
    const widow = [text('a', 6), text('b', 5)];
    expect(starts(paginate(widow, { ...RULES, widow: 10_000 }, shape))).toEqual([
      [0, 0],
      [1, 3],
    ]);
  });

  test('a heading keeps with the two lines after it', () => {
    const heading: Block = { id: 'h', kind: 'heading', lines: 1 };
    // The heading fits as line 9 and its paragraph's first line as line 10; still the heading
    // goes to the next page, since that paragraph may not be broken after one line.
    const pag = paginate([text('a', 8), heading, text('b', 4)], RULES, shape);
    expect(starts(pag)).toEqual([
      [0, 0],
      [1, 0],
    ]);
    // After a one-line paragraph that follows a heading, a page may end.
    const one = paginate([text('a', 8), heading, text('b', 1), text('c', 3)], RULES, shape);
    expect(starts(one)).toEqual([
      [0, 0],
      [3, 0],
    ]);
  });

  test('a box is never split; one taller than a page stands alone', () => {
    const box = (id: string, height: number): Block => ({ id, kind: 'box', height });
    const pag = paginate([text('a', 6), box('fig', 60), text('b', 2)], RULES, shape);
    expect(starts(pag)).toEqual([
      [0, 0],
      [1, 0],
    ]);
    const tall = paginate([text('a', 2), box('big', 500), text('b', 2)], RULES, shape);
    expect(starts(tall)).toEqual([
      [0, 0],
      [1, 0],
      [2, 0],
    ]);
    expect(tall.slices[1].bottom - tall.slices[1].top).toBe(500);
  });

  test('a penalty before a block is weighed; -10000 forces a page, 10000 forbids one', () => {
    const forced = paginate([text('a', 2), text('b', 2, { penalty: -10_000 })], RULES, shape);
    expect(starts(forced)).toEqual([
      [0, 0],
      [1, 0],
    ]);
    // A display may not start a page: its line before goes with it.
    const display: Block = { id: 'd', kind: 'box', height: 24, penalty: INF_PENALTY };
    const pag = paginate([text('a', 9), display, text('b', 3)], RULES, shape);
    expect(starts(pag)).toEqual([
      [0, 0],
      [0, 8],
    ]);
  });

  test('the first pages may have their own shape', () => {
    const first: Shape = { first: [{ x: 72, y: 300, height: 48 }], rest: shape.rest };
    const pag = paginate([text('a', 20)], RULES, first);
    expect(starts(pag)).toEqual([
      [0, 0],
      [0, 4],
      [0, 14],
    ]);
    expect(pag.slices[0].y).toBe(300);
    expect(pag.slices[1].y).toBe(72);
  });

  test('bad blocks are refused', () => {
    expect(() => paginate([{ id: 'x', kind: 'text', lines: 0 }], RULES, shape)).toThrow(RangeError);
    expect(() => paginate([{ id: 'x', kind: 'box' }], RULES, shape)).toThrow(RangeError);
  });

  test('an empty document has no pages', () => {
    expect(paginate([], RULES, shape).slices).toEqual([]);
  });
});

describe('a page across the whole text (\\onecolumn) in a paper of two columns', () => {
  // Two columns a sheet, ten lines each: slices 2p and 2p + 1 are sheet p's columns.
  const shape: Shape = { first: [], rest: { x: 72, y: 72, height: 120 }, cols: 2 };
  const text = (id: string, lines: number, more: Partial<Block> = {}): Block => ({
    id,
    kind: 'text',
    lines,
    ...more,
  });
  const starts = (pag: Pagination) => pag.columns.map((c) => [c.block, c.line]);

  test('it starts a sheet, in its first column; its other column is empty', () => {
    // The two-column text ends in the first column of sheet 0: the appendix is on sheet 1, not
    // in sheet 0's second column, and it runs across sheets 1 and 2 in their first columns.
    const pag = paginate([text('body', 5), text('app', 15, { whole: true })], RULES, shape);
    expect(starts(pag)).toEqual([
      [0, 0],
      [1, 0], // empty
      [1, 0],
      [1, 10], // empty
      [1, 10],
    ]);
    expect(pag.places[1]).toEqual({ slice: 2, splits: [10, 10] });
    expect([0, 9, 10, 14].map((l) => sliceOfLine(pag, 1, l))).toEqual([2, 2, 4, 4]);
    for (const k of [1, 3]) expect(pag.slices[k].bottom).toBe(pag.slices[k].top);
    expect(pag.slices[0].bottom).toBe(60);
    expect(pag.slices[2]).toMatchObject({ top: 60, bottom: 180 });
  });

  test('ending in the second column, it starts the next sheet; \\twocolumn starts a sheet too', () => {
    const blocks = [
      text('body', 15),
      text('app', 3, { whole: true }),
      { id: 'lbl', kind: 'box', height: 0, space: 0, whole: true } as Block,
      text('back', 12),
    ];
    const pag = paginate(blocks, RULES, shape);
    expect(starts(pag)).toEqual([
      [0, 0],
      [0, 10],
      [1, 0],
      [3, 0], // empty: the columns start on a sheet of their own
      [3, 0],
      [3, 10],
    ]);
  });

  test('\\onecolumn with nothing printed after it to the end starts no sheet', () => {
    // ICML's `\newpage \appendix \onecolumn` kept with no appendix: comments, `\end{document}`.
    const nothing = (id: string): Block => ({ id, kind: 'box', height: 0, space: 0, whole: true });
    const blocks = [text('x', 5), text('cmds', 1), nothing('%'), nothing('end')];
    expect(starts(paginate(blocks, RULES, shape))).toEqual([[0, 0]]);
    const at = [0, 1, 2, 3, 4].map((l) => ({ slice: 0, top: l * RULES.leading }));
    const settled = paginateSettled([{ ...blocks[0], at }, ...blocks.slice(1)], RULES, shape);
    expect(starts(settled)).toEqual([[0, 0]]);
    // With the appendix there, it starts its sheet, as before; the comments after it are on it.
    const app = [...blocks.slice(0, 3), text('app', 2, { whole: true }), blocks[3]];
    expect(starts(paginate(app, RULES, shape))).toEqual([
      [0, 0],
      [2, 0],
      [2, 0],
    ]);
  });

  test('a note held over past the end of a page across the whole text goes on the next sheet, not beside the text', () => {
    // app's note (25 lines) is split at the foot of sheet 1 and again at sheet 2's: LaTeX's
    // \clearpage at the end sets the rest on a sheet of its own (3), not in sheet 2's second column.
    const blocks = [
      text('body', 3),
      text('app', 2, { whole: true, notes: [{ row: 0, lines: 25 }] }),
    ];
    const pag = paginate(blocks, WITH_NOTES, shape);
    const feet = pag.columns.flatMap((c, k) => (c.feet ? [[k, c.feet.at(-1)!.to]] : []));
    expect(feet).toEqual([
      [2, 10],
      [4, 21],
      [6, 25],
    ]);
    expect(pag.columns[5]).toMatchObject({ block: 2, line: 0, held: [{ from: 21, to: 25 }] });
    expect(pag.slices[5].bottom).toBe(pag.slices[5].top);
    // The same where the build set body, and app was typed in since (the settled walk).
    const at = [0, 1, 2].map((l) => ({ slice: 0, top: l * RULES.leading }));
    const settled = paginateSettled(
      [
        { ...blocks[0], at },
        { ...blocks[1], changed: true },
      ],
      WITH_NOTES,
      shape,
    );
    expect(settled.columns.flatMap((c, k) => (c.feet ? [[k, c.feet.at(-1)!.to]] : []))).toEqual(
      feet,
    );
  });

  test('a heading added or deleted before \\onecolumn: laid out again as from scratch', () => {
    // The page \onecolumn starts (at T) comes after a heading, past the command's line, which
    // prints nothing: the heading keeps T's first line with its second (LaTeX's \@afterheading),
    // so the page's best break differs with it and without it.
    const H: Block = { id: 'H', kind: 'heading', lines: 1 };
    const one: Block = { id: 'one', kind: 'box', height: 0, space: 0 };
    const tall: Block = { id: 'B', kind: 'box', height: 100, penalty: 10_000, whole: true };
    const blocks = [
      text('A', 3),
      H,
      one,
      text('T', 2, { whole: true }),
      tall,
      text('C', 3, { whole: true }),
    ];
    const without = blocks.filter((b) => b !== H);
    // And a heading made a paragraph, right before the page \onecolumn starts.
    const direct = blocks.filter((b) => b !== one);
    const para = direct.map((b) => (b === H ? text('H', 1) : b));
    for (const [was, now] of [
      [blocks, without],
      [without, blocks],
      [direct, para],
      [para, direct],
    ]) {
      const inc = paginate(now, RULES, shape, paginate(was, RULES, shape));
      expect(starts(inc)).toEqual(starts(paginate(now, RULES, shape)));
    }
  });

  test('it is laid out again after an edit as it is from scratch', () => {
    for (let seed = 0; seed < N; seed++) {
      const r = rng(seed + 3_000_000);
      // Runs of blocks in two columns and across the whole text, in turn.
      let whole = false;
      const runs = (bs: Block[]) =>
        bs.map((b) => {
          if (!r.int(8)) whole = !whole;
          return whole ? { ...b, whole } : b;
        });
      let doc = runs(Array.from({ length: 5 + r.int(60) }, () => randomBlock(r)));
      let prev = paginate(doc, RULES, shape);
      for (let step = 0; step < 3; step++) {
        doc = edit(r, doc);
        if (r.int(3) === 0 && doc.length) {
          const i = r.int(doc.length);
          doc[i] = { ...doc[i], whole: !doc[i].whole };
        }
        const what = `seed ${seed + 3_000_000} step ${step}`;
        const inc = paginate(doc, RULES, shape, prev);
        const scratch = paginate(doc, RULES, shape);
        for (const k of ['slices', 'places', 'tops', 'columns'] as const)
          if (JSON.stringify(inc[k]) !== JSON.stringify(scratch[k]))
            throw new Error(`${what}: ${k} differ from a layout from scratch`);
        // A block across the whole text has its rows in first columns only, and a second column
        // starts nothing of it.
        doc.forEach((b, i) => {
          if (!b.whole) return;
          for (let l = 0; l < (b.kind === 'box' ? 1 : b.lines!); l++)
            if (sliceOfLine(inc, i, l) % 2)
              throw new Error(`${what}: block ${i} in a second column`);
        });
        prev = inc;
      }
    }
  });
});

describe('property: every line is in exactly one slice, in order', () => {
  test(`${N} seeded documents`, () => {
    let pages = 0;
    let overfull = 0;
    for (let seed = 0; seed < N; seed++) {
      const r = rng(seed);
      const { blocks, rules, shape } = randomCase(r);
      const pag = paginate(blocks, rules, shape);
      holds(`seed ${seed}`, blocks, rules, shape, pag);
      pages += pag.slices.length;
      overfull += pag.slices.filter(
        (s, i) => s.bottom - s.top > (shape.first[i] ?? shape.rest).height + EPS,
      ).length;
    }
    // The loop must make real documents of many pages, some of them overfull, or it shows little.
    if (N >= 1000) {
      expect(pages).toBeGreaterThan(N * 5);
      expect(overfull).toBeGreaterThan(N / 20);
    }
  });
});

// --------------------------------------------------------------- incremental

/** An edit to a document: a few blocks changed, added or taken away somewhere. */
function edit(r: Rng, blocks: Block[]): Block[] {
  const out = [...blocks];
  const at = r.int(out.length + 1);
  switch (r.int(7)) {
    case 0: // a line more or less in one paragraph: what typing does
    case 1: {
      const i = Math.min(at, out.length - 1);
      if (i < 0) return [randomBlock(r)];
      const b = out[i];
      out[i] =
        b.kind === 'box'
          ? { ...b, height: Math.max(0, b.height! + r.pick([-10, 7, 40])) }
          : { ...b, lines: Math.max(1, b.lines! + r.pick([-1, 1, 1, 2])) };
      return out;
    }
    case 2:
      out.splice(at, 0, randomBlock(r));
      return out;
    case 3:
      out.splice(at, 1 + r.int(3));
      return out;
    case 4:
      out.splice(at, r.int(3), ...Array.from({ length: 1 + r.int(4) }, () => randomBlock(r)));
      return out;
    case 5: // a paragraph made a heading, or the other way
      if (at < out.length && out[at].kind !== 'box')
        out[at] = { ...out[at], kind: out[at].kind === 'text' ? 'heading' : 'text' };
      return out;
    default:
      return out; // nothing changed
  }
}

const same = (a: Block, b: Block) => JSON.stringify(a) === JSON.stringify(b);

/** The run the paginator should make after an edit, from the rules of the design: restart at
 * the first page that looked at a changed block, stop at the first page end, past the change,
 * where an old page also started. */
function expected(old: Pagination, now: Pagination) {
  const [a, b] = [old.blocks, now.blocks];
  const [m, n] = [a.length, b.length];
  let p = 0;
  while (p < m && p < n && same(a[p], b[p])) p++;
  if (p === m && p === n) return { from: old.columns.length, fresh: 0 };
  let s = 0;
  while (s < m - p && s < n - p && same(a[m - 1 - s], b[n - 1 - s])) s++;
  let from = 0;
  while (from < old.columns.length && old.columns[from].seen < p) from++;
  const firstOnly = now.shape.first.length;
  for (let j = from; j < now.columns.length; j++) {
    const c = now.columns[j];
    if (c.block < n - s) continue;
    const k = old.columns.findIndex((o) => o.block === c.block - n + m && o.line === c.line);
    if (k < 0) continue;
    if (j !== k && (j < firstOnly || k < firstOnly)) continue;
    return { from, fresh: j - from };
  }
  return { from, fresh: now.columns.length - from };
}

describe('incremental: an edit is laid out again only from its block, until a page end agrees', () => {
  test(`${N} seeded edits give the same pages as starting over`, () => {
    let stopped = 0;
    let saved = 0;
    let total = 0;
    for (let seed = 0; seed < N; seed++) {
      const r = rng(seed + 1_000_000);
      const { blocks, rules, shape } = randomCase(r);
      const before = paginate(blocks, rules, shape);
      let doc = blocks;
      let prev = before;
      for (let step = 0; step < 3; step++) {
        doc = edit(r, doc);
        const what = `seed ${seed + 1_000_000} step ${step}`;
        const inc = paginate(doc, rules, shape, prev);
        const scratch = paginate(doc, rules, shape);
        for (const k of ['slices', 'places', 'tops', 'columns'] as const)
          if (JSON.stringify(inc[k]) !== JSON.stringify(scratch[k]))
            throw new Error(`${what}: ${k} differ from a layout from scratch`);
        holds(what, doc, rules, shape, inc);
        const want = expected(prev, scratch);
        if (inc.stats.from !== want.from || inc.stats.fresh !== want.fresh)
          throw new Error(
            `${what}: laid out ${inc.stats.fresh} pages from ${inc.stats.from}, ` +
              `expected ${want.fresh} from ${want.from}`,
          );
        if (inc.stats.from + inc.stats.fresh + inc.stats.reused !== scratch.columns.length)
          throw new Error(`${what}: pages kept, laid out and reused do not add up`);
        if (inc.stats.reused) stopped++;
        saved += scratch.columns.length - inc.stats.fresh;
        total += scratch.columns.length;
        prev = inc;
      }
    }
    // Most edits must be absorbed before the end, or the early stop is not being exercised.
    if (N >= 1000) {
      expect(stopped).toBeGreaterThan(N / 2);
      expect(saved / total).toBeGreaterThan(0.5);
    }
  });

  test('a line added on page 3 of 30 lays out page 3 only, when the page had room', () => {
    // Every page: paragraphs, then a figure that does not fit and goes to the next page, leaving
    // room at the foot of the page: the room takes a line more.
    const blocks: Block[] = [];
    for (let page = 0; page < 30; page++) {
      blocks.push({ id: `fig${page}`, kind: 'box', height: 150, space: 12 });
      for (let k = 0; k < 4; k++)
        blocks.push({ id: `p${page}.${k}`, kind: 'text', lines: 6, space: 0, stretch: 1 });
    }
    const shape: Shape = { first: [], rest: { x: 72, y: 72, height: 480 } };
    const before = paginate(blocks, RULES, shape);
    expect(before.slices).toHaveLength(30);
    expect(before.columns.map((c) => c.block)).toEqual(
      blocks.flatMap((b, i) => (i % 5 ? [] : [i])),
    );

    const at = blocks.findIndex((b) => b.id === 'p2.1');
    const typed = blocks.map((b, i) => (i === at ? { ...b, lines: 7 } : b));
    const after = paginate(typed, RULES, shape, before);
    expect(after.stats).toEqual({ from: 2, fresh: 1, reused: 27 });
    expect(after.slices.slice(0, 2)).toEqual(before.slices.slice(0, 2));
    expect(after.slices[2].bottom).toBe(before.slices[2].bottom + 12);
    expect(after.slices[3].top).toBe(before.slices[3].top + 12);
    expect(after.slices).toEqual(paginate(typed, RULES, shape).slices);

    // Nothing changed: nothing is laid out.
    expect(paginate(typed, RULES, shape, after).stats).toEqual({ from: 30, fresh: 0, reused: 0 });
    // Other rules: everything is.
    expect(paginate(typed, { ...RULES, club: 0 }, shape, after).stats.fresh).toBe(30);
  });
});

// --------------------------------------------------------------- footnotes (P15c)

/** Notes whose lines are 10 high, a note of `k` lines `10k` (7 above its first baseline, 3 below
 * its last), under 10 of `\skip\footins` that neither stretches nor shrinks. */
const NOTES: NoteRules = {
  skip: 10,
  stretch: 0,
  shrink: 0,
  sep: 7,
  leading: 10,
  depth: 3,
  split: 100,
};
const WITH_NOTES: Rules = { ...RULES, notes: NOTES };

/** Each note's parts, in order, as the feet of the columns have them: [slice, from, to]. */
function partsOf(pag: Pagination) {
  const out = new Map<string, [number, number, number][]>();
  for (const [k, c] of pag.columns.entries())
    for (const p of c.feet ?? []) {
      const key = `${p.block}.${p.note}`;
      if (!out.has(key)) out.set(key, []);
      out.get(key)!.push([k, p.from, p.to]);
    }
  return out;
}

/**
 * Every note is placed whole, in the order of the marks, at the foot of the slice its mark's row
 * is in; or the layout proves it cannot be: every slice from its mark's to the one before its own
 * holds a note split there, after which LaTeX holds the notes of that column back. A part of a
 * note goes on the next slice. A column with notes is over its height only when it could not end
 * sooner.
 */
function notesHold(
  what: string,
  blocks: readonly Block[],
  rules: Rules,
  shape: Shape,
  pag: Pagination,
) {
  const fail = (why: string) => {
    throw new Error(`${what}: ${why}`);
  };
  const nr = rules.notes!;
  const parts = partsOf(pag);
  const splitIn = (k: number) =>
    (pag.columns[k]?.feet ?? []).some((p) => p.to < blocks[p.block].notes![p.note].lines);
  const order = pag.columns.flatMap((c) => (c.feet ?? []).map((p) => `${p.block}.${p.note}`));
  let last = -1;
  const seen: string[] = [];
  for (const key of order) if (key !== seen.at(-1)) seen.push(key);
  for (const [b, block] of blocks.entries())
    for (const [i, note] of (block.notes ?? []).entries()) {
      const key = `${b}.${i}`;
      const mine = parts.get(key);
      if (!mine) fail(`note ${key} is nowhere`);
      if (seen.indexOf(key) !== ++last) fail(`note ${key} is out of order`);
      let line = 0;
      for (const [j, [k, from, to]] of mine!.entries()) {
        if (from !== line || to <= from) fail(`note ${key}: its lines are not each placed once`);
        if (j && k !== mine![j - 1][0] + 1) fail(`note ${key}: its rest is not on the next slice`);
        line = to;
      }
      if (line !== note.lines) fail(`note ${key}: ${note.lines - line} of its lines are lost`);
      const mark = sliceOfLine(pag, b, note.row);
      const first = mine![0][0];
      if (first < mark) fail(`note ${key} is before its mark`);
      for (let k = mark; k < first; k++)
        if (!splitIn(k)) fail(`note ${key} is not on its mark's slice ${mark}, but on ${first}`);
    }
  // A page is over its height, with its notes, only when it could not end sooner.
  const all = rows(blocks, rules);
  for (const [i, c] of pag.columns.entries()) {
    const feet = c.feet ?? [];
    if (!feet.length || c.block >= blocks.length) continue;
    const s = pag.slices[i];
    const room = feet.reduce((h, p) => h + noteHeight(nr, p.to - p.from), nr.skip);
    if (s.bottom - s.top + room <= (shape.first[i] ?? shape.rest).height + nr.shrink + EPS)
      continue;
    const next = pag.columns[i + 1] ?? { block: blocks.length, line: 0 };
    const inside = all.filter(
      (r) =>
        (r.block > c.block || (r.block === c.block && r.line > c.line)) &&
        (r.block < next.block || (r.block === next.block && r.line < next.line)),
    );
    if (inside.some((r) => !forbidden(blocks, r.block, r.line, rules)))
      fail(`page ${i} is overfull with its notes but could have ended sooner`);
  }
}

/** Notes on some of the blocks: short ones, and now and then one longer than a page. */
function withNotes(r: Rng, blocks: Block[]): Block[] {
  return blocks.map((b) => {
    if (r.int(4)) return b;
    const rows = b.kind === 'box' ? 1 : b.lines!;
    const marks = Array.from({ length: 1 + r.int(3) }, () => r.int(rows)).sort((x, y) => x - y);
    const notes = marks.map((row) => ({ row, lines: r.int(12) ? 1 + r.int(4) : 10 + r.int(60) }));
    return { ...b, notes };
  });
}

describe('footnotes at the foot of the page (P15c)', () => {
  const shape: Shape = { first: [], rest: { x: 72, y: 72, height: 120 } }; // 10 lines of 12
  const para = (id: string, lines: number, notes?: Block['notes']): Block => ({
    id,
    kind: 'text',
    lines,
    ...(notes && { notes }),
  });

  test('a note is at the foot of the page its mark is on, and takes its room there', () => {
    // 120 less the skip (10) and the note (10) holds 8 lines, not 10.
    const pag = paginate([para('p', 15, [{ row: 3, lines: 1 }])], WITH_NOTES, shape);
    expect(pag.columns.map((c) => [c.block, c.line])).toEqual([
      [0, 0],
      [0, 8],
    ]);
    expect(pag.columns[0].feet).toEqual([{ block: 0, note: 0, from: 0, to: 1 }]);
    expect(pag.columns[1].feet).toBeUndefined();
    // The same paragraph without its note fills the page.
    expect(paginate([para('p', 15)], WITH_NOTES, shape).columns[1].line).toBe(10);
  });

  test('a mark whose note no longer fits goes on with its line (the two-step)', () => {
    // Row 8 fits the page (108 of 120), but with the skip and its note (20 more) it does not:
    // the page ends before it, and the note is on the next page, with its mark.
    const pag = paginate([para('p', 15, [{ row: 8, lines: 1 }])], WITH_NOTES, shape);
    expect(pag.columns.map((c) => [c.block, c.line])).toEqual([
      [0, 0],
      [0, 8],
    ]);
    expect(pag.columns[0].feet).toBeUndefined();
    expect(pag.columns[1].feet).toEqual([{ block: 0, note: 0, from: 0, to: 1 }]);
  });

  test('a note too long for the room left is split, and the rest is first at the next foot', () => {
    // After row 3 (48), 62 is left below the skip: six of the note's eight lines fit (60), and
    // the page then ends after the mark's row. The other two head the next page's notes.
    const pag = paginate(
      [para('p', 15, [{ row: 3, lines: 8 }]), para('q', 4, [{ row: 0, lines: 1 }])],
      WITH_NOTES,
      shape,
    );
    expect(pag.columns.map((c) => [c.block, c.line])).toEqual([
      [0, 0],
      [0, 4],
      [0, 11],
    ]);
    expect(pag.columns[0].feet).toEqual([{ block: 0, note: 0, from: 0, to: 6 }]);
    expect(pag.columns[1].held).toEqual([{ block: 0, note: 0, from: 6, to: 8 }]);
    expect(pag.columns[1].feet).toEqual([{ block: 0, note: 0, from: 6, to: 8 }]);
    expect(pag.columns[2].feet).toEqual([{ block: 1, note: 0, from: 0, to: 1 }]);
  });

  test('a note after a split one on the same page waits, and its line goes on with it', () => {
    // Both marks on row 3: the first note is split there, so the second would wait for the next
    // page. LaTeX ends the page before row 3 instead, and both notes go on with it.
    const pag = paginate(
      [
        para('p', 15, [
          { row: 3, lines: 8 },
          { row: 3, lines: 1 },
        ]),
      ],
      WITH_NOTES,
      shape,
    );
    expect(pag.columns.map((c) => [c.block, c.line]).slice(0, 2)).toEqual([
      [0, 0],
      [0, 3],
    ]);
    expect(pag.columns[0].feet).toBeUndefined();
    expect(pag.columns[1].feet).toEqual([
      { block: 0, note: 0, from: 0, to: 8 },
      { block: 0, note: 1, from: 0, to: 1 },
    ]);
  });

  test("where a note cannot be on its mark's page, the layout says why: a note split there", () => {
    // The first note is longer than a page. The rest of it, held over, fills page 2 and is split
    // again; the second note's mark is the first row of page 2, with no break before it, so its
    // note waits for page 3.
    const shape125: Shape = { first: [], rest: { x: 72, y: 72, height: 125 } };
    const blocks = [para('p', 1, [{ row: 0, lines: 30 }]), para('q', 3, [{ row: 0, lines: 1 }])];
    const pag = paginate(blocks, WITH_NOTES, shape125);
    expect(sliceOfLine(pag, 1, 0)).toBe(1);
    expect(pag.columns[1].feet).toEqual([{ block: 0, note: 0, from: 10, to: 21 }]);
    const parts = partsOf(pag);
    expect(parts.get('1.0')![0][0]).toBe(2);
    // The notes still to set after the text get pages of their own.
    expect(parts.get('0.0')).toEqual([
      [0, 0, 10],
      [1, 10, 21],
      [2, 21, 30],
    ]);
    notesHold('cannot', blocks, WITH_NOTES, shape125, pag);
  });

  test('a note past the end of the text gets a page of its own', () => {
    const pag = paginate([para('p', 9, [{ row: 8, lines: 25 }])], WITH_NOTES, shape);
    expect(pag.slices.length).toBeGreaterThan(1);
    const last = pag.columns.at(-1)!;
    expect(last.block).toBe(1);
    expect(last.held?.length).toBe(1);
    expect(pag.slices.at(-1)!.bottom).toBe(pag.slices.at(-1)!.top);
  });

  test(`${N} seeded documents with notes: every note placed, on its mark's page or proven not`, () => {
    let split = 0;
    let moved = 0;
    for (let seed = 0; seed < N; seed++) {
      const r = rng(seed + 2_000_000);
      const c = randomCase(r);
      const blocks = withNotes(r, c.blocks);
      const rules: Rules = {
        ...c.rules,
        notes: { ...NOTES, stretch: r.pick([0, 4]), shrink: r.pick([0, 2]) },
      };
      const pag = paginate(blocks, rules, c.shape);
      holds(`seed ${seed + 2_000_000}`, blocks, rules, c.shape, pag);
      notesHold(`seed ${seed + 2_000_000}`, blocks, rules, c.shape, pag);
      for (const parts of partsOf(pag).values()) if (parts.length > 1) split++;
      for (const [b, block] of blocks.entries())
        for (const [i, note] of (block.notes ?? []).entries())
          if (partsOf(pag).get(`${b}.${i}`)![0][0] !== sliceOfLine(pag, b, note.row)) moved++;
    }
    // The loop must split notes, and hold some back, or it shows little.
    if (N >= 1000) {
      expect(split).toBeGreaterThan(N / 10);
      expect(moved).toBeGreaterThan(0);
    }
  });

  test(`${N} seeded edits with notes give the same pages as starting over`, () => {
    let reused = 0;
    for (let seed = 0; seed < N; seed++) {
      const r = rng(seed + 3_000_000);
      const c = randomCase(r);
      const rules: Rules = { ...c.rules, notes: NOTES };
      let doc = withNotes(r, c.blocks);
      let prev = paginate(doc, rules, c.shape);
      for (let step = 0; step < 3; step++) {
        // (An edit that takes lines away takes the marks on them too.)
        doc = edit(r, doc).map((b) =>
          b.notes
            ? { ...b, notes: b.notes.filter((n) => n.row < (b.kind === 'box' ? 1 : b.lines!)) }
            : b,
        );
        // Now and then an edit to a note: a line more in it, or a note taken away.
        const i = r.int(doc.length + 1);
        if (doc[i]?.notes && r.int(2))
          doc[i] = {
            ...doc[i],
            notes: r.int(2)
              ? doc[i].notes!.slice(1)
              : doc[i].notes!.map((n) => ({ ...n, lines: n.lines + 1 })),
          };
        const what = `seed ${seed + 3_000_000} step ${step}`;
        const inc = paginate(doc, rules, c.shape, prev);
        const scratch = paginate(doc, rules, c.shape);
        for (const k of ['slices', 'places', 'tops', 'columns'] as const)
          if (JSON.stringify(inc[k]) !== JSON.stringify(scratch[k]))
            throw new Error(`${what}: ${k} differ from a layout from scratch`);
        notesHold(what, doc, rules, c.shape, inc);
        if (inc.stats.reused) reused++;
        prev = inc;
      }
    }
    if (N >= 1000) expect(reused).toBeGreaterThan(N / 2);
  });
});

// --------------------------------------------------------------- article-basic against its PDF

describe('article-basic: the pages break where the PDF does', () => {
  // The paper (fixtures/article-basic, article 11pt, two pages), built by the probe. Every body
  // line's page and baseline as pdf.js read them from probe/build/article-basic/main.pdf, block
  // by block in the order of the source. The first block is the title and abstract, a box of
  // known height (the build's rectangle); the display and the table are boxes too.
  const PDF: { kind: Block['kind']; baselines: [page: number, y: number][] }[] = [
    { kind: 'box', baselines: [[1, 184.48], [1, 214.79], [1, 255.06], [1, 273.25], [1, 285.2], [1, 297.16]] }, // prettier-ignore
    { kind: 'heading', baselines: [[1, 331.53]] }, // 1 Introduction
    {
      kind: 'text',
      baselines: [
        [1, 355.88],
        [1, 369.43],
        [1, 382.98],
      ],
    },
    { kind: 'text', baselines: [[1, 396.53]] }, // Our contributions are:
    { kind: 'text', baselines: [[1, 419.04]] }, // the three items
    { kind: 'text', baselines: [[1, 441.56]] },
    { kind: 'text', baselines: [[1, 464.08]] },
    { kind: 'heading', baselines: [[1, 498.45]] }, // 2 Method
    {
      kind: 'text',
      baselines: [
        [1, 522.8],
        [1, 536.35],
      ],
    },
    { kind: 'box', baselines: [[1, 560.86]] }, // equation (1)
    { kind: 'text', baselines: [[1, 585.36]] },
    { kind: 'heading', baselines: [[1, 614.58]] }, // 2.1 Setup
    {
      kind: 'text',
      baselines: [
        [1, 635.17],
        [1, 648.72],
      ],
    },
    { kind: 'heading', baselines: [[2, 140.74]] }, // 3 Results
    { kind: 'text', baselines: [[2, 165.09]] },
    {
      kind: 'box',
      baselines: [
        [2, 188.65],
        [2, 202.6],
        [2, 216.15],
        [2, 238.75],
      ],
    }, // Table 1
    {
      kind: 'text',
      baselines: [
        [2, 264.26],
        [2, 277.8],
      ],
    },
    { kind: 'heading', baselines: [[2, 312.18]] }, // References
    {
      kind: 'text',
      baselines: [
        [2, 336.53],
        [2, 350.08],
        [2, 363.63],
      ],
    },
    {
      kind: 'text',
      baselines: [
        [2, 386.14],
        [2, 399.69],
        [2, 413.24],
      ],
    },
  ];

  const { look, report } = looks['article-basic'];
  const tex = (what: string) => report.find((c) => c.what.startsWith(what))!.tex!;
  const L = look.leading.value!; // 13.55
  const section = look.headings.section!;
  const subsection = look.headings.subsection!;
  // In the galley each line is a row `L` tall with its baseline at its foot, so the page's
  // column starts `L` above TeX's first baseline and holds `\textheight - \topskip` below it.
  const shape: Shape = {
    first: [],
    rest: {
      x: look.columns[0].left,
      y: tex('top of page to first baseline') - L,
      height: tex('first to last baseline') + L,
    },
  };
  const rules: Rules = { leading: L, club: 150, widow: 150 }; // the prelude's (params.txt)

  // The glue between blocks is article's, at 11pt (size11.clo): headings from the look, a
  // paragraph's \parskip (0pt plus 1pt), a list's \topsep and \itemsep + \parsep (9pt, 4.5pt +
  // 4.5pt), display skips (11pt plus 3pt) and \intextsep around an [h] float, as the PDF shows
  // them. Stretch is article's too; LaTeX puts -300 before a section, -51 at a list's items and
  // 10000 before a display.
  const ex = 4.71; // \fontdimen5 of cmr10 at 10.95pt
  const PT = 72 / 72.27;
  const heading = (h: HeadingStyle, stretch: number): Partial<Block> => ({
    space: h.above! - L,
    stretch,
    penalty: -300,
  });
  const after = (h: HeadingStyle): Partial<Block> => ({ space: h.below! - L, stretch: 0.2 * ex });
  const list = { space: 9 * PT, stretch: 3, penalty: -51 };
  const item = { space: 9 * PT, stretch: 4, penalty: -51 };
  const glue: Partial<Block>[] = [
    {},
    heading(section, ex),
    after(section),
    { space: 0, stretch: 1 },
    list,
    item,
    item,
    heading(section, ex),
    after(section),
    { space: 11 * PT, stretch: 3, penalty: INF_PENALTY },
    { space: 11 * PT, stretch: 3 },
    heading(subsection, ex),
    after(subsection),
    heading(section, ex),
    after(section),
    { space: 12 * PT, stretch: 2 },
    { space: 12 * PT, stretch: 2 },
    heading(section, ex),
    after(section),
    item,
  ];
  // Boxes are as tall as the build found them: from the top of the row of their first line to
  // their last baseline. The title block starts at the top of the page's column.
  const blocks: Block[] = PDF.map((b, i) => {
    const ys = b.baselines.map(([, y]) => y);
    const base = { id: `block${i}`, kind: b.kind, ...glue[i] };
    if (b.kind !== 'box') return { ...base, lines: ys.length };
    const top = i === 0 ? shape.rest.y : ys[0] - L;
    return { ...base, height: ys.at(-1)! - top };
  });
  // The gaps around boxes are as the PDF has them (the build's rectangle again).
  blocks[0].space = 0;
  blocks[9].space = PDF[9].baselines[0][1] - PDF[8].baselines[1][1] - L;
  blocks[15].space = PDF[15].baselines[0][1] - L - PDF[14].baselines[0][1];
  blocks[16].space = PDF[16].baselines[0][1] - PDF[15].baselines[3][1] - L;

  const pag = paginate(blocks, rules, shape);

  test('two pages, the second starting with the Results heading', () => {
    expect(pag.slices).toHaveLength(2);
    expect(pag.columns.map((c) => [c.block, c.line])).toEqual([
      [0, 0],
      [13, 0],
    ]);
  });

  test('every line is on its PDF page, within 0.5 pt of its baseline', () => {
    let worst = 0;
    for (const [i, b] of PDF.entries()) {
      const rowsOfBlock = b.kind === 'box' ? [b.baselines.at(-1)!] : b.baselines;
      for (const [line, [page, y]] of rowsOfBlock.entries()) {
        const s = pag.slices[sliceOfLine(pag, i, line)];
        expect(s.page + 1, `block ${i} line ${line}`).toBe(page);
        const rowTop = pag.tops[i] + line * L;
        const foot = blocks[i].kind === 'box' ? blocks[i].height! : L;
        const baseline = s.y + (rowTop - s.top) + foot;
        worst = Math.max(worst, Math.abs(baseline - y));
      }
    }
    expect(worst).toBeLessThan(0.5);
  });
});

// --------------------------------------------------------------- twelve footnotes against the PDF

describe('article-footnotes: twelve notes, on the pages the PDF has them', () => {
  // The paper (fixtures/article-footnotes, article 10pt, three pages), built with pdfLaTeX in
  // the TeX image. Every body line's page and baseline, and every note line's, as pdf.js read
  // them from its PDF, block by block; a note is listed with the row of its block its mark is on.
  // Note 6 is split, six lines on page 1 and two at the head of page 2's notes; the line after
  // its mark goes to page 2. The line holding mark 11 is the last of page 2.
  type Rows = [page: number, y: number][];
  const PDF: { kind: Block['kind']; baselines: Rows; notes?: { row: number; lines: Rows }[] }[] = [
    { kind: 'heading', baselines: [[1, 134.76]] },
    {
      kind: 'text',
      baselines: [
        [1, 156.59],
        [1, 168.54],
        [1, 180.5],
        [1, 192.45],
        [1, 204.41],
        [1, 216.36],
        [1, 228.32],
      ],
      notes: [
        {
          row: 1,
          lines: [
            [1, 551.71],
            [1, 561.17],
          ],
        },
      ],
    },
    {
      kind: 'text',
      baselines: [
        [1, 240.27],
        [1, 252.23],
        [1, 264.18],
        [1, 276.14],
        [1, 288.09],
        [1, 300.05],
      ],
      notes: [
        { row: 2, lines: [[1, 570.68]] },
        {
          row: 5,
          lines: [
            [1, 580.18],
            [1, 589.65],
          ],
        },
      ],
    },
    {
      kind: 'text',
      baselines: [
        [1, 312],
        [1, 323.96],
        [1, 335.91],
        [1, 347.87],
        [1, 359.82],
        [1, 371.78],
      ],
    },
    { kind: 'heading', baselines: [[1, 404.73]] },
    {
      kind: 'text',
      baselines: [
        [1, 426.55],
        [1, 438.5],
        [1, 450.46],
        [1, 462.41],
        [1, 474.37],
        [1, 486.32],
      ],
      notes: [{ row: 1, lines: [[1, 599.15]] }],
    },
    {
      kind: 'text',
      baselines: [
        [1, 498.28],
        [1, 510.23],
        [1, 522.19],
        [1, 534.14],
        [2, 134.76],
        [2, 146.72],
        [2, 158.68],
      ],
      notes: [
        { row: 1, lines: [[1, 608.66]] },
        {
          row: 3,
          lines: [
            [1, 618.16],
            [1, 627.63],
            [1, 637.09],
            [1, 646.55],
            [1, 656.02],
            [1, 665.48],
            [2, 584.62],
            [2, 594.08],
          ],
        },
      ],
    },
    {
      kind: 'text',
      baselines: [
        [2, 170.63],
        [2, 182.59],
        [2, 194.54],
        [2, 206.5],
        [2, 218.45],
      ],
    },
    { kind: 'heading', baselines: [[2, 251.4]] },
    {
      kind: 'text',
      baselines: [
        [2, 273.22],
        [2, 285.17],
        [2, 297.13],
        [2, 309.08],
        [2, 321.04],
        [2, 332.99],
      ],
      notes: [{ row: 3, lines: [[2, 603.59]] }],
    },
    {
      kind: 'text',
      baselines: [
        [2, 344.95],
        [2, 356.9],
        [2, 368.86],
        [2, 380.81],
        [2, 392.77],
        [2, 404.73],
      ],
      notes: [
        {
          row: 2,
          lines: [
            [2, 613.09],
            [2, 622.55],
          ],
        },
        {
          row: 5,
          lines: [
            [2, 632.06],
            [2, 641.52],
          ],
        },
      ],
    },
    {
      kind: 'text',
      baselines: [
        [2, 416.68],
        [2, 428.64],
        [2, 440.59],
        [2, 452.55],
        [2, 464.5],
        [2, 476.46],
      ],
      notes: [
        {
          row: 4,
          lines: [
            [2, 651.03],
            [2, 660.49],
          ],
        },
      ],
    },
    { kind: 'heading', baselines: [[2, 509.4]] },
    {
      kind: 'text',
      baselines: [
        [2, 531.22],
        [2, 543.18],
        [2, 555.13],
        [2, 567.09],
        [3, 134.76],
        [3, 146.72],
        [3, 158.68],
      ],
      notes: [{ row: 3, lines: [[2, 670]] }],
    },
    {
      kind: 'text',
      baselines: [
        [3, 170.63],
        [3, 182.59],
        [3, 194.54],
        [3, 206.5],
        [3, 218.45],
      ],
      notes: [
        {
          row: 3,
          lines: [
            [3, 663.24],
            [3, 672.7],
          ],
        },
      ],
    },
  ];

  const PT = 72 / 72.27;
  // article at 10pt (size10.clo), as TeX reports them: \baselineskip 12pt, \textheight 550pt,
  // \topskip 10pt; \skip\footins 9pt plus 4pt minus 2pt, \footnotesep 6.65pt, \footnotesize
  // 8/9.5pt with its strut 2.85pt deep; \interfootnotelinepenalty 100.
  const L = 12 * PT;
  const top = PDF[0].baselines[0][1] - L; // the column starts a row above the first baseline
  const shape: Shape = { first: [], rest: { x: 133.77, y: top, height: (550 - 10) * PT + L } };
  const notes: NoteRules = {
    skip: 9 * PT,
    stretch: 4 * PT,
    shrink: 2 * PT,
    sep: 6.65 * PT,
    leading: 9.5 * PT,
    depth: 2.85 * PT,
    split: 100,
  };
  const rules: Rules = { leading: L, club: 150, widow: 150, notes };

  // The glue: a paragraph's \parskip (0pt plus 1pt), and a section's, from baseline to baseline
  // as the PDF has it (3.5ex plus 1ex above, 2.3ex plus .2ex below; ex is 4.31pt), with LaTeX's
  // -300 before it.
  const ex = 4.31 * PT;
  const above = PDF[4].baselines[0][1] - PDF[3].baselines.at(-1)![1] - L;
  const below = PDF[5].baselines[0][1] - PDF[4].baselines[0][1] - L;
  const blocks: Block[] = PDF.map((b, i) => ({
    id: `block${i}`,
    kind: b.kind,
    lines: b.baselines.length,
    ...(b.kind === 'heading'
      ? { space: above, stretch: ex, penalty: -300 }
      : PDF[i - 1]?.kind === 'heading'
        ? { space: below, stretch: 0.2 * ex }
        : { space: 0, stretch: PT }),
    ...(b.notes && { notes: b.notes.map((n) => ({ row: n.row, lines: n.lines.length })) }),
  }));

  const pag = paginate(blocks, rules, shape);

  test("three pages, each starting where the PDF's does", () => {
    expect(pag.slices).toHaveLength(3);
    const starts: [number, number][] = [];
    let page = 0;
    for (const [i, b] of PDF.entries())
      for (const [line, [p]] of b.baselines.entries())
        if (p !== page) {
          starts.push([i, line]);
          page = p;
        }
    expect(pag.columns.map((c) => [c.block, c.line])).toEqual(starts);
  });

  test('every body line is on its PDF page', () => {
    for (const [i, b] of PDF.entries())
      for (const [line, [page]] of b.baselines.entries())
        expect(pag.slices[sliceOfLine(pag, i, line)].page + 1, `block ${i} line ${line}`).toBe(
          page,
        );
  });

  test('every line of every note is at the foot of its PDF page, in order', () => {
    const want: string[] = [];
    for (const [i, b] of PDF.entries())
      for (const [k, n] of (b.notes ?? []).entries())
        for (const [line, [page]] of n.lines.entries()) want.push(`${page}: ${i}.${k}.${line}`);
    expect(want).toHaveLength(25); // twelve notes of 25 lines
    const got = pag.columns.flatMap((c, s) =>
      (c.feet ?? []).flatMap((p) =>
        Array.from(
          { length: p.to - p.from },
          (_, j) => `${s + 1}: ${p.block}.${p.note}.${p.from + j}`,
        ),
      ),
    );
    expect(got).toEqual(want);
  });

  // Settled on its build (settled.ts, P15c's view): every row where the PDF has it. The notes are
  // where the build set them where it says (`Note.slices`), and come as TeX's insertions where it
  // does not; where a paragraph changed, the pages after it are the page builder's, and its notes
  // take their room there.
  const anchored = (proven: boolean): Block[] =>
    blocks.map((b, i) => ({
      ...b,
      at: PDF[i].baselines.map(([page, y]) => ({ slice: page - 1, top: y - top - L })),
      ...(b.notes && {
        notes: b.notes.map((n, k) => ({
          ...n,
          ...(proven && { slices: PDF[i].notes![k].lines.map(([page]) => page - 1) }),
        })),
      }),
    }));
  const notesByPage = (p: Pagination) =>
    p.columns.flatMap((c, s) =>
      (c.feet ?? []).flatMap((part) =>
        Array.from(
          { length: part.to - part.from },
          (_, j) => `${s + 1}: ${part.block}.${part.note}.${part.from + j}`,
        ),
      ),
    );
  const pdfNotes = PDF.flatMap((b, i) =>
    (b.notes ?? []).flatMap((n, k) => n.lines.map(([page], line) => `${page}: ${i}.${k}.${line}`)),
  );

  test('settled: every note line on the page the build set it on, in order', () => {
    const settled = paginateSettled(anchored(true), rules, shape);
    expect(settled.slices).toHaveLength(3);
    expect(notesByPage(settled)).toEqual(pdfNotes);
    // The part of note 6 held over heads page 2's notes.
    expect(settled.columns[1].feet![0]).toEqual({ block: 6, note: 1, from: 6, to: 8 });
  });

  test('settled: a paragraph the build did not prove, between two it did, leaves its notes their room', () => {
    // Block 6 (note 6's paragraph) is not on the build's lines (its line ends could not be read):
    // it waits between the proven blocks around it and is cut where the page builder may cut.
    const flowing = (slices?: number[]) => {
      const blocks = anchored(true);
      // The rows of block 7 on page 2 a pixel higher than rows set from the page's head reach
      // (TeX's \topskip), as the view has them: block 6's rows there reach it by a pixel.
      blocks[7] = { ...blocks[7]!, at: blocks[7]!.at!.map((a) => a && { ...a, top: a.top - 1 }) };
      const rest = { ...blocks[6]! };
      delete rest.at;
      blocks[6] = slices
        ? { ...rest, notes: rest.notes!.map((n, k) => (k === 1 ? { ...n, slices } : n)) }
        : rest;
      return paginateSettled(blocks, rules, shape);
    };
    const p = flowing();
    // Page 1 ends where the PDF's does, above its notes, and every note is where the PDF has it.
    expect([p.columns[1].block, p.columns[1].line]).toEqual([6, 4]);
    expect(notesByPage(p)).toEqual(pdfNotes);
    for (const [k, c] of p.columns.entries()) {
      const room = (c.feet ?? []).reduce(
        (h, part) => h + noteHeight(notes, part.to - part.from),
        notes.skip,
      );
      expect(p.slices[k].bottom - p.slices[k].top + room, `page ${k + 1}`).toBeLessThanOrEqual(
        shape.rest.height + notes.shrink + EPS,
      );
    }
    // A note is split where the build split it (here after 5 lines), not where TeX's rule would
    // split it for the rows as they are set here (after 6).
    const q = flowing([0, 0, 0, 0, 0, 1, 1, 1]);
    expect(q.columns[0].feet!.find((part) => part.block === 6 && part.note === 1)).toEqual({
      block: 6,
      note: 1,
      from: 0,
      to: 5,
    });
    expect(q.columns[1].feet![0]).toEqual({ block: 6, note: 1, from: 5, to: 8 });
  });

  test("settled without the build's word on the notes: TeX's insertions on the build's rows", () => {
    expect(notesByPage(paginateSettled(anchored(false), rules, shape))).toEqual(pdfNotes);
  });

  test('a note that grows by a line on a full page: the note split at its foot gives way, and no page is over', () => {
    const grown = anchored(true);
    // Note 1 (block 1, mark on row 1) is typed in until it has a line more: its paragraph changed.
    // Note 6 is split at page 1's foot where the build split it, after 6 lines: now 5 fit there.
    grown[1] = { ...grown[1], changed: true, notes: [{ row: 1, lines: 3 }] };
    const p = paginateSettled(grown, rules, shape);
    for (const [k, c] of p.columns.entries()) {
      const room = (c.feet ?? []).reduce(
        (h, part) => h + noteHeight(notes, part.to - part.from),
        notes.skip,
      );
      expect(p.slices[k].bottom - p.slices[k].top + room, `page ${k + 1}`).toBeLessThanOrEqual(
        shape.rest.height + notes.shrink + EPS,
      );
    }
    expect(notesByPage(p)).toHaveLength(pdfNotes.length + 1);
  });

  test('a note that grows takes its room: the page ends sooner, and no page is over', () => {
    const grown = anchored(true);
    // Note 1 (block 1, mark on row 1) is typed in until it has 12 lines: its paragraph changed.
    grown[1] = { ...grown[1], changed: true, notes: [{ row: 1, lines: 12 }] };
    const p = paginateSettled(grown, rules, shape);
    const before = paginateSettled(anchored(true), rules, shape);
    // Page 1 holds fewer of the text's rows: the next page starts sooner.
    const start = (q: Pagination) => [q.columns[1].block, q.columns[1].line];
    expect(start(p)).not.toEqual(start(before));
    const rows = (q: Pagination, k: number) => q.slices[k].bottom - q.slices[k].top;
    expect(rows(p, 0)).toBeLessThan(rows(before, 0));
    // On every page the rows and the notes under them fit the column (the notes' glue may shrink).
    for (const [k, c] of p.columns.entries()) {
      const feet = c.feet ?? [];
      if (!feet.length) continue;
      const room = feet.reduce((h, part) => h + noteHeight(notes, part.to - part.from), notes.skip);
      expect(rows(p, k) + room, `page ${k + 1}`).toBeLessThanOrEqual(
        shape.rest.height + notes.shrink + EPS,
      );
    }
    // Every line of every note is somewhere, once, in order.
    const lines = (q: Pagination) => notesByPage(q).map((l) => l.replace(/^\d+: /, ''));
    expect(lines(p)).toHaveLength(pdfNotes.length + 10);
  });
});
