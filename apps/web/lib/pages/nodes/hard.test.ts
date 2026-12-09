// When a hard block counts as near (hard.ts, `watchNear`): its picture is painted only then. Pages
// scrolls inside the editor's pane, not the window, so "near" has to reach past the pane's own
// edges too, or a block just under the pane's bottom is never painted until it is scrolled to.
import { afterEach, expect, test, vi } from 'vitest';
import { fitRuns, fitWhenShown, NEAR_MARGIN, watchNear } from './hard';

afterEach(() => vi.unstubAllGlobals());

type Seen = { isIntersecting: boolean };
function fakeObserver() {
  const made: {
    tell: (seen: Seen[]) => void;
    options: IntersectionObserverInit;
    watched: Element[];
    off: boolean;
  }[] = [];
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      private readonly me;
      constructor(tell: (seen: Seen[]) => void, options: IntersectionObserverInit) {
        this.me = { tell, options, watched: [] as Element[], off: false };
        made.push(this.me);
      }
      observe(el: Element) {
        this.me.watched.push(el);
      }
      disconnect() {
        this.me.off = true;
      }
    },
  );
  return made;
}

test('near reaches 1.5 screens past every box that scrolls, not only the window', () => {
  const made = fakeObserver();
  const target = {} as Element;
  const stop = watchNear(target, () => {});
  expect(made).toHaveLength(1);
  const { options, watched } = made[0]!;
  expect(watched).toEqual([target]);
  expect(options.root).toBeNull();
  expect(options.rootMargin).toBe(NEAR_MARGIN);
  // The pane between the block and the window cuts what the observer sees: without this, its
  // edge is where "near" ends.
  expect(options.scrollMargin).toBe(NEAR_MARGIN);
  stop();
  expect(made[0]!.off).toBe(true);
});

test('the last thing seen is what is told', () => {
  const made = fakeObserver();
  const told: boolean[] = [];
  watchNear({} as Element, (near) => told.push(near));
  made[0]!.tell([{ isIntersecting: false }, { isIntersecting: true }]);
  made[0]!.tell([{ isIntersecting: false }]);
  expect(told).toEqual([true, false]);
});

// A reference list's runs are fitted to the PDF's baselines and widths (`fitRuns`) by measuring
// them, which only a list that is laid out can be. A block far below the window is not laid out
// (`content-visibility: auto`): a run's baseline mark there has no box, read as the window's top,
// and the run was put as far below its place as the list was below the window, off every sheet
// (a seven-page paper's references, blank on its page 6).

/** A list of one run, 2200 px below the window's top, laid out or not (`shown.now`). */
function fakeList(shown: { now: boolean }) {
  const at = 2200;
  // The run's baseline is 12 px below its box's top: its mark's box, when it has one.
  const mark = {
    style: { cssText: '' },
    getBoundingClientRect: () => ({ bottom: shown.now ? at + 12 : 0 }),
    remove() {},
  };
  vi.stubGlobal('document', { createElement: () => mark });
  const run = {
    // Drawn 30 px down, 40 px wide; the PDF has its baseline 40 px down, and it 50 px wide.
    style: { top: '30px', transform: '' },
    dataset: { b: '40', w: '50' },
    offsetWidth: 40,
    offsetHeight: 16,
    getBoundingClientRect: () => ({ top: at, height: 16 }),
    prepend() {},
  };
  const list = {
    isConnected: true,
    closest: () => null,
    checkVisibility: () => shown.now,
    querySelectorAll: () => [run],
  };
  return { list: list as unknown as HTMLElement, run };
}

test('a reference list that is not laid out is left as drawn, not put off its sheet', () => {
  const { list, run } = fakeList({ now: false });
  fitRuns(list);
  expect(run.style).toEqual({ top: '30px', transform: '' });
});

test('a reference list is fitted when it is laid out, each time it is, until it is dropped', () => {
  const observer = { tell: null as null | (() => void), off: false };
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(tell: () => void) {
        observer.tell = tell;
      }
      observe() {}
      disconnect() {
        observer.off = true;
      }
    },
  );
  const shown = { now: false };
  const { list, run } = fakeList(shown);
  const stop = fitWhenShown(list);
  // Told while its block is skipped (drawn far below): left as drawn.
  observer.tell!();
  expect(run.style).toEqual({ top: '30px', transform: '' });
  // Laid out (its block always is, or it is scrolled to): on the PDF's baseline, at its width.
  shown.now = true;
  observer.tell!();
  expect(run.style).toEqual({ top: '28px', transform: 'scaleX(1.25)' });
  stop();
  expect(observer.off).toBe(true);
});
