// Pages: blocks far from the screen, drawn cheaply (DESIGN 4.2, "Virtualisation", as the view
// spike changed it: docs/pages-spike-view.md, change 4 and finding 7).
//
// Two things keep a key cheap on a long paper:
//
// - Every block is told its height by the layout and has `content-visibility: auto` (the style
//   sheet, `.pg-b`), from the start: the browser neither lays out nor paints a block off the
//   screen, and it still takes its room. A split block cannot have it (it would clip the lines it
//   shows in the next slice); there are one or two a page.
// - A key that adds a line moves a line across every later column end, which changes the
//   decorations of two blocks in every later column: 54 ms on 30 pages if done in the key. So
//   the key brings up to date only the slices on the screen and `NEAR_PAGES` after them; the
//   rest is brought up to date between keys, `STEP_PAGES` at a time, or at once when scrolled to.
//   Until then those blocks keep their old place, out of sight, and the view says so
//   (`data-pending` on the view: P43's perf rows wait on it).
import type { Frame } from './sheets';

/** How many pages past the screen are kept up to date in the key itself. */
export const NEAR_PAGES = 2;
/** How many pages one step between keys brings up to date. */
export const STEP_PAGES = 2;
/** How long after a key the first step waits: keys typed faster than this all come first. */
const STEP_DELAY = 30;

export type Far = {
  /** The first slice past those kept up to date in a key. */
  near(): number;
  /** Call after every update: schedules a step if some slices are behind. */
  later(): void;
  destroy(): void;
};

export function watchFar(opts: {
  /** The view's root, as tall as all its sheets. */
  root: HTMLElement;
  /** What is marked `data-pending` while slices are behind. */
  marked: HTMLElement;
  frame(): Frame;
  /** The first slice that is behind, or null. */
  behind(): number | null;
  /** Bring every slice before `upTo` up to date. */
  flush(upTo: number): void;
  /** Not now: an input method is composing. */
  busy(): boolean;
}): Far {
  let near = Infinity;
  let waiting = 0;
  const look = () => {
    const f = opts.frame();
    const top = opts.root.getBoundingClientRect().top;
    const page = Math.floor((innerHeight - top) / (f.pageH + f.gap));
    near = (Math.max(0, page) + 1 + NEAR_PAGES) * f.cols;
  };
  const mark = () => {
    const pending = opts.behind() !== null;
    if (opts.marked.dataset.pending !== String(pending))
      opts.marked.dataset.pending = String(pending);
  };
  const step = () => {
    waiting = 0;
    const at = opts.behind();
    if (at === null) return mark();
    if (opts.busy()) return later();
    opts.flush(Math.max(near, at + STEP_PAGES * opts.frame().cols));
    mark();
  };
  const later = () => {
    mark();
    if (!waiting && opts.behind() !== null) waiting = window.setTimeout(step, STEP_DELAY);
  };
  // Scrolled to: what comes into view is brought up to date before it is painted. Scroll events
  // do not bubble; the view scrolls in the editor's pane or with the window, so all are heard.
  const scrolled = () => {
    look();
    const at = opts.behind();
    if (at !== null && at < near && !opts.busy()) {
      opts.flush(near);
      mark();
    }
  };
  look();
  document.addEventListener('scroll', scrolled, { capture: true, passive: true });
  addEventListener('resize', scrolled);
  return {
    near: () => near,
    later,
    destroy() {
      clearTimeout(waiting);
      document.removeEventListener('scroll', scrolled, { capture: true });
      removeEventListener('resize', scrolled);
    },
  };
}
