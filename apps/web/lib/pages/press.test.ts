// A press on the pages (press.ts): how long the layout waits for it, and that it never waits
// for ever.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { DOUBLE_MS, PRESS_MS, pressOf } from './press';

type Told = { rebreak: true } | { settle: true } | { flush: number };

beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] }));
afterEach(() => void vi.useRealTimers());

/** A stand-in for the pages' root and its window, and the press on it. */
function pages() {
  const win = Object.assign(new EventTarget(), {
    setTimeout: (f: () => void, ms: number) => setTimeout(f, ms),
    clearTimeout: (id: number) => clearTimeout(id),
  });
  const inside = {};
  const root = Object.assign(new EventTarget(), {
    ownerDocument: { defaultView: win },
    contains: (node: unknown) => node === inside,
  });
  const over: Told[][] = [];
  const press = pressOf<Told>(root as unknown as HTMLElement, (tolds) => void over.push(tolds));
  const send = (to: EventTarget, type: string, more: object = {}) =>
    to.dispatchEvent(Object.assign(new Event(type), { isPrimary: true, button: 0, ...more }));
  /** A pointer event's target is read-only on a real event: a stand-in for one. */
  const pointerdown = (target: unknown, more: object = {}) => {
    const event = Object.assign(new Event('pointerdown'), { isPrimary: true, button: 0, ...more });
    Object.defineProperty(event, 'target', { value: target });
    win.dispatchEvent(event);
  };
  return {
    press,
    over,
    down: (more: object = {}) => pointerdown(inside, more),
    elsewhere: () => pointerdown({}),
    up: () => send(win, 'pointerup'),
    move: (buttons: number) => send(win, 'pointermove', { buttons }),
    send: (type: string, on: 'root' | 'win' = 'win', more: object = {}) =>
      send(on === 'root' ? root : win, type, more),
    key: (key: string) => send(win, 'keydown', { key }),
  };
}

test('no press: the layout does not wait', () => {
  const p = pages();
  expect(p.press.on()).toBe(false);
  expect(p.press.waiting()).toBe(false);
  p.up();
  p.move(0);
  p.key('a');
  expect(p.over).toEqual([]);
});

test('from the pointer down until a second press of a double click could no longer come', () => {
  const p = pages();
  p.down();
  expect(p.press.on()).toBe(true);
  vi.advanceTimersByTime(200);
  p.up();
  vi.advanceTimersByTime(DOUBLE_MS - 1);
  expect(p.press.on()).toBe(true);
  expect(p.over).toEqual([]);
  vi.advanceTimersByTime(1);
  expect(p.press.on()).toBe(false);
  expect(p.over).toEqual([[]]);
});

test('the second press of a double click is the same press going on', () => {
  const p = pages();
  p.down();
  p.up();
  vi.advanceTimersByTime(DOUBLE_MS - 100);
  p.down();
  p.up();
  vi.advanceTimersByTime(DOUBLE_MS - 1);
  expect(p.press.on()).toBe(true);
  vi.advanceTimersByTime(1);
  expect(p.over).toEqual([[]]);
});

test('what asked for a layout during the press is told once it is over, each kind once', () => {
  const p = pages();
  p.down();
  p.press.wait({ settle: true });
  p.press.wait({ flush: 3 });
  p.press.wait({ rebreak: true });
  p.press.wait({ flush: 7 });
  expect(p.press.waiting()).toBe(true);
  p.up();
  vi.advanceTimersByTime(DOUBLE_MS);
  expect(p.over).toEqual([[{ settle: true }, { flush: 7 }, { rebreak: true }]]);
  expect(p.press.waiting()).toBe(false);
});

test('a collaborator layout uses the newest accepted crop during a press', () => {
  const p = pages();
  const previous = vi.fn();
  const next = vi.fn();
  p.down();
  p.press.stageBeforeLayout(previous);
  p.press.wait({ rebreak: true });
  p.press.stageBeforeLayout(next);
  p.press.beforeLayout(false, false, true);
  expect(next).not.toHaveBeenCalled();
  p.press.beforeLayout(true, false, false);
  expect(previous).not.toHaveBeenCalled();
  expect(next).toHaveBeenCalledTimes(1);
  expect(p.press.waiting()).toBe(true);
  p.up();
  vi.advanceTimersByTime(DOUBLE_MS);
  p.press.beforeLayout(false, true, false);
  expect(next).toHaveBeenCalledTimes(1);
});

test('a drag keeps the layout waiting for as long as the pointer is heard of', () => {
  const p = pages();
  p.down();
  for (let i = 0; i < 20; i++) {
    vi.advanceTimersByTime(PRESS_MS - 100);
    p.move(1);
  }
  expect(p.press.on()).toBe(true);
  expect(p.over).toEqual([]);
  p.up();
  vi.advanceTimersByTime(DOUBLE_MS);
  expect(p.over).toEqual([[]]);
});

test('something else done after the pointer is up ends it at once; a modifier key does not', () => {
  const others: [string, (p: ReturnType<typeof pages>) => void][] = [
    ['a key', (p) => p.key('a')],
    ['the wheel', (p) => p.send('wheel', 'root')],
    ['the keyboard given to a box', (p) => p.send('focusin')],
    ['a press somewhere else', (p) => p.elsewhere()],
  ];
  for (const [what, other] of others) {
    const p = pages();
    p.down();
    // With the pointer down, none of them ends it (a press somewhere else is not tried).
    if (what !== 'a press somewhere else') other(p);
    expect(p.press.on(), what).toBe(true);
    p.up();
    p.key('Shift');
    expect(p.press.on(), what).toBe(true);
    other(p);
    expect(p.press.on()).toBe(false);
    expect(p.over).toEqual([[]]);
    // Once only: the timer of the press is gone with it.
    vi.advanceTimersByTime(PRESS_MS * 2);
    expect(p.over).toEqual([[]]);
  }
});

test('the press always ends', () => {
  const ends: [string, (p: ReturnType<typeof pages>) => void][] = [
    ['the pointer cancelled', (p) => p.send('pointercancel')],
    ['its capture lost', (p) => p.send('lostpointercapture')],
    ['a menu opened on it', (p) => p.send('contextmenu', 'root')],
    ['the window left', (p) => p.send('blur')],
    ['a move with no button down', (p) => p.move(0)],
    ['nothing heard of the pointer', () => vi.advanceTimersByTime(PRESS_MS)],
  ];
  for (const [what, end] of ends) {
    const p = pages();
    p.down();
    p.press.wait({ rebreak: true });
    vi.advanceTimersByTime(100);
    end(p);
    expect(p.press.on(), what).toBe(false);
    expect(p.over, what).toEqual([[{ rebreak: true }]]);
  }
});

test('another button, or another finger, is no press on the text; nor is one on a view that is gone', () => {
  const p = pages();
  p.down({ button: 2 });
  p.down({ isPrimary: false });
  expect(p.press.on()).toBe(false);
  p.press.destroy();
  p.down();
  expect(p.press.on()).toBe(false);
  expect(p.over).toEqual([]);
});
