// Pages: where the eye is, and keeping it there (G1-F28, "the caret stays on screen").
//
// - The scroller: the box that scrolls the pages up and down. In a wide, tall window that is the
//   editor's pane, under its sticky toolbar; otherwise the window itself.
// - What it shows: its box in the window, less its `scroll-padding`. The bars that stay on screen
//   over the pages (the editor's toolbar and status strip, the page's own status bar) are given
//   as the scroller's top padding (PagesView), so a line under them is not "in sight".
// - `reveal`: bring a rectangle into what the scroller shows, the least scroll that does it
//   ('nearest'), or with its top a third of the way down ('third': a jump to a heading).
//
// Every scroll here is instant: the eye is kept still by moving the view in the same frame as
// what moved under it.

/** The nearest box that scrolls `el` up and down; the window's, if none inside it does. */
export function scrollerOf(el: Element): HTMLElement {
  for (let at = el.parentElement; at; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if ((overflowY === 'auto' || overflowY === 'scroll') && at.scrollHeight > at.clientHeight + 1)
      return at;
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}

const px = (v: string) => {
  const n = Number.parseFloat(v);
  return Number.isFinite(n) ? n : 0;
};

/** The band of the window a scroller shows text in: its box, less its scroll padding. */
export function sight(scroller: HTMLElement) {
  // (Read from the window, which a test's stand-in gives without a style to read.)
  const css: Partial<CSSStyleDeclaration> = window.getComputedStyle?.(scroller) ?? {};
  const height = window.innerHeight;
  const width = window.innerWidth ?? Infinity;
  const window_ = scroller === document.scrollingElement || scroller === document.documentElement;
  const box = window_
    ? { top: 0, bottom: height, left: 0, right: width }
    : scroller.getBoundingClientRect();
  const top = Math.max(0, box.top) + px(css.scrollPaddingTop ?? '');
  const bottom = Math.min(height, box.bottom) - px(css.scrollPaddingBottom ?? '');
  const left = Math.max(0, box.left) + px(css.scrollPaddingLeft ?? '');
  const right = Math.min(width, box.right) - px(css.scrollPaddingRight ?? '');
  return { top, bottom: Math.max(top + 1, bottom), left, right: Math.max(left + 1, right) };
}

/** Scroll a box (or the window) by so much, at once. */
export function scrollBy(scroller: HTMLElement, top: number, left = 0) {
  if (!top && !left) return;
  const box = scroller === document.documentElement ? window : scroller;
  box.scrollBy({ top, left, behavior: 'instant' });
  // Said at once: the browser's own `scroll` comes a frame later, and what was in sight is not.
  dispatchEvent(new Event(SCROLLED));
}

/** Said on the window as soon as `scrollBy` has scrolled. */
export const SCROLLED = 'pw-scrolled';

/** Room kept between a revealed line and the edge of what is shown. */
const MARGIN = 8;

type Rect = { top: number; bottom: number; left: number; right: number };

/**
 * Bring `rect` (in the window) into what the boxes that scroll `from` show, each in turn from the
 * nearest out, as the browser's own `scrollIntoView` does, but measured against each box's scroll
 * padding: the bars that stay on screen over the text cover none of it. `third`: its top a third
 * of the way down what the nearest box that scrolls up and down shows (a jump to a place, not a
 * step to it). `partly`: a box (a picture selected whole) that is in sight in part already is
 * left where it is: it was just pressed there, or arrived at, and moving it moved the page under
 * the pointer.
 */
export function reveal(
  from: Element,
  rect: Rect,
  how: 'nearest' | 'third' = 'nearest',
  partly = false,
) {
  let r = { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right };
  let vertical = false;
  const boxes: HTMLElement[] = [];
  for (let at = from.parentElement; at; at = at.parentElement) {
    const css = getComputedStyle(at);
    const y = /(auto|scroll)/.test(css.overflowY) && at.scrollHeight > at.clientHeight + 1;
    const x = /(auto|scroll)/.test(css.overflowX) && at.scrollWidth > at.clientWidth + 1;
    if (x || y) boxes.push(at);
  }
  boxes.push((document.scrollingElement as HTMLElement | null) ?? document.documentElement);
  for (const box of boxes) {
    const css = getComputedStyle(box);
    const isWindow = box === document.scrollingElement || box === document.documentElement;
    const canY = isWindow || /(auto|scroll)/.test(css.overflowY);
    const canX = isWindow || /(auto|scroll)/.test(css.overflowX);
    const s = sight(box);
    let dy = 0;
    if (canY) {
      if (how === 'third' && !vertical) dy = r.top - (s.top + (s.bottom - s.top) / 3);
      else if (partly && r.bottom > s.top + MARGIN && r.top < s.bottom - MARGIN) dy = 0;
      else if (r.bottom - r.top > s.bottom - s.top - 2 * MARGIN || r.top < s.top + MARGIN)
        dy = r.top - (s.top + MARGIN);
      else if (r.bottom > s.bottom - MARGIN) dy = r.bottom - (s.bottom - MARGIN);
      vertical = true;
    }
    let dx = 0;
    if (canX) {
      if (r.left < s.left) dx = r.left - s.left - MARGIN;
      else if (r.right > s.right) dx = Math.min(r.right - s.right + MARGIN, r.left - s.left);
    }
    const [top0, left0] = [box.scrollTop, box.scrollLeft];
    scrollBy(box, dy, dx);
    // What it really moved (it stops at either end): the rectangle moved the other way.
    const movedY = box.scrollTop - top0;
    const movedX = box.scrollLeft - left0;
    r = {
      top: r.top - movedY,
      bottom: r.bottom - movedY,
      left: r.left - movedX,
      right: r.right - movedX,
    };
  }
}
