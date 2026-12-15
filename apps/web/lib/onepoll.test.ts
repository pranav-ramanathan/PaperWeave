// An editor in Pages has two pollers of the paper's builds: the build pane's (autobuild.ts) and the
// hard blocks' feed (pages/hardfeed.ts). They share one request per interval, and each still hears
// every new build, no later than it did asking on its own.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { autobuild, QUIET_EVERY_MS } from './autobuild';
import { hardFeed, QUIET_MS } from './pages/hardfeed';
import { heardBuilds } from './pdfstate';

const L = 30; // a request's round trip
const url = '/projects/p/builds';
const row = (id: string) => ({
  id,
  status: 'succeeded',
  hasPdf: true,
  stale: false,
  revisionId: `r-${id}`,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('document', {
    hidden: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  });
});
afterEach(() => {
  heardBuilds(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('an idle Pages editor asks for the builds 12 times a minute, and both hear every new build', async () => {
  let newest = row('b1');
  const gets: number[] = [];
  vi.stubGlobal('fetch', async (u: string, init?: { method?: string }) => {
    await new Promise((r) => setTimeout(r, L));
    if (init?.method === 'POST') throw new Error('nothing is built here');
    if (u.endsWith('/lines')) return Response.json({ rects: [] });
    gets.push(Date.now());
    return Response.json({ latest: newest, lastGood: newest, edits: '1', review: '' });
  });
  // When each first heard of each build.
  const pane = new Map<string, number>();
  const feedSaw = new Map<string, number>();
  const made = autobuild({
    url,
    canBuild: false,
    heard: (next) => {
      if (next.latest && !pane.has(next.latest.id)) pane.set(next.latest.id, Date.now());
      heardBuilds({ url, latest: next.latest, lastGood: next.lastGood });
    },
    problem: () => {},
    paused: () => {},
  });
  const feed = hardFeed({ url });
  feed.subscribe(() => {
    const b = feed.current()?.build;
    if (b && !feedSaw.has(b)) feedSaw.set(b, Date.now());
  });

  // Each asks out of turn once (an edit, the box ticked): their clocks come back together.
  await vi.advanceTimersByTimeAsync(3_300);
  feed.poke();
  await vi.advanceTimersByTimeAsync(4_800);
  made.setAuto(false);
  await vi.advanceTimersByTimeAsync(6_900);
  const t0 = Date.now();
  const from = gets.length;
  // New builds land now and then; each poller must hear each within its own quiet interval.
  const landed = new Map<string, number>();
  for (const [at, id] of [
    [7_300, 'b2'],
    [21_100, 'b3'],
    [44_700, 'b4'],
  ] as const) {
    setTimeout(() => {
      newest = row(id);
      landed.set(id, Date.now());
    }, at);
  }
  await vi.advanceTimersByTimeAsync(60_000);
  const minute = gets.slice(from).filter((t) => t < t0 + 60_000);
  made.stop();
  feed.stop();

  expect(minute.length).toBe(12);
  for (const id of ['b2', 'b3', 'b4']) {
    const at = landed.get(id)!;
    expect(pane.get(id)! - at).toBeLessThanOrEqual(QUIET_EVERY_MS + 2 * L);
    expect(feedSaw.get(id)! - at).toBeLessThanOrEqual(QUIET_MS + 2 * L);
  }
});
