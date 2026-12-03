import { describe, expect, test } from 'vitest';
import { breakParagraph } from './breaker.ts';
import {
  type BlockInput,
  blockKey,
  BreakCache,
  type LayoutReply,
  type LayoutSetup,
  LayoutModel,
  LayoutRunner,
  pageSignature,
  pagesToApply,
  type TextBlockInput,
  workerHandler,
} from './cache.ts';
import { paragraphs } from './fixtures/index.ts';
import ptmr7t from './fixtures/metrics/ptmr7t.json';
import { hyphenateEnglish } from './hyphenate.ts';
import { paragraphItems, type WordInput } from './items.ts';
import { type FontTable, TableMetrics } from './metrics.ts';
import { paginate } from './paginate.ts';

const FONT = { name: 'ptmr7t', size: 10 };
const fonts = [ptmr7t] as unknown as FontTable[];
// The CVPR paper's column and parameters (lind-jepa's prelude).
const settings = {
  width: 237.13594,
  params: { tolerance: 9999, pretolerance: 100, emergencystretch: 30 },
  rules: { leading: 12, club: 150, widow: 150 },
  shape: { first: [], rest: { x: 72, y: 72, height: 120 } }, // ten lines a page
};
const setup: LayoutSetup = { fonts, settings };

// The words of the CVPR paper, in its body font, to make paragraphs of.
const pool = paragraphs['lind-jepa'].flatMap((p) =>
  p.words
    .filter((w) => w.runs.every((r) => r.f === 'NimbusRomNo9L-Regu'))
    .map((w) => w.runs.map((r) => r.t).join('')),
);

/** A document laid out as one source string: each block's words separated by spaces, blocks by
 * a blank line. Words `[k, k + n)` of the pool for a paragraph of `n` words. */
function doc(spec: ([id: string, start: number, n: number] | [id: string, 'box', number])[]) {
  let at = 0;
  return spec.map((s): BlockInput => {
    if (s[1] === 'box') {
      const block: BlockInput = { id: s[0], kind: 'box', height: s[2] };
      at += 2;
      return block;
    }
    const from = at;
    const words: WordInput[] = pool.slice(s[1], s[1] + s[2]).map((text) => {
      const w = { runs: [{ text, font: FONT }], from: at, to: at + text.length };
      at += text.length + 1;
      return w;
    });
    at += 1;
    return { id: s[0], kind: 'text', from, words, indent: 10 };
  });
}

const text = (b: BlockInput) => b as TextBlockInput;

describe('the cache per block', () => {
  test('the key is what decides the lines, not where the block sits', () => {
    const [a] = doc([['a', 0, 40]]);
    const [moved] = doc([['a', 0, 40]]).map((b) => {
      const t = text(b);
      return {
        ...t,
        from: t.from + 100,
        words: t.words.map((w) => ({ ...w, from: w.from! + 100, to: w.to! + 100 })),
      };
    });
    expect(blockKey(text(moved!))).toBe(blockKey(text(a!)));
    const [other] = doc([['a', 1, 40]]);
    expect(blockKey(text(other!))).not.toBe(blockKey(text(a!)));
    const indented = { ...text(a!), indent: 0 };
    expect(blockKey(indented)).not.toBe(blockKey(text(a!)));
  });

  test('cached lines are the breaker’s own, with line ends from the block’s start', () => {
    const cache = BreakCache.from(setup);
    const [a] = doc([['a', 0, 60]]);
    const t = text(a!);
    const first = cache.lookup(t);
    expect(first.fresh).toBe(true);
    expect(cache.lookup(t)).toMatchObject({ fresh: false, result: first.result });

    // The same as breaking the block's words directly (with offsets from 0, as this block has).
    const items = paragraphItems(t.words, {
      metrics: new TableMetrics(fonts),
      indent: 10,
      hyphenate: hyphenateEnglish,
    });
    expect(first.result.lines.map((l) => l.end)).toEqual(
      breakParagraph(items, settings.width, { params: settings.params }).lines.map((l) => l.end),
    );
    expect(first.result.lines.length).toBeGreaterThan(5);
    expect(first.result.lines.at(-1)!.to).toBe(t.words.at(-1)!.to! - t.from);
  });
});

describe('versions: an answer for an older text is never applied', () => {
  test('answers out of order: the late, older one is dropped', () => {
    const model = new LayoutModel(setup);
    const runner = new LayoutRunner(setup);
    const v1 = doc([['a', 0, 50], ['b', 50, 50]]); // prettier-ignore
    model.update(v1);
    const r1 = model.request();
    const v2 = [v1[0]!, doc([['b', 200, 80]])[0]!];
    model.update(v2);
    const r2 = model.request();
    expect(r2.version).toBeGreaterThan(r1.version);

    const a1 = runner.run(r1);
    const a2 = runner.run(r2);
    // The newer arrives first and is taken; the older arrives after and is dropped.
    expect(model.accept(a2)).not.toBeNull();
    const b = model.linesOf('b')!.result;
    expect(model.accept(a1)).toBeNull();
    expect(model.linesOf('b')!.result).toBe(b);
    // The lines of v1's `b` (another text) never reached the model.
    const old = blockKey(text(v1[1]!));
    expect(a1.broken.map(([k]) => k)).toContain(old);
    expect(model['cache'].get(old)).toBeUndefined();
  });

  test('an answer that arrives after the text moved on is dropped, and asked for again', () => {
    const model = new LayoutModel(setup);
    const runner = new LayoutRunner(setup);
    const v1 = doc([['a', 0, 50], ['b', 50, 50]]); // prettier-ignore
    model.update(v1);
    const a1 = runner.run(model.request());
    model.update([...v1, ...doc([['c', 300, 30]])]); // a paragraph added while it ran
    expect(model.accept(a1)).toBeNull();
    expect(model.linesOf('a')).toBeUndefined();
    // So the next request still sends `a`'s words, and the worker answers from its cache.
    const r2 = model.request();
    expect(r2.blocks.every((w) => w.kind === 'box' || w.words)).toBe(true);
    const a2 = runner.run(r2);
    expect(a2.broken.find(([k]) => k === blockKey(text(v1[0]!)))![1]).toBe(
      a1.broken.find(([k]) => k === blockKey(text(v1[0]!)))![1],
    );
    expect(model.accept(a2)).toEqual([0, 1, 2]);
    expect(model.linesOf('a')).toBeDefined();
    // Taken once, a known block crosses as its line count only.
    model.update(model['blocks'].slice());
    const r3 = model.request();
    expect(r3.blocks.map((w) => (w.kind === 'box' ? 'box' : w.words ? 'words' : w.lines))).toEqual(
      // prettier-ignore
      a2.broken.map(([, r]) => r.lines.length),
    );
  });

  test('a setup is a new version too', () => {
    const model = new LayoutModel(setup);
    model.update(doc([['a', 0, 20]]));
    const runner = new LayoutRunner(setup);
    const a1 = runner.run(model.request());
    model.setup({ ...setup, settings: { ...settings, width: 300 } });
    expect(model.accept(a1)).toBeNull();
  });

  test('the worker handler answers each request with its own version', () => {
    const replies: LayoutReply[] = [];
    const handle = workerHandler((r) => replies.push(r));
    expect(() => handle({ type: 'layout', version: 1, blocks: [] })).toThrow(/setup/);
    handle({ type: 'setup', setup });
    const model = new LayoutModel(setup);
    model.update(doc([['a', 0, 20]]));
    handle(model.request());
    expect(replies.map((r) => r.version)).toEqual([model.version]);
  });
});

describe('the caret’s paragraph, on the main thread', () => {
  test('lines above the edit stay where they were, and the rest is broken again', () => {
    const model = new LayoutModel(setup);
    const v1 = doc([['a', 0, 120]]);
    model.update(v1);
    model.accept(new LayoutRunner(setup).run(model.request()));
    const before = model.linesOf('a')!.result;
    expect(before.lines.length).toBeGreaterThan(8);

    // A word typed into the sixth line: a new block object, words after it moved on.
    const a = text(v1[0]!);
    const line = before.lines[5]!;
    const k = a.words.findIndex((w) => w.to! - a.from > line.to! - 20);
    const at = a.words[k]!.from!;
    const typed = 'reconsidered';
    const words = a.words.flatMap((w, i) => {
      const shift = i >= k ? typed.length + 1 : 0;
      const moved = { ...w, from: w.from! + shift, to: w.to! + shift };
      return i === k ? [{ runs: [{ text: typed, font: FONT }], from: at, to: at + typed.length }, moved] : [moved]; // prettier-ignore
    });
    const edited: TextBlockInput = { ...a, words };
    const result = model.update([edited], { id: 'a', at })!;
    expect(result.frozen).toBeGreaterThan(0);
    // Every line that ended before the edit ended there before it, with the same break.
    const ended = before.lines.filter((l) => l.to! < at - a.from);
    expect(result.frozen).toBe(ended.length);
    expect(result.lines.slice(0, ended.length).map((l) => [l.to, l.ratio])).toEqual(
      ended.map((l) => [l.to, l.ratio]),
    );
    // What the view draws, and what goes to the worker for it, is this result.
    expect(model.linesOf('a')!.result).toBe(result);
    expect(model.request().blocks[0]).toMatchObject({ lines: result.lines.length });
    expect(model.request().blocks[0]).not.toHaveProperty('words');

    // The caret leaves: the paragraph is broken whole, now, and is the block's own again.
    model.update([edited]);
    const whole = model.linesOf('a')!.result;
    expect(whole).not.toBe(result);
    expect(whole.frozen).toBe(0);
    expect(whole.lines.map((l) => l.end)).toEqual(
      BreakCache.from(setup)
        .lookup(edited)
        .result.lines.map((l) => l.end),
    );
  });
});

test('text typed after the last line is on that line: it is not frozen', () => {
  const model = new LayoutModel(setup);
  const v1 = doc([['a', 0, 60]]);
  model.update(v1);
  model.accept(new LayoutRunner(setup).run(model.request()));
  const before = model.linesOf('a')!.result;
  const a = text(v1[0]!);
  const end = a.words.at(-1)!.to!;
  const more = { runs: [{ text: 'too', font: FONT }], from: end + 1, to: end + 4 };
  const result = model.update([{ ...a, words: [...a.words, more] }], { id: 'a', at: end + 1 })!;
  expect(result.frozen).toBe(before.lines.length - 1);
  // The old last line took the new word if it had room, as it would have without the freeze.
  const last = before.lines.at(-1)!;
  if (last.natural + 20 < settings.width) expect(result.lines).toHaveLength(before.lines.length);
});

describe('the worker’s side', () => {
  test('incremental: what it paginates equals a layout from nothing', () => {
    const model = new LayoutModel(setup);
    const runner = new LayoutRunner(setup);
    const spec: Parameters<typeof doc>[0] = [];
    for (let i = 0; i < 30; i++) spec.push(i % 7 === 3 ? [`f${i}`, 'box', 50] : [`p${i}`, i * 13, 10 + ((i * 17) % 50)]); // prettier-ignore
    const v1 = doc(spec);
    model.update(v1);
    const a1 = runner.run(model.request());
    model.accept(a1);
    expect(a1.slices.length).toBeGreaterThan(5);
    expect(a1.stats.broken).toBe(v1.filter((b) => b.kind !== 'box').length);

    // An edit in block 5: only it is broken again.
    const v2 = v1.slice();
    v2[5] = doc([['p5', 400, 70]])[0]!;
    model.update(v2);
    const a2 = runner.run(model.request());
    expect(a2.stats.broken).toBe(1);
    expect(model.accept(a2)).toEqual([5]);

    const fresh = new LayoutRunner(setup).run(new LayoutModel(setup).request());
    expect(fresh.slices).toEqual([]); // (an empty model asks for nothing)
    const scratch = paginate(
      v2.map((b) =>
        b.kind === 'box'
          ? b
          : { id: b.id, kind: b.kind, lines: model.linesOf(b.id)!.result.lines.length },
      ),
      settings.rules,
      settings.shape,
    );
    expect(a2.slices).toEqual(scratch.slices);
    expect(a2.places).toEqual(scratch.places);
  });

  test('a request with neither lines nor words is refused', () => {
    const runner = new LayoutRunner(setup);
    expect(() =>
      runner.run({ type: 'layout', version: 1, blocks: [{ id: 'x', kind: 'text', key: 'k' }] }),
    ).toThrow(/neither/);
  });
});

describe('applying, page by page', () => {
  const layout = (tops: number[]) => ({
    slices: tops.map((top, page) => ({ top, bottom: top + 100, page, x: 72, y: 72 })),
    columns: tops.map((_, i) => ({ block: i * 2, line: 0, seen: i * 2 + 2 })),
    places: tops.flatMap((_, i) => [
      { slice: i, splits: [] },
      { slice: i, splits: i < tops.length - 1 ? [] : [] },
    ]),
  });

  test('only pages that changed, nearest the viewport first', () => {
    const a = layout([0, 100, 200, 300, 400, 500]);
    const shown = a.slices.map((_, i) => pageSignature(a, i));
    expect(pagesToApply(shown, a, [])).toEqual([]);
    // A line added on page 2: pages 2 to 5 move.
    const b = layout([0, 100, 212, 312, 412, 512]);
    expect(pagesToApply(shown, b, [], 4)).toEqual([4, 3, 5, 2]);
    // A block whose lines changed redraws its page even if the page did not move.
    expect(pagesToApply(shown, a, [1])).toEqual([0]);
    // A page that was never drawn is drawn.
    expect(pagesToApply(shown.slice(0, 3), a, [], 0)).toEqual([3, 4, 5]);
  });
});
