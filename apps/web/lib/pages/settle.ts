// Pages, settling (DESIGN 4.5, "Instant, then corrected"). The page is set by its own breaker as
// it is typed; when a build's line map arrives, every block whose text the build saw unchanged is
// pinned to the lines TeX made of it, so that the page breaks where the PDF breaks.
//
// 1. Carry (carry.ts): each `exact` block of the map is found in the text as it is now, by hash.
//    A block edited since the build hashes differently and stays live.
// 2. Hold back: the block with the caret in it while keys are arriving (a key in the last second),
//    or while an input method composes, keeps what it has. It is pinned once it is left alone
//    (checked again every second) or by a later build.
// 3. Apply, in one animation frame (in a tab behind others, which draws none, at once: lib/shown.ts
//    `inFrame`): the view swaps the lines of the blocks whose pin changed and lays the paper out
//    again (view.ts). A pin also says where TeX set each line (its page, left
//    edge and baseline), and the layout draws the line there while the pages before it are as
//    the build made them (DESIGN 4.2, "Vertical glue"; packages/layout/src/settled.ts): blocks
//    the build saw as they are now (`built`) let it, an edited or new block does not.
// 4. Keep the eye still: the caret's line (or, without focus, the first line in sight) stays at
//    the same height in the window; the scroll is moved by what it moved, in the same frame.
//    Blocks whose line ends changed are marked for the style sheet (motion.css, 120 ms, nothing
//    under reduced motion).
// 5. Say little: no toast, nothing read out, focus and the caret never moved. What the status
//    says after a settle is the page's own check against the build (honest.ts, G1-F7): the
//    settler only says which build the page is settled on.
//
// Settling never changes the text: a pin is layout, kept beside the document, never in a step,
// the history or Yjs. Where the map cannot be read, or a block cannot be carried for certain,
// nothing is pinned and the page stays as the breaker set it.
//
// What the builds are is heard from the build pane, which asks for them anyway (it stays mounted,
// hidden, in Pages), through lib/pdfstate.ts: the one place that says whether the PDF is the text.
import type { BlockLines, LineMap } from '@paperweave/latex';
import { builds, type Heard, heardBuilds, onPdf } from '../pdfstate';
import { inFrame } from '../shown';
import type { BuiltLine } from './anchors';
import { asBuilt, asBuiltHeadings, carry, type End, type Here, type HereHeading } from './carry';
import type { Rect } from './crops';
import type { HardLanding } from './hardfeed';
import {
  ATOM,
  type BreakOptions,
  breakText,
  type FontKey,
  type Line,
  type Measure,
  type Para,
  type Setting,
  texLine,
  tooWide,
} from './lines';
import type { CitationPieces } from './printed';

// ------------------------------------------------------------------ What the builds are

export { type Heard, heardBuilds };

/** Be told what the build pane hears, starting with what it last heard. Returns how to stop. */
export function onBuilds(tell: (h: Heard | null) => void): () => void {
  let last = builds();
  tell(last);
  // Told of the builds only: the store also tells of the text changing.
  return onPdf(() => {
    const now = builds();
    if (now === last) return;
    last = now;
    tell(now);
  });
}

// ------------------------------------------------------------------ Pinned lines

const isGap = (c: string | undefined) => c === ' ' || c === ' ';

/** The text font most of a block is in: its space is the one a line may shrink by. */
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

/**
 * A text block's lines on TeX's line ends (`ends`: where each line but the last ends, in the
 * block's content), each fitted to the column as TeX fitted it (lines.ts `texLine`): its word
 * spaces stretched or shrunk as far as TeX lets a space go, and what they cannot take out of its
 * letters, within a few percent (`tooWide` says where that is not enough). Null if the ends are
 * not ends this text can have (a line that would start with a space or be empty, a hyphen after
 * a space): the block is then not pinned.
 */
export function pinnedLines(
  para: Para,
  ends: readonly End[],
  set: Setting,
  measure: Measure,
  citation?: {
    splits: ReadonlyMap<number, CitationPieces>;
    width(offset: number, text: string): number;
  },
): Line[] | null {
  const { text } = para;
  const n = text.length;
  const body = bodyFont(para);
  const face = body ? measure(' ', body) : 0;
  const all = [...ends, { to: n, hyphen: false }];
  const lines: Line[] = [];
  let from = 0;
  let tail = 0;
  for (let li = 0; li < all.length; li++) {
    const last = li === all.length - 1;
    const { to, hyphen, citation: inside } = all[li] as End;
    if (to < from || to > n || (!last && (to === from || to === n || isGap(text[to])))) return null;
    const pieces = inside && citation?.splits.get(to);
    if (inside && (!pieces || text[to] !== ATOM || hyphen)) return null;
    let trail = 0;
    while (!pieces && !last && to - trail > from && text[to - trail - 1] === ' ') trail++;
    if (!last && trail === to - from) return null;
    if (hyphen && trail > 0) return null;
    const avail = set.width - (li === 0 ? set.indent : 0);
    const justify = set.justify && !last;
    const head = pieces ? citation!.width(to, pieces.head) : 0;
    const line = texLine(para, from, to, trail, hyphen, avail, justify, measure, face, head + tail);
    tail = 0;
    if (pieces) {
      const atom = para.runs.find((r) => r.from === to)?.atom;
      if (atom === undefined) return null;
      const tailWidth = citation!.width(to, pieces.tail);
      tail = tailWidth - atom;
      line.citation = { ...pieces, tailWidth };
    }
    lines.push(line);
    from = to;
  }
  return lines;
}

/** Keep the proven ends after a prefix that no longer fits, in the width of the reflowed block. */
export function rebreakBeforeTail(
  para: Para,
  ends: readonly End[],
  set: Setting,
  measure: Measure,
  opts: BreakOptions,
) {
  const lines = pinnedLines(para, ends, set, measure);
  if (!lines) return null;
  const unindented = { ...set, indent: 0 };
  let first = lines.length;
  while (first > 1 && !tooWide(para, [lines[first - 1]], unindented)) first--;
  // Only split at an interword space, with no hyphen or word continuing from the prefix.
  while (first < lines.length && !lines[first - 1].trail) first++;
  if (first === lines.length) return null;

  const { to, trail } = lines[first - 1];
  const end = to - trail;
  const prefix = {
    text: para.text.slice(0, end),
    runs: para.runs
      .filter((run) => run.from < end)
      .map((run) => (run.to <= end ? run : { ...run, to: end, italic: undefined })),
  };
  const broken = breakText(prefix, set, measure, opts);
  const last = broken.lines.length - 1;
  const body = bodyFont(para);
  broken.lines[last] = texLine(
    para,
    broken.lines[last].from,
    to,
    trail,
    false,
    set.width - (last === 0 ? set.indent : 0),
    set.justify,
    measure,
    body ? measure(' ', body) : 0,
  );
  if (tooWide(para, broken.lines, set)) return null;
  broken.lines.push(...lines.slice(first));
  return broken;
}

export { tooWide };

/** Whether two sets of lines end in the same places (what a reader would see change). */
export const sameEnds = (a: readonly Line[] | undefined, b: readonly Line[]) =>
  !!a && a.length === b.length && a.every((l, i) => l.to === b[i].to && l.hyphen === b[i].hyphen);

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
  /** The headings and their exact source in the current file. */
  headings?(): HereHeading<T>[];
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
  /**
   * Pin these blocks and unpin those (`undefined`) in one frame, keeping the eye still. With no
   * change of pins it is called when `built` said the layout reads something new or a build
   * brings new picture geometry.
   */
  apply(changes: Map<T, Pin | undefined>, build: string, rects?: Rect[]): void;
  pictures?: Pick<HardLanding, 'ready'>;
  /**
   * The text blocks and lines the build saw, told before `apply` on every map. `held` says a
   * changed pin must wait for the caret. True when the layout reads a change.
   */
  built?(
    blocks: Set<T>,
    build: string,
    held: boolean,
    proved: readonly Proved<T>[],
    headings?: Set<T>,
  ): boolean | void;
  /** The build settled, and how much of its map the view could use. */
  settledOn?(build: string, map: 'applied' | 'held' | 'missing'): void;
};

/** How the settler meets the world: the network and the clock, given so tests can drive them. */
export type SettleDeps = {
  fetch(url: string): Promise<{ status: number; json(): Promise<unknown> }>;
  later(fn: () => void, ms: number): () => void;
  frame(fn: () => void): void;
  now(): number;
};

/**
 * A block a build proves (an `exact` block of its line map, of the file the view shows): the lines
 * TeX made of it, the page of the first, where it starts in the file, and the text block of the
 * view it was carried to when the page settled on the build (null: none; carry.ts says when).
 */
export type Proved<T> = { node: T | null; lines: number; page: number; from: number };

/** The blocks of a map that it proves, each with the text block it was carried to. */
export function provedOf<T>(
  m: LineMap,
  carried: readonly { node: T; block: BlockLines }[],
  file?: string | null,
): Proved<T>[] {
  const to = new Map<BlockLines, T>();
  for (const c of carried) to.set(c.block, c.node);
  const out: Proved<T>[] = [];
  for (const b of m.blocks) {
    if (b.confidence !== 'exact' || b.lines.length === 0) continue;
    if (file && b.file !== file) continue;
    out.push({
      node: to.get(b) ?? null,
      lines: b.lines.length,
      page: b.lines[0].page,
      from: b.from,
    });
  }
  return out;
}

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
/** …for this long after the build was heard: the worker makes it within 10 s (DESIGN 5)… */
export const SOON_MS = 60_000;
/**
 * …and after that further and further apart, never more than this, for as long as the server says
 * it is still to come (202). A worker that was not running, or had a queue to get through, makes it
 * later, and the page takes it then without a reload. The server says 404 once it never will (the
 * build failed, its map or look failed or was skipped, or a newer build has a PDF), and the asking
 * ends there. (Asking ended after the first minute, and the page kept what it had until a reload.)
 */
export const SLOWEST_MS = 10_000;

/**
 * How long to wait before asking again for what the worker is still making, `waited` ms after it
 * was first asked for: `every` for the first minute, then half the time waited since that minute
 * more, so that each wait is about one and a half times the one before, up to `SLOWEST_MS`.
 */
export const againIn = (waited: number, every = RETRY_MS) =>
  waited < SOON_MS ? every : Math.min(SLOWEST_MS, every + Math.round((waited - SOON_MS) / 2));

/**
 * Ask for what the worker makes after a build (PagesView: its look) until it is made: `ask` says
 * `pending` while the server says it is still to come, and is asked again `againIn` later. The
 * answer, or null once `gone()` (the page has moved on to a newer build, or is gone).
 */
export async function untilMade<T extends { pending: boolean }>(
  ask: () => Promise<T>,
  gone: () => boolean,
  every: number,
  deps: { pause(ms: number): Promise<unknown>; now(): number } = {
    pause: (ms) => new Promise((r) => setTimeout(r, ms)),
    now: () => performance.now(),
  },
): Promise<T | null> {
  const since = deps.now();
  for (;;) {
    const got = await ask();
    if (gone()) return null;
    if (!got.pending) return got;
    await deps.pause(againIn(deps.now() - since, every));
    if (gone()) return null;
  }
}

/**
 * The paper's own look as far as it is known (PagesView): `build` is the build whose look was
 * asked for last, and `learned` what the page is drawn in for it (null: the class's look).
 * `older`: `build` had no look to give, and `learned` is the look of a build before it.
 */
export type OwnLook<L> = { build: string; learned: L | null; older?: true };

/**
 * The paper's own look once `build` has answered for its look. `got.learned` is what its look
 * makes of the view (null: a look that cannot be drawn as pages); `got.none`, that the server had
 * no look to give for it.
 *
 * - A look with the same setup as the one the page has (`same`) is the look it has, the same
 *   object: nothing is drawn again.
 * - A build with none says nothing of the paper's look: the page keeps the look it has (OVERTAKEN-
 *   LOOK). The worker reads the look of a paper's latest build only, so a build that a newer one
 *   overtook before it was read has none for good (`/look` answers 404), and the page asks for it
 *   in the seconds before it hears of the newer one. Taken for a paper with no look of its own,
 *   that drew the page again in the class's look, and again in its own when the next build's look
 *   came: the view taken down twice under a person typing steadily in a long paper, seconds each
 *   with the page not answering, its text and its scroll elsewhere, and a press landing on other
 *   text than was aimed at.
 */
export function ownLookAfter<L extends { same: string }>(
  was: OwnLook<L> | undefined,
  build: string,
  got: { learned: L | null; none?: boolean },
): OwnLook<L> {
  if (got.none && was?.learned) return { build, learned: was.learned, older: true };
  const kept = was?.learned && got.learned && was.learned.same === got.learned.same;
  return { build, learned: kept ? was.learned : got.learned };
}

const browserDeps = (): SettleDeps => ({
  fetch: (url) => fetch(url, { cache: 'no-store' }),
  later: (fn, ms) => {
    const t = setTimeout(fn, ms);
    return () => clearTimeout(t);
  },
  frame: (fn) => void inFrame(fn),
  now: () => performance.now(),
});

/** Settle a view on the builds as they are heard. Returns the build it is settled on, and `stop`. */
export function settler<T>(host: SettleHost<T>, deps: SettleDeps = browserDeps()) {
  let h: Heard | null = null;
  /** The build the page is settled on. */
  let settled: string | null = null;
  /** What the settled map proves, as carried when the page settled on it. */
  let proved: Proved<T>[] = [];
  type Request = { build: string; url: string; since: number };
  type Answer = { build: string; map: (LineMap & { rects?: Rect[] }) | null; arrived: number };
  let asking: Request | null = null;
  let accepted: Answer | null = null;
  let cancelAsk: (() => void) | null = null;
  let cancelHold: (() => void) | null = null;
  let stopped = false;

  const stillAccepted = (answer: Answer) => !stopped && accepted === answer;
  const retrySettle = (answer: Answer, ms: number) =>
    deps.later(() => {
      if (stillAccepted(answer)) deps.frame(() => settle(answer));
    }, ms);

  /** Pin what the map can pin now, holding back the caret's block while it is being typed in. */
  const settle = (answer: Answer) => {
    if (!stillAccepted(answer)) return;
    const { build, map: m } = answer;
    cancelHold?.();
    cancelHold = null;
    const quiet = deps.now() - host.lastKey();
    if (quiet < QUIET_MS) {
      cancelHold = retrySettle(answer, QUIET_MS - quiet);
      return;
    }
    const pictures = settled !== build ? host.pictures : undefined;
    const rects = m && pictures ? (m.rects ?? []) : undefined;
    // Both consumers read the same map. When the picture request is slow, use the rectangles
    // already in the settler's answer.
    const wait = RETRY_MS - (deps.now() - answer.arrived);
    if (rects && wait > 0 && !pictures?.ready(build)) {
      cancelHold = retrySettle(answer, wait);
      return;
    }
    const changes = new Map<T, Pin | undefined>();
    let held = false;
    const blocks = host.here();
    const path = host.path();
    const carried = m ? carry<T>(m.blocks, blocks, path) : [];
    const proves: Proved<T>[] = m ? provedOf(m, carried, path) : [];
    const caret = host.caret();
    const holding =
      caret !== null && (host.busy() || deps.now() - host.lastKey() < HOLD_MS) ? caret : null;
    const want = new Map<T, { ends: End[]; lines: BuiltLine[] }>();
    for (const c of carried)
      want.set(c.node, {
        ends: c.ends,
        lines: c.block.lines.map(({ page, x, y, width, lead }) =>
          lead === undefined ? { page, x, y, width } : { page, x, y, width, lead },
        ),
      });
    // Blocks pinned before that this map does not pin (including a terminal 404 missing map)
    // are let go (they are live again), all but the one held back, which keeps what it has.
    for (const { node } of blocks) {
      const had = host.pins.get(node);
      const pin = want.get(node);
      const same = !!had && !!pin && sameEndList(had.ends, pin.ends) && sameLines(had, pin);
      if (pin ? same : !had) continue;
      if (node === holding) held = true;
      else changes.set(node, pin && { build, ...pin });
    }
    const headings =
      m?.headings && path && host.headings
        ? asBuiltHeadings(m.headings, host.headings(), carried, path)
        : undefined;
    const told =
      host.built?.(
        m ? asBuilt(m.blocks, blocks, path) : new Set(),
        build,
        held,
        proves,
        headings,
      ) === true;
    if (changes.size || told || rects) host.apply(changes, build, rects);
    settled = build;
    proved = proves;
    host.settledOn?.(build, held ? 'held' : !m ? 'missing' : 'applied');
    // The held block's pin can change once it is left alone, or the caret leaves it.
    if (held) cancelHold = retrySettle(answer, HOLD_MS / 2);
  };

  const stillAsking = (request: Request) => !stopped && asking === request;
  const receive = (request: Request, data: unknown) => {
    if (!stillAsking(request)) return;
    asking = null;
    cancelHold?.();
    cancelHold = null;
    const answer = { build: request.build, map: valid(data) ? data : null, arrived: deps.now() };
    accepted = answer;
    deps.frame(() => settle(answer));
  };
  const ask = (request: Request) => {
    if (!h || !stillAsking(request)) return;
    const retry = () => {
      if (stillAsking(request)) cancelAsk = deps.later(() => ask(request), RETRY_MS * 4);
    };
    deps.fetch(request.url).then((res) => {
      if (!stillAsking(request)) return;
      if (res.status === 200) {
        return res.json().then((data) => receive(request, data), retry);
      } else if (res.status === 202) {
        cancelAsk = deps.later(() => ask(request), againIn(deps.now() - request.since));
      } else if (res.status >= 500) retry();
      else {
        // None, and none to come: the page stays as the breaker set it, and matches the
        // PDF as far as the text goes.
        receive(request, null);
      }
    }, retry);
  };

  const hear = (next: Heard | null) => {
    h = next;
    if (!next) return;
    const { lastGood } = next;
    // The newest PDF: its map is asked for once, whatever is building after it.
    const good = lastGood?.status === 'succeeded' && lastGood.hasPdf ? lastGood.id : null;
    if (good && good !== settled && good !== asking?.build && good !== accepted?.build) {
      cancelAsk?.();
      asking = { build: good, url: `${next.url}/${good}/lines`, since: deps.now() };
      ask(asking);
    }
  };

  const off = onBuilds(hear);
  return {
    /** The build the page is settled on. */
    settled: () => settled,
    /** What that build's map proves, each block with the text block it was carried to then. */
    proved: (): readonly Proved<T>[] => proved,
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
      l.width === b.lines![i].width &&
      l.lead === b.lines![i].lead,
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
