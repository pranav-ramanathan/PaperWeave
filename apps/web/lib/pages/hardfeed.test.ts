// Where the hard blocks' pictures come from (hardfeed.ts, P31): the newest build with a PDF and its
// rectangles, swapped in only once the rectangles are there.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Rect } from './crops';
import { BUSY_MS, hardFeed, QUIET_MS } from './hardfeed';
import { type Heard, RETRY_MS } from './settle';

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
  lines: Record<string, 'pending' | 'none' | Rect[]>;
}) {
  const asked: string[] = [];
  const fake = (async (url: string) => {
    asked.push(url);
    if (url === '/p/builds')
      return Response.json({ latest: state.latest, lastGood: state.lastGood });
    const id = /builds\/([^/]+)\/lines/.exec(url)![1]!;
    const l = state.lines[id];
    if (l === 'pending') return Response.json({ pending: true }, { status: 202 });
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
  hear(heard('b2'));
  // Only as long as the asking takes: no clock has run.
  await vi.advanceTimersByTimeAsync(0);
  expect(feed.current()).toMatchObject({ build: 'b2', now: 'done' });
  expect(s.asked.slice(-2)).toEqual(['/p/builds', '/p/builds/b2/lines']);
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
