import { describe, expect, test, vi } from 'vitest';
import {
  cropScale,
  CropCache,
  cropState,
  type HardBlock,
  Crops,
  matchRects,
  type Rect,
  renderRect,
  textInRect,
} from './crops';
import { OPS } from './pdf-rules';
import { PdfDocs, type PdfLoader } from './pdfdoc';

const rect = (n: number, from: number, hash: string, extra: Partial<Rect> = {}): Rect => ({
  file: 'main.tex',
  from,
  to: from + 10,
  hash,
  env: 'figure',
  n,
  page: 1,
  x: 10,
  y: 20,
  w: 100,
  h: 50,
  ...extra,
});
const block = (from: number, hash: string, env = 'figure'): HardBlock => ({
  file: 'main.tex',
  from,
  env,
  hash,
});
const bitmap = (w = 10, h = 10) =>
  ({ width: w, height: h, close: vi.fn() }) as unknown as ImageBitmap;

describe('matchRects', () => {
  test('a block takes the rectangle of its own hash, the nearest if the text repeats it', () => {
    const rects = [rect(1, 100, 'a'), rect(2, 300, 'a')];
    const [first, second] = matchRects([block(310, 'a'), block(90, 'a')], rects);
    expect(first![0]!.n).toBe(2);
    expect(second![0]!.n).toBe(1);
  });

  test('an edited block takes the one left over in its place', () => {
    const rects = [rect(1, 100, 'a'), rect(2, 300, 'b')];
    const out = matchRects([block(100, 'a'), block(300, 'edited')], rects);
    expect(out.map((g) => g![0]!.n)).toEqual([1, 2]);
  });

  test('without as many leftovers as blocks, a changed block has no picture', () => {
    const rects = [rect(1, 100, 'a')];
    const out = matchRects([block(100, 'x'), block(200, 'y')], rects);
    expect(out).toEqual([null, null]);
  });

  test('another environment is not taken in its place', () => {
    const out = matchRects([block(100, 'x', 'tikzpicture')], [rect(1, 100, 'a', { env: 'table' })]);
    expect(out).toEqual([null]);
  });

  test('a title across the columns, with lines set in one column under it, is the part across them (P15b)', () => {
    // acmart sigconf: \maketitle sets the title and authors across the page, then "Abstract" and
    // the keywords in the left column, with the abstract's text between them.
    const title = { env: 'maketitle', page: 1, x: 54, w: 504 };
    const rects = [
      rect(1, 100, 'a', { ...title, y: 544, w: 240, h: 35, fit: 'column' }),
      rect(1, 100, 'a', { ...title, y: 84, h: 134, fit: 'text' }),
      rect(1, 100, 'a', { ...title, y: 222, w: 240, h: 8, fit: 'column' }),
    ];
    const [g] = matchRects([block(100, 'a', 'maketitle')], rects);
    expect(g!.map((r) => [r.y, r.w])).toEqual([[84, 504]]);
    // Across two pages, every piece stays.
    const [h] = matchRects(
      [block(100, 'a', 'maketitle')],
      [rect(1, 100, 'a', { ...title, y: 84, fit: 'text' }), rect(1, 100, 'a', { page: 2 })],
    );
    expect(h!.map((r) => r.page)).toEqual([1, 2]);
  });

  test('the pieces of a block that crosses a page come together, by page', () => {
    const rects = [rect(1, 100, 'a', { page: 2 }), rect(1, 100, 'a', { page: 1 })];
    const [g] = matchRects([block(100, 'a')], rects);
    expect(g!.map((r) => r.page)).toEqual([1, 2]);
  });
});

describe('cropState', () => {
  const pieces = [rect(1, 0, 'a')];
  test('never built: the source', () => {
    expect(cropState({ pieces: null, hash: 'a', build: 'done' })).toBe('source');
    expect(cropState({ pieces: [], hash: 'a', build: 'building' })).toBe('source');
  });
  test('the same text: fresh, whatever the build is doing', () => {
    for (const build of ['building', 'done', 'failed'] as const)
      expect(cropState({ pieces, hash: 'a', build })).toBe('fresh');
  });
  test('edited: stale while it builds, failed when the build did not compile', () => {
    expect(cropState({ pieces, hash: 'b', build: 'building' })).toBe('stale');
    expect(cropState({ pieces, hash: 'b', build: 'done' })).toBe('stale');
    expect(cropState({ pieces, hash: 'b', build: 'failed' })).toBe('failed');
  });
});

describe('CropCache', () => {
  test('keeps `limit` bitmaps and closes the least recently used', () => {
    const cache = new CropCache(3);
    const made = ['a', 'b', 'c'].map((k) => {
      const b = bitmap();
      cache.set(k, b);
      return b;
    });
    cache.get('a'); // a is now the newest
    const d = bitmap();
    cache.set('d', d);
    expect(cache.size).toBe(3);
    expect(made[1]!.close).toHaveBeenCalledOnce(); // b went
    expect(made[0]!.close).not.toHaveBeenCalled();
    expect(cache.get('b')).toBeUndefined();
  });
  test('24 by default; 4 bytes a pixel; a build can be let go of whole', () => {
    const cache = new CropCache();
    expect(cache.limit).toBe(24);
    for (let i = 0; i < 30; i++) cache.set(`${i % 2 ? 'x' : 'y'}|${i}`, bitmap(10, 5));
    expect(cache.size).toBe(24);
    expect(cache.bytes).toBe(24 * 200);
    cache.dropBuild('x');
    expect(cache.size).toBe(12);
  });
  test('setting a key again closes the bitmap it had', () => {
    const cache = new CropCache();
    const old = bitmap();
    cache.set('k', old);
    cache.set('k', bitmap());
    expect(old.close).toHaveBeenCalledOnce();
    expect(cache.size).toBe(1);
  });
});

describe('cropScale', () => {
  test('quarter steps of the screen density, never past the pixel limit', () => {
    expect(cropScale(1.33, 2, { w: 100, h: 100 })).toBe(2.75);
    expect(cropScale(1, 3, { w: 100, h: 100 })).toBe(2);
    expect(cropScale(4, 2, { w: 2000, h: 2000 })).toBeLessThan(2);
  });
});

describe('PdfDocs', () => {
  const loader = () => {
    const destroyed: string[] = [];
    const load: PdfLoader = (src) => ({
      promise: src.includes('bad')
        ? Promise.reject(new Error('bad'))
        : Promise.resolve({ numPages: 1, getPage: async () => ({}) as never }),
      destroy: () => void destroyed.push(src),
    });
    return { load, destroyed };
  };
  test('one document for a build; the old one goes when the new is ready', async () => {
    const { load, destroyed } = loader();
    const docs = new PdfDocs(load);
    const a = docs.open('1', '/1/pdf');
    expect(docs.open('1', '/1/pdf')).toBe(a);
    await a;
    await docs.open('2', '/2/pdf');
    await Promise.resolve();
    expect(destroyed).toEqual(['/1/pdf']);
    expect(docs.build).toBe('2');
  });
  test('a PDF that cannot be read leaves the old one in place', async () => {
    const { load, destroyed } = loader();
    const docs = new PdfDocs(load);
    await docs.open('1', '/1/pdf');
    await expect(docs.open('2', '/bad/pdf')).rejects.toThrow('bad');
    await Promise.resolve();
    expect(docs.build).toBe('1');
    expect(destroyed).toEqual([]);
  });
});

test('the text a rectangle holds, as pdf.js gives a page: in reading order, a mark first (G1-F8)', () => {
  // A page 792 points tall; pdf.js puts a run's baseline origin at the bottom of the page.
  const run = (str: string, x: number, top: number) => ({
    str,
    transform: [10, 0, 0, 10, x, 792 - top],
  });
  const page = {
    view: [0, 0, 612, 792],
    items: [
      run('Above it.', 100, 90),
      run('independent of the signal.', 200, 120),
      run('The noise is', 110, 120),
      // The mark is raised: its baseline is 3 points higher than its line's.
      run('1', 100, 117),
      run('', 100, 125),
      run('Outside, to the right.', 520, 120),
      run('Below it.', 100, 160),
    ],
  };
  expect(textInRect(page, { x: 95, y: 110, w: 400, h: 15 })).toBe(
    '1 The noise is independent of the signal.',
  );
  expect(textInRect(page, { x: 0, y: 300, w: 10, h: 10 })).toBe('');
});

test('a rectangle of a page is painted alone: the canvas is its size, the page moved to its corner', async () => {
  const seen: unknown[] = [];
  const page = {
    getViewport: (o: { scale: number; offsetX?: number; offsetY?: number }) => (
      seen.push(o),
      { width: 0, height: 0 }
    ),
    render: () => ({ promise: Promise.resolve() }),
  };
  const canvas = { width: 0, height: 0 } as HTMLCanvasElement;
  await renderRect(page, { x: 10, y: 20, w: 100.2, h: 50 }, 2, canvas);
  expect([canvas.width, canvas.height]).toEqual([201, 100]);
  expect(seen).toEqual([{ scale: 2, offsetX: -20, offsetY: -40 }]);
});

describe('Crops.printed', () => {
  const page = (ops?: boolean) => ({
    view: [0, 0, 612, 792],
    getViewport: () => ({ width: 0, height: 0 }),
    render: () => ({ promise: Promise.resolve() }),
    getTextContent: async () => ({
      items: [
        { str: 'Title', transform: [10, 0, 0, 10, 72, 700], width: 30 },
        { type: 'beginMarkedContent' },
      ],
    }),
    ...(ops && {
      // pdfTeX's 4pt bar 1in from the top, as pdf.js lists it.
      getOperatorList: async () => ({
        fnArray: [OPS.save, OPS.transform, OPS.setLineWidth, OPS.constructPath, OPS.restore],
        argsArray: [
          null,
          [1, 0, 0, 1, 72, 718],
          [4],
          [OPS.stroke, [null], new Float32Array([0, 0, 468, 0])],
          null,
        ],
      }),
    }),
  });

  test("a page's box, its text and its rules, read once for each build and page", async () => {
    const getPage = vi.fn(async () => page(true));
    const doc = Promise.resolve({ numPages: 1, getPage });
    const crops = new Crops();
    const read = await crops.printed('b1', doc, 1);
    expect(read.view).toEqual([0, 0, 612, 792]);
    expect(read.runs.map((r) => r.str)).toEqual(['Title']);
    expect(read.rules).toEqual([{ x: 72, y: 72, w: 468, h: 4, color: '#000000' }]);
    await crops.printed('b1', doc, 1);
    expect(getPage).toHaveBeenCalledTimes(1);
    // A build no longer shown is let go of.
    crops.dropTexts('b1');
    await crops.printed('b1', doc, 1);
    expect(getPage).toHaveBeenCalledTimes(2);
  });

  test('no rules where pdf.js gives no operator list', async () => {
    const doc = Promise.resolve({ numPages: 1, getPage: async () => page(false) });
    expect((await new Crops().printed('b1', doc, 1)).rules).toEqual([]);
  });
});
