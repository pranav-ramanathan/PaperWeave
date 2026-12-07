// Where the hard blocks' pictures come from (DESIGN 4.6): the paper's newest build that has a PDF
// and the rectangles the worker found in it. Pages has no PDF pane to borrow them from, so it asks
// for the builds itself, as the build pane does (lib/autobuild.ts), but only for what it draws:
//
// - `/builds`: the newest build, and the newest with a PDF;
// - `/builds/<id>/lines`: the rectangles of that one (202 while the worker is still making them).
//
// A build's picture is not swapped in before its rectangles are here: until then the pictures
// of the build before stay, and say so (`now` is 'building'). Reading only; nothing is written.
import { whileShown } from '../shown';
import type { BuildNow, Rect } from './crops';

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

/** How often to ask while a build is running or its rectangles are awaited, and when quiet. */
export const BUSY_MS = 1500;
export const QUIET_MS = 5000;

export function hardFeed(o: { url: string; fetch?: typeof fetch }): HardFeed {
  const get: typeof fetch = o.fetch ?? ((...a) => fetch(...a));
  const tell = new Set<() => void>();
  let shown: HardBuild | null = null;
  // The build whose rectangles are being waited for, and those it has none of.
  let wanted: string | null = null;
  const without = new Set<string>();
  let busy = true;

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
    wanted = lastGood.id;
    const lines = await get(`${o.url}/${lastGood.id}/lines`, { cache: 'no-store' }).catch(
      () => null,
    );
    if (wanted !== lastGood.id) return undefined;
    if (lines?.status === 202) {
      // Not made yet: what is shown stays, until it is.
      busy = true;
      if (shown) set({ ...shown, now: 'building' });
      return undefined;
    }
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

  const stop = whileShown(work, () => (busy ? BUSY_MS : QUIET_MS));
  return {
    current: () => shown,
    subscribe(t) {
      tell.add(t);
      return () => void tell.delete(t);
    },
    poke: () => stop.now(),
    stop() {
      stop();
      tell.clear();
    },
  };
}
