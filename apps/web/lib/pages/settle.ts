// Pages, settling (DESIGN 4.5, "Instant, then corrected"). The page is set by its own breaker as
// it is typed; when a build's line map arrives, every block whose text the build saw unchanged is
// pinned to the lines TeX made of it, so that the page breaks where the PDF breaks.
//
// 1. Carry (carry.ts): each `exact` block of the map is found in the text as it is now, by hash.
//    A block edited since the build hashes differently and stays live.
// 2. Hold back: the block with the caret in it while keys are arriving (a key in the last second),
//    or while an input method composes, keeps what it has. It is pinned once it is left alone
//    (checked again every second) or by a later build.
// 3. Apply, in one animation frame: the view swaps the lines of the blocks whose pin changed and
//    lays the paper out again (view.ts). A pin also says where TeX set each line (its page, left
//    edge and baseline), and the layout draws the line there while the pages before it are as
//    the build made them (DESIGN 4.2, "Vertical glue"; packages/layout/src/settled.ts): blocks
//    the build saw as they are now (`built`) let it, an edited or new block does not.
// 4. Keep the eye still: the caret's line (or, without focus, the first line in sight) stays at
//    the same height in the window; the scroll is moved by what it moved, in the same frame.
//    Blocks whose line ends changed are marked for the style sheet (motion.css, 120 ms, nothing
//    under reduced motion).
// 5. Say little: the status line goes from "Building…" to "Matches the PDF". No toast, nothing
//    read out (the line is not a live region), focus and the caret never moved.
//
// Settling never changes the text: a pin is layout, kept beside the document, never in a step,
// the history or Yjs. Where the map cannot be read, or a block cannot be carried for certain,
// nothing is pinned and the page stays as the breaker set it.
//
// What the builds are is heard from the build pane, which asks for them anyway (it stays mounted,
// hidden, in Pages): `heardBuilds` is its one call into this file.
import type { BlockLines, LineMap } from '@paperweave/latex';
import type { Build } from '@paperweave/server';
import type { BuiltLine } from './anchors';
import { asBuilt, carry, type End, type Here } from './carry';
import {
  type FontKey,
  type Line,
  type Measure,
  type Para,
  type Setting,
  slackOf,
  widthOf,
} from './lines';

// ------------------------------------------------------------------ What the builds are

/** What the build pane last heard: the paper's builds, and where to ask for one's outputs. */
export type Heard = { url: string; latest: Build | null; lastGood: Build | null };

let heard: Heard | null = null;
const listeners = new Set<(h: Heard | null) => void>();

/** The build pane heard how the builds stand (`null`: it has gone). */
export function heardBuilds(next: Heard | null) {
  heard = next;
  for (const tell of [...listeners]) tell(next);
}

/** Be told what the build pane hears, starting with what it last heard. Returns how to stop. */
export function onBuilds(tell: (h: Heard | null) => void): () => void {
  listeners.add(tell);
  tell(heard);
  return () => void listeners.delete(tell);
}

// ------------------------------------------------------------------ Pinned lines

const isGap = (c: string | undefined) => c === ' ' || c === ' ';

/** The text font most of a block is in: its space is the one a line may shrink by half of. */
function bodyFont(para: Para): FontKey | null {
  const count = new Map<FontKey, number>();
  let best: FontKey | null = null;
  let most = 0;
  for (const r of para.runs) {
    if (r.atom !== undefined) continue;
    const c = (count.get(r.font) ?? 0) + r.to - r.from;
    count.set(r.font, c);
    if (c > most) [best, most] = [r.font, c];
  }
  return best;
}

const fontAt = (para: Para, at: number) =>
  para.runs.find((r) => r.from < at && r.to >= at && r.atom === undefined)?.font ?? '';

/**
 * A text block's lines on TeX's line ends (`ends`: where each line but the last ends, in the
 * block's content), each drawn with one word spacing that makes it fill the column as TeX's
 * does: stretched, or shrunk by at most half a space where the page's font sets it wider than
 * TeX's did. Null if the ends are not ends this text can have (a line that would start with a
 * space or be empty, a hyphen after a space): the block is then not pinned.
 */
export function pinnedLines(
  para: Para,
  ends: readonly End[],
  set: Setting,
  measure: Measure,
): Line[] | null {
  const { text } = para;
  const n = text.length;
  const body = bodyFont(para);
  const least = body ? -measure(' ', body) / 2 : 0;
  const all = [...ends, { to: n, hyphen: false }];
  const lines: Line[] = [];
  let from = 0;
  for (let li = 0; li < all.length; li++) {
    const last = li === all.length - 1;
    const { to, hyphen } = all[li];
    if (to < from || to > n || (!last && (to === from || to === n || isGap(text[to])))) return null;
    let trail = 0;
    while (!last && to - trail > from && text[to - trail - 1] === ' ') trail++;
    if (!last && trail === to - from) return null;
    if (hyphen && trail > 0) return null;
    const natural =
      widthOf(para, from, to - trail, measure) + (hyphen ? measure('-', fontAt(para, to)) : 0);
    const avail = set.width - (li === 0 ? set.indent : 0);
    // Room left at the line's end, as lines.ts leaves it: a little per box the line is drawn in.
    const slack = slackOf(para, from, to - trail);
    const fit = (set.justify && !last) || natural > avail - slack;
    let gaps = 0;
    for (let c = from; c < to - trail; c++) if (isGap(text[c])) gaps++;
    const space = fit && gaps ? Math.max(least, (avail - natural - slack) / gaps) : 0;
    lines.push({ from, to, trail, hyphen, space, natural });
    from = to;
  }
  return lines;
}

/** Whether two sets of lines end in the same places (what a reader would see change). */
export const sameEnds = (a: readonly Line[] | undefined, b: readonly Line[]) =>
  !!a && a.length === b.length && a.every((l, i) => l.to === b[i].to && l.hyphen === b[i].hyphen);

// ------------------------------------------------------------------ The status

export const MATCHES = 'Matches the PDF';
export const BUILDING = 'Building…';
export const AHEAD = 'Your text is ahead of the PDF.';
export const FAILED = 'The last build failed.';
export const NOT_BUILT = 'Not built yet.';

/**
 * What the status line says. `settled` is the build whose map the page was last settled on (or
 * that had none to settle on); `ahead`, that the text changed here since the latest build began.
 */
export function statusOf(s: { heard: Heard | null; settled: string | null; ahead: boolean }) {
  const { heard: h, settled, ahead } = s;
  if (!h) return '';
  const { latest, lastGood } = h;
  if (!latest) return NOT_BUILT;
  if (latest.status === 'queued') return BUILDING;
  if (latest.status === 'failed') return FAILED;
  if (ahead || latest.stale || !lastGood || lastGood.id !== latest.id) return AHEAD;
  return settled === latest.id ? MATCHES : BUILDING;
}

// ------------------------------------------------------------------ The settler

/**
 * A block's pin: the build its line ends are from, the ends, in its content, and where the build
 * set each of its lines (one more than the ends).
 */
export type Pin = { build: string; ends: End[]; lines?: BuiltLine[] };

/** What the settler needs of the view. `T` is the view's handle on a text block (its node). */
export type SettleHost<T> = {
  /** The text blocks as they are now, with their source. */
  here(): Here<T>[];
  /** The file the view shows, as a build names it (null: any). */
  path(): string | null;
  /** The text block the caret is in, or null. */
  caret(): T | null;
  /** An input method is composing, or a construct is open: the caret's block is held back. */
  busy(): boolean;
  /** When a key was last pressed in the view (ms, the settler's clock). */
  lastKey(): number;
  /** The pins in force now, by block. */
  pins: { get(node: T): Pin | undefined };
  /** Pin these blocks and unpin those (`undefined`) in one frame, keeping the eye still. */
  apply(changes: Map<T, Pin | undefined>, build: string): void;
  /**
   * The text blocks the build saw as they are now, proven or not: told before `apply`, at every
   * settle on a map.
   */
  built?(blocks: Set<T>): void;
  /** Say the status. */
  say(status: string): void;
  /** The page is settled on this build now (whether or not anything changed). */
  settledOn?(build: string): void;
};

/** How the settler meets the world: the network and the clock, given so tests can drive them. */
export type SettleDeps = {
  fetch(url: string): Promise<{ status: number; json(): Promise<unknown> }>;
  later(fn: () => void, ms: number): () => void;
  frame(fn: () => void): void;
  now(): number;
};

/** A key this recent holds the caret's block back. */
export const HOLD_MS = 1000;
/**
 * A map is applied in a pause between keys this long, never in a keystroke's frame: pinning a
 * long paper is a few milliseconds of layout that a key would otherwise wait on (DESIGN 5, "key
 * press to painted character").
 */
export const QUIET_MS = 300;
/** A map not made yet is asked for again this often… */
export const RETRY_MS = 250;
/** …for this long after the build was heard: the worker makes it within 10 s (DESIGN 5). */
export const GIVE_UP_MS = 60_000;

const browserDeps = (): SettleDeps => ({
  fetch: (url) => fetch(url, { cache: 'no-store' }),
  later: (fn, ms) => {
    const t = setTimeout(fn, ms);
    return () => clearTimeout(t);
  },
  frame: (fn) => void requestAnimationFrame(() => fn()),
  now: () => performance.now(),
});

/**
 * Settle a view on the builds as they are heard. Returns `changed`, to be called when the text
 * changes (the status is then ahead until a newer build), and `stop`.
 */
export function settler<T>(host: SettleHost<T>, deps: SettleDeps = browserDeps()) {
  let h: Heard | null = null;
  /** The build the page is settled on, and its map (null: it had none). */
  let settled: string | null = null;
  let map: LineMap | null = null;
  /** The build whose map is being asked for. */
  let asking: string | null = null;
  /** The build whose map is in hand, waiting for a pause in the typing to be applied. */
  let waiting: string | null = null;
  let askedAt = 0;
  let cancelAsk: (() => void) | null = null;
  let cancelHold: (() => void) | null = null;
  /** The latest build when the text last changed here: ahead of the PDF until a newer one. */
  let aheadOf: string | null | undefined;
  let stopped = false;
  let said = '';

  const say = () => {
    const ahead = aheadOf !== undefined;
    const next = statusOf({ heard: h, settled, ahead });
    if (next !== said) host.say((said = next));
  };

  /** Pin what the map can pin now, holding back the caret's block while it is being typed in. */
  const settle = (build: string, m: LineMap | null) => {
    if (stopped) return;
    cancelHold?.();
    cancelHold = null;
    const quiet = deps.now() - host.lastKey();
    if (quiet < QUIET_MS) {
      waiting = build;
      cancelHold = deps.later(() => deps.frame(() => settle(build, m)), QUIET_MS - quiet);
      return;
    }
    waiting = null;
    const changes = new Map<T, Pin | undefined>();
    let held = false;
    if (m) {
      const blocks = host.here();
      const carried = carry<T>(m.blocks, blocks, host.path());
      const caret = host.caret();
      const holding =
        caret !== null && (host.busy() || deps.now() - host.lastKey() < HOLD_MS) ? caret : null;
      host.built?.(asBuilt(m.blocks, blocks, host.path()));
      const want = new Map<T, { ends: End[]; lines: BuiltLine[] }>();
      for (const c of carried)
        want.set(c.node, {
          ends: c.ends,
          lines: c.block.lines.map(({ page, x, y, width }) => ({ page, x, y, width })),
        });
      // Blocks pinned before that this map does not pin are let go (they are live again), all
      // but the one held back, which keeps what it has.
      for (const { node } of blocks) {
        const had = host.pins.get(node);
        const pin = want.get(node);
        const same = !!had && !!pin && sameEndList(had.ends, pin.ends) && sameLines(had, pin);
        if (node === holding) {
          if (pin && !same) held = true;
          continue;
        }
        if (pin) {
          if (!same) changes.set(node, { build, ...pin });
        } else if (had) changes.set(node, undefined);
      }
    }
    if (changes.size) host.apply(changes, build);
    settled = build;
    map = m;
    host.settledOn?.(build);
    say();
    // The held block is pinned once it is left alone, or the caret leaves it.
    if (held) cancelHold = deps.later(() => deps.frame(() => settle(build, map)), HOLD_MS / 2);
  };

  const ask = (build: string) => {
    if (stopped || !h || asking !== build) return;
    const url = `${h.url}/${build}/lines`;
    deps.fetch(url).then(
      async (res) => {
        if (stopped || asking !== build) return;
        if (res.status === 200) {
          const m = (await res.json()) as LineMap;
          if (stopped || asking !== build) return;
          asking = null;
          deps.frame(() => settle(build, valid(m) ? m : null));
        } else if (res.status === 202 && deps.now() - askedAt < GIVE_UP_MS) {
          cancelAsk = deps.later(() => ask(build), RETRY_MS);
        } else {
          // None, and none to come: the page stays as the breaker set it, and matches the
          // PDF as far as the text goes.
          asking = null;
          deps.frame(() => settle(build, null));
        }
      },
      () => {
        if (stopped || asking !== build) return;
        cancelAsk = deps.later(() => ask(build), RETRY_MS * 4);
      },
    );
  };

  const hear = (next: Heard | null) => {
    h = next;
    if (!next) return say();
    const { latest, lastGood } = next;
    // A newer build than the one the text changed under, that read the text as it is.
    if (
      aheadOf !== undefined &&
      latest?.status === 'succeeded' &&
      !latest.stale &&
      latest.id !== aheadOf
    )
      aheadOf = undefined;
    // The newest PDF: its map is asked for once, whatever is building after it.
    const good = lastGood?.status === 'succeeded' && lastGood.hasPdf ? lastGood.id : null;
    if (good && good !== settled && good !== asking && good !== waiting) {
      cancelAsk?.();
      asking = good;
      askedAt = deps.now();
      ask(good);
    }
    say();
  };

  const off = onBuilds(hear);
  return {
    /** The text changed (here or anyone's): the page is ahead of the PDF until a newer build. */
    changed() {
      if (aheadOf === undefined) {
        aheadOf = h?.latest?.id ?? null;
        say();
      }
    },
    /** The build the page is settled on. */
    settled: () => settled,
    stop() {
      stopped = true;
      off();
      cancelAsk?.();
      cancelHold?.();
    },
  };
}

const sameEndList = (a: readonly End[], b: readonly End[]) =>
  a.length === b.length && a.every((e, i) => e.to === b[i].to && e.hyphen === b[i].hyphen);

/** Whether two pins set their lines in the same places. */
const sameLines = (a: { lines?: BuiltLine[] }, b: { lines?: BuiltLine[] }) =>
  a.lines?.length === b.lines?.length &&
  (a.lines ?? []).every(
    (l, i) =>
      l.page === b.lines![i].page &&
      l.x === b.lines![i].x &&
      l.y === b.lines![i].y &&
      l.width === b.lines![i].width,
  );

/** A map this page can read: version 1, with blocks. Anything else is treated as none. */
function valid(m: unknown): m is LineMap {
  const x = m as Partial<LineMap> | null;
  return (
    !!x &&
    x.v === 1 &&
    Array.isArray(x.blocks) &&
    x.blocks.every((b: BlockLines) => typeof b.hash === 'string' && Array.isArray(b.lines))
  );
}
