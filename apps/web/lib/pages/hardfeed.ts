// Where the hard blocks' pictures come from (DESIGN 4.6): the paper's newest build that has a PDF
// and the rectangles the worker found in it. Pages has no PDF pane to borrow them from, so it asks
// for the builds itself, as the build pane does (lib/autobuild.ts), but only for what it draws:
//
// - `/builds`: the newest build, and the newest with a PDF;
// - `/builds/<id>/lines`: the rectangles of that one (202 while the worker is still making them).
//
// Until the build lands, the previous pictures stay, and say so (`now` is 'building').
//
// The feed asks on a clock of its own, and also at once when the build pane hears of a build with
// a PDF other than the one shown (`onBuilds`, the word the rest of Pages settles on): the blocks
// are drawn as their LaTeX, taller, only for as long as the asking takes, not until the next tick.
// Rectangles not made yet are asked for again as soon as the settler asks for the build's lines.
import { together, whileShown } from '../shown';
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

export type HardLanding = {
  ready(build: string): boolean;
  /** Publish in the layout that applies this build's pins. */
  land(build: string, fallback: Rect[]): void;
};

export type HardFeed = {
  current(): HardBuild | null;
  /** True in the listener when the layout applying the build is already scheduled. */
  subscribe(tell: (landed: boolean) => void): () => void;
  landing?: HardLanding;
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
  coordinated?: boolean;
  /** Where the builds are heard from; the build pane's, unless a test says otherwise. */
  builds?: (tell: (h: Heard | null) => void) => () => void;
}): HardFeed {
  const get: typeof fetch = o.fetch ?? ((...a) => fetch(...a));
  const tell = new Set<(landed: boolean) => void>();
  let shown: HardBuild | null = null;
  let ready: HardBuild | null = null;
  let now: BuildNow = 'building';
  const from = (build: string, rects: Rect[]): HardBuild => ({
    build,
    pdf: `${o.url}/${build}/pdf`,
    log: `${o.url}/${build}/log`,
    bbl: `${o.url}/${build}/bbl`,
    files: o.url.replace(/\/builds$/, '/files'),
    rects,
    now,
  });
  // The build whose rectangles are being waited for, and those it has none of.
  let wanted: string | null = null;
  const without = new Set<string>();
  let busy = true;
  /** When the rectangles of `wanted` were first answered "not made yet" (0: they were not). */
  let pendingSince = 0;

  const set = (next: HardBuild, landed = false) => {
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
    for (const t of [...tell]) t(landed);
  };

  // What the build pane heard since this last asked: used instead of asking again.
  let heard: Builds | null = null;

  async function work(share: boolean) {
    let builds = heard;
    heard = null;
    if (!builds) {
      // On the clock, the request the build pane begins at the same moment is shared.
      const res = await together(o.url, share, get);
      if (!res || res.status === 404) return undefined;
      if (!res.ok) return undefined;
      builds = (await res.json()) as Builds;
    }
    const { latest, lastGood } = builds;
    busy = latest?.status === 'queued';
    now =
      latest?.status === 'queued' ? 'building' : latest?.status === 'failed' ? 'failed' : 'done';
    // The rectangles of this build have already been read. Only the build status may change.
    if (lastGood && (o.coordinated ? ready : shown)?.build === lastGood.id) {
      if (shown)
        set({ ...shown, now: shown.build !== lastGood.id && now === 'done' ? 'building' : now });
      return undefined;
    }
    if (!lastGood || without.has(lastGood.id)) {
      if (shown) {
        const missing = !!lastGood && without.has(lastGood.id) && shown.build !== lastGood.id;
        set({ ...shown, now: missing && now === 'done' ? 'failed' : now });
      }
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
      if (shown) set({ ...shown, now: shown.build === lastGood.id ? now : 'building' });
      return undefined;
    }
    pendingSince = 0;
    if (!lines?.ok) {
      const terminal = lines?.status === 404;
      if (terminal) without.add(lastGood.id);
      if (shown) {
        const stale = shown.build !== lastGood.id && now === 'done';
        set({ ...shown, now: stale ? (terminal ? 'failed' : 'building') : now });
      }
      return undefined;
    }
    const body = (await lines.json()) as { rects?: Rect[] };
    const next = from(lastGood.id, body.rects ?? []);
    if (o.coordinated) {
      ready = next;
      if (shown)
        set({ ...shown, now: shown.build !== next.build && now === 'done' ? 'building' : now });
    } else set(next);
    return undefined;
  }

  // What the build pane hears is taken at once, as an answer of this feed's own, and the clock
  // counts from it: the pane and the feed then ask at the same moments and share each request.
  // What the pane last heard before the feed started is its first answer too: the pane polls
  // while shown, so that is about as fresh as an answer on the feed's own clock.
  let ask = () => {};
  const off = (o.builds ?? onBuilds)((h) => {
    if (!h || h.url !== o.url || document.hidden) return;
    heard = h as Builds;
    ask();
  });
  const soon = () => pendingSince > 0 && Date.now() - pendingSince < SOON_MS;
  const stop = whileShown(work, () => (soon() ? RETRY_MS : busy ? BUSY_MS : QUIET_MS));
  ask = stop.now;
  return {
    current: () => shown,
    landing: o.coordinated
      ? {
          ready: (build) => ready?.build === build || without.has(build),
          land(build, fallback) {
            if (shown?.build === build) return;
            set(ready?.build === build ? { ...ready, now } : from(build, fallback), true);
          },
        }
      : undefined,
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
