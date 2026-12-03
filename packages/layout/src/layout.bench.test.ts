// How long laying out a paper takes (DESIGN 5, rows "lay out the 30-page paper from nothing" and
// "the other 27 pages correct"), measured on this machine:
//   pnpm vitest run packages/layout/src/layout.bench
// Each number is printed beside its target and held under the budget's CI ceiling, so that only
// a real slowdown fails it. The paper is generated here at the budget's size (600 blocks, 1,500
// lines, 15 hard blocks), in one column, which is what the paginator lays out in v1. Breaking the
// paragraphs into lines is not in these numbers yet: the line breaker (P14) adds its row here.
import { cpus } from 'node:os';
import { expect, test } from 'vitest';
import { type Block, type Rules, type Shape, paginate } from './paginate.ts';

const ms = (work: () => unknown) => {
  const start = performance.now();
  work();
  return performance.now() - start;
};
/** The middle of several runs: one slow run does not make the number. */
const median = (runs: number, work: () => unknown) => {
  const times: number[] = [];
  for (let i = 0; i < runs; i++) times.push(ms(work));
  return times.sort((a, b) => a - b)[Math.floor(runs / 2)];
};

/** The budget's paper: 60 sections, 15 hard blocks (figures, tables, crops), 525 paragraphs,
 * 1,500 lines. Paragraph lengths vary as in a real paper; the same paper every run. */
function paper(): Block[] {
  let seed = 7;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const lines = Array.from({ length: 525 }, () => 1 + Math.floor(next() * 4.5));
  // Make the paragraphs add up to the 1,440 lines that are not headings.
  let sum = lines.reduce((a, b) => a + b);
  for (let i = 0; sum !== 1440; i = (i + 1) % lines.length) {
    if (sum < 1440) {
      lines[i]++;
      sum++;
    } else if (lines[i] > 1) {
      lines[i]--;
      sum--;
    }
  }
  const blocks: Block[] = [];
  let para = 0;
  for (let section = 0; section < 60; section++) {
    blocks.push({ id: `h${section}`, kind: 'heading', lines: 1, space: 22, stretch: 4.7, penalty: -300 }); // prettier-ignore
    const count = section < 45 ? 9 : 8; // 45 * 9 + 15 * 8 = 525
    for (let k = 0; k < count; k++) {
      blocks.push({ id: `p${para}`, kind: 'text', lines: lines[para], space: 0, stretch: 1 });
      para++;
      if (section % 4 === 1 && k === 3)
        blocks.push({ id: `f${section}`, kind: 'box', height: 80 + next() * 170, space: 12, stretch: 2 }); // prettier-ignore
    }
  }
  return blocks;
}

test('lay out the 30-page paper, from nothing and after a line added on page 3', () => {
  const blocks = paper();
  expect(blocks).toHaveLength(600);
  expect(blocks.filter((b) => b.kind === 'box')).toHaveLength(15);
  expect(blocks.reduce((n, b) => n + (b.lines ?? 0), 0)).toBe(1500);

  const rules: Rules = { leading: 12, club: 150, widow: 150 };
  // A column as tall as makes 30 pages of this paper (about 64 lines).
  const shape: Shape = { first: [], rest: { x: 72, y: 72, height: 755 } };
  const results: [what: string, took: number, target: number, ceiling: number][] = [];
  const took = (what: string, value: number, target: number, ceiling: number) => {
    results.push([what, value, target, ceiling]);
    expect(value, what).toBeLessThan(ceiling);
  };

  for (let i = 0; i < 5; i++) paginate(blocks, rules, shape); // warm the JIT
  const scratch = paginate(blocks, rules, shape);
  expect(scratch.slices).toHaveLength(30);
  took(
    'Lay out the 30-page paper from nothing (paginated; breaking not yet included)',
    median(21, () => paginate(blocks, rules, shape)),
    250,
    1500,
  );

  // A line more in a paragraph in the middle of page 3.
  const onPage3 = blocks.flatMap((b, i) =>
    b.kind === 'text' && scratch.places[i].slice === 2 && !scratch.places[i].splits.length
      ? [i]
      : [],
  );
  const at = onPage3[onPage3.length >> 1];
  const typed = blocks.map((b, i) => (i === at ? { ...b, lines: b.lines! + 1 } : b));
  const after = paginate(typed, rules, shape, scratch);
  expect(after.slices).toEqual(paginate(typed, rules, shape).slices);
  took(
    `The other pages after a line added on page 3 (${after.stats.fresh} laid out, ${after.stats.reused} reused)`,
    median(21, () => paginate(typed, rules, shape, scratch)),
    150,
    500,
  );

  const show = (n: number) => (n >= 10 ? n.toFixed(1) : n.toFixed(3));
  process.stdout.write(
    [
      `\nLayout, ${cpus().length} cores of ${cpus()[0]?.model.trim()}, Node ${process.version}:`,
      '| What | Took | Target | CI ceiling |',
      '| --- | --- | --- | --- |',
      ...results.map(
        ([what, value, target, ceiling]) =>
          `| ${what} | ${show(value)} ms | ${target} ms | ${ceiling} ms |`,
      ),
      '',
    ].join('\n'),
  );
});
