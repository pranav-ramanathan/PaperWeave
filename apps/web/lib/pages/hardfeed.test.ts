// Where the hard blocks' pictures come from (hardfeed.ts, P31): the newest build with a PDF and its
// rectangles, swapped in only once the rectangles are there.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Rect } from './crops';
import { BUSY_MS, hardFeed, QUIET_MS } from './hardfeed';
import { type Heard, heardBuilds, RETRY_MS, settler } from './settle';

const rect = (n: number): Rect => ({
  file: 'main.tex',
  from: 0,
  to: 10,
  hash: `h${n}`,
  env: 'tikzpicture',
  n,
  page: 1,
  x: 0,
  y: 0,
  w: 10,
  h: 10,
});

type Row = { id: string; status: 'queued' | 'succeeded' | 'failed'; hasPdf: boolean };
const row = (id: string, status: Row['status'] = 'succeeded', hasPdf = status === 'succeeded') => ({
  id,
  status,
  hasPdf,
});

/** What the build pane hears when the build `id` is the newest, with a PDF. */
const heard = (id: string) =>
  ({ url: '/p/builds', latest: row(id), lastGood: row(id) }) as unknown as Heard;

/** A server that answers from `state`, and the urls it was asked. */
function server(state: {
  latest: Row | null;
  lastGood: Row | null;
  lines: Record<string, 'pending' | 'none' | 'truncated' | Rect[]>;
}) {
  const asked: string[] = [];
  const fake = (async (url: string) => {
    asked.push(url);
    if (url === '/p/builds')
      return Response.json({ latest: state.latest, lastGood: state.lastGood });
    const id = /builds\/([^/]+)\/lines/.exec(url)![1]!;
    const l = state.lines[id];
    if (l === 'pending') return Response.json({ pending: true }, { status: 202 });
    if (l === 'truncated') return new Response('{');
    if (l === 'none' || !l) return Response.json({ error: 'none' }, { status: 404 });
    return Response.json({ rects: l });
  }) as unknown as typeof fetch;
  return { asked, fake };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('document', {
    hidden: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('the newest build with a PDF, its rectangles, and where its PDF, log and .bbl are', async () => {
  const state = { latest: row('b1'), lastGood: row('b1'), lines: { b1: [rect(1)] } };
  const s = server(state);
  const feed = hardFeed({ url: '/p/builds', fetch: s.fake });
  await vi.advanceTimersByTimeAsync(10);
  const now = feed.current()!;
  expect(now).toMatchObject({
    build: 'b1',
    pdf: '/p/builds/b1/pdf',
    log: '/p/builds/b1/log',
    bbl: '/p/builds/b1/bbl',
    files: '/p/files',
    now: 'done',
  });
  expect(now.rects).toEqual([rect(1)]);
  feed.stop();
});

test('a newer build is not swapped in until its rectangles are made; the old ones stay, saying so', async () => {
  const state = {
    latest: row('b1'),
    lastGood: row('b1'),
    lines: { b1: [rect(1)], b2: 'pending' } as Record<string, 'pending' | 'none' | Rect[]>,
  };
  const s = server(state);
  const feed = hardFeed({ url: '/p/builds', fetch: s.fake });
  const told = vi.fn();
  feed.subscribe(told);
  await vi.advanceTimersByTimeAsync(10);
  state.latest = row('b2');
  state.lastGood = row('b2');
  await vi.advanceTimersByTimeAsync(QUIET_MS + 10);
  expect(feed.current()).toMatchObject({ build: 'b1', now: 'building' });
  // Asked again soon, not on the quiet clock.
  state.lines.b2 = [rect(2)];
  await vi.advanceTimersByTimeAsync(BUSY_MS + 10);
  expect(feed.current()).toMatchObject({ build: 'b2', now: 'done' });
  expect(feed.current()!.rects).toEqual([rect(2)]);
  expect(told).toHaveBeenCalledTimes(3);
  feed.stop();
});

test('a build that is running, or failed, says so and keeps the pictures of the last good one', async () => {
  const state = {
    latest: row('b1'),
    lastGood: row('b1'),
    lines: { b1: [rect(1)] } as Record<string, 'pending' | 'none' | Rect[]>,
  };
  const s = server(state);
  const feed = hardFeed({ url: '/p/builds', fetch: s.fake });
  await vi.advanceTimersByTimeAsync(10);
  state.latest = row('b2', 'queued');
  await vi.advanceTimersByTimeAsync(QUIET_MS + 10);
  expect(feed.current()).toMatchObject({ build: 'b1', now: 'building' });
  state.latest = row('b2', 'failed');
  await vi.advanceTimersByTimeAsync(BUSY_MS + 10);
  expect(feed.current()).toMatchObject({ build: 'b1', now: 'failed' });
  // The rectangles of a build are asked for once, not on every poll.
  expect(s.asked.filter((u) => u.endsWith('/lines'))).toHaveLength(1);
  feed.stop();
});

test('a build with no rectangles is not asked about again, and nothing is shown for it', async () => {
  const state = { latest: row('b1'), lastGood: row('b1'), lines: { b1: 'none' } as never };
  const s = server(state);
  const feed = hardFeed({ url: '/p/builds', fetch: s.fake });
  await vi.advanceTimersByTimeAsync(QUIET_MS * 3);
  expect(feed.current()).toBeNull();
  expect(s.asked.filter((u) => u.endsWith('/lines'))).toHaveLength(1);
  feed.stop();
});

test('a build heard by the build pane is asked for at once, not at the next tick (HARDFEED-POKE)', async () => {
  const state = {
    latest: row('b1'),
    lastGood: row('b1'),
    lines: { b1: [rect(1)], b2: [rect(2)] } as Record<string, 'pending' | 'none' | Rect[]>,
  };
  const s = server(state);
  // What the build pane hears, told when the test says.
  let hear: (h: Heard | null) => void = () => {};
  const builds = (tell: typeof hear) => {
    hear = tell;
    return () => {};
  };
  const feed = hardFeed({ url: '/p/builds', fetch: s.fake, builds });
  await vi.advanceTimersByTimeAsync(10);
  expect(feed.current()).toMatchObject({ build: 'b1' });
  state.latest = row('b2');
  state.lastGood = row('b2');
  const before = s.asked.length;
  hear(heard('b2'));
  // Only as long as the asking takes: no clock has run. What the pane heard is not asked again.
  await vi.advanceTimersByTimeAsync(0);
  expect(feed.current()).toMatchObject({ build: 'b2', now: 'done' });
  expect(s.asked.slice(before)).toEqual(['/p/builds/b2/lines']);
  // Hearing the build shown again asks nothing.
  const n = s.asked.length;
  hear(heard('b2'));
  await vi.advanceTimersByTimeAsync(0);
  expect(s.asked).toHaveLength(n);
  feed.stop();
});

test('rectangles not made yet when the build is heard are asked for again as the settler does', async () => {
  const state = {
    latest: row('b1'),
    lastGood: row('b1'),
    lines: { b1: [rect(1)], b2: 'pending' } as Record<string, 'pending' | 'none' | Rect[]>,
  };
  const s = server(state);
  let hear: (h: Heard | null) => void = () => {};
  const feed = hardFeed({
    url: '/p/builds',
    fetch: s.fake,
    builds: (tell) => {
      hear = tell;
      return () => {};
    },
  });
  await vi.advanceTimersByTimeAsync(10);
  state.latest = row('b2');
  state.lastGood = row('b2');
  hear(heard('b2'));
  await vi.advanceTimersByTimeAsync(0);
  expect(feed.current()).toMatchObject({ build: 'b1', now: 'building' });
  // Made: in hand within the settler's retry, not the busy clock.
  state.lines.b2 = [rect(2)];
  await vi.advanceTimersByTimeAsync(RETRY_MS + 10);
  expect(feed.current()).toMatchObject({ build: 'b2', now: 'done' });
  feed.stop();
});

test('the rectangle feed keeps its crop and polls again after a truncated map', async () => {
  const state = {
    latest: row('b1'),
    lastGood: row('b1'),
    lines: { b1: [rect(1)], b2: 'truncated' } as Record<string, 'truncated' | Rect[]>,
  };
  const { fake, asked } = server(state);
  const feed = hardFeed({ url: '/p/builds', fetch: fake });
  try {
    await vi.advanceTimersByTimeAsync(10);
    state.latest = state.lastGood = row('b2');
    feed.poke();
    await vi.advanceTimersByTimeAsync(10);
    expect(asked.filter((url) => url.endsWith('/b2/lines'))).toHaveLength(1);
    expect(feed.current()).toMatchObject({ build: 'b1', rects: [rect(1)] });
    state.lines.b2 = [rect(2)];
    await vi.advanceTimersByTimeAsync(QUIET_MS);
    expect(asked.filter((url) => url.endsWith('/b2/lines'))).toHaveLength(2);
    expect(feed.current()).toMatchObject({ build: 'b2', rects: [rect(2)] });
  } finally {
    feed.stop();
  }
});

const settlementResponseOrders = [
  'rectangles first',
  'rows first',
  'rectangles late',
  'line map unavailable',
  'line map body dropped',
] as const;

test.each(settlementResponseOrders)(
  'the first page keeps compatible rows and rectangles with %s',
  async (order) => {
    const retried = order === 'line map unavailable' || order === 'line map body dropped';
    const old = rect(1);
    const next = { ...rect(2), y: 20 };
    const state = {
      latest: row('b1'),
      lastGood: row('b1'),
      lines: { b1: [old], b2: 'pending' } as Record<string, 'pending' | Rect[]>,
    };
    const { fake } = server(state);
    const feed = hardFeed({ url: '/p/builds', fetch: fake, coordinated: true });
    let top = 20;
    const rendered: [number, number][] = [];
    const paint = () => {
      const box = feed.current()?.rects[0];
      const previous = rendered.at(-1);
      if (box && (previous?.[0] !== top || previous[1] !== box.y)) rendered.push([top, box.y]);
    };
    feed.subscribe((landed) => {
      if (!landed) paint();
    });
    let releaseRows = () => {};
    let requestedRows = 0;
    const s = settler<string>(
      {
        here: () => [],
        path: () => 'main.tex',
        caret: () => null,
        busy: () => false,
        lastKey: () => -Infinity,
        pins: new Map(),
        built: () => true,
        pictures: feed.landing,
        apply(_, build, rects) {
          top = build === 'b1' ? 20 : 0;
          if (rects) feed.landing?.land(build, rects);
          paint();
        },
      },
      {
        async fetch(url) {
          const second = url.endsWith('/b2/lines');
          if (second && retried) {
            if (++requestedRows === 1)
              return {
                status: order === 'line map unavailable' ? 503 : 200,
                json: async () => {
                  throw new TypeError('Connection closed while reading response body');
                },
              };
          } else if (second) {
            await new Promise<void>((resolve) => (releaseRows = resolve));
          }
          return {
            status: 200,
            json: async () => ({ v: 1, blocks: [], rects: [second ? next : old] }),
          };
        },
        later(fn, ms) {
          const timer = setTimeout(fn, ms);
          return () => clearTimeout(timer);
        },
        frame: (fn) => void setTimeout(fn, 0),
        now: () => Date.now(),
      },
    );
    try {
      heardBuilds(heard('b1'));
      await vi.advanceTimersByTimeAsync(10);
      expect(rendered).toEqual([[20, 0]]);
      state.latest = state.lastGood = row('b2');
      heardBuilds(heard('b2'));
      const releaseRectangles = () => {
        state.lines.b2 = [next];
        feed.poke();
      };
      if (order === 'rectangles first' || retried) releaseRectangles();
      else releaseRows();
      await vi.advanceTimersByTimeAsync(10);
      expect(rendered).toEqual([[20, 0]]);
      expect(s.settled()).toBe('b1');
      if (order === 'rectangles first') releaseRows();
      if (order === 'rows first') releaseRectangles();
      await vi.advanceTimersByTimeAsync((retried ? 4 : 1) * RETRY_MS + 10);
      if (retried) expect(requestedRows).toBe(2);
      expect(rendered).toEqual([
        [20, 0],
        [0, 20],
      ]);
      expect(s.settled()).toBe('b2');
      if (order === 'rectangles late') {
        releaseRectangles();
        await vi.advanceTimersByTimeAsync(10);
        expect(rendered).toEqual([
          [20, 0],
          [0, 20],
        ]);
      }
    } finally {
      s.stop();
      feed.stop();
      heardBuilds(null);
    }
  },
);

test('a terminal 404 map marks retained crops failed while 202 keeps them building', async () => {
  const state = {
    latest: row('b1'),
    lastGood: row('b1'),
    lines: { b1: [rect(1)], b2: 'pending' } as Record<string, 'pending' | 'none' | Rect[]>,
  };
  const { fake, asked } = server(state);
  const feed = hardFeed({ url: '/p/builds', fetch: fake });
  try {
    await vi.advanceTimersByTimeAsync(10);
    expect(feed.current()).toMatchObject({ build: 'b1', rects: [rect(1)], now: 'done' });
    // Build b2 temporarily returns 202: retained crops stay building.
    state.latest = state.lastGood = row('b2');
    feed.poke();
    await vi.advanceTimersByTimeAsync(10);
    expect(feed.current()).toMatchObject({ build: 'b1', rects: [rect(1)], now: 'building' });
    // Build b2 then returns terminal 404: retained crops are marked failed, not done or building.
    state.lines.b2 = 'none';
    await vi.advanceTimersByTimeAsync(RETRY_MS + 10);
    expect(feed.current()).toMatchObject({ build: 'b1', rects: [rect(1)], now: 'failed' });
    const askedB2 = asked.filter((u) => u.endsWith('/b2/lines')).length;
    // Subsequent polls do not re-fetch b2/lines and keep retained crops marked failed.
    await vi.advanceTimersByTimeAsync(QUIET_MS + 10);
    expect(asked.filter((u) => u.endsWith('/b2/lines')).length).toBe(askedB2);
    expect(feed.current()).toMatchObject({ build: 'b1', rects: [rect(1)], now: 'failed' });
    // A later build with valid rectangles replaces the retained crops cleanly.
    state.latest = state.lastGood = row('b3');
    state.lines.b3 = [rect(3)];
    feed.poke();
    await vi.advanceTimersByTimeAsync(10);
    expect(feed.current()).toMatchObject({ build: 'b3', rects: [rect(3)], now: 'done' });
  } finally {
    feed.stop();
  }
});
