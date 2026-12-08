// Pages, settling (P21, DESIGN 4.5): carrying a build's line map to the text as it is now, the
// lines a pinned block is drawn with, and the settler under every order in which builds, maps,
// keys and edits can arrive, with what the status then says (honest.ts; its own cases are in
// honest.test.ts).
import { lineMap, parse, parseSyncTeX } from '@paperweave/latex';
import type { LineMap, LineMapPage } from '@paperweave/latex';
import type { Build } from '@paperweave/server';
import { describe, expect, test } from 'vitest';
import { builds, pdfNow, resetPdf, textChanged } from '../pdfstate';
import { carry, contentOffset, type Here, printedSpan } from './carry';
import { AHEAD, BUILDING, MATCHES, pageStatus } from './honest';
import {
  lineDecorations,
  type LineSetting,
  type Measure,
  type Para,
  type Setting,
  squeezedLine,
} from './lines';
import {
  type Heard,
  heardBuilds,
  HOLD_MS,
  QUIET_MS,
  type Pin,
  pinnedLines,
  provedOf,
  type SettleDeps,
  settler,
  tooWide,
} from './settle';

// ---------------------------------------------------------------- A build, typeset by hand
// As linemap.test.ts does it: each line a line box, each word a text item and an `x` record
// tagged with the source line TeX was reading when it set it.

const pt = (n: number) => Math.round(n * 65781.76);
const at = (x: number, y: number) => `${pt(x)},${pt(y)}`;
const HEIGHT = 792;
type Word = { t: string; line: number };
type TLine = { y: number; box: number; words: Word[] };
const w = (t: string, line: number): Word => ({ t, line });

function built(src: string, lines: TLine[]): LineMap {
  const sync = [
    'SyncTeX Version:1',
    'Input:1:/work/./main.tex',
    'Output:pdf',
    'Magnification:1000',
    'Unit:1',
    'Content:',
    '{1',
    `[1,1:${at(72, 700)}:${pt(300)},${pt(650)},0`,
  ];
  const items: LineMapPage['items'] = [];
  for (const line of lines) {
    sync.push(`(1,${line.box}:${at(72, line.y)}:${pt(300)},${pt(8)},${pt(2)}`);
    let x = 72;
    for (const word of line.words) {
      const width = 5 * word.t.length;
      sync.push(`x1,${word.line}:${at(x, line.y)}`, `g1,${word.line}:${at(x + width, line.y)}`);
      items.push({ str: word.t, transform: [10, 0, 0, 10, x, HEIGHT - line.y], width, height: 10 });
      x += width + 3;
    }
    sync.push(')');
  }
  sync.push(']', '}1', 'Postamble:', '');
  return lineMap({
    revision: 'rev',
    sync: parseSyncTeX(sync.join('\n')),
    pages: [{ view: [0, 0, 612, HEIGHT], items }],
    texts: { 'main.tex': src },
  });
}

// Two paragraphs, the first on three lines (its last word in \emph), the second on one.
const SRC = 'Alpha beta gamma delta\nepsilon zeta eta \\emph{theta}\n\nNext para here and there.\n';
const LINES: TLine[] = [
  { y: 100, box: 3, words: [w('Alpha', 1), w('beta', 1), w('gamma', 1)] },
  { y: 112, box: 3, words: [w('delta', 1), w('epsilon', 2), w('zeta', 2)] },
  { y: 124, box: 3, words: [w('eta', 3), w('theta', 3)] },
  {
    y: 148,
    box: 5,
    words: [w('Next', 4), w('para', 4), w('here', 4), w('and', 4), w('there.', 4)],
  },
];
const MAP = built(SRC, LINES);

/** The text blocks of a source as the view gives them, named by their first word. */
function here(src: string): Here<string>[] {
  const out: Here<string>[] = [];
  for (const b of parse(src).blocks) {
    if (b.body.kind === 'para')
      out.push({
        node: b.body.text.trim().split(/\s/)[0],
        text: b.body.text,
        pieces: b.body.pieces,
        start: b.start,
      });
  }
  return out;
}

/** The editor content of a source's paragraph, as the projection shows it. */
function shownText(h: Here<string>) {
  let s = '';
  for (const p of h.pieces)
    if (p.k === 'text') s += h.text.slice(p.s, p.e);
    else if (p.k === 'ws' || p.k === 'esc') s += ' ';
    else if (p.k === 'atom') s += '\ufffc';
  return s;
}

describe('carry', () => {
  test("a block's printed span is where the worker hashed it (an \\emph's brace is not in it)", () => {
    const [a, b] = here(SRC);
    expect(printedSpan(a.text, a.pieces, a.start)).toEqual({
      from: MAP.blocks[0].from,
      to: MAP.blocks[0].to,
    });
    expect(MAP.blocks[0].to).toBe(SRC.indexOf('theta') + 5);
    expect(printedSpan(b.text, b.pieces, b.start)).toEqual({
      from: MAP.blocks[1].from,
      to: MAP.blocks[1].to,
    });
  });

  test('unchanged text: every exact block is carried, its ends where the lines begin', () => {
    const blocks = here(SRC);
    const carried = carry(MAP.blocks, blocks, 'main.tex');
    expect(carried.map((c) => c.node)).toEqual(['Alpha', 'Next']);
    const shown = shownText(blocks[0]);
    const ends = carried[0].ends.map((e) => e.to);
    // Line 2 begins at "delta" (after a space), line 3 at "eta" (after the source's line end).
    expect(ends).toEqual([shown.indexOf('delta'), shown.indexOf(' eta ') + 1]);
    expect(carried[1].ends).toEqual([]);
  });

  test('an edited block is not carried; the others are, wherever the edit moved them', () => {
    const edited = SRC.replace('Next para', 'Next long para');
    expect(carry(MAP.blocks, here(edited)).map((c) => c.node)).toEqual(['Alpha']);
    // A paragraph put in before both: both are carried, moved.
    const before = `Brand new words come first.\n\n${SRC}`;
    const carried = carry(MAP.blocks, here(before));
    expect(carried.map((c) => c.node).sort()).toEqual(['Alpha', 'Next']);
    const alpha = here(before).find((h) => h.node === 'Alpha')!;
    expect(carried.find((c) => c.node === 'Alpha')!.ends[0].to).toBe(
      shownText(alpha).indexOf('delta'),
    );
  });

  test('the same text twice, once less now: neither is carried (it could be either)', () => {
    const twice = `${SRC}\nNext para here and there.\n`;
    const map = built(twice, [
      ...LINES,
      {
        y: 172,
        box: 7,
        words: [w('Next', 6), w('para', 6), w('here', 6), w('and', 6), w('there.', 6)],
      },
    ]);
    expect(map.blocks.filter((b) => b.confidence === 'exact')).toHaveLength(3);
    expect(carry(map.blocks, here(twice)).map((c) => c.node)).toEqual(['Alpha', 'Next', 'Next']);
    expect(carry(map.blocks, here(SRC)).map((c) => c.node)).toEqual(['Alpha']);
  });

  test('only exact blocks of this file are carried', () => {
    const partial = {
      ...MAP,
      blocks: MAP.blocks.map((b) => ({ ...b, confidence: 'partial' as const, lines: [] })),
    };
    expect(carry(partial.blocks, here(SRC))).toEqual([]);
    expect(carry(MAP.blocks, here(SRC), 'other.tex')).toEqual([]);
  });

  test('a content offset counts what the editor shows of each piece', () => {
    const [a] = here(SRC);
    const shown = shownText(a);
    for (const word of ['Alpha', 'delta', 'epsilon', 'eta', 'theta'])
      expect(contentOffset(a.pieces, a.text.indexOf(word))).toBe(shown.indexOf(word));
  });
});

// ---------------------------------------------------------------- Pinned lines

// Every character 7 px wide, a space 3 px.
const measure: Measure = (text) => [...text].reduce((s, c) => s + (c === ' ' ? 3 : 7), 0);
const para = (text: string): Para => ({ text, runs: [{ from: 0, to: text.length, font: 'f' }] });
const set: Setting = { width: 200, indent: 14, justify: true };
const NO_SPLIT: LineSetting = {
  soft: true,
  split: false,
  width: 200,
  jumpBefore: () => null,
  column: () => 0,
};

describe('pinnedLines', () => {
  test("lines end where TeX's do, justified to the column but the last", () => {
    const p = para('one two three four five six seven');
    const ends = [
      { to: 14, hyphen: false },
      { to: 24, hyphen: false },
    ];
    const lines = pinnedLines(p, ends, set, measure)!;
    expect(lines.map((l) => p.text.slice(l.from, l.to))).toEqual([
      'one two three ',
      'four five ',
      'six seven',
    ]);
    expect(lines.map((l) => l.trail)).toEqual([1, 1, 0]);
    // The first line fills the width less the indent; the second the whole width.
    const filled = (i: number) => {
      const l = lines[i];
      const gaps = p.text.slice(l.from, l.to - l.trail).split(' ').length - 1;
      return l.natural + l.space * gaps;
    };
    expect(filled(0)).toBeCloseTo(200 - 14 - 0.02, 5);
    expect(filled(1)).toBeCloseTo(200 - 0.02, 5);
    expect(lines[2].space).toBe(0);
  });

  test('a hyphenated end is inside a word, and is drawn with its hyphen', () => {
    const p = para('alpha beta gamma');
    const lines = pinnedLines(p, [{ to: 13, hyphen: true }], set, measure)!;
    expect(lines[0]).toMatchObject({ from: 0, to: 13, trail: 0, hyphen: true });
    expect(lines[0].natural).toBe(measure('alpha beta ga', 'f') + measure('-', 'f'));
  });

  test('a line set wider than its column is shrunk, its spaces by at most half a space and its letters by a quarter of one more (F27-SQUEEZE)', () => {
    const p = para('aaaaaaaaaaaaa bbbbbbbbbbbbb cccc dd');
    const lines = pinnedLines(
      p,
      [{ to: 33, hyphen: false }],
      { ...set, width: 150, indent: 0 },
      measure,
    )!;
    expect(lines[0].natural).toBeGreaterThan(150);
    // Three quarters of a space in all, as before (G1-F18): half from each space, and a quarter
    // of each (two gaps, 1.5 px) from its 32 characters.
    expect(lines[0].space).toBe(-1.5);
    expect(lines[0].squeeze).toBe(1.5);
    expect(lines[0].letter).toBeCloseTo(-1.5 / 32, 9);
  });

  test('F27-SQUEEZE: a line that needs more than half its spaces draws them at half, takes the rest off its letters, and is counted', () => {
    // "aaaaaaaaaa bbbbbbbbbb cccccccccc" is 216 px, with two gaps of 3 px. In 211.52 px (less the
    // 0.02 px a line keeps at its end) it must give up 4.5 px: three quarters of each space.
    const p = para('aaaaaaaaaa bbbbbbbbbb cccccccccc dd');
    const at = { ...set, width: 211.52, indent: 0 };
    const lines = pinnedLines(p, [{ to: 33, hyphen: false }], at, measure)!;
    const [line] = lines;
    // Before, its spaces were drawn at a quarter of a space (-2.25 px of 3) and the words ran
    // together. Now never below half a space.
    expect(line.space).toBe(-1.5);
    // The other 1.5 px come off its 32 characters (letter spacing is after each, spaces too).
    expect(line.squeeze).toBeCloseTo(1.5, 9);
    expect(line.letter).toBeCloseTo(-1.5 / 32, 9);
    // As drawn it fills its column, and no more: TeX's break stands.
    expect(line.natural + 2 * line.space + 32 * line.letter!).toBeCloseTo(211.5, 6);
    expect(tooWide(p, lines, at)).toBe(false);
    // The status counts it ("Approximate"): the line is not drawn as the PDF has it.
    expect(squeezedLine(p, lines, measure)).toBe(0);
    // Drawn with that letter spacing, on its text only.
    const styles = lineDecorations(0, lines, NO_SPLIT, p)
      .map((d) => (d as unknown as { type: { attrs?: { style?: string } } }).type.attrs?.style)
      .filter(Boolean);
    expect(styles).toContain('word-spacing:-1.500px;letter-spacing:-0.047px');
    // A line that needs no more than half its spaces is drawn as before, and not counted.
    const loose = pinnedLines(p, [{ to: 33, hyphen: false }], { ...at, width: 213.5 }, measure)!;
    expect(loose[0].space).toBeCloseTo(-1.26, 9);
    expect(loose[0].squeeze ?? 0).toBe(0);
    expect(loose[0].letter ?? 0).toBe(0);
    expect(squeezedLine(p, loose, measure)).toBe(-1);
  });

  test('lines too wide for their room even shrunk are too wide: the block is not pinned (G1-F18)', () => {
    // "aaaaaaaaaaaaa bbbbbbbbbbbbb cccc" is 216 px with two gaps, each of which may give 2.25 px.
    const p = para('aaaaaaaaaaaaa bbbbbbbbbbbbb cccc dd');
    const ends = [{ to: 33, hyphen: false }];
    const at = (width: number) => ({ ...set, width, indent: 0 });
    const fits = pinnedLines(p, ends, at(212), measure)!;
    // 4.02 px to give: 3 from its spaces (half of each), 1.02 from its letters (F27-SQUEEZE).
    expect(fits[0].space).toBe(-1.5);
    expect(fits[0].squeeze).toBeCloseTo(1.02, 5);
    expect(tooWide(p, fits, at(212))).toBe(false);
    // 1 px less room: shrunk by all it may be, it is still half a pixel wider than the column.
    const over = pinnedLines(p, ends, at(211), measure)!;
    expect(over[0].space).toBe(-1.5);
    expect(over[0].squeeze).toBe(1.5);
    expect(tooWide(p, over, at(211))).toBe(true);
    // The first line's room is less its indent; the last line too may be too wide.
    expect(tooWide(p, fits, { ...at(212), indent: 14 })).toBe(true);
    const last = pinnedLines(p, [], at(200), measure)!;
    expect(tooWide(p, last, at(200))).toBe(true);
    expect(tooWide(p, last, at(260))).toBe(false);
  });

  test('ends this text cannot have are refused: the block is then not pinned', () => {
    const p = para('one two three');
    expect(pinnedLines(p, [{ to: 3, hyphen: false }], set, measure)).toBeNull(); // starts with a space
    expect(pinnedLines(p, [{ to: 4, hyphen: true }], set, measure)).toBeNull(); // hyphen after a space
    expect(
      pinnedLines(
        p,
        [
          { to: 8, hyphen: false },
          { to: 8, hyphen: false },
        ],
        set,
        measure,
      ),
    ).toBeNull();
    expect(pinnedLines(p, [{ to: 13, hyphen: false }], set, measure)).toBeNull(); // an empty last line
    expect(pinnedLines(p, [], set, measure)!).toHaveLength(1);
  });
});

// ---------------------------------------------------------------- The status

const build = (id: string, more: Partial<Build> = {}): Build => ({
  id,
  status: 'succeeded',
  createdAt: '2026-12-04T10:00:00Z',
  finishedAt: '2026-12-04T10:00:01Z',
  diagnostics: [],
  timedOut: false,
  cached: false,
  hasPdf: true,
  stale: false,
  revisionId: `r-${id}`,
  ...more,
});
const URL = '/projects/p/builds';
const heard = (latest: Build | null, lastGood: Build | null = latest): Heard => ({
  url: URL,
  latest,
  lastGood: lastGood?.status === 'succeeded' ? lastGood : null,
});

// ---------------------------------------------------------------- The settler

/** A view, a network and a clock, all moved by hand. */
function rig(src0 = SRC) {
  // What the last test's build pane heard is not this one's.
  heardBuilds(null);
  resetPdf();
  let src = src0;
  let t = 0;
  const pins = new Map<string, Pin>();
  const applied: { build: string; pinned: string[]; unpinned: string[] }[] = [];
  const builts: string[][] = [];
  /** The blocks the view knows the build saw, as its layout reads them (features/settle.ts). */
  const known = new Set<string>();
  /** Blocks of the view a map does not have (a heading, a picture): the build saw them too. */
  const boxes: string[] = [];
  const answers = new Map<string, { status: number; body?: unknown }>();
  const asked: string[] = [];
  let timers: { at: number; fn: () => void }[] = [];
  let frames: (() => void)[] = [];
  let caret: string | null = null;
  let lastKey = -Infinity;
  let busy = false;
  const deps: SettleDeps = {
    fetch: async (url) => {
      asked.push(url);
      const a = answers.get(url) ?? { status: 202 };
      return { status: a.status, json: async () => structuredClone(a.body) };
    },
    later: (fn, ms) => {
      const timer = { at: t + ms, fn };
      timers.push(timer);
      return () => void (timers = timers.filter((x) => x !== timer));
    },
    frame: (fn) => void frames.push(fn),
    now: () => t,
  };
  const s = settler<string>(
    {
      here: () => here(src),
      path: () => 'main.tex',
      caret: () => caret,
      busy: () => busy,
      lastKey: () => lastKey,
      pins,
      apply(changes, b) {
        const pinned: string[] = [];
        const unpinned: string[] = [];
        for (const [node, pin] of changes) {
          if (pin) {
            pins.set(node, pin);
            pinned.push(node);
          } else {
            pins.delete(node);
            unpinned.push(node);
          }
        }
        applied.push({ build: b, pinned, unpinned });
      },
      built(blocks) {
        builts.push([...blocks]);
        const had = known.size;
        for (const node of [...blocks, ...boxes]) known.add(node);
        return known.size > had;
      },
    },
    deps,
  );
  /** Let the network answer and the frames run, the clock moved on by `ms`, timer by timer. */
  const settleDown = async () => {
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 0));
      const f = frames;
      frames = [];
      for (const fn of f) fn();
    }
  };
  const run = async (ms = 0) => {
    const end = t + ms;
    await settleDown();
    for (;;) {
      const next = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      timers = timers.filter((x) => x !== next);
      t = Math.max(t, next.at);
      next.fn();
      await settleDown();
    }
    t = end;
    await settleDown();
  };
  return {
    s,
    pins,
    applied,
    builts,
    asked,
    answer: (b: string, status: number, body?: unknown) =>
      answers.set(`${URL}/${b}/lines`, { status, body }),
    edit: (next: string) => {
      src = next;
      textChanged();
    },
    key: (on: string) => {
      caret = on;
      lastKey = t;
    },
    setBusy: (on: boolean) => void (busy = on),
    /** The view has a block no map has (a picture, say). */
    box: (name: string) => void boxes.push(name),
    run,
    /** What the status says, for a page with nothing else unlike the PDF (honest.ts). */
    status: () =>
      pageStatus({
        pdf: pdfNow(),
        latest: builds()?.latest?.id ?? null,
        settled: s.settled(),
        caughtUp: true,
        reading: false,
        unlike: [],
      }).words,
  };
}

describe('the settler', () => {
  test('a map not made yet is asked for again; once it comes, the page is pinned and matches', async () => {
    const r = rig();
    r.answer('b1', 202);
    heardBuilds(heard(build('b1')));
    await r.run(100);
    expect(r.status()).toBe(BUILDING);
    expect(r.applied).toEqual([]);
    r.answer('b1', 200, MAP);
    await r.run(300);
    expect(r.applied).toEqual([{ build: 'b1', pinned: ['Alpha', 'Next'], unpinned: [] }]);
    expect(r.status()).toBe(MATCHES);
    expect(r.s.settled()).toBe('b1');
    // Heard again, nothing new: asked no more, applied no more.
    const asked = r.asked.length;
    heardBuilds(heard(build('b1')));
    await r.run(1000);
    expect(r.asked.length).toBe(asked);
    expect(r.applied).toHaveLength(1);
    r.s.stop();
  });

  test('a paragraph typed in during the build is not pinned, and the page is ahead until the next', async () => {
    const r = rig();
    heardBuilds(heard(build('b1', { status: 'queued' }), null));
    await r.run();
    expect(r.status()).toBe(BUILDING);
    // Typed while b1 builds: b1 read the text before it.
    r.edit(SRC.replace('Next para', 'Next long para'));
    r.answer('b1', 200, MAP);
    heardBuilds(heard(build('b1')));
    await r.run();
    expect(r.applied).toEqual([{ build: 'b1', pinned: ['Alpha'], unpinned: [] }]);
    expect(r.status()).toBe(AHEAD);
    // The next build read it: pinned now too.
    const map2 = built(SRC.replace('Next para', 'Next long para'), [
      ...LINES.slice(0, 3),
      {
        y: 148,
        box: 5,
        words: [
          w('Next', 4),
          w('long', 4),
          w('para', 4),
          w('here', 4),
          w('and', 4),
          w('there.', 4),
        ],
      },
    ]);
    r.answer('b2', 200, map2);
    heardBuilds(heard(build('b2')));
    await r.run();
    expect(r.applied.at(-1)).toEqual({ build: 'b2', pinned: ['Next'], unpinned: [] });
    expect(r.status()).toBe(MATCHES);
    r.s.stop();
  });

  test("a newer build heard while an older one's map is awaited: only the newer is applied", async () => {
    const r = rig();
    heardBuilds(heard(build('b1')));
    await r.run(100);
    r.answer('b2', 200, MAP);
    heardBuilds(heard(build('b2')));
    // b1's map arrives late: it is not applied over b2's.
    r.answer('b1', 200, MAP);
    await r.run(1000);
    expect(r.applied.map((a) => a.build)).toEqual(['b2']);
    expect(r.s.settled()).toBe('b2');
    r.s.stop();
  });

  test('the caret block is held back while keys arrive, and pinned once it is left alone', async () => {
    const r = rig();
    r.key('Alpha');
    r.answer('b1', 200, MAP);
    heardBuilds(heard(build('b1')));
    // Not in a keystroke's frame: in the first pause between keys.
    await r.run(QUIET_MS - 50);
    expect(r.applied).toEqual([]);
    await r.run(50);
    expect(r.applied).toEqual([{ build: 'b1', pinned: ['Next'], unpinned: [] }]);
    expect(r.pins.has('Alpha')).toBe(false);
    // Still typing (but not changing the text): still held.
    await r.run(HOLD_MS / 2);
    r.key('Alpha');
    await r.run(HOLD_MS / 2);
    expect(r.pins.has('Alpha')).toBe(false);
    // Left alone for a second.
    await r.run(HOLD_MS * 2);
    expect(r.pins.has('Alpha')).toBe(true);
    r.s.stop();
  });

  test('while an input method composes the caret block is held, whenever the last key was', async () => {
    const r = rig();
    r.key('Next');
    r.setBusy(true);
    r.answer('b1', 200, MAP);
    heardBuilds(heard(build('b1')));
    await r.run(HOLD_MS * 3);
    expect(r.pins.has('Next')).toBe(false);
    expect(r.pins.has('Alpha')).toBe(true);
    r.setBusy(false);
    await r.run(HOLD_MS * 2);
    expect(r.pins.has('Next')).toBe(true);
    r.s.stop();
  });

  test('a build with no map, or one this page cannot read, pins nothing and unpins what it no longer proves', async () => {
    const r = rig();
    r.answer('b1', 200, MAP);
    heardBuilds(heard(build('b1')));
    await r.run();
    expect([...r.pins.keys()].sort()).toEqual(['Alpha', 'Next']);
    // b2's map says "Next" is partial: it goes back to the breaker's lines.
    r.answer('b2', 200, {
      ...MAP,
      blocks: [MAP.blocks[0], { ...MAP.blocks[1], confidence: 'partial', lines: [] }],
    });
    heardBuilds(heard(build('b2')));
    await r.run();
    expect(r.applied.at(-1)).toEqual({ build: 'b2', pinned: [], unpinned: ['Next'] });
    // b3 has none at all: nothing is applied, and the page matches the PDF's text.
    r.answer('b3', 404);
    heardBuilds(heard(build('b3')));
    await r.run();
    expect(r.applied).toHaveLength(2);
    expect(r.status()).toBe(MATCHES);
    r.answer('b4', 200, { v: 2, junk: true });
    heardBuilds(heard(build('b4')));
    await r.run();
    expect(r.applied).toHaveLength(2);
    expect(r.s.settled()).toBe('b4');
    r.s.stop();
  });

  test('a map whose block was edited since is never pinned to it, whatever the order', async () => {
    // Every interleaving of: the build heard, the map answered, the block edited, a key.
    const steps = ['heard', 'answered', 'edited', 'key'] as const;
    const orders: (typeof steps)[number][][] = [];
    const permute = (left: (typeof steps)[number][], done: (typeof steps)[number][]) => {
      if (!left.length) return void orders.push(done);
      left.forEach((s, i) => permute([...left.slice(0, i), ...left.slice(i + 1)], [...done, s]));
    };
    permute([...steps], []);
    for (const order of orders) {
      const r = rig();
      const edited = SRC.replace('Next para', 'Next long para');
      for (const step of order) {
        if (step === 'heard') heardBuilds(heard(build('b1')));
        if (step === 'answered') r.answer('b1', 200, MAP);
        if (step === 'edited') r.edit(edited);
        if (step === 'key') r.key('Alpha');
        await r.run(50);
      }
      await r.run(HOLD_MS * 3);
      // The edited block is pinned only if its pin was made before the edit (a real view then
      // drops it with the block's old node; the rig names blocks by their first word).
      const before = (x: (typeof steps)[number]) => order.indexOf(x) < order.indexOf('edited');
      if (r.pins.has('Next'))
        expect(before('heard') && before('answered'), order.join(', ')).toBe(true);
      expect(r.pins.has('Alpha'), order.join(', ')).toBe(true);
      r.s.stop();
    }
  });
});

describe('what a build proves (G1-INV)', () => {
  test('every block the map proves, with the text block it was carried to', async () => {
    const r = rig();
    r.answer('b1', 200, MAP);
    heardBuilds(heard(build('b1')));
    await r.run(300);
    expect(r.s.proved()).toEqual([
      { node: 'Alpha', lines: 3, page: 1, from: MAP.blocks[0].from },
      { node: 'Next', lines: 1, page: 1, from: MAP.blocks[1].from },
    ]);
    r.s.stop();
  });

  test('a block the map proves that the text no longer has is carried to none', () => {
    const now = here(SRC.replace('Next para', 'Next long para'));
    expect(provedOf(MAP, carry(MAP.blocks, now, 'main.tex'), 'main.tex')).toEqual([
      { node: 'Alpha', lines: 3, page: 1, from: MAP.blocks[0].from },
      { node: null, lines: 1, page: 1, from: MAP.blocks[1].from },
    ]);
    // Another file's blocks are not this view's to show.
    expect(provedOf(MAP, [], 'other.tex')).toEqual([]);
  });
});

describe('where the build set the lines (G1-F1)', () => {
  test('a pin says where the build set each line; the blocks the build saw are told, an edited one not', async () => {
    const r = rig();
    r.edit(SRC.replace('Next para', 'Next long para'));
    r.answer('b1', 200, MAP);
    heardBuilds(heard(build('b1')));
    await r.run();
    expect(r.applied).toEqual([{ build: 'b1', pinned: ['Alpha'], unpinned: [] }]);
    // Page 1, the line boxes' left edge and baselines, in PDF points from the top left, and how
    // far into its box each line's first character is (no indent here: G1-F27).
    expect(r.pins.get('Alpha')!.lines).toEqual([
      { page: 1, x: 72, y: 100, width: 300, lead: 0 },
      { page: 1, x: 72, y: 112, width: 300, lead: 0 },
      { page: 1, x: 72, y: 124, width: 300, lead: 0 },
    ]);
    expect(r.builts).toEqual([['Alpha']]);
    r.s.stop();
  });

  test('a block the next build set lower, on the same line ends, is pinned again where it is now', async () => {
    const r = rig();
    r.answer('b1', 200, MAP);
    heardBuilds(heard(build('b1')));
    await r.run();
    expect(r.applied.at(-1)!.pinned).toEqual(['Alpha', 'Next']);
    // The same text, the second paragraph a line lower (something above it grew, say).
    const lower = built(SRC, [...LINES.slice(0, 3), { ...LINES[3], y: LINES[3].y + 12 }]);
    r.answer('b2', 200, lower);
    heardBuilds(heard(build('b2')));
    await r.run();
    expect(r.applied.at(-1)).toEqual({ build: 'b2', pinned: ['Next'], unpinned: [] });
    expect(r.pins.get('Next')!.lines).toEqual([{ page: 1, x: 72, y: 160, width: 300, lead: 0 }]);
    // And the same map once more changes nothing.
    r.answer('b3', 200, lower);
    heardBuilds(heard(build('b3')));
    await r.run();
    expect(r.applied).toHaveLength(2);
    r.s.stop();
  });

  test('a map that pins nothing new has the page laid out again for what it says the build saw', async () => {
    // The pictures' rectangles and the map arrive in either order. The layout sets a picture
    // where the build put it once the settler has said the build saw it (`built`); with the
    // layout made again only for new pins, a map that pinned nothing new and came after the
    // rectangles left the pictures where the flow had put them, and the lines after them on
    // other pages than the PDF's (pages-fidelity's "lines on their page": 17 of 18 in one run
    // of four, the map held to its rectangles).
    const r = rig();
    r.box('Title');
    const rects = { ...MAP, blocks: [] };
    r.answer('b1', 200, rects);
    heardBuilds(heard(build('b1')));
    await r.run();
    expect(r.builts).toEqual([[]]);
    expect(r.applied).toEqual([{ build: 'b1', pinned: [], unpinned: [] }]);
    expect(r.s.settled()).toBe('b1');
    // The next build says nothing new: nothing is laid out again.
    r.answer('b2', 200, rects);
    heardBuilds(heard(build('b2')));
    await r.run();
    expect(r.s.settled()).toBe('b2');
    expect(r.applied).toHaveLength(1);
    // A block new since (edited: a new node) that the next build saw: laid out again for it.
    r.box('Table');
    r.answer('b3', 200, rects);
    heardBuilds(heard(build('b3')));
    await r.run();
    expect(r.applied.at(-1)).toEqual({ build: 'b3', pinned: [], unpinned: [] });
    expect(r.applied).toHaveLength(2);
    r.s.stop();
  });

  test('an edited block is unpinned by the next settle, the others keep their pins', async () => {
    const r = rig();
    r.answer('b1', 200, MAP);
    heardBuilds(heard(build('b1')));
    await r.run();
    const alpha = r.pins.get('Alpha');
    // Edited after the build, before the next one's map: that block alone is let go.
    r.edit(SRC.replace('Next para', 'Next long para'));
    r.answer('b2', 200, MAP);
    heardBuilds(heard(build('b2')));
    await r.run();
    expect(r.applied.at(-1)).toEqual({ build: 'b2', pinned: [], unpinned: ['Next'] });
    expect(r.pins.get('Alpha')).toBe(alpha);
    expect(r.builts.at(-1)).toEqual(['Alpha']);
    r.s.stop();
  });
});
