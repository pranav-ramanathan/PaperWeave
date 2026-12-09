// Pages, a reference list several pages down (BIB-FIT). Runs only where the web server was started
// with PAGES=1 (README.md, "Test slots").
//
// On the owner's ICML paper the reference list, on page 6, was blank: its runs of text are drawn
// where the PDF has them (P52, nodes/hard.ts), and each is fitted to the PDF's width and baseline by
// measuring it in the page (`fitRuns`). The list is drawn when the build lands, wherever the reader
// is; a block far below the window is not laid out (`content-visibility: auto`), and a run measured
// there was put about as far below the list as the list was below the window: off every sheet.
// And above the list, the paragraph holding `\nocite`, which prints nothing, drew a dot.
//
// The paper (fixtures/pages-bib/far, in our own words, with ICML's lengths) has its list on page 3.
// Opened at its top, the reader gets to the list two ways: scrolling down to it with the wheel, and,
// after an edit on page 1 has been built (the list is drawn again, far below), Page Down from there,
// a screen at a time. Each time, every line of the list that the PDF prints has ink where the PDF
// has it, each run of it on the PDF's baseline and at its left and right edges (0.5 pt, the right
// edge 1.5 pt: docs/pages-feel.md, criterion 5); and between the text and the list, where the PDF
// prints nothing, nothing is drawn.
//
// Waits are on what the page says it is doing (`data-settled`, `atRest`) and on what is drawn,
// never on a clock.
import { expect, type Page, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pdfText } from '../../apps/workers/src/linemap';
import { atRest, choosePages, clickAfter, person, run, typingSaved } from './helpers';
import { GALLEY, PX, settledOn } from './pages-drawn';
import { signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const HERE = import.meta.dirname;
const FIXTURE = join(HERE, '..', '..', 'fixtures', 'pages-bib', 'far');
const STYLE = join(HERE, '..', '..', 'fixtures', 'pages-feel', 'twocol', 'confstyle.sty');
const REFS = `${GALLEY} .pg-hard-wrap[data-crop="bibliography"]`;
const PANE = 'section[aria-label^="Editor for"]';

/** Within this of the PDF, in points: baseline and left edge, and the right edge. */
const NEAR = 0.5;
const NEAR_RIGHT = 1.5;
/** The window's height: the list, at the end of the paper, is wholly in sight below the bars. */
const HIGH = 1000;

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;

type Run = { s: string; x: number; y: number; right: number };
type Line = { y: number; size: number; left: number; right: number; runs: Run[] };
/** What the build printed around its reference list, in points from its page's top left. */
type Printed = {
  page: number;
  /** Every line of the list, its heading first. */
  lines: Line[];
  /** Where the PDF prints nothing above the list: from the text before it to its heading. */
  gap: { left: number; right: number; top: number; bottom: number };
};

/** The PDF's reference list: from its heading, down its column, to where its lines stop. */
async function printedList(page: Page, build: string): Promise<Printed> {
  const pdf = await page.request.get(`/projects/${projectOf(page)}/builds/${build}/pdf`);
  expect(pdf.status()).toBe(200);
  const pages = await pdfText(new Uint8Array(await pdf.body()));
  const n = pages.findIndex((p) => p.items.some((it) => it.str.trim() === 'References'));
  expect(n, 'the PDF prints the list').toBeGreaterThanOrEqual(0);
  const top = pages[n]!.view[3]!;
  const runs = pages[n]!.items.filter((it) => it.str.trim()).map((it) => ({
    s: it.str,
    x: it.transform[4]!,
    y: top - it.transform[5]!,
    right: it.transform[4]! + it.width,
    size: Math.hypot(it.transform[2]!, it.transform[3]!),
  }));
  const head = runs.find((r) => r.s.trim() === 'References')!;
  // Its column: from the heading's left edge to short of the next column (ICML's column and
  // gutter are 252 pt).
  const inColumn = runs.filter((r) => r.x >= head.x - 1 && r.x < head.x + 250);
  const lines: Line[] = [];
  for (const r of inColumn
    .filter((r) => r.y >= head.y - 1)
    .sort((a, b) => a.y - b.y || a.x - b.x)) {
    const line = lines.find((l) => Math.abs(l.y - r.y) < 0.4 * Math.max(l.size, r.size));
    if (line) {
      line.runs.push(r);
      line.left = Math.min(line.left, r.x);
      line.right = Math.max(line.right, r.right);
    } else lines.push({ y: r.y, size: r.size, left: r.x, right: r.right, runs: [r] });
  }
  // The list ends where its lines stop following each other: the page number is far below.
  const end = lines.findIndex((l, i) => i > 0 && l.y - lines[i - 1]!.y > 40);
  const list = end < 0 ? lines : lines.slice(0, end);
  const above = inColumn.filter((r) => r.y < head.y - 1);
  const last = above.reduce((a, r) => (r.y > a.y ? r : a), above[0]!);
  const right = Math.max(...list.map((l) => l.right));
  return {
    page: n + 1,
    lines: list,
    gap: { left: head.x, right, top: last.y + 0.3 * last.size, bottom: head.y - head.size },
  };
}

/** The window's part that shows the pages: under the bars that stay at the pane's top. */
const sight = (page: Page) =>
  page.evaluate((PANE) => {
    const pane = document.querySelector<HTMLElement>(PANE)!;
    let top = pane.getBoundingClientRect().top;
    for (const el of document.querySelectorAll('.editor-bar, .toolbar, .pages-bar')) {
      const b = el.getBoundingClientRect();
      if (getComputedStyle(el).position === 'sticky' && b.top <= top + 1) top = b.bottom;
    }
    return { top, bottom: Math.min(innerHeight, pane.getBoundingClientRect().bottom) };
  }, PANE);

/**
 * How many pixels of ink (darker than mid-grey) each box holds on the screen, boxes in CSS pixels
 * of the window. One picture of the window is taken, and read in the page.
 */
async function inkIn(page: Page, boxes: { x: number; y: number; w: number; h: number }[]) {
  const shot = await page.screenshot();
  return page.evaluate(
    async ({ bytes, boxes }) => {
      const bmp = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }));
      const k = bmp.width / innerWidth;
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const g = c.getContext('2d')!;
      g.drawImage(bmp, 0, 0);
      return boxes.map((b) => {
        const x = Math.max(0, Math.round(b.x * k));
        const y = Math.max(0, Math.round(b.y * k));
        const w = Math.min(bmp.width - x, Math.round(b.w * k));
        const h = Math.min(bmp.height - y, Math.round(b.h * k));
        if (w <= 0 || h <= 0) return 0;
        const px = g.getImageData(x, y, w, h).data;
        let n = 0;
        for (let i = 0; i < px.length; i += 4) if (px[i]! + px[i + 1]! + px[i + 2]! < 3 * 160) n++;
        return n;
      });
    },
    { bytes: [...shot], boxes },
  );
}

/**
 * What is wrong with the list as drawn, against the PDF (none: an empty list). For every line the
 * PDF prints: it has ink on the screen where the PDF has it, and each of its runs is drawn with its
 * baseline and left edge within NEAR of the PDF's, its right edge within NEAR_RIGHT. And where the
 * PDF prints nothing above the list there is no ink.
 */
async function wrongs(page: Page, printed: Printed) {
  const drawn = await page.evaluate(
    ([REFS, n]) => {
      const sheet = document.querySelector<HTMLElement>(`.pg-sheet[data-page="${n}"]`)!;
      const o = sheet.getBoundingClientRect();
      const runs = [...document.querySelectorAll<HTMLElement>(`${REFS} .pg-bib-run`)].map((run) => {
        // A mark of no size on the run's baseline.
        const mark = document.createElement('span');
        mark.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
        run.prepend(mark);
        const at = mark.getBoundingClientRect();
        mark.remove();
        const box = run.getBoundingClientRect();
        return {
          s: run.textContent ?? '',
          x: box.left - o.left,
          right: box.right - o.left,
          y: at.bottom - o.top,
        };
      });
      return { sheet: { x: o.left, y: o.top }, runs };
    },
    [REFS, printed.page] as const,
  );
  const { top, bottom } = await sight(page);
  const at = (x: number, y: number) => ({ x: drawn.sheet.x + x * PX, y: drawn.sheet.y + y * PX });
  const out: string[] = [];
  const lines = printed.lines.filter((l) => {
    const y = at(0, l.y).y;
    return y - l.size * PX > top && y + l.size * PX < bottom;
  });
  if (lines.length < printed.lines.length)
    out.push(`${printed.lines.length - lines.length} lines of the list are out of sight`);
  const boxes = lines.map((l) => {
    const a = at(l.left, l.y - 0.7 * l.size);
    return { x: a.x, y: a.y, w: (l.right - l.left) * PX, h: 0.9 * l.size * PX };
  });
  const g = printed.gap;
  const gapAt = at(g.left, g.top);
  boxes.push({
    x: gapAt.x,
    y: gapAt.y + 1,
    w: (g.right - g.left) * PX,
    h: (g.bottom - g.top) * PX - 2,
  });
  const ink = await inkIn(page, boxes);
  lines.forEach((l, i) => {
    const said = l.runs.map((r) => r.s).join(' ');
    if (ink[i]! < 20) out.push(`no ink where the PDF prints "${said}" (${ink[i]} pixels)`);
    for (const r of l.runs) {
      const same = drawn.runs
        .filter((d) => d.s === r.s)
        .map((d) => ({
          dy: d.y / PX - r.y,
          dx: d.x / PX - r.x,
          dr: d.right / PX - r.right,
        }))
        .sort((a, b) => Math.abs(a.dy) + Math.abs(a.dx) - Math.abs(b.dy) - Math.abs(b.dx))[0];
      if (!same) out.push(`"${r.s}" is not drawn`);
      else if (
        Math.abs(same.dy) > NEAR ||
        Math.abs(same.dx) > NEAR ||
        Math.abs(same.dr) > NEAR_RIGHT
      )
        out.push(
          `"${r.s}" is drawn ${same.dy.toFixed(2)} pt below, ${same.dx.toFixed(2)} pt right ` +
            `of the PDF's, its right edge ${same.dr.toFixed(2)} pt`,
        );
    }
  });
  const gapInk = ink[ink.length - 1]!;
  if (gapInk > 0) out.push(`${gapInk} pixels of ink above the list, where the PDF prints nothing`);
  return out;
}

/**
 * Move down until the list is wholly in sight, as a person does: by `step` (the wheel, or Page Down),
 * each step waited on until the view has moved.
 */
async function downTo(page: Page, how: string, step: (by: number) => Promise<void>, most: number) {
  for (let i = 0; ; i++) {
    const box = (await page.locator(REFS).boundingBox())!;
    const { top, bottom } = await sight(page);
    if (box.y > top && box.y + box.height < bottom) return;
    expect(i, `${how} brings the list into sight`).toBeLessThan(most);
    await step(box.y - (top + 40));
    await expect
      .poll(async () => (await page.locator(REFS).boundingBox())!.y, { intervals: [50] })
      .not.toBe(box.y);
  }
}

/** Wheel down until the list is wholly in sight. */
async function scrollTo(page: Page) {
  const pane = (await page.locator(PANE).boundingBox())!;
  await page.mouse.move(pane.x + pane.width / 2, pane.y + pane.height / 2);
  await downTo(
    page,
    'the wheel',
    (by) => page.mouse.wheel(0, Math.max(-300, Math.min(300, by))),
    40,
  );
}

test('a reference list pages down is drawn on the PDF’s lines when it is scrolled to, and when Page Down reaches it after a build', async ({
  browser,
}) => {
  test.setTimeout(480_000);
  const { page, email } = await person(browser, 'pages-bib-far');
  await page.setViewportSize({ width: 1280, height: HIGH });
  await signInWithPaper(page, email, `Far references ${run}`, [
    { path: 'main.tex', text: readFileSync(join(FIXTURE, 'main.tex')) },
    { path: 'refs.bib', text: readFileSync(join(FIXTURE, 'refs.bib')) },
    { path: 'confstyle.sty', text: readFileSync(STYLE) },
  ]);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  // A paper in two columns opens in Source (lib/pages/opens.ts).
  await choosePages(page);
  const first = await settledOn(page);
  // The list is the PDF's text (P52), not its picture.
  await expect(page.locator(`${REFS} .pg-bib[data-named="pdf"]`)).toHaveCount(1);
  let printed = await printedList(page, first.build);
  expect(printed.page, 'the list is pages down').toBeGreaterThanOrEqual(3);
  expect(printed.lines.length).toBeGreaterThan(12);
  // Opened at its top: the list is far below the window.
  expect((await page.locator(REFS).boundingBox())!.y).toBeGreaterThan(2 * HIGH);

  // ---- Scrolled to.
  await scrollTo(page);
  await atRest(page);
  await expect
    .poll(() => wrongs(page, printed), {
      message: 'the list, scrolled to, is drawn on the PDF’s lines',
      timeout: 15_000,
    })
    .toEqual([]);

  // ---- An edit on page 1, built: the list is drawn again from the new build, far below.
  await clickAfter(page, GALLEY, 'paragraph');
  await page.keyboard.type(' long');
  await typingSaved(page);
  const second = await settledOn(page, first.build);
  printed = await printedList(page, second.build);
  await expect(page.locator(`${REFS} .pg-bib[data-build="${second.build}"]`)).toHaveCount(1);
  expect((await page.locator(REFS).boundingBox())!.y).toBeGreaterThan(2 * HIGH);

  // ---- Page Down from page 1, where the caret is, a screen at a time.
  await downTo(page, 'Page Down', () => page.keyboard.press('PageDown'), 8);
  await atRest(page);
  await expect
    .poll(() => wrongs(page, printed), {
      message: 'the list, paged down to after a build, is drawn on the PDF’s lines',
      timeout: 15_000,
    })
    .toEqual([]);
});
