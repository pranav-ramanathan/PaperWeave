// Pages: the bars that stay on screen over the pages, and the room they take (G1-F28).
//
// In a wide, tall window the editor's pane scrolls the pages, and above them, stuck to its top,
// are the editor's status strip, its toolbar, and Find when it is open (toolbar.css). The page's
// own bar (its status and what it says, PagesView) is in the toolbar's row, and is covered with
// it; where it is not (a frame with no toolbar) it is stuck below them, and covers its own room.
// Before, the strip and the toolbar scrolled away with the paper, so every Citation, Reference or
// Equation press meant a trip back to page 1 (overleaf-power NF7). In a narrow or short window (a
// phone, 400 % zoom) the window scrolls, and nothing stays: a toolbar stuck there would fill the
// screen.
//
// Each is stuck below the ones before it: their heights are measured, whenever one changes, and
// given to the style sheet as variables on the pane (`--pw-strip`, `--pw-tools`, `--pw-head`).
// What they cover together is the scroller's top scroll padding, so that a line brought into view
// (eye.ts `reveal`, the browser's own `scrollIntoView`) is brought below them, never under them
// (keyboard-sr F4: after Escape from a table box the caret's line was at y=9, under two bars).

const HEAD = ['.editor-bar', '.toolbar', '.editor-find'];
const VARS = ['--pw-strip', '--pw-tools', '--pw-head'];

/** Keep the stuck bars' heights on the pane, and the room they cover as its scroll padding. */
export function keepStuck(host: HTMLElement, bar: HTMLElement): () => void {
  const pane = host.closest<HTMLElement>('section[aria-label^="Editor for"]');
  const page = document.documentElement;
  let padded: HTMLElement | null = null;
  const measure = () => {
    // The parts of the head stuck now (the style sheet says when), in order, and how far down
    // each one ends.
    let below = 0;
    const stuck = HEAD.map((sel) => {
      const el = pane?.querySelector<HTMLElement>(`:scope > ${sel}`);
      if (el && getComputedStyle(el).position === 'sticky') below += el.offsetHeight;
      return below;
    });
    // A box stuck in the pane sticks inside its padding: each top is measured from there.
    const inset = below > 0 && pane ? Number.parseFloat(getComputedStyle(pane).paddingTop) : 0;
    if (pane) VARS.forEach((name, i) => pane.style.setProperty(name, `${stuck[i] - inset}px`));
    // (The bar's own margin below it is not covered: the text shows there. In the toolbar, it is
    // the toolbar's room.)
    const room = below + (bar.closest(HEAD.join(',')) ? 0 : bar.offsetHeight);
    // The box that scrolls the pages up and down: the pane while its head is stuck in it, else
    // the window.
    const scroller = pane && below > 0 ? pane : page;
    if (padded && padded !== scroller) padded.style.removeProperty('scroll-padding-top');
    scroller.style.scrollPaddingTop = `${Math.ceil(room)}px`;
    padded = scroller;
  };
  const watch = new ResizeObserver(measure);
  watch.observe(bar);
  if (pane) {
    watch.observe(pane);
    for (const sel of HEAD) {
      const el = pane.querySelector(`:scope > ${sel}`);
      if (el) watch.observe(el);
    }
  }
  // Find comes and goes.
  const comes = pane
    ? new MutationObserver(() => {
        for (const sel of HEAD) {
          const el = pane.querySelector(`:scope > ${sel}`);
          if (el) watch.observe(el);
        }
        measure();
      })
    : null;
  comes?.observe(pane!, { childList: true });
  addEventListener('resize', measure);
  measure();
  return () => {
    watch.disconnect();
    comes?.disconnect();
    removeEventListener('resize', measure);
    padded?.style.removeProperty('scroll-padding-top');
    if (pane) for (const name of VARS) pane.style.removeProperty(name);
  };
}
