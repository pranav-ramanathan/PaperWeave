// Pages, papers set in two columns (P15b). Two papers from the corpus, as their authors wrote them:
// DAWN (research/pdf-edit/corpus2/heldout/dawn-thermal, `article` with `twocolumn` and the CVPR
// style) and "Copied and Perturbed" (corpus2/copied-perturbed, `acmart` `sigconf`). Before:
//
// - DAWN's page 1: the paragraph that goes on at the head of the right column (its first line
//   there "mal frame into the RGB…", after "ther-") had that first line in place and every line
//   after it 143 pt lower, over the next paragraph; the status said a line was hidden. A jump up
//   the flow, inside the hyphen's span, moved the line after it but not the rest (lines.ts).
// - DAWN's page 2: the contributions list goes on in the right column; its third item was drawn
//   at the second item's top in that column, 385 pt below where the PDF prints it, and the
//   headings and paragraphs after it below that (view.ts, slices.ts `itemMargins`).
// - "Copied and Perturbed" did not build: acmart.cls loads unicode-math in its branch for XeTeX
//   and LuaTeX, so the paper was built with XeLaTeX, which stopped on the class's fonts
//   (packages/server/src/import.ts).
//
// Here, on each paper settled on its build:
//
// - every row of text Pages draws on pages 1 and 2 is in the column, and at the height, where the
//   PDF prints that line (its baseline inside the row);
// - a figure that spans both columns (`figure*`) is a picture of the PDF at its printed place, as
//   wide as the text, and no row of either column is under it;
// - a word typed at the end of a line in the right column of page 1 is saved at that place in the
//   source, every other byte as it was; the row it is on stays in the right column; and the paper
//   builds again.
//
// Waits are on what the page says it is doing, never on a clock. Runs only where the web server
// was started with PAGES=1 (README.md, "Test slots").
import { expect, type Page, test } from '@playwright/test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pdfText } from '../../apps/workers/src/linemap';
import { readZip } from '../../packages/server/src/archive';
import { clickAfter, person, run, savedBytes } from './helpers';
import { builds, GALLEY, norm, settledOn, STATUS, VIEW } from './pages-drawn';
import { signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');
test.use({ viewport: { width: 1280, height: 900 } });

const CORPUS = join(import.meta.dirname, '..', '..', 'research', 'pdf-edit', 'corpus2');

/** A paper of the corpus as its author has it: every file of its folder but the corpus's notes. */
function paper(dir: string) {
  const root = join(CORPUS, dir);
  const files: { path: string; text: Buffer }[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (!['00README.json', 'SOURCE.md'].includes(name))
        files.push({ path: relative(root, p), text: readFileSync(p) });
    }
  };
  walk(root);
  return files;
}

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;

/** The paper open in Pages: its main.tex, in the Pages view (chosen, if it opened in Source). */
async function openInPages(page: Page, who: string, files: { path: string; text: Buffer }[]) {
  const { email } = { email: who };
  await signInWithPaper(page, email, `${who} ${run}`, files);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  const pages = page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Pages' });
  if ((await pages.getAttribute('aria-pressed')) !== 'true') await pages.click();
  await expect(page.locator(VIEW)).toBeVisible();
}

/** The latest build has finished; its status, once it has. */
async function built(page: Page, after = '') {
  let id = '';
  await expect
    .poll(
      async () => {
        const b = (await builds(page)).latest;
        if (!b || b.id === after || b.stale || b.status === 'queued') return 'waiting';
        id = b.id;
        return b.status;
      },
      { message: 'the paper has built', timeout: 300_000, intervals: [1000] },
    )
    .not.toBe('waiting');
  return { id, status: (await builds(page)).latest!.status };
}

/** The saved text of main.tex, as the paper's export gives it. */
async function exported(page: Page): Promise<string> {
  const res = await page.request.get(`/projects/${projectOf(page)}/export`);
  expect(res.status()).toBe(200);
  const { entries } = await readZip(new Uint8Array(await res.body()));
  return Buffer.from(entries.find((e) => e.path === 'main.tex')!.bytes).toString();
}

/** A line the PDF prints: its page, its column (0 left, 1 right), its baseline, in points. */
type Printed = { page: number; col: number; y: number; text: string };

/** The PDF's lines, each column's apart: the pieces of text on one baseline in one column. */
async function printedLines(page: Page, build: string): Promise<Printed[]> {
  const pdf = await page.request.get(`/projects/${projectOf(page)}/builds/${build}/pdf`);
  expect(pdf.status()).toBe(200);
  const out: Printed[] = [];
  (await pdfText(new Uint8Array(await pdf.body()))).forEach((p, i) => {
    const mid = p.view[2]! / 2;
    const lines = new Map<string, { col: number; y: number; at: { x: number; s: string }[] }>();
    for (const item of p.items) {
      if (!norm(item.str)) continue;
      const x = item.transform[4]!;
      const y = Math.round((p.view[3]! - item.transform[5]!) * 10) / 10;
      const col = x < mid ? 0 : 1;
      const key = `${col}:${y}`;
      const line = lines.get(key) ?? { col, y, at: [] };
      line.at.push({ x, s: item.str });
      lines.set(key, line);
    }
    for (const l of lines.values())
      out.push({
        page: i + 1,
        col: l.col,
        y: l.y,
        text: l.at
          .sort((a, b) => a.x - b.x)
          .map((a) => a.s)
          .join(''),
      });
  });
  return out;
}

/** A row of text Pages draws: its sheet, its column, its top and bottom, in points. */
type Row = { sheet: number; col: number; top: number; bottom: number; text: string };

/** The rows of text drawn on the sheets, each column's apart. */
async function drawnRows(page: Page): Promise<Row[]> {
  return page.evaluate((GALLEY) => {
    const PX = 96 / 72;
    const sheets = [...document.querySelectorAll<HTMLElement>('.pg-sheet')].map((s) => ({
      n: Number(s.dataset.page),
      r: s.getBoundingClientRect(),
    }));
    const rows: Row[] = [];
    for (const piece of document.querySelectorAll<HTMLElement>(`${GALLEY} [data-line]`)) {
      if (piece.closest('[data-crop], .pg-covered')) continue;
      const r = [...piece.getClientRects()].find((r) => r.height > 1 && r.width > 0);
      if (!r) continue;
      const mid = (r.top + r.bottom) / 2;
      const sheet = sheets.find((s) => mid >= s.r.top && mid < s.r.bottom);
      if (!sheet) continue;
      const col = r.left - sheet.r.left < sheet.r.width / 2 ? 0 : 1;
      const top = (r.top - sheet.r.top) / PX;
      const bottom = (r.bottom - sheet.r.top) / PX;
      const text = piece.textContent ?? '';
      const same = rows.find(
        (o) => o.sheet === sheet.n && o.col === col && (top + bottom) / 2 > o.top && (top + bottom) / 2 < o.bottom,
      );
      if (same) same.text += text;
      else rows.push({ sheet: sheet.n, col, top, bottom, text });
    }
    return rows;
    type Row = { sheet: number; col: number; top: number; bottom: number; text: string };
  }, GALLEY);
}

/**
 * The rows drawn on pages 1 and 2 that are not where the PDF prints their line: in another column
 * or on another page, or at another height. A row is its PDF line when they start with the same
 * letters; a row whose letters start no line of the PDF (a macro drawn as its source) is left out,
 * and counted.
 */
function misplaced(rows: Row[], printed: Printed[]) {
  const wrong: string[] = [];
  let checked = 0;
  for (const row of rows.filter((r) => r.sheet <= 2)) {
    const key = norm(row.text).slice(0, 12);
    if (key.length < 6) continue;
    const lines = printed.filter((l) => norm(l.text).startsWith(key));
    if (!lines.length) continue;
    checked++;
    const here = lines.find(
      (l) =>
        l.page === row.sheet && l.col === row.col && l.y > row.top - 1 && l.y < row.bottom + 1,
    );
    if (!here)
      wrong.push(
        `page ${row.sheet}, ${row.col ? 'right' : 'left'} column, ${row.top.toFixed(0)} pt: “${row.text.slice(0, 30)}”, which the PDF prints at ${lines
          .map((l) => `page ${l.page} ${l.col ? 'right' : 'left'} ${l.y.toFixed(0)} pt`)
          .join(', ')}`,
      );
  }
  return { wrong, checked };
}

test('DAWN, in two columns: each row where the PDF prints it, the wide figure a picture in its place, and a word typed in the right column saved where it was typed', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const files = paper('heldout/dawn-thermal');
  const main = files.find((f) => f.path === 'main.tex')!.text.toString();
  const { page } = await person(browser, 'pages-columns-dawn');
  await openInPages(page, (await person(browser, 'pages-columns-dawn-owner')).email, files);
  const { build, map } = await settledOn(page);
  await expect(page.locator(STATUS)).not.toHaveText(/hidden/);
  const printed = await printedLines(page, build);

  // ---- Each row in its column, at its height.
  const rows = await drawnRows(page);
  const { wrong, checked } = misplaced(rows, printed);
  expect(wrong, 'rows of pages 1 and 2 not where the PDF prints them').toEqual([]);
  expect(checked, 'rows of pages 1 and 2 held to the PDF').toBeGreaterThan(120);
  // Both columns of both pages have rows.
  for (const sheet of [1, 2])
    for (const col of [0, 1])
      expect(rows.some((r) => r.sheet === sheet && r.col === col)).toBe(true);

  // ---- The figure across both columns on page 2: a picture of the PDF, at its rectangle.
  const wide = map.rects.find((r) => r.env === 'figure*' && r.page === 2)!;
  expect(wide, 'the build has a rectangle for the figure* on page 2').toBeTruthy();
  expect(wide.fit).toBe('text');
  const figure = page.locator(`${GALLEY} > [data-crop="figure*"]`).first();
  const at = await figure.evaluate((el) => {
    const PX = 96 / 72;
    const canvas = el.querySelector('canvas.pg-hard-crop[data-named="pdf"]');
    const box = el.getBoundingClientRect();
    const sheet = [...document.querySelectorAll<HTMLElement>('.pg-sheet')].find((s) => {
      const r = s.getBoundingClientRect();
      return box.top >= r.top && box.top < r.bottom;
    })!;
    const s = sheet.getBoundingClientRect();
    const c = canvas?.getBoundingClientRect();
    return {
      sheet: Number(sheet.dataset.page),
      canvas: c
        ? { x: (c.left - s.left) / PX, y: (c.top - s.top) / PX, w: c.width / PX, h: c.height / PX }
        : null,
      box: { top: (box.top - s.top) / PX, bottom: (box.bottom - s.top) / PX },
    };
  });
  expect(at.sheet).toBe(2);
  expect(at.canvas, 'the figure is drawn from the PDF').not.toBeNull();
  const c = at.canvas!;
  for (const [k, want] of Object.entries({ x: wide.x, y: wide.y, w: wide.w, h: wide.h }))
    expect(Math.abs(c[k as 'x'] - want), `the figure's ${k}: ${c[k as 'x']} pt, the PDF's ${want} pt`).toBeLessThanOrEqual(1.5);
  const under = rows.filter(
    (r) => r.sheet === 2 && Math.min(r.bottom, at.box.bottom) - Math.max(r.top, at.box.top) >= 4,
  );
  expect(under.map((r) => r.text.slice(0, 30)), 'rows under the figure').toEqual([]);

  // ---- A word typed at the end of a line in the right column of page 1.
  const word = 'guessing';
  const line = rows.find((r) => r.sheet === 1 && r.col === 1 && r.text.includes(word));
  expect(line, `“${word}” is in the right column of page 1`).toBeTruthy();
  await clickAfter(page, GALLEY, word);
  await page.keyboard.type(' Kestrel', { delay: 20 });
  const want = main.replace(`${word}.`, `${word} Kestrel.`);
  expect(want).not.toBe(main);
  await savedBytes(page, want, () => exported(page), { within: 30_000 });
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
  const typed = (await drawnRows(page)).find((r) => r.text.includes('Kestrel'));
  expect(typed && { sheet: typed.sheet, col: typed.col }).toEqual({ sheet: 1, col: 1 });
  // And the paper builds again, with the word.
  expect((await built(page, build)).status).toBe('succeeded');
});

test('Copied and Perturbed (acmart, sigconf) builds, and opens in Pages', async ({ browser }) => {
  test.setTimeout(600_000);
  const files = paper('copied-perturbed');
  const { page } = await person(browser, 'pages-columns-acm');
  await openInPages(page, (await person(browser, 'pages-columns-acm-owner')).email, files);
  const { status } = await built(page);
  expect(status, 'the paper builds (with pdfLaTeX: its class tests the engine)').toBe('succeeded');
  // The title block, drawn from the build.
  await expect(page.locator(`${GALLEY} > [data-crop="maketitle"] canvas.pg-hard-crop`)).toBeVisible({
    timeout: 120_000,
  });
});
