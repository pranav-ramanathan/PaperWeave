// Pages: blocks far from the screen, laid out and drawn cheaply (DESIGN 4.2, "Virtualisation" and
// "Where the work runs", as the view spike changed it: docs/pages-spike-view.md, change 4 and
// finding 7).
//
// Three things keep a key, and the paper's arrival, cheap on a long paper:
//
// - Every block is told its height by the layout and has `content-visibility: auto` (the style
//   sheet, `.pg-b`), from the start: the browser neither lays out nor paints a block off the
//   screen, and it still takes its room. A split block cannot have it (it would clip the lines it
//   shows in the next slice); there are one or two a page.
// - Lines are broken where they are seen first. When the paper arrives (or its faces, or another
//   line breaker), the text blocks up to a page past the screen are broken in that task; the
//   others are laid out on an estimate of their lines (`roughLines`, or the lines they had) and
//   are broken in order between keys, a few milliseconds at a time (`BUDGET_MS`), or at once when
//   scrolled to. Breaking every block of a 30-page paper took 160 ms in one task.
// - A block far from the screen is drawn in the cheap form: its node with its slice and height,
//   no line decorations (its text wraps as the browser likes, out of sight). A key that adds a
//   line moves a line across every later column end, which changes two blocks in every later
//   column: 54 ms on 30 pages if done in the key. So the key, and the paper's arrival, bring up
//   to date only the slices on the screen and `NEAR_PAGES` after them; the rest is brought up to
//   date between keys, as many slices at a time as fit in `BUDGET_MS`, or at once when scrolled
//   to. Until then those blocks keep their old place, out of sight, and the view says so
//   (`data-pending` on the view: P43's perf rows wait on it).
import type { Line, Para, Setting } from './lines';
import type { Frame } from './sheets';

/** How many pages past the screen are kept up to date in the key itself. */
export const NEAR_PAGES = 2;
/** How long one step between keys may take, about: half a frame. */
export const BUDGET_MS = 8;
/**
 * How long after a key the first step waits: keys typed faster than this all come first, and the
 * pages out of sight are brought up to date in the pause after them (or at once when scrolled
 * to). It was 30 ms, less than the time between two keys of anyone's typing: on a long paper the
 * steps of one key that added a line ran between the next keys, about 15 ms of each (G1-F23).
 * The other pages are still right well inside the half second DESIGN 5 gives them.
 */
const STEP_DELAY = 150;

/** The first slice past the screen and `pages` after it, for a view whose root is `root`. */
export function nearOf(root: HTMLElement, f: Frame, pages = NEAR_PAGES): number {
  const top = root.getBoundingClientRect().top;
  const page = Math.floor((innerHeight - top) / (f.pageH + f.gap));
  return (Math.max(0, page) + 1 + pages) * f.cols;
}

/**
 * A text block's lines as an estimate, for a block far from the screen that has not been broken
 * yet: its text cut at spaces after as many characters as an average one of its fonts fits in a
 * line. Cheap (one pass over the text, no measuring but one sample per font), and lines of the
 * shape the layout reads, so that the block takes about the rows it will take. Never drawn: the
 * block is broken before it comes near the screen.
 */
export function roughLines(para: Para, set: Setting, charW: (font: string) => number): Line[] {
  const { text, runs } = para;
  const n = text.length;
  // The width of the character at `i`; asked for in order, so the run is found by a short walk.
  let ri = 0;
  const w = (i: number) => {
    while (ri < runs.length - 1 && runs[ri].to <= i) ri++;
    const run = runs[ri];
    return run === undefined ? 0 : run.atom !== undefined ? run.atom : charW(run.font);
  };
  const lines: Line[] = [];
  let from = 0;
  let avail = set.width - set.indent;
  let x = 0;
  let i = 0;
  while (i < n) {
    let j = i;
    let gap = 0;
    while (j < n && text[j] === ' ') gap += w(j++);
    let k = j;
    let word = 0;
    while (k < n && text[k] !== ' ') word += w(k++);
    if (i > from && x + gap + word > avail) {
      // The line ends after the spaces before this word, as a line always does.
      lines.push({ from, to: j, trail: j - i, hyphen: false, space: 0, natural: x });
      from = j;
      avail = set.width;
      x = word;
    } else x += gap + word;
    i = k;
  }
  lines.push({ from, to: n, trail: 0, hyphen: false, space: 0, natural: x });
  return lines;
}

export type Far = {
  /** The first slice past those kept up to date in a key. */
  near(): number;
  /** Call after every update: schedules a step if some slices are behind. */
  later(): void;
  /** Bring what is in view up to date at once, as a scroll does. */
  now(): void;
  destroy(): void;
};

export function watchFar(opts: {
  /** The view's root, as tall as all its sheets. */
  root: HTMLElement;
  /** What is marked `data-pending` while slices are behind. */
  marked: HTMLElement;
  frame(): Frame;
  /** `near` as it was when the view was made (`nearOf`), measured before the galley was drawn. */
  near: number;
  /** The first slice that is behind (drawn from an old layout, or laid out on estimated lines), or null. */
  behind(): number | null;
  /** Whether some text blocks are laid out on estimated lines. */
  rough(): boolean;
  /**
   * Bring every slice before `upTo` up to date, and break blocks laid out on estimated lines, in
   * order, for `budget` milliseconds more (0: none but those before `upTo`).
   */
  flush(upTo: number, budget: number): void;
  /** Not now: an input method is composing, or a press on the pages is under way. */
  busy(): boolean;
  /** A layout asked for is waiting (for a press to be over): the view is behind until it is made. */
  held?(): boolean;
  /** When a key was last pressed in the text. */
  lastKey(): number;
}): Far {
  let near = opts.near;
  let waiting = 0;
  // What a slice has taken to bring up to date, about (the last steps'): the next step takes as
  // many as fit in the budget, and at most twice as many as the last (a step with little to do
  // says little about the next).
  let perSlice = 1;
  let last = 0;
  // How far a step that breaks estimated lines went past the time it gave the breaking, about (the
  // last steps'). The budget a layout is given counts its line breaking only; its walk over every
  // block, the decorations, the editor's update and what that sets off before the task ends come
  // on top, and on a long paper they were more than the breaking (steps of 10 to 22 ms, and up to
  // 41, against 8). The next step gives the breaking what is left of `BUDGET_MS` after them.
  let over = 0;
  /** When the step that began at `t0` is over: once the microtasks it queued have run. */
  const after = (t0: number, done: (took: number) => void) =>
    queueMicrotask(() => done(performance.now() - t0));
  const look = () => {
    near = nearOf(opts.root, opts.frame());
  };
  const mark = () => {
    const pending = opts.behind() !== null || opts.held?.() === true;
    if (opts.marked.dataset.pending !== String(pending))
      opts.marked.dataset.pending = String(pending);
  };
  const step = () => {
    waiting = 0;
    const at = opts.behind();
    if (at === null) return mark();
    if (opts.busy()) return later();
    const t0 = performance.now();
    if (opts.rough()) {
      // The estimated lines first, in order: the places they give are what a step would draw.
      // At least a millisecond: a layout given a budget always breaks one block more. In a tab
      // behind others, all that is left, in one step: nothing is drawn there and no key comes,
      // and its timers wait a second or more each (a paper's worth of steps took minutes).
      const given = document.hidden ? Infinity : Math.max(1, BUDGET_MS - over);
      opts.flush(near, given);
      after(t0, (took) => (over = 0.5 * over + 0.5 * Math.max(0, took - given)));
    } else {
      const cols = opts.frame().cols;
      const n = Math.max(cols, Math.min(Math.floor(BUDGET_MS / perSlice), 2 * last));
      last = n;
      opts.flush(Math.max(near, at + n), 0);
      after(t0, (took) => (perSlice = 0.5 * perSlice + 0.5 * (took / n)));
    }
    later();
  };
  const later = () => {
    mark();
    if (waiting || opts.behind() === null) return;
    // Just after a key, the next keys come first; otherwise the next step follows at once.
    const since = performance.now() - opts.lastKey();
    waiting = window.setTimeout(step, since < STEP_DELAY ? STEP_DELAY - since : 1);
  };
  // Scrolled to: what comes into view is brought up to date before it is painted. Scroll events
  // do not bubble; the view scrolls in the editor's pane or with the window, so all are heard,
  // and those of a box the view is not in are let go: the PDF pane's (as a build's pages are put
  // in), a list in a panel. Each read the layout and brought every slice before `near` up to date,
  // in no budget (55 ms of one task as a build arrived mid-typing).
  const scrolled = (event?: Event) => {
    const box = event?.target;
    if (box && box !== document && box instanceof Node && !box.contains(opts.root)) return;
    look();
    const at = opts.behind();
    if (at !== null && at < near && !opts.busy()) {
      opts.flush(near, 0);
      mark();
    }
  };
  document.addEventListener('scroll', scrolled, { capture: true, passive: true });
  addEventListener('resize', scrolled);
  return {
    near: () => near,
    later,
    // (Page Down's scroll is read in the same task as it is made, G1-F28.)
    now: () => scrolled(),
    destroy() {
      clearTimeout(waiting);
      document.removeEventListener('scroll', scrolled, { capture: true });
      removeEventListener('resize', scrolled);
    },
  };
}
