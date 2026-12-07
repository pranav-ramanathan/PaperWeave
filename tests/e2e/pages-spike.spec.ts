// The Pages design's first spike, /spike/pages: thirty two-column pages of generated text in
// prosemirror-view, the line ends forced by widget decorations, the columns shown by moving
// slices of one galley. Each test is one item of the pass list in docs/pages-spike-view.md,
// which says what was measured and what it means. The page is there only where SPIKE is on.
// Needs no sign-in.
import { expect, type Page, test } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import type { Mounted } from '../../apps/web/lib/pages/spike/view';
import { refusals } from './helpers';

declare global {
  interface Window {
    __pages?: Mounted;
  }
}

test.use({ viewport: { width: 1100, height: 900 } });

async function open(page: Page, query = '') {
  refusals(page.context());
  await page.goto('/spike/pages' + query);
  await page.waitForFunction(() => !!window.__pages);
}
/** Long enough for the editor to have read a selection the browser moved. */
const beat = (page: Page, ms = 15) =>
  page.evaluate((t) => new Promise((r) => setTimeout(r, t)), ms);
const press = async (page: Page, key: string) => {
  await page.keyboard.press(key);
  await beat(page);
};
/** Far pages are brought up to date between keys: wait until none is behind. */
const settled = (page: Page) => page.waitForFunction(() => !window.__pages!.layout().pending);
const blocks = (page: Page) => page.evaluate(() => window.__pages!.layout().blocks);
const select = (page: Page, anchor: number, head = anchor) =>
  page.evaluate(([a, h]) => window.__pages!.select(a, h), [anchor, head]);
const box = (page: Page, b: number, li: number) =>
  page.evaluate(([bi, l]) => window.__pages!.box(bi, l), [b, li]);

/** Where the caret (or the selection's moving end) is: block, line, letters into the line, and from the column's edge. */
const where = (page: Page) =>
  page.evaluate(() => {
    const p = window.__pages!;
    const { blocks } = p.layout();
    const at = (pos: number) => {
      let b = 0;
      while (b + 1 < blocks.length && blocks[b + 1].start <= pos) b++;
      const lines = blocks[b].lines;
      let li = 0;
      const o = pos - blocks[b].start - 1;
      if (lines) while (li < lines.length - 1 && lines[li].to <= o) li++;
      return {
        b,
        li,
        o: o - (lines ? lines[li].from : 0),
        x: Math.round(p.view.coordsAtPos(pos).left - p.box(b, li).left),
        slice: p.box(b, li).slice,
        pos,
      };
    };
    const { anchor, head } = p.view.state.selection;
    return { anchor: at(anchor), head: at(head) };
  });

/**
 * Every line against the layout: it starts at its column's left edge, on its own row; a line
 * that is not a paragraph's last ends at the column's right edge; and the DOM holds the
 * document's text and nothing else.
 */
const audit = (page: Page) =>
  page.evaluate(() => {
    const p = window.__pages!;
    const g = p.geometry;
    const { blocks, slices } = p.layout();
    const out = {
      slices,
      lines: 0,
      hyphens: 0,
      split: 0,
      starts: 0,
      ends: 0,
      worst: 0,
      text: true,
    };
    out.text = p.view.dom.textContent === p.view.state.doc.textContent;
    // Blocks far from the screen are not laid out: for this they all are.
    p.drawAll(true);
    blocks.forEach((b, bi) => {
      if (!b.lines) return;
      if (p.box(bi, 0).slice !== p.box(bi, b.lines.length - 1).slice) out.split++;
      b.lines.forEach((l, li) => {
        out.lines++;
        if (l.hyphen) out.hyphens++;
        const at = p.box(bi, li);
        const start = p.view.coordsAtPos(b.start + 1 + l.from, 1);
        const indent = li === 0 ? g.indent : 0;
        if (
          l.to > l.from &&
          (Math.abs(start.top - at.top) > 3 || Math.abs(start.left - at.left - indent) > 1)
        )
          out.starts++;
        // A line that ends inside a word has no caret place at its end.
        if (li === b.lines!.length - 1 || l.hyphen) return;
        const end = p.view.coordsAtPos(b.start + 1 + l.to - l.trail, -1);
        const off = Math.abs(end.right - (at.left + g.colW));
        out.worst = Math.max(out.worst, off);
        if (Math.abs(end.top - at.top) > 3 || off > 1) out.ends++;
      });
    });
    p.drawAll(false);
    return out;
  });

/** A PNG's pixels (8 bits, RGB or RGBA, not interlaced: what a screenshot is). */
function pixels(png: Buffer) {
  let at = 8;
  let w = 0;
  let h = 0;
  let bpp = 3;
  const data: Buffer[] = [];
  while (at < png.length) {
    const size = png.readUInt32BE(at);
    const type = png.toString('latin1', at + 4, at + 8);
    const body = png.subarray(at + 8, at + 8 + size);
    if (type === 'IHDR') {
      w = body.readUInt32BE(0);
      h = body.readUInt32BE(4);
      bpp = body[9] === 6 ? 4 : 3;
    }
    if (type === 'IDAT') data.push(body);
    at += 12 + size;
  }
  const raw = inflateSync(Buffer.concat(data));
  const row = w * bpp;
  const px = Buffer.alloc(h * row);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (row + 1)];
    for (let x = 0; x < row; x++) {
      const v = raw[y * (row + 1) + 1 + x];
      const a = x >= bpp ? px[y * row + x - bpp] : 0;
      const b = y ? px[(y - 1) * row + x] : 0;
      const c = x >= bpp && y ? px[(y - 1) * row + x - bpp] : 0;
      let out = v;
      if (filter === 1) out = v + a;
      else if (filter === 2) out = v + b;
      else if (filter === 3) out = v + ((a + b) >> 1);
      else if (filter === 4) {
        const pa = Math.abs(b - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + b - 2 * c);
        out = v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      px[y * row + x] = out & 255;
    }
  }
  return { w, h, bpp, px };
}
/** The box around the pixels of one colour. The page draws the caret red and a selection green. */
function painted(png: Buffer, is: (r: number, g: number, b: number) => boolean) {
  const img = pixels(png);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -1;
  let y1 = -1;
  const columns = new Set<number>();
  for (let y = 0; y < img.h; y++)
    for (let x = 0; x < img.w; x++) {
      const i = (y * img.w + x) * img.bpp;
      if (!is(img.px[i], img.px[i + 1], img.px[i + 2])) continue;
      columns.add(x);
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  return x1 < 0 ? null : { x0, y0, x1, y1, columns };
}
const red = (r: number, g: number, b: number) => r > 200 && g < 90 && b < 90;
const green = (r: number, g: number, b: number) => g > 180 && r < 90 && b < 90;

/** The first paragraph split between two columns of one page, and the first split between two pages. */
const splits = (page: Page) =>
  page.evaluate(() => {
    const p = window.__pages!;
    const { blocks } = p.layout();
    const cols = p.geometry.cols;
    let column = -1;
    let sheet = -1;
    blocks.forEach((b, bi) => {
      if (!b.lines) return;
      const from = p.box(bi, 0).slice;
      const to = p.box(bi, b.lines.length - 1).slice;
      if (from === to) return;
      if (to % cols === 0) sheet = sheet < 0 ? bi : sheet;
      else column = column < 0 ? bi : column;
    });
    return { column, sheet };
  });

test('thirty pages in two columns: every line ends where the layout says', async ({ page }) => {
  await open(page);
  await expect(page.getByRole('status')).toContainText('30 pages');
  const found = await audit(page);
  console.log(`pages spike, layout: ${JSON.stringify(found)}`);
  expect(found.slices).toBe(60);
  expect(found.lines).toBeGreaterThan(3300);
  expect(found.hyphens).toBeGreaterThan(300);
  // Nearly every column ends inside a paragraph.
  expect(found.split).toBeGreaterThan(40);
  expect(found.starts).toBe(0);
  expect(found.ends).toBe(0);
  // The word space of a line, worked out from measured widths, fills the column to the pixel.
  expect(found.worst).toBeLessThan(0.5);
  expect(found.text).toBe(true);
  // The sheets and their page numbers are behind the text and not read.
  await expect(page.locator('.pg-sheets')).toHaveAttribute('aria-hidden', 'true');
  expect(await page.locator('.pg-sheet').count()).toBe(30);
});

test('the caret is painted at every line start and end, split paragraphs too', async ({ page }) => {
  await open(page);
  const all = await blocks(page);
  const { column, sheet } = await splits(page);
  // An ordinary paragraph, one split between columns, one split between pages.
  const ordinary = all.findIndex((b, bi) => b.lines && b.lines.length > 8 && bi !== column);
  let seen = 0;
  const wrong: unknown[] = [];
  for (const bi of [ordinary, column, sheet]) {
    const b = all[bi];
    for (let li = 0; li < b.lines!.length; li++) {
      const l = b.lines![li];
      const places: [string, number, number][] = [['start', b.start + 1 + l.from, li ? 0 : 13]];
      if (!l.hyphen && li < b.lines!.length - 1)
        places.push(['end', b.start + 1 + l.to - l.trail, 336]);
      for (const [what, pos, dx] of places) {
        const at = await page.evaluate(
          ([p, i, j]) => {
            const s = window.__pages!;
            window.scrollTo(0, window.scrollY + s.box(i, j).top - 300);
            s.select(p);
            return s.box(i, j);
          },
          [pos, bi, li],
        );
        const clip = { x: at.left - 40, y: at.top - 24, width: 420, height: 64 };
        const caret = painted(await page.screenshot({ caret: 'initial', clip }), red);
        seen++;
        // The caret is one pixel wide and a little taller than the line; at a line's end the
        // browser keeps it inside the column, a pixel in from the edge.
        const x = caret ? caret.x0 + clip.x - at.left : NaN;
        const y = caret ? caret.y0 + clip.y - at.top : NaN;
        if (!(Math.abs(x - dx) <= 1.5 && Math.abs(y + 2) <= 2)) wrong.push([bi, li, what, x, y]);
      }
    }
  }
  console.log(`pages spike, painted carets: ${seen} looked at, ${wrong.length} misplaced`);
  expect(seen).toBeGreaterThan(40);
  expect(wrong).toEqual([]);
});

test('Left and Right step through line ends one place at a time; Home and End find them', async ({
  page,
}) => {
  await open(page);
  const all = await blocks(page);
  const { column } = await splits(page);
  const b = all[column];
  const lines = b.lines!;
  const from = b.start + 1;
  const to = from + lines[lines.length - 1].to;
  await select(page, from);
  const stuck: number[][] = [];
  for (let pos = from; pos < to; pos++) {
    await press(page, 'ArrowRight');
    const head = (await where(page)).head.pos;
    if (head !== pos + 1) {
      stuck.push([pos, head]);
      await select(page, pos + 1);
    }
  }
  for (let pos = to; pos > from; pos--) {
    await press(page, 'ArrowLeft');
    const head = (await where(page)).head.pos;
    if (head !== pos - 1) {
      stuck.push([pos, head]);
      await select(page, pos - 1);
    }
  }
  console.log(`pages spike, arrows: ${2 * (to - from)} presses, ${stuck.length} wrong`);
  expect(stuck).toEqual([]);
  for (let li = 0; li < lines.length; li++) {
    const l = lines[li];
    const middle = from + ((l.from + l.to) >> 1);
    await select(page, middle);
    await press(page, 'Home');
    expect((await where(page)).head.pos, `Home on line ${li}`).toBe(from + l.from);
    await select(page, middle);
    await press(page, 'End');
    // End goes to the line's last letter, before the spaces it ends in: that is where the
    // caret is drawn at the line's end. A line that ends inside a word has no such place, and
    // End on it goes to the next line's first.
    const end = (await where(page)).head;
    const last = li === lines.length - 1;
    expect(end.pos, `End on line ${li}`).toBe(from + l.to - (l.hyphen || last ? 0 : l.trail));
    if (!l.hyphen) expect(end.li, `End stays on line ${li}`).toBe(li);
  }
});

test('Up and Down cross a column and a page, keeping their distance from the edge', async ({
  page,
}) => {
  await open(page);
  const all = await blocks(page);
  const { column, sheet } = await splits(page);
  for (const [name, bi] of [
    ['column', column],
    ['page', sheet],
  ] as const) {
    const b = all[bi];
    // The last line before the split.
    let li = 0;
    const first = (await box(page, bi, 0)).slice;
    while ((await box(page, bi, li + 1)).slice === first) li++;
    await select(page, b.start + 1 + b.lines![li].from + 20);
    const before = (await where(page)).head;
    await press(page, 'ArrowDown');
    const down = (await where(page)).head;
    expect([down.b, down.li], `Down across a ${name}`).toEqual([bi, li + 1]);
    expect(down.slice).toBe(before.slice + 1);
    expect(Math.abs(down.x - before.x), `Down across a ${name} keeps its place`).toBeLessThan(8);
    // On down the next column, by the browser, and back up over the edge again.
    await press(page, 'ArrowDown');
    expect((await where(page)).head.li).toBe(li + 2);
    await press(page, 'ArrowUp');
    await press(page, 'ArrowUp');
    const up = (await where(page)).head;
    expect([up.b, up.li], `Up across a ${name}`).toEqual([bi, li]);
    expect(Math.abs(up.x - before.x)).toBeLessThan(8);
    // The caret is on the screen wherever it went.
    const at = await box(page, up.b, up.li);
    expect(at.top).toBeGreaterThan(0);
    expect(at.top).toBeLessThan(900);
  }
  // Between two blocks: from a column's last block to the next column's first.
  const edge = all.findIndex(
    (b, bi) => bi > 0 && b.lines && b.slice === 1 && all[bi - 1].lines && all[bi - 1].slice === 0,
  );
  if (edge > 0) {
    const prev = all[edge - 1];
    await select(page, prev.start + 1 + prev.lines![prev.lines!.length - 1].from + 5);
    await press(page, 'ArrowDown');
    expect((await where(page)).head.b).toBe(edge);
  }
});

test('a selection made with the mouse across the gutter is the text between, and is painted in the columns only', async ({
  page,
}) => {
  await open(page);
  const all = await blocks(page);
  const inFirst = all.findIndex((b) => b.lines && b.slice === 0 && b.lines.length > 4);
  const inSecond = all.findIndex((b) => b.lines && b.slice === 1 && b.lines.length > 4);
  const a = await box(page, inFirst, 2);
  const z = await box(page, inSecond, 3);
  expect(z.slice).toBe(1);
  await page.mouse.move(a.left + 100, a.top + 8);
  await page.mouse.down();
  for (let i = 1; i <= 20; i++)
    await page.mouse.move(
      a.left + 100 + ((z.left + 150 - a.left - 100) * i) / 20,
      a.top + 8 + ((z.top - a.top) * i) / 20,
    );
  await page.mouse.up();
  await beat(page, 40);
  const got = await where(page);
  expect([got.anchor.b, got.anchor.li]).toEqual([inFirst, 2]);
  expect([got.head.b, got.head.li]).toEqual([inSecond, 3]);
  expect(Math.abs(got.anchor.x - 100)).toBeLessThan(8);
  expect(Math.abs(got.head.x - 150)).toBeLessThan(8);
  // What is painted: from the first point to the foot of the first column, and from the head
  // of the second column to the second point. Nothing in the margins, and nothing in the
  // gutter but the space a line ends in.
  const edges = await page.evaluate(() => {
    const p = window.__pages!;
    const g = p.geometry;
    const left = p.view.dom.getBoundingClientRect().left + g.left;
    return {
      left,
      gutter: left + g.colW,
      second: left + g.colW + g.gutter,
      right: left + 2 * g.colW + g.gutter,
    };
  });
  const shot = painted(await page.screenshot(), green)!;
  expect(shot.x0).toBeGreaterThanOrEqual(Math.floor(edges.left));
  expect(shot.x1).toBeLessThan(edges.right + 12);
  const inGutter = [...shot.columns].filter((x) => x >= edges.gutter + 12 && x < edges.second);
  expect(inGutter).toEqual([]);
  expect(shot.y0).toBeGreaterThan(z.top - 1000);
  // It reaches the head of the second column (the split paragraph's lines are there) and the
  // foot of the first.
  const top = await page.evaluate(() => window.__pages!.box(0, 0).top);
  expect(shot.y0).toBeLessThan(top + 60);
  // Both columns have paint: the second from its head down to the point.
  expect([...shot.columns].some((x) => x > edges.second + 20)).toBe(true);
  expect([...shot.columns].some((x) => x < edges.gutter - 20)).toBe(true);
});

test('Shift with the arrows carries a selection over a column end', async ({ page }) => {
  // Tall enough to see a column's foot and the next column's head at once.
  await page.setViewportSize({ width: 1100, height: 1400 });
  await open(page);
  const all = await blocks(page);
  const { column } = await splits(page);
  const b = all[column];
  let li = 0;
  const first = (await box(page, column, 0)).slice;
  while ((await box(page, column, li + 1)).slice === first) li++;
  const l = b.lines![li];
  const from = b.start + 1 + l.to - l.trail - 3;
  await select(page, from);
  for (let i = 0; i < 8; i++) await press(page, 'Shift+ArrowRight');
  let got = await where(page);
  expect(got.anchor.pos).toBe(from);
  expect(got.head.pos).toBe(from + 8);
  expect([got.head.li, got.head.slice]).toEqual([li + 1, first + 1]);
  // What is painted is the end of one column and the head of the next, a column apart.
  const shot = painted(await page.screenshot(), green)!;
  const here = await box(page, column, li);
  const there = await box(page, column, li + 1);
  expect(shot.x0).toBeGreaterThan(here.left + 250);
  expect(shot.x1).toBeLessThan(there.left + 60);
  expect(Math.abs(shot.y0 - Math.min(here.top, there.top))).toBeLessThan(6);
  expect(Math.abs(shot.y1 - Math.max(here.top, there.top) - 16)).toBeLessThan(8);
  await press(page, 'Shift+ArrowDown');
  got = await where(page);
  expect(got.anchor.pos).toBe(from);
  expect(got.head.li).toBe(li + 2);
  // And from above the column's end, down over it.
  await select(page, b.start + 1 + b.lines![li].from + 10);
  await press(page, 'Shift+ArrowDown');
  got = await where(page);
  expect(got.anchor.pos).toBe(b.start + 1 + b.lines![li].from + 10);
  expect([got.head.li, got.head.slice]).toEqual([li + 1, first + 1]);
  expect(Math.abs(got.head.x - got.anchor.x)).toBeLessThan(8);
});

test('a click goes to the line it is on or beside, in a split paragraph and in the margins', async ({
  page,
}) => {
  await open(page);
  const all = await blocks(page);
  const { column } = await splits(page);
  // On the text of every line of the first page.
  const missed: number[][] = [];
  let clicks = 0;
  for (let bi = 0; bi < all.length && all[bi].slice < 2; bi++) {
    const lines = all[bi].lines;
    for (let li = 0; li < (lines ? lines.length : 1); li++) {
      const at = await box(page, bi, li);
      if (at.slice > 1 || at.top < 0 || at.top > 880) continue;
      await page.mouse.click(at.left + 60, at.top + 8);
      await beat(page);
      clicks++;
      const head = (await where(page)).head;
      if (head.b !== bi || head.li !== li) missed.push([bi, li, head.b, head.li]);
    }
  }
  console.log(`pages spike, clicks on text: ${clicks}, on the wrong line ${missed.length}`);
  expect(clicks).toBeGreaterThan(80);
  expect(missed).toEqual([]);
  // Beside the text: after a split paragraph's short last line, in the gutter, in both margins.
  const split = all[column];
  const last = split.lines!.length - 1;
  const second = all.findIndex((b) => b.lines && b.slice === 1 && b.lines.length > 4);
  const firstCol = all.findIndex((b) => b.lines && b.slice === 0 && b.lines.length > 4);
  for (const [bi, li, dx, end] of [
    [column, last, 325, true],
    [firstCol, 1, 342, true],
    [firstCol, 1, -30, false],
    [second, 1, 360, true],
    [second, 1, -5, false],
  ] as const) {
    const at = await box(page, bi, li);
    await page.mouse.click(at.left + dx, at.top + 8);
    await beat(page);
    const head = (await where(page)).head;
    expect([head.b, head.li], `a click ${dx} px from line ${li} of block ${bi}`).toEqual([bi, li]);
    const line = all[bi].lines![li];
    // (A line that ends inside a word has no place after its last letter: that is the next
    // line's first.)
    expect(head.o).toBe(end ? line.to - line.trail - line.from - (line.hyphen ? 1 : 0) : 0);
  }
});

test('a composition beside a line end is one composition, and leaves the text right', async ({
  page,
}) => {
  await open(page);
  const cdp = await page.context().newCDPSession(page);
  const all = await blocks(page);
  const bi = all.findIndex(
    (b) => b.lines && b.lines.length > 8 && b.lines.some((l) => l.hyphen) && b.slice === 0,
  );
  const b = all[bi];
  const spaced = b.lines!.findIndex((l, li) => li > 0 && l.trail > 0);
  const hyphened = b.lines!.findIndex((l) => l.hyphen);
  const places = {
    'at a line end': b.start + 1 + b.lines![spaced].to - 1,
    'at a line start': b.start + 1 + b.lines![spaced].to,
    'inside a word broken by a hyphen': b.start + 1 + b.lines![hyphened].to,
  };
  for (const [name, pos] of Object.entries(places)) {
    const before = await page.evaluate((p) => {
      const s = window.__pages!;
      s.select(p);
      s.compositions.started = s.compositions.ended = 0;
      return s.view.state.doc.textContent;
    }, pos);
    // An input method at work: the text being composed is replaced as it is typed.
    for (const text of [
      'k',
      'か',
      'かn',
      'かん',
      'かんj',
      'かんじ',
      'かんじの',
      'かんじのにゅうりょく',
    ]) {
      await cdp.send('Input.imeSetComposition', {
        text,
        selectionStart: text.length,
        selectionEnd: text.length,
      });
      await beat(page, 20);
      expect(await page.evaluate(() => window.__pages!.view.composing), name).toBe(true);
    }
    await cdp.send('Input.insertText', { text: '漢字の入力' });
    await beat(page, 200);
    const after = await page.evaluate(() => {
      const s = window.__pages!;
      const text = s.view.state.doc.textContent;
      return {
        text,
        dom: s.view.dom.textContent,
        compositions: { ...s.compositions },
        head: s.view.state.selection.head,
      };
    });
    expect(after.compositions, name).toEqual({ started: 1, ended: 1 });
    expect(after.text.split('漢字の入力').length, name).toBe(2);
    expect(after.text.replace('漢字の入力', ''), name).toBe(before);
    expect(after.dom, name).toBe(after.text);
    expect(after.head, name).toBe(pos + 5);
    // The paragraph is broken again once the composition is over.
    const found = await audit(page);
    expect([found.starts, found.ends], name).toEqual([0, 0]);
    for (let i = 0; i < 5; i++) await press(page, 'Backspace');
    await beat(page, 80);
    expect(await page.evaluate(() => window.__pages!.view.state.doc.textContent)).toBe(before);
  }
});

test('find reaches text inside a line and across a line end, with or without a hyphen', async ({
  page,
}) => {
  await open(page);
  // `window.find` is the browser's own search of the page, the one a script can reach.
  const found = await page.evaluate(() => {
    const p = window.__pages!;
    const { blocks } = p.layout();
    const whole = p.view.state.doc.textContent;
    const once = (q: string) => q.length > 12 && whole.indexOf(q) === whole.lastIndexOf(q);
    const look = (q: string, pos: number) => {
      getSelection()!.removeAllRanges();
      if (!(window as unknown as { find(q: string, c: boolean): boolean }).find(q, true))
        return false;
      const s = getSelection()!;
      return s.toString() === q && p.view.posAtDOM(s.anchorNode!, s.anchorOffset) === pos;
    };
    const tally = {
      inside: [0, 0],
      space: [0, 0],
      hyphen: [0, 0],
      hard: [0, 0],
      column: [0, 0],
      last: [0, 0],
    };
    const count = (kind: keyof typeof tally, q: string, pos: number) => {
      if (tally[kind][0] >= 60 || !once(q)) return;
      tally[kind][0]++;
      if (look(q, pos)) tally[kind][1]++;
    };
    blocks.forEach((b, bi) => {
      if (!b.lines) return;
      const lines = b.lines;
      const text = p.view.state.doc.textBetween(b.start + 1, b.start + 1 + lines.at(-1)!.to);
      const split = p.box(bi, 0).slice !== p.box(bi, lines.length - 1).slice;
      lines.forEach((l, li) => {
        const inside = Math.min(l.to - l.trail, l.from + 27);
        if (li % 7 === 0) count('inside', text.slice(l.from + 3, inside), b.start + 4 + l.from);
        if (bi > blocks.length - 12)
          count('last', text.slice(l.from + 3, inside), b.start + 4 + l.from);
        if (li === lines.length - 1) return;
        const from = Math.max(l.from, l.to - 14);
        const q = text.slice(from, Math.min(lines[li + 1].to, l.to + 12));
        // Where the page still ends a line with a break of its own: in a paragraph split
        // between columns, and where the next line is so short that it would fit beside.
        const hard = split || l.natural + lines[li + 1].natural <= p.geometry.colW + 1;
        const jump = p.box(bi, li).slice !== p.box(bi, li + 1).slice;
        count(
          jump ? 'column' : hard ? 'hard' : l.hyphen ? 'hyphen' : 'space',
          q,
          b.start + 1 + from,
        );
      });
    });
    return tally;
  });
  console.log(`pages spike, find [asked, found]: ${JSON.stringify(found)}`);
  expect(found.inside).toEqual([60, 60]);
  expect(found.space).toEqual([60, 60]);
  expect(found.hyphen).toEqual([60, 60]);
  // On the last page, which was never on the screen.
  expect(found.last[0]).toBeGreaterThan(10);
  expect(found.last[1]).toBe(found.last[0]);
  // Not across a line end the page makes with a break of its own, a column's end among them:
  // see the report. (Counted, not required.)
  expect(found.hard[0] + found.column[0]).toBeGreaterThan(40);
});

test('pages far down are drawn when they are scrolled to, in their columns', async ({ page }) => {
  await open(page);
  const all = await blocks(page);
  for (const want of [15, 29]) {
    // A paragraph in each column of the page, which has not been on the screen.
    for (const col of [0, 1]) {
      const bi = all.findIndex((b) => b.lines && b.lines.length > 3 && b.slice === want * 2 + col);
      const at = await page.evaluate(
        ([i]) => {
          const s = window.__pages!;
          window.scrollTo(0, window.scrollY + s.box(i, 1).top - 300);
          return s.box(i, 1);
        },
        [bi],
      );
      // Its second line is where the layout says: there is ink on it, from edge to edge.
      const clip = { x: at.left, y: at.top + 2, width: 336, height: 12 };
      const ink = painted(await page.screenshot({ clip }), (r, g, b) => r + g + b < 200)!;
      expect(ink, `page ${want + 1}, column ${col + 1}`).not.toBeNull();
      expect(ink.x0).toBeLessThan(8);
      expect(ink.x1).toBeGreaterThan(326);
      await page.mouse.click(at.left + 80, at.top + 8);
      await beat(page);
      const head = (await where(page)).head;
      expect([head.b, head.li]).toEqual([bi, 1]);
    }
  }
});

test('200 keys in a paragraph on the first page, and the pages after it follow', async ({
  page,
}) => {
  const text =
    'the measured signal improves when estimation of noise is robust and the proposed ' +
    'regularisation holds for sparse networks in general cases where convergence remains ' +
    'linear and bounded by a finite value of rate';
  expect(text.length).toBeGreaterThanOrEqual(200);
  // Where PAGES_SPIKE_STRICT=1 says the numbers are wanted, the same 200 keys are typed five
  // times, each on a page opened afresh. A key costs the same every time, so the least of its
  // five times is what the page itself needs for it; the rest is the machine doing other work.
  const strict = process.env.PAGES_SPIKE_STRICT === '1';
  if (strict) test.setTimeout(240_000);
  const runs: number[][] = [];
  let lines = [0, 0];
  let steps: number[] = [];
  for (let run = 0; run < (strict ? 5 : 1); run++) {
    await open(page);
    const all = await blocks(page);
    const bi = all.findIndex((b) => b.lines && b.lines.length > 8 && b.slice === 0);
    const b = all[bi];
    await page.evaluate(
      ([pos]) => {
        const s = window.__pages!;
        s.select(pos);
        s.keys.length = 0;
        s.steps.length = 0;
      },
      [b.start + 1 + b.lines![2].from + 12],
    );
    const before = await page.evaluate(() => window.__pages!.view.state.doc.textContent.length);
    await page.keyboard.type(text.slice(0, 200), { delay: 25 });
    await beat(page, 50);
    await settled(page);
    const got = await page.evaluate(() => ({
      keys: window.__pages!.keys.map((k) => k.sinceKey),
      steps: [...window.__pages!.steps],
      length: window.__pages!.view.state.doc.textContent.length,
    }));
    expect(got.keys.length).toBe(200);
    expect(got.length).toBe(before + 200);
    lines = [b.lines!.length, (await blocks(page))[bi].lines!.length];
    // The paragraph grew by whole lines, and every page after it took them up.
    expect(lines[1]).toBeGreaterThan(lines[0] + 2);
    const found = await audit(page);
    expect([found.starts, found.ends, found.text]).toEqual([0, 0, true]);
    runs.push(got.keys);
    steps = got.steps;
  }
  const sorted = (ms: number[]) => [...ms].sort((x, y) => x - y);
  const told = (ms: number[]) => {
    const s = sorted(ms);
    return {
      medianMs: +s[100].toFixed(2),
      p95Ms: +s[190].toFixed(2),
      maxMs: +s[199].toFixed(2),
      keysOver16Ms: s.filter((t) => t >= 16).length,
    };
  };
  const least = runs[0].map((_, i) => Math.min(...runs.map((keys) => keys[i])));
  const result = {
    keys: 200,
    eachRun: runs.map(told),
    leastOfRunsPerKey: told(least),
    linesBeforeAndAfter: lines,
    farPageSteps: steps.length,
    farPageStepMaxMs: +Math.max(0, ...steps).toFixed(2),
  };
  mkdirSync('test-results', { recursive: true });
  writeFileSync('test-results/pages-spike.json', JSON.stringify(result, null, 2));
  console.log(`pages spike, keys: ${JSON.stringify(result)}`);
  // The target is every key under 16 ms, from the key going down to the browser's layout being
  // done (docs/pages-spike-view.md has the numbers). Shared CI runners are too noisy to hold
  // it, and there this guards against a gross regression only.
  if (strict) expect(result.leastOfRunsPerKey.maxMs).toBeLessThan(16);
  expect(result.leastOfRunsPerKey.medianMs).toBeLessThan(16);
  expect(result.leastOfRunsPerKey.maxMs).toBeLessThan(250);
  // Enter, Backspace and undo keep the layout whole too.
  for (const key of ['Enter', 'Backspace', 'Enter', 'ControlOrMeta+z', 'ControlOrMeta+z'])
    await press(page, key);
  await settled(page);
  const found = await audit(page);
  expect([found.starts, found.ends, found.text]).toEqual([0, 0, true]);
});

test('the first way back: the same galley without slices is one column, and still right', async ({
  page,
}) => {
  await open(page, '?slices=off&pages=3');
  const found = await audit(page);
  expect(found.slices).toBe(1);
  expect(found.split).toBe(0);
  expect([found.starts, found.ends, found.text]).toEqual([0, 0, true]);
  // One column: every block is in the flow, with no offset and no jump.
  expect(await page.locator('.pg-x, .pg-jump, .s0').count()).toBe(0);
});
