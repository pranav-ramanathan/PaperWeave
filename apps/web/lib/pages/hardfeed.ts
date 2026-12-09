// Where the hard blocks' pictures come from (DESIGN 4.6): the paper's newest build that has a PDF
// and the rectangles the worker found in it. Pages has no PDF pane to borrow them from, so it asks
// for the builds itself, as the build pane does (lib/autobuild.ts), but only for what it draws:
//
// - `/builds`: the newest build, and the newest with a PDF;
// - `/builds/<id>/lines`: the rectangles of that one (202 while the worker is still making them).
//
// A build's picture is not swapped in before its rectangles are here: until then the pictures
// of the build before stay, and say so (`now` is 'building'). Reading only; nothing is written.
//
// The feed asks on a clock of its own, and also at once when the build pane hears of a build with
// a PDF other than the one shown (`onBuilds`, the word the rest of Pages settles on): the blocks
// are drawn as their LaTeX, taller, only for as long as the asking takes, not until the next tick.
// Rectangles not made yet are asked for again as soon as the settler asks for the build's lines.
import { whileShown } from '../shown';
import type { BuildNow, Rect } from './crops';
import { type Heard, onBuilds, RETRY_MS, SOON_MS } from './settle';

/** The build the pictures are cut from. */
export type HardBuild = {
  build: string;
  /** Where its PDF is read from, its log, and the bibliography it read (its .bbl; 404 if none). */
  pdf: string;
  log: string;
  bbl: string;
  /** Where the paper's files are opened (`<files>/<id>?line=<n>`). */
  files: string;
  rects: Rect[];
  /** How the newest build stands: running, done, or failed. */
  now: BuildNow;
};

export type HardFeed = {
  current(): HardBuild | null;
  /** Called after `current()` changed. Returns how to stop. */
  subscribe(tell: () => void): () => void;
  /** Ask now (after an edit, say), and not only on the clock. */
  poke(): void;
  stop(): void;
};

type BuildRow = { id: string; status: 'queued' | 'succeeded' | 'failed'; hasPdf: boolean };
type Builds = { latest: BuildRow | null; lastGood: BuildRow | null };

/**
 * How often to ask while a build is running or its rectangles are awaited, and when quiet.
 * Rectangles answered "not made yet" are asked for every `RETRY_MS` for `SOON_MS` (settle.ts), and
 * every `BUSY_MS` after that until they come.
 */
export const BUSY_MS = 1500;
export const QUIET_MS = 5000;

export function hardFeed(o: {
  url: string;
  fetch?: typeof fetch;
  /** Where the builds are heard from; the build pane's, unless a test says otherwise. */
  builds?: (tell: (h: Heard | null) => void) => () => void;
}): HardFeed {
  const get: typeof fetch = o.fetch ?? ((...a) => fetch(...a));
  const tell = new Set<() => void>();
  let shown: HardBuild | null = null;
  // The build whose rectangles are being waited for, and those it has none of.
  let wanted: string | null = null;
  const without = new Set<string>();
  let busy = true;
  /** When the rectangles of `wanted` were first answered "not made yet" (0: they were not). */
  let pendingSince = 0;

  const set = (next: HardBuild) => {
    const a = shown;
    if (
      a &&
      a.build === next.build &&
      a.now === next.now &&
      a.rects === next.rects &&
      a.log === next.log
    )
      return;
    shown = next;
    for (const t of [...tell]) t();
  };

  async function work() {
    const res = await get(o.url, { cache: 'no-store' }).catch(() => null);
    if (!res || res.status === 404) return undefined;
    if (!res.ok) return undefined;
    const { latest, lastGood } = (await res.json()) as Builds;
    busy = latest?.status === 'queued';
    const now: BuildNow =
      latest?.status === 'queued' ? 'building' : latest?.status === 'failed' ? 'failed' : 'done';
    // The same build as shown: only how the newest stands may have changed.
    if (lastGood && shown && shown.build === lastGood.id) {
      set({ ...shown, now });
      return undefined;
    }
    if (!lastGood || without.has(lastGood.id)) {
      if (shown) set({ ...shown, now });
      return undefined;
    }
    if (wanted !== lastGood.id) pendingSince = 0;
    wanted = lastGood.id;
    const lines = await get(`${o.url}/${lastGood.id}/lines`, { cache: 'no-store' }).catch(
      () => null,
    );
    if (wanted !== lastGood.id) return undefined;
    if (lines?.status === 202) {
      // Not made yet: what is shown stays, until it is.
      busy = true;
      pendingSince ||= Date.now();
      if (shown) set({ ...shown, now: 'building' });
      return undefined;
    }
    pendingSince = 0;
    if (!lines?.ok) {
      if (lines?.status === 404) without.add(lastGood.id);
      if (shown) set({ ...shown, now });
      return undefined;
    }
    const body = (await lines.json()) as { rects?: Rect[] };
    set({
      build: lastGood.id,
      pdf: `${o.url}/${lastGood.id}/pdf`,
      log: `${o.url}/${lastGood.id}/log`,
      bbl: `${o.url}/${lastGood.id}/bbl`,
      files: o.url.replace(/\/builds$/, '/files'),
      rects: body.rects ?? [],
      now,
    });
    return undefined;
  }

  // A build with a PDF not shown yet, heard: asked for now, not at the next tick. (What was heard
  // before the feed started is not: it asks as it starts.)
  let ask = () => {};
  const off = (o.builds ?? onBuilds)((h) => {
    const last = h?.lastGood;
    const good = last?.status === 'succeeded' && last.hasPdf ? last.id : null;
    if (good && good !== shown?.build && !without.has(good)) ask();
  });
  const soon = () => pendingSince > 0 && Date.now() - pendingSince < SOON_MS;
  const stop = whileShown(work, () => (soon() ? RETRY_MS : busy ? BUSY_MS : QUIET_MS));
  ask = stop.now;
  return {
    current: () => shown,
    subscribe(t) {
      tell.add(t);
      return () => void tell.delete(t);
    },
    poke: () => stop.now(),
    stop() {
      off();
      stop();
      tell.clear();
    },
  };
}
