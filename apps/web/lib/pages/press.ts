// Pages: a press on the pages, during which the layout waits (CLICK-CARET). The view (view.ts)
// asks `on()` before it lays the pages out again for anything but a change of the text, and is
// told what waited once the press is over.

/** How long after a press a second one makes a double click of it (the editor's own measure). */
export const DOUBLE_MS = 500;
/** How long a press with nothing heard of its pointer is taken to be still under way. */
export const PRESS_MS = DOUBLE_MS + 1000;

const CAPTURE = { capture: true };

/**
 * A press on the pages, and what waits for it to be over (CLICK-CARET). The person aims at what
 * the page shows when the pointer goes down, and goes on aiming at it until the press is over:
 * the pointer up again, and no second press of a double click to come. If the lines move in
 * between, what follows lands on other text than was aimed at:
 *
 * - the second press of a double click selects a word a line below the one pressed on;
 * - a pointer that moves a pixel before it is let go (most do) drags a selection from the caret,
 *   which went up with its line, to the place now under the pointer: a line of text is selected,
 *   and the next key typed replaces it.
 *
 * And a press is itself what moves them: it takes the caret out of the paragraph just typed in,
 * whose first lines were kept as they were while it was typed in (DESIGN 4.2) and which is broken
 * whole again once the caret leaves it, often a line shorter (after a typed `\citep{…}` became a
 * citation). The editor hears of the caret a task after the pointer went down, so that was inside
 * the click. A build that settles, citation labels or a face arriving do the same by chance.
 *
 * So while a press is on, the layout is not made again. Only the layout waits: a change of the
 * text (a co-author's, a key) is laid out at once, as ever. What asked for a layout is told once
 * the press is over (`over`), each kind once.
 *
 * The press is over `DOUBLE_MS` after the pointer came up, or at once when the person does
 * something else: a key that is not a modifier's, the wheel, a press somewhere else, or the
 * keyboard given to something (a box of LaTeX that the press opened: the room made for it is laid
 * out at once). And always: the pointer cancelled,
 * its capture lost, a menu opened on it, the window left, a move with no button down, or nothing
 * heard of the pointer for `PRESS_MS`. While it is dragged it is heard of, and the layout waits
 * for the drag to end.
 */
export function pressOf<Told extends object>(root: HTMLElement, over: (tolds: Told[]) => void) {
  /** The pointer is down. */
  let down = false;
  /** When the press is over, if nothing else happens (the page's clock). */
  let until = -Infinity;
  let timer = 0;
  const due = new Map<string, Told>();
  let staged: (() => void) | undefined;
  const win = root.ownerDocument.defaultView ?? window;
  const on = () => performance.now() < until;
  const end = () => {
    win.clearTimeout(timer);
    timer = 0;
    const was = until;
    down = false;
    until = -Infinity;
    if (was === -Infinity) return;
    const tolds = [...due.values()];
    due.clear();
    over(tolds);
  };
  const hold = (ms: number) => {
    until = performance.now() + ms;
    win.clearTimeout(timer);
    timer = win.setTimeout(end, ms);
  };
  const pressed = (event: PointerEvent) => {
    // A press somewhere else (a tool of the toolbar): no second press on the text is to come.
    if (!root.contains(event.target as Node | null)) return other();
    if (!event.isPrimary || event.button !== 0) return;
    down = true;
    hold(PRESS_MS);
  };
  const moved = (event: PointerEvent) => {
    if (!down || !event.isPrimary) return;
    if (event.buttons === 0) end();
    else hold(PRESS_MS);
  };
  const released = (event: PointerEvent) => {
    if (!down || !event.isPrimary) return;
    down = false;
    hold(DOUBLE_MS);
  };
  const cancelled = () => void (on() && end());
  /** Something else done with no pointer down: no second press is waited for. */
  const other = () => void (!down && on() && end());
  /** A key: unless it is a modifier's (Shift, held for the next press). */
  const key = (event: KeyboardEvent) => {
    if (!['Shift', 'Control', 'Alt', 'Meta', 'AltGraph'].includes(event.key)) other();
  };
  win.addEventListener('pointerdown', pressed, CAPTURE);
  win.addEventListener('keydown', key, CAPTURE);
  win.addEventListener('focusin', other, CAPTURE);
  root.addEventListener('wheel', other, { ...CAPTURE, passive: true });
  root.addEventListener('contextmenu', cancelled, CAPTURE);
  win.addEventListener('pointermove', moved, CAPTURE);
  win.addEventListener('pointerup', released, CAPTURE);
  win.addEventListener('pointercancel', cancelled, CAPTURE);
  win.addEventListener('lostpointercapture', cancelled, CAPTURE);
  win.addEventListener('blur', cancelled);
  return {
    /** A press is under way: the layout waits. */
    on,
    /** A layout was asked for during the press: made once it is over. */
    wait(told: Told) {
      // The kind is the key: of two of a kind the later says all the earlier did.
      due.set(Object.keys(told)[0] ?? '', told);
    },
    stageBeforeLayout(finish: () => void) {
      staged = finish;
    },
    beforeLayout(docChanged: boolean, requested: boolean, caretLeft: boolean) {
      // Document changes lay out the page even while the press holds requested relayouts.
      if (!staged || !(docChanged || requested || (caretLeft && !on()))) return;
      const finish = staged;
      staged = undefined;
      finish();
    },
    /** Whether a layout is waiting for the press to be over. */
    waiting: () => on() && due.size > 0,
    destroy() {
      win.clearTimeout(timer);
      until = -Infinity;
      due.clear();
      staged = undefined;
      win.removeEventListener('pointerdown', pressed, CAPTURE);
      win.removeEventListener('keydown', key, CAPTURE);
      win.removeEventListener('focusin', other, CAPTURE);
      root.removeEventListener('wheel', other, CAPTURE);
      root.removeEventListener('contextmenu', cancelled, CAPTURE);
      win.removeEventListener('pointermove', moved, CAPTURE);
      win.removeEventListener('pointerup', released, CAPTURE);
      win.removeEventListener('pointercancel', cancelled, CAPTURE);
      win.removeEventListener('lostpointercapture', cancelled, CAPTURE);
      win.removeEventListener('blur', cancelled);
    },
  };
}
