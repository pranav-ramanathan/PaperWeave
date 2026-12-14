// Pages: the keys that move the caret by lines and pages (P24, apps/web/lib/pages/keys.ts). The
// galley is laid out as one column and shown as many; where the next line is in another column
// (today: on the next sheet), the layout, not the browser, says where the caret goes.
//
// - Down from a column's last line lands on the next column's first line, at the place nearest
//   the same distance from the column's edge; Up comes back. Shift+Down selects across the gap,
//   and what is painted is inside the columns.
// - Page Down and Page Up move a screen and keep the caret where it was on the screen; Mod+Alt+Down
//   and Up go to the head of the next and this (or the previous) page; Home and End go to the ends
//   of the line as shown. The caret is in view after each.
// - The text keys of the old view's keys.spec, on Pages: Ctrl+Home and Ctrl+End (with Shift they
//   select), and words selected from the top of the text with the arrows, Home and Shift.
//
// Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import { expect, type Page, test } from '@playwright/test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readZip, writeZip } from '../../packages/server/src/archive';
import { atRest, PAGES_SAID, person, run, signIn } from './helpers';
import { signInWithPaper } from './review-kit';
import { importZip } from './start';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');
test.use({ viewport: { width: 1280, height: 900 } });

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley`;

/** Prose that reads as prose, the same every run. */
function prose(seed: number, words: number) {
  const vocabulary = (
    'the a measured signal of each run improves when its window is held steady and every ' +
    'sample is weighed against the noise floor that the instrument reports so that a ' +
    'reader can follow how one change in the method moves the result through the table ' +
    'below while the second experiment repeats it with fresh data from another site'
  ).split(' ');
  let s = seed >>> 0;
  const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const out: string[] = [];
  for (let i = 0; i < words; i++) out.push(vocabulary[Math.floor(rnd() * vocabulary.length)]);
  out[0] = out[0][0].toUpperCase() + out[0].slice(1);
  return `${out.join(' ')}.`;
}

/** A one-file `article` paper of about `pages` pages. */
function article(pages: number) {
  const parts = ['\\documentclass[11pt]{article}', '\\begin{document}', ''];
  const paras = Math.round(pages * 3.6);
  for (let i = 0; i < paras; i++) {
    if (i % 4 === 0) parts.push(`\\section{Part ${i / 4 + 1}}`, '');
    parts.push(prose(i + 1, 70 + (i % 5) * 9), '');
  }
  parts.push('\\end{document}', '');
  return parts.join('\n');
}

/** The paper of the old view's keys.spec. */
const MAIN = [
  '\\documentclass{article}',
  '\\begin{document}',
  '\\section{Results}',
  'Latency stays below forty milliseconds.',
  '',
  'The sentence for the proposal is here.',
  '\\end{document}',
  '',
].join('\n');

/** Sign in, import a one-file paper and open its main.tex in Pages. */
async function openPages(browser: Parameters<typeof person>[0], who: string, main: string) {
  const { page, email } = await person(browser, who);
  await page.goto('/sign-in');
  await signIn(page, email);
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `${who} ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.locator(`${VIEW} .pg-sheet`).first()).toBeVisible();
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
  return page;
}

/** Long enough for the editor to have read a selection the browser moved. */
const beat = (page: Page, ms = 30) =>
  page.evaluate((t) => new Promise((r) => setTimeout(r, t)), ms);
const press = async (page: Page, key: string) => {
  await page.keyboard.press(key);
  await beat(page);
};

type Box = { left: number; right: number; top: number; bottom: number };
type LineBox = Box & { sheet: number; text: string };

/**
 * Every line of the galley's paragraphs and headings in reading order, in window coordinates:
 * its box (the text without the spaces it ends in), the sheet it is on and its text. Also the
 * sheets and the column's edges (the most common left and right of the lines).
 */
const measure = (page: Page) =>
  page.evaluate((galley) => {
    const box = (r: DOMRect) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
    const sheets = [...document.querySelectorAll('.pg-sheet')].map((s) =>
      box(s.getBoundingClientRect()),
    );
    const lines: LineBox[] = [];
    for (const span of document.querySelectorAll(
      `${galley} :is(p, h2, h3, h4, h5, h6) [data-line]`,
    )) {
      const text = [...span.childNodes].filter((n): n is Text => n.nodeType === 3);
      if (!text.length) continue;
      const range = document.createRange();
      range.setStart(text[0], 0);
      const last = text[text.length - 1];
      range.setEnd(last, last.data.replace(/ +$/, '').length);
      const r = box(range.getBoundingClientRect());
      const sheet = sheets.findIndex((s) => r.top >= s.top - 1 && r.bottom <= s.bottom + 1);
      lines.push({ ...r, sheet, text: span.textContent ?? '' });
    }
    const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
    return {
      sheets,
      lines,
      left: median(lines.map((l) => l.left)),
      right: median(lines.map((l) => l.right)),
    };
  }, GALLEY);

/** Where the caret (the selection's moving end) is drawn, in the window, and the selection. */
const caret = (page: Page) =>
  page.evaluate(() => {
    const sel = getSelection()!;
    const node = sel.focusNode!;
    const at = sel.focusOffset;
    const range = document.createRange();
    range.setStart(node, at);
    range.collapse(true);
    let r = range.getBoundingClientRect();
    // A collapsed range in an element (not in text) has no box: the letter beside it has, the
    // one after it in the text, or else the one before.
    if (!r.height) {
      let t: Text | null = node.nodeType === 3 ? (node as Text) : null;
      let o = at;
      if (!t) {
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        const after = node.childNodes[at];
        walker.currentNode = after ?? node;
        t = (after?.nodeType === 3 ? after : walker.nextNode()) as Text | null;
        o = 0;
      }
      if (t && o < t.length) {
        range.setStart(t, o);
        range.setEnd(t, o + 1);
        const c = range.getClientRects()[0];
        r = new DOMRect(c.left, c.top, 0, c.height);
      } else if (t && o > 0) {
        range.setStart(t, o - 1);
        range.setEnd(t, o);
        const cs = range.getClientRects();
        const c = cs[cs.length - 1];
        r = new DOMRect(c.right, c.top, 0, c.height);
      }
    }
    return {
      x: r.left,
      y: r.top + r.height / 2,
      collapsed: sel.isCollapsed,
      text: sel.toString(),
      // The selection's anchor, to see that Shift kept it.
      anchor: [sel.anchorNode?.textContent?.length ?? -1, sel.anchorOffset],
    };
  });

/** The x of every place on a line (the left of each letter and the right of the last). */
const placesOn = (page: Page, index: number) =>
  page.evaluate(
    ([galley, i]) => {
      const span = document.querySelectorAll(`${galley} :is(p, h2, h3, h4, h5, h6) [data-line]`)[i];
      const xs: number[] = [];
      const range = document.createRange();
      for (const n of span.childNodes) {
        if (n.nodeType !== 3) continue;
        const t = n as Text;
        const end = t.data.replace(/ +$/, '').length;
        for (let o = 0; o < end; o++) {
          range.setStart(t, o);
          range.setEnd(t, o + 1);
          const r = range.getBoundingClientRect();
          xs.push(r.left);
          if (o === end - 1) xs.push(r.right);
        }
      }
      return xs;
    },
    [GALLEY, index] as const,
  );

/** The pairs of lines, one at a column's foot and the next at the next column's head. */
async function columnEnds(page: Page) {
  const find = async () => {
    const { lines } = await measure(page);
    const out: number[] = [];
    for (let i = 0; i + 1 < lines.length; i++)
      if (lines[i].sheet >= 0 && lines[i + 1].sheet === lines[i].sheet + 1) out.push(i);
    return { out, lines: lines.length, off: lines.filter((l) => l.sheet < 0).length };
  };
  // The view lays the paper out again once its faces have loaded.
  await expect.poll(async () => (await find()).out.length, { timeout: 10_000 }).toBe(2);
  return (await find()).out;
}

/** The line a point of the window is on, by its box. */
const lineAt = (lines: LineBox[], y: number) =>
  lines.findIndex((l) => y >= l.top - 1 && y <= l.bottom + 1);

/** Bring line `i` to the middle of the screen, and click a share `along` of the way into it. */
async function clickInto(page: Page, i: number, along: number) {
  await page
    .locator(`${GALLEY} :is(p, h2, h3, h4, h5, h6) [data-line]`)
    .nth(i)
    .evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await beat(page, 100);
  const { lines } = await measure(page);
  const l = lines[i];
  await page.mouse.click(l.left + (l.right - l.left) * along, (l.top + l.bottom) / 2);
  await beat(page, 60);
  return caret(page);
}

const inView = async (page: Page) => {
  const c = await caret(page);
  const h = page.viewportSize()!.height;
  return c.y > 0 && c.y < h;
};

test('Down from the last line of a column lands on the first of the next at the nearest place, and Up comes back', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const page = await openPages(browser, 'pages-keys-down', article(3));
  const ends = await columnEnds(page);
  expect(ends.length, 'column ends between two lines').toBeGreaterThanOrEqual(2);
  const report = { crossings: 0, worstDownPx: 0, worstUpPx: 0 };
  for (const i of ends) {
    for (const along of [0.15, 0.55, 0.9]) {
      const before = await clickInto(page, i, along);
      let { lines } = await measure(page);
      expect(lineAt(lines, before.y), 'the click is on the column’s last line').toBe(i);
      await press(page, 'ArrowDown');
      const down = await caret(page);
      ({ lines } = await measure(page));
      expect(lineAt(lines, down.y), 'Down goes to the next column’s first line').toBe(i + 1);
      expect(lines[i + 1].sheet).toBe(lines[i].sheet + 1);
      // The place on it nearest the caret's distance from the column's edge (the columns of two
      // sheets are one above the other: the same x).
      const xs = await placesOn(page, i + 1);
      const best = xs.reduce((a, x) => (Math.abs(x - before.x) < Math.abs(a - before.x) ? x : a));
      expect(Math.abs(down.x - best), `the nearest place to x=${before.x}`).toBeLessThanOrEqual(1);
      report.crossings++;
      report.worstDownPx = Math.max(report.worstDownPx, Math.abs(down.x - best));
      expect(await inView(page), 'the caret is in view').toBe(true);
      await press(page, 'ArrowUp');
      const up = await caret(page);
      ({ lines } = await measure(page));
      expect(lineAt(lines, up.y), 'Up comes back over the column’s end').toBe(i);
      expect(Math.abs(up.x - before.x)).toBeLessThanOrEqual(1);
      report.worstUpPx = Math.max(report.worstUpPx, Math.abs(up.x - before.x));
      expect(await inView(page)).toBe(true);
    }
  }
  console.log(`pages keys, Down and Up over a column end: ${JSON.stringify(report)}`);
});

test('Shift+Down selects across the gap between columns, and only the columns are painted', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const page = await openPages(browser, 'pages-keys-shift', article(3));
  const ends = await columnEnds(page);
  expect(ends.length).toBeGreaterThanOrEqual(2);
  for (const i of ends) {
    const before = await clickInto(page, i, 0.5);
    await press(page, 'Shift+ArrowDown');
    const after = await caret(page);
    const { lines, sheets, left, right } = await measure(page);
    expect(after.collapsed).toBe(false);
    expect(after.anchor, 'Shift keeps the anchor').toEqual(before.anchor);
    expect(lineAt(lines, after.y)).toBe(i + 1);
    // The selection is the end of one line and the start of the next, and nothing else.
    const words = (s: string) => s.replace(/\s+/g, ' ').trim();
    const [head, tail] = [words(lines[i].text), words(lines[i + 1].text)];
    const got = words(after.text);
    expect(got.length).toBeGreaterThan(5);
    // Some cut of it is the end of the one and the start of the other (with a space between, or
    // none where the line ends in a hyphen, which is drawn, not text).
    const cut = Array.from({ length: got.length }, (_, j) => j).some((j) => {
      const rest = got.slice(j).replace(/^ /, '');
      return head.endsWith(got.slice(0, j)) && tail.startsWith(rest) && rest.length > 0;
    });
    expect(cut, `"${got}" is the end of "${head}" and the start of "${tail}"`).toBe(true);
    // Painted: only inside the two columns, on the two sheets; nothing in the gap between them.
    const rects = await page.evaluate(() =>
      [...getSelection()!.getRangeAt(0).getClientRects()]
        .filter((r) => r.width > 0.5 && r.height > 0.5)
        .map((r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom })),
    );
    expect(rects.length).toBeGreaterThan(0);
    const onSheet = new Set<number>();
    for (const r of rects) {
      const s = sheets.findIndex((sh) => r.top >= sh.top - 1 && r.bottom <= sh.bottom + 1);
      expect(s, `painted at y=${r.top}, on a sheet`).toBeGreaterThanOrEqual(0);
      onSheet.add(s);
      expect(r.left).toBeGreaterThanOrEqual(left - 1);
      // The spaces a line ends in hang a little past the column's edge.
      expect(r.right).toBeLessThanOrEqual(right + 12);
    }
    expect([...onSheet].sort()).toEqual([lines[i].sheet, lines[i].sheet + 1]);
    // And back up: Shift+Up takes the selection back to the caret it started from.
    await press(page, 'Shift+ArrowUp');
    const back = await caret(page);
    expect(back.collapsed).toBe(true);
    expect(Math.abs(back.x - before.x)).toBeLessThanOrEqual(1);
  }
});

test('Page Down and Page Up move a screen and keep the caret where it was on the screen', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const page = await openPages(browser, 'pages-keys-page', article(3));
  // A fifth of the way in: the line a screen below is the short last line of a paragraph (at the
  // body's size in TeX points since G1-F2), and the caret can only keep a place that line has.
  const start = await clickInto(page, 3, 0.2);
  // What a screen is: the band of the window the text is shown in, below the strip, the toolbar
  // and the page's bar, which stay on screen over it (G1-F28). Before they stayed, it was the
  // window's height.
  const h = await page.evaluate(() => {
    const pane = document.querySelector<HTMLElement>('section[aria-label^="Editor for"]')!;
    let top = pane.getBoundingClientRect().top;
    for (const el of document.querySelectorAll('.editor-bar, .toolbar, .pages-bar')) {
      const b = el.getBoundingClientRect();
      if (getComputedStyle(el).position === 'sticky' && b.top <= top + 1) top = b.bottom;
    }
    return Math.min(innerHeight, pane.getBoundingClientRect().bottom) - top;
  });
  // The distance from one line to the next, in the paragraph the caret is in.
  const { lines } = await measure(page);
  const rows = Math.floor(h / (lines[4].top - lines[3].top)) - 2;
  const where = async () => {
    const c = await caret(page);
    return { ...c, line: lineAt((await measure(page)).lines, c.y) };
  };
  const a = await where();
  expect(a.line).toBe(3);
  const scrolled = () =>
    page.evaluate(() => document.querySelector('section[aria-label^="Editor for"]')!.scrollTop);
  const top = await scrolled();
  await press(page, 'PageDown');
  const b = await where();
  // A screen: nine tenths of the band the text is shown in, so the foot of what was shown is
  // still in sight (G1-F28: counted in lines it missed the room between two sheets, and one
  // press moved 1211 px in a 751 px view). The lines it moves by are the lines in that much.
  const moved = (await scrolled()) - top;
  expect(moved).toBeGreaterThan(h * 0.8);
  expect(moved).toBeLessThanOrEqual(h);
  expect(b.line - a.line).toBeGreaterThan(0);
  expect(b.line - a.line).toBeLessThanOrEqual(rows);
  // The caret goes to the first line drawn at the height it was at or below it: at it, when a line
  // is there (the room round a heading, or between two sheets, has none: the line after it).
  const below = await page.evaluate(
    ([y, half]) =>
      Math.min(
        ...[...document.querySelectorAll('.pg-galley [data-line]')]
          .map((el) => el.getBoundingClientRect())
          .filter((r) => r.height > 0)
          .map((r) => (r.top + r.bottom) / 2 - y)
          .filter((d) => d >= -half),
      ),
    [a.y, 3] as const,
  );
  expect(Math.abs(b.y - a.y), 'the caret stays where it was on the screen').toBeLessThan(
    Math.max(3, below + 3),
  );
  expect(Math.abs(b.x - start.x)).toBeLessThan(12);
  expect(await inView(page)).toBe(true);
  await press(page, 'PageUp');
  const c = await where();
  expect(c.line, 'Page Up comes back').toBe(a.line);
  expect(Math.abs(c.y - a.y)).toBeLessThan(3);
  expect(Math.abs(c.x - start.x)).toBeLessThanOrEqual(1);
  // With Shift the selection grows from where it was.
  await press(page, 'Shift+PageDown');
  const d = await caret(page);
  expect(d.collapsed).toBe(false);
  expect(d.text.length).toBeGreaterThan(200);
  expect(await inView(page)).toBe(true);
});

test('Mod+Alt+Down and Up go from page to page; Home and End to the ends of the line as shown', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const page = await openPages(browser, 'pages-keys-by-page', article(3));
  await clickInto(page, 5, 0.5);
  /** The first line of a sheet, in the window, as the caret is now scrolled. */
  const headOf = async (sheet: number) => {
    const { lines } = await measure(page);
    const first = lines.findIndex((l) => l.sheet === sheet);
    return { index: first, line: lines[first] };
  };
  for (const sheet of [1, 2]) {
    await press(page, 'ControlOrMeta+Alt+ArrowDown');
    expect(await inView(page), `the head of page ${sheet + 1} is in view`).toBe(true);
    const c = await caret(page);
    const head = await headOf(sheet);
    const { lines } = await measure(page);
    expect(lineAt(lines, c.y), `Mod+Alt+Down: page ${sheet + 1}`).toBe(head.index);
    expect(Math.abs(c.x - head.line.left)).toBeLessThanOrEqual(1);
  }
  // From the head of page 3, Up goes to the head of page 2; from inside page 2, to its head.
  await press(page, 'ControlOrMeta+Alt+ArrowUp');
  let { lines } = await measure(page);
  expect(lineAt(lines, (await caret(page)).y)).toBe((await headOf(1)).index);
  await press(page, 'ArrowDown');
  await press(page, 'ArrowDown');
  await press(page, 'ControlOrMeta+Alt+ArrowUp');
  ({ lines } = await measure(page));
  expect(lineAt(lines, (await caret(page)).y)).toBe((await headOf(1)).index);
  expect(await inView(page)).toBe(true);

  // Home and End on the first line of a column (a split paragraph's, if the column starts in one).
  const ends = await columnEnds(page);
  const i = ends[0] + 1;
  await clickInto(page, i, 0.5);
  ({ lines } = await measure(page));
  await press(page, 'End');
  let c = await caret(page);
  expect(lineAt(lines, c.y)).toBe(i);
  expect(Math.abs(c.x - lines[i].right), 'End: the end of the line').toBeLessThanOrEqual(1);
  await press(page, 'Home');
  c = await caret(page);
  expect(lineAt(lines, c.y)).toBe(i);
  expect(Math.abs(c.x - lines[i].left), 'Home: its start').toBeLessThanOrEqual(1);
  await press(page, 'Shift+End');
  c = await caret(page);
  expect(c.text.replace(/\s+$/, '')).toBe(lines[i].text.replace(/\s+$/, ''));
  // And the last line of the column before: End stops before the space it ends in.
  await clickInto(page, i - 1, 0.3);
  ({ lines } = await measure(page));
  await press(page, 'End');
  c = await caret(page);
  expect(lineAt(lines, c.y)).toBe(i - 1);
  expect(Math.abs(c.x - lines[i - 1].right)).toBeLessThanOrEqual(1);
});

// The old view's keys.spec, the keys that move in the text, on Pages.

/** What has the keyboard: its name. */
const focusedName = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    return (el?.getAttribute('aria-label') ?? el?.textContent ?? '').trim();
  });

/** Press Tab until the thing with this name has the keyboard. */
async function tabTo(page: Page, name: string) {
  for (let i = 1; i <= 80; i++) {
    await page.keyboard.press('Tab');
    if ((await focusedName(page)) === name) return i;
  }
  throw new Error(`Tab never reached ${name}`);
}

/**
 * Where the caret is in the galley: at the start of the first text a caret can be in, at the end
 * of the last one, or neither. The preamble and \\end{document} around the text are drawn blocks.
 */
const caretAt = (page: Page) =>
  page.locator(GALLEY).evaluate((el) => {
    const sel = document.getSelection();
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) =>
        n.parentElement?.closest('[contenteditable=false]')
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT,
    });
    let first: Node | null = null;
    let last: Node | null = null;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      first ??= n;
      last = n;
    }
    if (!sel?.anchorNode || !el.contains(sel.anchorNode)) return 'none';
    if (!sel.isCollapsed) return 'selection';
    if (sel.anchorNode === first && sel.anchorOffset === 0) return 'start';
    if (sel.anchorNode === last && sel.anchorOffset === (last?.textContent?.length ?? -1))
      return 'end';
    return 'elsewhere';
  });

test('keys.spec on Pages: Ctrl+Home and Ctrl+End go to the start and the end of the text, with Shift they select', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const page = await openPages(browser, 'pages-keys-edges', MAIN);
  const galley = page.locator(GALLEY);
  const selected = () => page.evaluate(() => document.getSelection()?.toString() ?? '');
  const middle = async () => {
    await expect.poll(() => caretAt(page)).not.toBe('none');
    for (let i = 0; i < 5 && (await caretAt(page)) !== 'elsewhere'; i++) {
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowRight');
    }
    await expect.poll(() => caretAt(page)).toBe('elsewhere');
  };
  await tabTo(page, 'main.tex, pages');
  await expect(galley).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await middle();
  await page.keyboard.press('ControlOrMeta+Home');
  expect(await caretAt(page)).toBe('start');
  await page.keyboard.press('ControlOrMeta+End');
  expect(await caretAt(page)).toBe('end');

  // Shift extends from the caret to the edge, either way.
  await page.keyboard.press('ControlOrMeta+Home');
  await middle();
  await page.keyboard.press('Shift+ControlOrMeta+Home');
  expect(await selected()).toMatch(/^Results/);
  await page.keyboard.press('ControlOrMeta+Home');
  await middle();
  await page.keyboard.press('Shift+ControlOrMeta+End');
  expect((await selected()).trimEnd()).toMatch(/proposal is here\.$/);
});

test('keys.spec on Pages: words are selected from the top of the text with the arrows, Home and Shift', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const page = await openPages(browser, 'pages-keys-words', MAIN);
  await tabTo(page, 'main.tex, pages');
  const galley = page.locator(GALLEY);
  const selected = () =>
    galley.evaluate((el) => {
      const sel = document.getSelection();
      const inside = (n: Node | null) => !!n && el.contains(n);
      return sel && inside(sel.anchorNode) && inside(sel.focusNode) ? sel.toString() : null;
    });
  await expect.poll(selected).not.toBeNull();
  // Up a line at a time and to its start, until the caret is at the start of the text.
  for (let i = 0; i < 10 && (await caretAt(page)) !== 'start'; i++) {
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Home');
  }
  await expect.poll(() => caretAt(page)).toBe('start');
  // Down to the paragraph after the heading, and seven letters of it.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Home');
  for (let i = 0; i < 7; i++) await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(selected).toBe('Latency');
  // And on to the next paragraph.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Home');
  for (let i = 0; i < 12; i++) await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(selected).toBe('The sentence');
});

/** Two columns, a heading followed by a paragraph, and one whose paragraph a title cannot hold. */
const HEADED = [
  '\\documentclass[twocolumn]{article}',
  '\\begin{document}',
  '\\section{Format of the Paper}',
  '',
  'All submissions must follow the specified format.',
  '',
  '\\section{Notes}',
  '',
  'Each note\\footnote{Kept short.} is read once.',
  '',
  '\\end{document}',
  '',
].join('\n');

/** What the page says where a paragraph is not joined to the heading before it (erase.ts). */
const HEADING_JOIN_REFUSED =
  'The paragraph was not joined to the heading: a heading cannot hold what the paragraph has (a footnote, a comment, a command shown as LaTeX). Nothing was changed. Edit it in Source.';

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;

/** The saved text of main.tex, as the paper's export gives it. */
async function exported(page: Page): Promise<string> {
  const res = await page.request.get(`/projects/${projectOf(page)}/export`);
  expect(res.status()).toBe(200);
  const { entries } = await readZip(new Uint8Array(await res.body()));
  return Buffer.from(entries.find((e) => e.path === 'main.tex')!.bytes).toString();
}

/** The file is saved as `want`: the paper's export gives it, and the editor says it is saved. */
async function savedAs(page: Page, want: string) {
  await expect.poll(() => exported(page), { timeout: 15_000 }).toBe(want);
  await expect(page.locator('.editor-bar > [role="status"][data-state]')).toHaveText(
    'All edits saved.',
    { timeout: 15_000 },
  );
}

test('Backspace at the start of a paragraph after a heading joins its words to the title, or says why not', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-keys-heading-join');
  await signInWithPaper(page, email, `Pages heading join ${run}`, [
    { path: 'main.tex', text: HEADED },
  ]);
  const galley = page.locator(`${GALLEY}:not(.pg-probe)`);
  await expect(galley).toContainText('is read once');
  await atRest(page);
  expect(await exported(page)).toBe(HEADED);

  // Click in the paragraph, Home, Backspace: its words go on the end of the title.
  await galley.locator('p', { hasText: 'All submissions' }).click();
  await press(page, 'Home');
  await press(page, 'Backspace');
  const joined = HEADED.replace(
    'Paper}\n\nAll submissions must follow the specified format.\n',
    'PaperAll submissions must follow the specified format.}\n',
  );
  await savedAs(page, joined);
  await expect(galley.locator('h2', { hasText: 'PaperAll submissions' })).toHaveCount(1);
  await expect(galley.locator('p', { hasText: 'All submissions' })).toHaveCount(0);
  await expect(page.locator(PAGES_SAID)).not.toHaveText(HEADING_JOIN_REFUSED);
  // One undo puts the paragraph back.
  await page.keyboard.press('ControlOrMeta+z');
  await savedAs(page, HEADED);
  await expect(galley.locator('p', { hasText: 'All submissions' })).toHaveCount(1);

  // A footnote cannot go in a title: nothing is joined, the page says why, and the caret is at
  // the end of the title (a letter typed goes there).
  await galley.locator('p', { hasText: 'is read once' }).click();
  await press(page, 'Home');
  await press(page, 'Backspace');
  await expect(page.locator(PAGES_SAID)).toHaveText(HEADING_JOIN_REFUSED);
  expect(await exported(page)).toBe(HEADED);
  await page.keyboard.type('s');
  await savedAs(page, HEADED.replace('\\section{Notes}', '\\section{Notess}'));
});
