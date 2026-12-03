import { describe, expect, test } from 'vitest';
import {
  type BlockInput,
  type LayoutReply,
  type LayoutRequest,
  type LayoutSetup,
  LayoutRunner,
  type TextBlockInput,
  type ToWorker,
} from '../../../../packages/layout/src/cache.ts';
import ptmr7t from '../../../../packages/layout/src/fixtures/metrics/ptmr7t.json';
import type { FontTable } from '../../../../packages/layout/src/metrics.ts';
import { type ApplyChunk, type Deadline, LayoutClient, type WorkerLike } from './layout-client.ts';

const FONT = { name: 'ptmr7t', size: 10 };
const setup: LayoutSetup = {
  fonts: [ptmr7t] as unknown as FontTable[],
  settings: {
    width: 237.13594,
    rules: { leading: 12, club: 150, widow: 150 },
    shape: { first: [], rest: { x: 72, y: 72, height: 60 } }, // five lines a page
  },
};

const WORDS = 'the layout of a page is decided by its lines and the lines by the words in them'.split(' '); // prettier-ignore

/** `n` paragraphs of `words` words each (one fewer in paragraph `short`). */
function doc(n: number, words: number, short = -1): BlockInput[] {
  let at = 0;
  return Array.from({ length: n }, (_, i): BlockInput => {
    const from = at;
    const ws = Array.from({ length: words - (i === short ? 1 : 0) }, (_, k) => {
      const text = WORDS[(i + k) % WORDS.length]!;
      const w = { runs: [{ text, font: FONT }], from: at, to: at + text.length };
      at += text.length + 1;
      return w;
    });
    at += 1;
    return { id: `p${i}`, kind: 'text', from, words: ws };
  });
}

/** A worker that answers only when told to, in any order. */
function fakeWorker() {
  let runner: LayoutRunner | null = null;
  const requests: LayoutRequest[] = [];
  const w: WorkerLike & { requests: LayoutRequest[]; answer(r: LayoutRequest): LayoutReply } = {
    requests,
    onmessage: null,
    onerror: null,
    terminate() {},
    postMessage(msg: ToWorker) {
      if (msg.type === 'setup') runner = new LayoutRunner(msg.setup);
      else requests.push(msg);
    },
    /** Run a request and deliver its answer to the page. */
    answer(r) {
      const reply = runner!.run(r);
      w.onmessage!({ data: structuredClone(reply) });
      return reply;
    },
  };
  return w;
}

/** Idle slices run by hand, each with `budget` steps before the time is up. */
function fakeIdle() {
  const waiting: ((d: Deadline) => void)[] = [];
  return {
    idle: (work: (d: Deadline) => void) => {
      waiting.push(work);
      return () => waiting.splice(waiting.indexOf(work), 1);
    },
    get waiting() {
      return waiting.length;
    },
    /** Run the next idle slice; it has time for `steps` steps. */
    run(steps = Infinity) {
      let left = steps;
      waiting.shift()?.({ didTimeout: false, timeRemaining: () => (--left > 0 ? 10 : 0) });
    },
  };
}

function client(near = 0) {
  const worker = fakeWorker();
  const idle = fakeIdle();
  const applied: ApplyChunk[] = [];
  const c = new LayoutClient({
    setup,
    apply: (chunk) => applied.push(structuredClone(chunk)),
    near: () => near,
    worker: () => worker,
    idle: idle.idle,
  });
  return { c, worker, idle, applied };
}

describe('the layout client', () => {
  test('one request at a time; changes meanwhile are folded into the next', () => {
    const { c, worker } = client();
    c.update(doc(4, 30));
    c.update(doc(4, 31));
    c.update(doc(4, 32));
    expect(worker.requests).toHaveLength(1);
    worker.answer(worker.requests[0]!); // for an older text: dropped, and the latest is asked for
    expect(worker.requests).toHaveLength(2);
    expect(worker.requests[1]!.version).toBe(c.version);
  });

  test('answers for an older text are never applied, whatever order they come in', () => {
    const { c, worker, idle, applied } = client();
    c.update(doc(6, 30));
    const r1 = worker.requests[0]!;
    c.update(doc(6, 30, 2));
    // The older answer arrives after the text changed: dropped, nothing drawn.
    const a1 = worker.answer(r1);
    expect(idle.waiting).toBe(0);
    const r2 = worker.requests[1]!;
    expect(r2.version).toBeGreaterThan(r1.version);
    worker.answer(r2);
    idle.run();
    expect(applied.length).toBeGreaterThan(0);
    expect(applied.every((a) => a.version === r2.version)).toBe(true);

    // The older answer again, late and out of order: still dropped.
    const before = applied.length;
    worker.onmessage!({ data: a1 });
    idle.run();
    expect(applied).toHaveLength(before);
    expect(idle.waiting).toBe(0);
  });

  test('applied in idle slices, nearest the viewport first; a newer text stops the rest', () => {
    const { c, worker, idle, applied } = client(3);
    c.update(doc(12, 40));
    worker.answer(worker.requests[0]!);
    expect(applied).toHaveLength(0); // nothing in the answer's own task
    idle.run(1); // time for one step only
    expect(applied).toHaveLength(1);
    expect(applied[0]!.pages).toEqual([3, 2]);
    const pages = applied[0]!.pageCount;
    expect(pages).toBeGreaterThan(5);
    expect(idle.waiting).toBe(1);

    // The text changes before the next slice: the rest of the old answer is not applied.
    c.update(doc(12, 40, 0));
    idle.run();
    expect(applied).toHaveLength(1);

    // The new answer is applied whole, every page once, the first answer's pages included.
    worker.answer(worker.requests[1]!);
    idle.run();
    const drawn = applied.slice(1).flatMap((a) => a.pages);
    expect(applied.slice(1).every((a) => a.version === c.version)).toBe(true);
    expect(new Set(drawn).size).toBe(drawn.length);
    expect(drawn.length).toBeGreaterThanOrEqual(pages - 2);
    expect(idle.waiting).toBe(0);
  });

  test('a page scrolled to before its turn is drawn at once', () => {
    const { c, worker, idle, applied } = client();
    c.update(doc(12, 40));
    worker.answer(worker.requests[0]!);
    c.flush(5);
    expect(applied.map((a) => a.pages)).toEqual([[5]]);
    idle.run();
    expect(applied.flatMap((a) => a.pages).filter((p) => p === 5)).toHaveLength(1);
  });

  test('the caret’s paragraph is broken in the call, and crosses as its line count', () => {
    const { c, worker } = client();
    const v1 = doc(3, 40);
    c.update(v1);
    worker.answer(worker.requests[0]!);
    const p1 = v1[1] as TextBlockInput;
    const typed = { ...p1, words: [...p1.words, { runs: [{ text: 'more', font: FONT }] }] };
    const lines = c.update([v1[0]!, typed, v1[2]!], { id: 'p1', at: p1.words.at(-1)!.to! + 1 });
    expect(lines?.lines.length).toBeGreaterThan(0);
    expect(c.linesOf('p1')!.result).toBe(lines);
    const sent = worker.requests[1]!.blocks;
    expect(sent.every((b) => b.kind === 'box' || (b.words === undefined && b.lines! > 0))).toBe(
      true,
    );
    expect(sent[1]).toMatchObject({ lines: lines!.lines.length });
  });

  test('a worker that fails is started again and asked again', () => {
    const workers: ReturnType<typeof fakeWorker>[] = [];
    const idle = fakeIdle();
    const c = new LayoutClient({
      setup,
      apply: () => {},
      worker: () => {
        const w = fakeWorker();
        workers.push(w);
        return w;
      },
      idle: idle.idle,
    });
    c.update(doc(2, 20));
    workers[0]!.onerror!(new Event('error'));
    expect(workers).toHaveLength(2);
    expect(workers[1]!.requests.map((r) => r.version)).toEqual([c.version]);
    workers[1]!.answer(workers[1]!.requests[0]!);
    expect(c.linesOf('p0')).toBeDefined();
    c.dispose();
  });
});
