// The layout worker's budget (DESIGN 5, rows "lay out the 30-page paper from nothing" and "… and
// the other 27 pages correct"), with the real breaker: every paragraph is made of words, built
// into items with the `.tfm` metrics and TeX's patterns, broken by Knuth and Plass and
// paginated. Measured on this machine:
//   pnpm vitest run packages/layout/src/cache.bench
// What is timed is everything between the page and a result it can apply: the main thread's
// model (keys, the caret's paragraph, the request), the request and the answer copied as
// `postMessage` copies them (`structuredClone`), the worker's run, and the main thread taking
// the answer and working out which pages to draw. Drawing those pages is the view's, in idle
// slices, and is measured by the browser's perf spec.
//
// The paper is generated at the budget's size: 60 sections, 525 paragraphs, 15 boxes, about
// 1,500 lines, 30 pages of one column (the paginator's v1), in the CVPR paper's own column,
// font and parameters, from the words of its own prose.
import { cpus } from 'node:os';
import { expect, test } from 'vitest';
import {
  type BlockInput,
  type LayoutReply,
  type LayoutRequest,
  type LayoutSetup,
  LayoutModel,
  LayoutRunner,
  pageSignature,
  pagesToApply,
  type TextBlockInput,
} from './cache.ts';
import { paragraphs } from './fixtures/index.ts';
import ptmr7t from './fixtures/metrics/ptmr7t.json';
import ptmri7t from './fixtures/metrics/ptmri7t.json';
import type { WordInput } from './items.ts';
import type { FontTable } from './metrics.ts';

const ROMAN = { name: 'ptmr7t', size: 10 };
const ITALIC = { name: 'ptmri7t', size: 10 };
const settings = {
  width: 237.13594,
  params: { tolerance: 9999, pretolerance: 100, emergencystretch: 30 },
  rules: { leading: 12, club: 150, widow: 150 },
  shape: { first: [], rest: { x: 72, y: 72, height: 755 } },
};
/** A setup with a hyphenator of its own (one exception word makes a new one), so that the
 * hyphenation points of the paper's words are not remembered from an earlier run. */
const freshSetup = (): LayoutSetup => ({
  fonts: [ptmr7t, ptmri7t] as unknown as FontTable[],
  hyphenation: ['bench-mark'],
  settings,
});

const pool = paragraphs['lind-jepa'].flatMap((p) =>
  p.words
    .filter((w) => w.runs.every((r) => r.f.startsWith('NimbusRomNo9L-Regu')))
    .map((w) => w.runs.map((r) => r.t).join('')),
);

/** The paper as the view would hand it over: source offsets, a blank line between blocks. */
function paper(): BlockInput[] {
  let seed = 7;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  let at = 0;
  let w = 0;
  const words = (n: number): WordInput[] =>
    Array.from({ length: n }, () => {
      const text = pool[w++ % pool.length]!;
      const word = { runs: [{ text, font: w % 37 ? ROMAN : ITALIC }], from: at, to: at + text.length }; // prettier-ignore
      at += text.length + 1;
      return word;
    });
  const blocks: BlockInput[] = [];
  const text = (
    id: string,
    kind: 'text' | 'heading',
    n: number,
    extra: Partial<TextBlockInput>,
  ) => {
    const from = at;
    blocks.push({ id, kind, from, words: words(n), ...extra });
    at += 1;
  };
  let para = 0;
  for (let section = 0; section < 60; section++) {
    text(`h${section}`, 'heading', 2 + Math.floor(next() * 4), { space: 22, stretch: 4.7, penalty: -300 }); // prettier-ignore
    const count = section < 45 ? 9 : 8; // 45 * 9 + 15 * 8 = 525
    for (let k = 0; k < count; k++) {
      const lines = 1 + Math.floor(next() * 4.5);
      text(`p${para++}`, 'text', Math.max(4, Math.round(lines * 8.1 - 4)), { space: 0, stretch: 1, indent: k ? 10 : 0 }); // prettier-ignore
      if (section % 4 === 1 && k === 3) {
        blocks.push({ id: `f${section}`, kind: 'box', height: 80 + next() * 170, space: 12, stretch: 2 }); // prettier-ignore
        at += 2;
      }
    }
  }
  return blocks;
}

const ms = (work: () => unknown) => {
  const start = performance.now();
  work();
  return performance.now() - start;
};
const median = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

/** One round trip as the page makes it: model, request, copy over, run, copy back, take. */
function roundTrip(model: LayoutModel, runner: LayoutRunner, shown: string[]) {
  const req = structuredClone(model.request()) as LayoutRequest;
  const reply = structuredClone(runner.run(req)) as LayoutReply;
  const dirty = model.accept(reply);
  expect(dirty).not.toBeNull();
  const pages = pagesToApply(shown, reply, dirty!, 2);
  return { reply, pages };
}

test('lay out the 30-page paper with the real breaker, from nothing and after a line added on page 3', () => {
  const blocks = paper();
  expect(blocks).toHaveLength(600);
  expect(blocks.filter((b) => b.kind === 'box')).toHaveLength(15);

  const results: [what: string, took: number, target: number, ceiling: number][] = [];

  // From nothing: a model and a worker that know nothing, a hyphenator that remembers nothing.
  // The setup itself (reading the patterns and the font tables) is not in the number.
  let first: ReturnType<typeof roundTrip> | undefined;
  let firstModel: LayoutModel | undefined;
  const scratch: number[] = [];
  for (let run = 0; run < 9; run++) {
    const setup = freshSetup();
    const model = new LayoutModel(setup);
    const runner = new LayoutRunner(setup);
    scratch.push(
      ms(() => {
        model.update(blocks);
        first = roundTrip(model, runner, []);
      }),
    );
    firstModel = model;
  }
  const { reply } = first!;
  const lines = reply.broken.reduce((n, [, r]) => n + r.lines.length, 0);
  expect(reply.broken).toHaveLength(585);
  expect(lines).toBeGreaterThan(1400);
  expect(lines).toBeLessThan(1600);
  expect(reply.slices).toHaveLength(30);
  expect(first!.pages).toHaveLength(reply.slices.length);
  results.push([
    `Lay out the ${reply.slices.length}-page paper from nothing (${lines} lines broken, paginated)`,
    median(scratch.slice(2)), // the first runs warm the JIT
    250,
    1500,
  ]);

  // An edit on page 3 that adds a line: words typed at the end of a paragraph in the middle of
  // page 3, as many as it takes to make one more line.
  const onPage3 = blocks.flatMap((b, i) =>
    b.kind === 'text' && reply.places[i]!.slice === 2 && !reply.places[i]!.splits.length ? [i] : [],
  );
  const at = onPage3[onPage3.length >> 1]!;
  const para = blocks[at] as TextBlockInput;
  const linesBefore = firstModel!.linesOf(para.id)!.result.lines.length;
  const end = para.words.at(-1)!.to!;
  const edit = { id: para.id, at: end + 1 };
  const typing = (extra: number): BlockInput[] => {
    let to = end;
    const more = pool.slice(0, extra).map((text) => {
      const from = to + 1;
      to = from + text.length;
      return { runs: [{ text, font: ROMAN }], from, to };
    });
    const shift = to - end;
    return blocks.map((b, i) => {
      if (i < at) return b;
      if (i === at) return { ...para, words: [...para.words, ...more] };
      if (b.kind === 'box') return b;
      return { ...b, from: b.from + shift, words: b.words.map((w) => ({ ...w, from: w.from! + shift, to: w.to! + shift })) }; // prettier-ignore
    });
  };
  let typed: BlockInput[] = blocks;
  for (let extra = 1; extra < 40; extra++) {
    typed = typing(extra);
    firstModel!.update(blocks);
    if (firstModel!.update(typed, edit)!.lines.length === linesBefore + 1) break;
  }

  const reflow: number[] = [];
  let after: ReturnType<typeof roundTrip> | undefined;
  for (let run = 0; run < 11; run++) {
    const setup = freshSetup();
    const model = new LayoutModel(setup);
    const runner = new LayoutRunner(setup);
    model.update(blocks);
    const { reply: before } = roundTrip(model, runner, []);
    const shown = before.slices.map((_, i) => pageSignature(before, i));
    reflow.push(
      ms(() => {
        const caret = model.update(typed, edit)!;
        expect(caret.lines.length).toBe(linesBefore + 1);
        after = roundTrip(model, runner, shown);
      }),
    );
  }
  // The answer is the same as laying out the edited paper from nothing (with the caret's
  // paragraph as the main thread broke it).
  const truth = new LayoutModel(freshSetup());
  truth.update(blocks);
  roundTrip(truth, new LayoutRunner(freshSetup()), []);
  truth.update(typed, edit);
  const whole = new LayoutRunner(freshSetup()).run(truth.request());
  expect(whole.stats.reused).toBe(0);
  expect(after!.reply.slices).toEqual(whole.slices);
  expect(after!.reply.places).toEqual(whole.places);
  expect(after!.reply.slices.length).toBeGreaterThanOrEqual(28);
  const { stats } = after!.reply;
  results.push([
    `The other pages after a line added on page 3 (${stats.broken} paragraphs broken in the worker, ${stats.fresh} pages laid out again, ${stats.reused} taken over, ${after!.pages.length} to draw)`,
    median(reflow.slice(2)),
    150,
    500,
  ]);

  for (const [what, value, , ceiling] of results) expect(value, what).toBeLessThan(ceiling);
  const show = (n: number) => (n >= 10 ? n.toFixed(1) : n.toFixed(3));
  process.stdout.write(
    [
      `\nLayout worker, real breaker, ${cpus().length} cores of ${cpus()[0]?.model.trim()}, Node ${process.version}:`,
      '| What | Took (median) | Target | CI ceiling |',
      '| --- | --- | --- | --- |',
      ...results.map(
        ([what, value, target, ceiling]) =>
          `| ${what} | ${show(value)} ms | ${target} ms | ${ceiling} ms |`,
      ),
      '',
    ].join('\n'),
  );
});
