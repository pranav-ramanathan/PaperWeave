// Estimated lines of blocks far from the screen (far.ts): lines of the shape the layout reads, and
// about as many as the block is broken into.
import { expect, test, vi } from 'vitest';
import { BUDGET_MS, roughLines, watchFar } from './far';
import { ATOM, breakText, type Line, type Measure, type Para, type Setting } from './lines';

// Every character 6 px wide, spaces too: the average character of the font is exact.
const measure: Measure = (text) => text.length * 6;
const charW = () => 6;
const para = (text: string): Para => ({ text, runs: [{ from: 0, to: text.length, font: 'f' }] });
const set: Setting = { width: 420, indent: 18, justify: true };

function seeded(seed: number) {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}
const WORDS = 'a an the signal noise estimate of measured under robust window sample is'.split(' ');
const prose = (rnd: () => number, n: number) =>
  Array.from({ length: n }, () => WORDS[Math.floor(rnd() * WORDS.length)]).join(' ');

/** Every character on exactly one line, in order; every line but the last ends after spaces. */
function wellFormed(p: Para, lines: Line[]) {
  expect(lines[0].from).toBe(0);
  expect(lines.at(-1)!.to).toBe(p.text.length);
  lines.forEach((l, i) => {
    if (i > 0) expect(l.from).toBe(lines[i - 1].to);
    expect(l.hyphen).toBe(false);
    if (i < lines.length - 1) {
      expect(l.trail).toBeGreaterThan(0);
      expect(p.text.slice(l.to - l.trail, l.to)).toBe(' '.repeat(l.trail));
      expect(p.text[l.to]).not.toBe(' ');
    }
  });
}

test('estimated lines are well formed, and as many as first fit breaks the block into, give or take one', () => {
  const rnd = seeded(7);
  for (let i = 0; i < 200; i++) {
    const p = para(prose(rnd, 5 + Math.floor(rnd() * 120)));
    const rough = roughLines(p, set, charW);
    wellFormed(p, rough);
    const broken = breakText(p, set, measure, { policy: 'first-fit' }).lines;
    expect(Math.abs(rough.length - broken.length)).toBeLessThanOrEqual(1);
  }
});

test('an empty block has one empty line, a short one one line', () => {
  expect(roughLines(para(''), set, charW)).toEqual([
    { from: 0, to: 0, trail: 0, hyphen: false, space: 0, natural: 0 },
  ]);
  const one = roughLines(para('a few words'), set, charW);
  expect(one).toHaveLength(1);
  expect(one[0]).toMatchObject({ from: 0, to: 11, trail: 0 });
});

test('the first line is shorter by the indent, and an atom takes its own width', () => {
  // 69 characters fit in the 420 px line, 66 in the first (18 px of indent).
  const words = Array.from({ length: 40 }, () => 'ab').join(' ');
  const lines = roughLines(para(words), set, charW);
  expect(lines[0].to - lines[0].trail).toBeLessThanOrEqual(66);
  expect(lines[1].to - lines[1].from - lines[1].trail).toBeLessThanOrEqual(70);
  // A formula 300 px wide fills most of the first line by itself.
  const text = `x ${ATOM} y ${'ab '.repeat(30).trim()}`;
  const withAtom: Para = {
    text,
    runs: [
      { from: 0, to: 2, font: 'f' },
      { from: 2, to: 3, font: '', atom: 300 },
      { from: 3, to: text.length, font: 'f' },
    ],
  };
  const rough = roughLines(withAtom, set, charW);
  wellFormed(withAtom, rough);
  expect(rough[0].to).toBeLessThan(30);
});

// ---- the steps between keys (watchFar), on a stand-in for the page: a clock moved by hand

/** A page with one view in it, the clock and the timers in the test's hands. */
function stage() {
  let now = 0;
  const timers: { at: number; run: () => void }[] = [];
  const heard = new Map<string, (e?: Event) => void>();
  class FakeNode {
    inside: FakeNode[];
    constructor(inside: FakeNode[] = []) {
      this.inside = inside;
    }
    contains(n: unknown): boolean {
      return n === this || this.inside.some((c) => c.contains(n));
    }
  }
  const root = Object.assign(new FakeNode(), {
    getBoundingClientRect: () => ({ top: 0 }),
    dataset: {} as Record<string, string>,
  });
  const pane = new FakeNode([root as unknown as FakeNode]);
  const elsewhere = new FakeNode();
  vi.stubGlobal('Node', FakeNode);
  vi.stubGlobal('innerHeight', 800);
  vi.stubGlobal('performance', { now: () => now });
  vi.stubGlobal('document', {
    addEventListener: (type: string, fn: (e?: Event) => void) => heard.set(type, fn),
    removeEventListener: () => {},
  });
  vi.stubGlobal('addEventListener', () => {});
  vi.stubGlobal('removeEventListener', () => {});
  vi.stubGlobal('window', {
    setTimeout: (run: () => void, ms: number) => timers.push({ at: now + ms, run }),
  });
  return {
    root,
    pane,
    elsewhere,
    spend: (ms: number) => void (now += ms),
    scroll: (target: unknown) => heard.get('scroll')?.({ target } as unknown as Event),
    /** Run the next timer, and the microtasks it queued. */
    async next() {
      timers.sort((a, b) => a.at - b.at);
      const t = timers.shift();
      if (!t) return false;
      now = Math.max(now, t.at);
      t.run();
      await Promise.resolve();
      await Promise.resolve();
      return true;
    },
  };
}

const frame = { pageH: 1000, gap: 20, cols: 1 } as unknown as Parameters<
  typeof watchFar
>[0] extends { frame(): infer F }
  ? F
  : never;

test('a step that breaks estimated lines keeps to its budget, its walk and update counted', async () => {
  const s = stage();
  // A long paper: 12 ms of every step go to walking the blocks and updating the editor; then the
  // breaking takes all it is given.
  const given: number[] = [];
  let rough = 200;
  const far = watchFar({
    root: s.root as unknown as HTMLElement,
    marked: s.root as unknown as HTMLElement,
    frame: () => frame,
    near: 3,
    behind: () => (rough > 0 ? 3 : null),
    rough: () => rough > 0,
    flush: (_upTo, budget) => {
      given.push(budget);
      s.spend(5 + budget);
      rough -= 1;
    },
    busy: () => false,
    lastKey: () => -1000,
  });
  far.later();
  for (let i = 0; i < 12 && (await s.next()); i++);
  // The first step gives the breaking the whole budget and goes over by the walk; the later ones
  // give it what the walk leaves, and keep to BUDGET_MS.
  expect(given[0]).toBe(BUDGET_MS);
  expect(given.at(-1)).toBeLessThan(BUDGET_MS - 4);
  expect(given.at(-1)! + 5).toBeLessThanOrEqual(BUDGET_MS + 0.5);
  far.destroy();
  vi.unstubAllGlobals();
});

test('a step never gives the breaking less than a millisecond, however long the walk', async () => {
  const s = stage();
  const given: number[] = [];
  let rough = 50;
  const far = watchFar({
    root: s.root as unknown as HTMLElement,
    marked: s.root as unknown as HTMLElement,
    frame: () => frame,
    near: 3,
    behind: () => (rough > 0 ? 3 : null),
    rough: () => rough > 0,
    flush: (_upTo, budget) => {
      given.push(budget);
      s.spend(30 + budget);
      rough -= 1;
    },
    busy: () => false,
    lastKey: () => -1000,
  });
  far.later();
  for (let i = 0; i < 8 && (await s.next()); i++);
  expect(Math.min(...given)).toBe(1);
  far.destroy();
  vi.unstubAllGlobals();
});

test('a scroll of a box the view is not in brings nothing up to date', () => {
  const s = stage();
  const flushed: number[] = [];
  const far = watchFar({
    root: s.root as unknown as HTMLElement,
    marked: s.root as unknown as HTMLElement,
    frame: () => frame,
    near: 3,
    // Slice 1 is behind, before what the screen needs.
    behind: () => 1,
    rough: () => false,
    flush: (upTo) => void flushed.push(upTo),
    busy: () => false,
    lastKey: () => 0,
  });
  // The PDF pane, a list in a panel: not the view's.
  s.scroll(s.elsewhere);
  expect(flushed).toEqual([]);
  // The pane the view is in, and the page itself.
  s.scroll(s.pane);
  s.scroll(globalThis.document);
  expect(flushed).toHaveLength(2);
  far.destroy();
  vi.unstubAllGlobals();
});
