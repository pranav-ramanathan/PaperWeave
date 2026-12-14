// When a hard block counts as near (hard.ts, `watchNear`): its picture is painted only then. Pages
// scrolls inside the editor's pane, not the window, so "near" has to reach past the pane's own
// edges too, or a block just under the pane's bottom is never painted until it is scrolled to.
import { afterEach, expect, test, vi } from 'vitest';
import { CROP_EDGE, type Crops } from '../crops';
import { drawHard, fitRuns, fitWhenShown, type HardProps, NEAR_MARGIN, watchNear } from './hard';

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

test('a shorter crop keeps the previous drawing until its pixels are ready', async () => {
  class Element {
    children: Element[] = [];
    parent?: Element;
    style: Record<string, string> = {};
    dataset: Record<string, string> = {};
    width = 0;
    height = 0;
    setAttribute() {}
    removeAttribute() {}
    replaceChildren() {
      this.children = [];
    }
    append(...children: Element[]) {
      for (const child of children) child.parent = this;
      this.children.push(...children);
    }
    remove() {
      const parent = this.parent;
      if (parent) parent.children = parent.children.filter((child) => child !== this);
    }
    getContext() {
      return { drawImage() {} };
    }
  }
  vi.stubGlobal('document', { createElement: () => new Element() });
  vi.stubGlobal('window', { devicePixelRatio: 1 });
  let paint = (_pixels: { width: number; height: number }) => {};
  const crops = {
    peek: (build: string) => (build === 'old' ? { width: 100, height: 30 } : undefined),
    draw: () => new Promise((resolve) => (paint = resolve)),
  } as unknown as Crops;
  const rect = {
    file: 'main.tex',
    from: 0,
    to: 10,
    hash: 'h',
    page: 1,
    x: 0,
    y: 0,
    w: 100,
    h: 30,
    env: 'figure',
    n: 1,
  };
  const props: HardProps = {
    build: 'old',
    doc: Promise.resolve({}) as HardProps['doc'],
    pieces: [rect],
    hash: rect.hash,
    source: 'Sample crop',
    build_now: 'done',
    logUrl: null,
    pxPerPt: 1,
    near: true,
    env: rect.env,
  };
  const resized = vi.fn();
  const figure = drawHard(crops, { ...props, onHeightChange: resized });
  const body = (figure.el as unknown as Element).children[0]!;
  expect(body.children.map((canvas) => [canvas.style.height, canvas.height])).toEqual([
    ['30px', 30],
  ]);
  const previous = body.children[0];
  figure.update({ ...props, build: 'new', pieces: [{ ...rect, h: 10 }], onHeightChange: resized });
  expect(figure.height()).toBe(30);
  expect(body.children[0]).toBe(previous);
  expect(previous?.height).toBe(30);
  expect(resized).not.toHaveBeenCalled();
  paint({ width: 100, height: 10 });
  await Promise.resolve();
  expect(figure.ready()).toBe(true);
  expect(figure.height()).toBe(10);
  expect(resized).toHaveBeenCalledTimes(1);
  expect(body.children.map((canvas) => [canvas.style.height, canvas.height])).toEqual([
    ['10px', 10],
  ]);
  figure.destroy();
});

test('a crop draws CROP_EDGE past its right beside it, and keeps the size the build gave it', async () => {
  // ICML page 1: `dvips ... paper.dvi` runs past the column. The crop stops at the column and the
  // sheet's furniture starts CROP_EDGE past it (sheets.ts furnitureHole): the edge fills between.
  class Element {
    children: Element[] = [];
    style: Record<string, string> = {};
    dataset: Record<string, string> = {};
    width = 0;
    height = 0;
    drawn: number[] = [];
    setAttribute() {}
    removeAttribute() {}
    replaceChildren(...children: Element[]) {
      this.children = children;
    }
    append(...children: Element[]) {
      this.children.push(...children);
    }
    remove() {}
    getContext() {
      return { drawImage: (_b: unknown, x: number) => this.drawn.push(x) };
    }
    toDataURL() {
      return `data:${this.width}x${this.height}@${this.drawn.join()}`;
    }
  }
  vi.stubGlobal('document', { createElement: () => new Element() });
  vi.stubGlobal('window', { devicePixelRatio: 1 });
  const asked: { w: number; h: number }[] = [];
  let paint = (_pixels: { width: number; height: number }) => {};
  const crops = {
    peek: () => undefined,
    draw: (_b: string, _d: unknown, r: { w: number; h: number }) => {
      asked.push({ w: r.w, h: r.h });
      return new Promise((resolve) => (paint = resolve));
    },
  } as unknown as Crops;
  const rect = {
    file: 'main.tex',
    from: 0,
    to: 10,
    hash: 'h',
    page: 1,
    x: 0,
    y: 0,
    w: 234,
    h: 17,
    env: 'verbatim',
    n: 1,
  };
  const figure = drawHard(crops, {
    build: 'b',
    doc: Promise.resolve({}) as HardProps['doc'],
    pieces: [rect],
    hash: rect.hash,
    source: '\\begin{verbatim}dvips -o paper.ps paper.dvi\\end{verbatim}',
    build_now: 'done',
    logUrl: null,
    pxPerPt: 2,
    near: true,
    env: rect.env,
  });
  // The PDF is drawn CROP_EDGE wider than the rectangle...
  expect(asked).toEqual([{ w: 234 + CROP_EDGE, h: 17 }]);
  const root = figure.el as unknown as Element;
  const canvas = root.children[0]!.children[0]!;
  // ...and the crop is laid out and painted at the rectangle's size, as the build gave it.
  expect([canvas.style.width, canvas.style.height, canvas.style.marginRight]).toEqual([
    '468px',
    '34px',
    undefined,
  ]);
  paint({ width: Math.ceil((234 + CROP_EDGE) * 2), height: 34 });
  await Promise.resolve();
  expect([canvas.width, canvas.height]).toEqual([468, 34]);
  // The rest is its edge, beside it and not a canvas of its own: the pixels past the right.
  const edge = root.children.at(-1)!.children;
  expect(edge).toHaveLength(1);
  expect(edge[0]!.style.cssText).toContain(`width:${CROP_EDGE * 2}px`);
  expect(edge[0]!.style.cssText).toContain(`url(data:${CROP_EDGE * 2}x34@-468)`);
  figure.destroy();
});
