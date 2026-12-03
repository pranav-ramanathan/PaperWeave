import { describe, expect, test } from 'vitest';
import { looks } from './fixtures/index.ts';
import {
  type Block,
  type Pagination,
  type Rules,
  type Shape,
  badness,
  paginate,
  pageCost,
  sliceOfLine,
} from './paginate.ts';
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
  if (used.some((u) => u === 0)) fail('a slice holds no line');
  // Where each page starts is a legal breakpoint; a page is over its height only when it could
  // not end sooner; a forced break starts a page.
  for (const [i, c] of pag.columns.entries()) {
    const height = (shape.first[i] ?? shape.rest).height;
    if (i && forbidden(blocks, c.block, c.line, rules))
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
