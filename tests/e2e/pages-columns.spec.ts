// Pages, papers set in two columns (P15b). Two papers from the corpus, as their authors wrote them:
// DAWN (research/pdf-edit/corpus2/heldout/dawn-thermal, `article` with `twocolumn` and the CVPR
// style, in Times) and "Copied and Perturbed" (corpus2/copied-perturbed, `acmart` `sigconf`, its
// text in files it inputs). Before:
//
// - DAWN's page 1: the paragraph that goes on at the head of the right column (its first line
//   there "mal frame into the RGB…", after "ther-") had that first line in place and every line
//   after it 143 pt lower, over the next paragraph; the status said a line was hidden. A jump up
//   the flow, inside the hyphen's span, moved the line after it but not the rest (lines.ts).
// - DAWN's page 1 and 2: Figure 1 and the figure across both columns were drawn taller than their
//   pictures, over the first line under them (their captions, with macros drawn as LaTeX, set in
//   more lines than the PDF has: nodes/float.ts).
// - DAWN's page 2: the contributions list goes on in the right column. The line map read none of
//   its items (in Times, each bullet is one piece of the PDF's text with the words after it), so
//   Pages broke them itself, in more lines than TeX; the right column was set lower and lower,
//   and its last lines went on page 3 (packages/latex/src/linemap.ts). With the items read, an
//   item that goes on beside itself put the next item at its own top (slices.ts `itemMargins`).
// - "Copied and Perturbed" did not build: acmart.cls loads unicode-math in its branch for XeTeX
//   and LuaTeX, so the paper was built with XeLaTeX, which stopped on the class's fonts
//   (packages/server/src/import.ts). Built, its title (with "Abstract" and the keywords that
//   \maketitle sets under it in the left column) was one picture a column wide, in the right
//   column (crops.ts).
//
// Here, on each paper settled on its build:
//
// - DAWN: every row of text Pages draws on pages 1 and 2 that is a line of the PDF is in the
//   column, and at the height, where the PDF prints that line (its baseline inside the row); a
//   heading in its column (`misplaced`). "Copied and Perturbed"'s main.tex has none of its text,
//   which is in the files it inputs: a paper in several files is P36's.
// - What spans both columns (DAWN's `figure*`, the other's title) is a picture of the PDF at its
//   printed place, as wide as the text, and no row of either column is under it.
// - A word typed in the right column of page 1 is saved at that place in the source, every other
//   byte as it was. Between builds (the next build's line map held back) DAWN's rows stay in the
//   columns the PDF has them in and its typed row in the right column, nothing hidden; and the
//   paper builds again.
//
// Waits are on what the page says it is doing, never on a clock. Runs only where the web server
// was started with PAGES=1 (README.md, "Test slots").
import { expect, type Page, test } from '@playwright/test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pdfText } from '../../apps/workers/src/linemap';
import { readZip } from '../../packages/server/src/archive';
import { atRest, clickAfter, person, run, savedBytes } from './helpers';
import { builds, expectNoHiddenRows, GALLEY, norm, PX, settledOn, VIEW } from './pages-drawn';
import { signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');
test.use({ viewport: { width: 1280, height: 900 } });

const CORPUS = join(import.meta.dirname, '..', '..', 'research', 'pdf-edit', 'corpus2');
const FIXTURES = join(import.meta.dirname, '..', '..', 'fixtures');

/** A paper of the corpus as its author has it: every file of its folder but the corpus's notes. */
function paper(dir: string, from = CORPUS) {
  const root = join(from, dir);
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
async function openInPages(page: Page, email: string, files: { path: string; text: Buffer }[]) {
  await signInWithPaper(page, email, `Columns ${run}`, files);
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

/** A line the PDF prints: its page, its column (0 left, 1 right), its baseline and the left and
 * right edges of its text, in points. */
type Printed = { page: number; col: number; y: number; left: number; right: number; text: string };

/** The PDF's lines, each column's apart: the pieces of text on one baseline in one column. */
async function printedLines(page: Page, build: string): Promise<Printed[]> {
  const pdf = await page.request.get(`/projects/${projectOf(page)}/builds/${build}/pdf`);
  expect(pdf.status()).toBe(200);
  const out: Printed[] = [];
  (await pdfText(new Uint8Array(await pdf.body()))).forEach((p, i) => {
    const mid = p.view[2]! / 2;
    const lines = new Map<
      string,
      { col: number; y: number; left: number; right: number; at: { x: number; s: string }[] }
    >();
    for (const item of p.items) {
      if (!norm(item.str)) continue;
      const x = item.transform[4]!;
      const y = Math.round((p.view[3]! - item.transform[5]!) * 10) / 10;
      const col = x < mid ? 0 : 1;
      const key = `${col}:${y}`;
      const line = lines.get(key) ?? { col, y, left: x, right: 0, at: [] };
      line.left = Math.min(line.left, x);
      line.at.push({ x, s: item.str });
      line.right = Math.max(line.right, x + item.width);
      lines.set(key, line);
    }
    for (const l of lines.values())
      out.push({
        page: i + 1,
        col: l.col,
        y: l.y,
        left: l.left,
        right: l.right,
        text: l.at
          .sort((a, b) => a.x - b.x)
          .map((a) => a.s)
          .join(''),
      });
  });
  return out;
}

/**
 * A row of text Pages draws: its sheet, its column, its top and bottom and its left and right
 * edges, in points, and whether it is a heading's.
 */
type Row = {
  sheet: number;
  col: number;
  top: number;
  bottom: number;
  left: number;
  right: number;
  text: string;
  heading: boolean;
};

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
      const left = (r.left - sheet.r.left) / PX;
      const right = (r.right - sheet.r.left) / PX;
      const text = piece.textContent ?? '';
      const heading = !!piece.closest('h1, h2, h3, h4, h5, h6');
      const same = rows.find(
        (o) =>
          o.sheet === sheet.n &&
          o.col === col &&
          (top + bottom) / 2 > o.top &&
          (top + bottom) / 2 < o.bottom,
      );
      if (same) {
        same.text += text;
        same.left = Math.min(same.left, left);
        same.right = Math.max(same.right, right);
      } else rows.push({ sheet: sheet.n, col, top, bottom, left, right, text, heading });
    }
    return rows;
    type Row = {
      sheet: number;
      col: number;
      top: number;
      bottom: number;
      left: number;
      right: number;
      text: string;
      heading: boolean;
    };
  }, GALLEY);
}

/**
 * Whether a row Pages draws is a line the PDF prints, by their letters: the same, or one the start
 * of the other, or the row the end of the line (the line's start is a run-in heading's, drawn on
 * a row of its own), the shorter of them 12 letters at least. A row Pages broke itself (in a block
 * the build did not prove) is, as likely as not, no line of the PDF: it is not held to one.
 */
function isLine(row: string, line: string) {
  if (row === line) return row.length >= 6;
  if (Math.min(row.length, line.length) < 12) return false;
  return line.startsWith(row) || row.startsWith(line) || line.endsWith(row);
}

/**
 * The rows drawn on pages 1 and 2 (or the `sheets` given) that are not where the PDF prints their
 * line: in another column or on another page, or at another height (unless `height` is false:
 * between builds). A heading is held to its column only: the build proves no heading's line, and
 * Pages sets it from the block before it (a run-in one, `\paragraph`, on a row of its own above
 * its paragraph, in one column or two). `checked` counts the rows that are lines of the PDF, `of`
 * the rows there are.
 */
function misplaced(rows: Row[], printed: Printed[], height = true, sheets = [1, 2]) {
  const wrong: string[] = [];
  let checked = 0;
  let of = 0;
  for (const row of rows.filter((r) => sheets.includes(r.sheet))) {
    const text = norm(row.text);
    if (text.length < 6) continue;
    of++;
    const lines = printed.filter((l) => isLine(text, norm(l.text)));
    if (!lines.length) continue;
    checked++;
    const here = lines.find(
      (l) =>
        l.page === row.sheet &&
        l.col === row.col &&
        (!height || row.heading || (l.y > row.top - 1 && l.y < row.bottom + 1)),
    );
    if (!here)
      wrong.push(
        `page ${row.sheet}, ${row.col ? 'right' : 'left'} column, ${row.top.toFixed(0)} pt: “${row.text.slice(0, 30)}”, which the PDF prints at ${lines
          .map((l) => `page ${l.page} ${l.col ? 'right' : 'left'} ${l.y.toFixed(0)} pt`)
          .join(', ')}`,
      );
  }
  return { wrong, checked, of };
}

/** Where a picture is drawn: its sheet, its canvas of the PDF and its box, in points. */
async function pictureAt(page: Page, selector: string) {
  return page
    .locator(selector)
    .first()
    .evaluate((el) => {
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
          ? {
              x: (c.left - s.left) / PX,
              y: (c.top - s.top) / PX,
              w: c.width / PX,
              h: c.height / PX,
            }
          : null,
        box: { top: (box.top - s.top) / PX, bottom: (box.bottom - s.top) / PX },
      };
    });
}

/** The picture is the PDF's, where the build's rectangle says, and no row is drawn under it. */
function inPlace(
  at: Awaited<ReturnType<typeof pictureAt>>,
  rect: { page: number; x: number; y: number; w: number; h: number },
  rows: Row[],
) {
  expect(at.sheet).toBe(rect.page);
  expect(at.canvas, 'the picture is drawn from the PDF').not.toBeNull();
  const c = at.canvas!;
  for (const [k, want] of Object.entries({ x: rect.x, y: rect.y, w: rect.w, h: rect.h }))
    expect(
      Math.abs(c[k as 'x'] - want),
      `the picture's ${k}: ${c[k as 'x']} pt, the PDF's ${want} pt`,
    ).toBeLessThanOrEqual(1.5);
  const under = rows.filter(
    (r) =>
      r.sheet === rect.page && Math.min(r.bottom, at.box.bottom) - Math.max(r.top, at.box.top) >= 4,
  );
  expect(
    under.map((r) => r.text.slice(0, 30)),
    'rows under the picture',
  ).toEqual([]);
}

test('DAWN, in two columns: each row where the PDF prints it, the wide figure a picture in its place, and a word typed in the right column saved where it was typed', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const files = paper('heldout/dawn-thermal');
  const main = files.find((f) => f.path === 'main.tex')!.text.toString();
  const { page, email } = await person(browser, 'pages-columns-dawn');
  await openInPages(page, email, files);
  const { build, map } = await settledOn(page);
  await expectNoHiddenRows(page);
  const printed = await printedLines(page, build);

  // ---- Each row in its column, at its height.
  const rows = await drawnRows(page);
  const { wrong, checked, of } = misplaced(rows, printed);
  expect(wrong, 'rows of pages 1 and 2 not where the PDF prints them').toEqual([]);
  // Most of the rows are lines of the PDF (not those with a formula or a macro Pages draws
  // otherwise, nor those of a list item the build did not prove).
  expect(of, 'rows on pages 1 and 2').toBeGreaterThan(100);
  expect(checked, 'rows of pages 1 and 2 held to the PDF').toBeGreaterThanOrEqual(0.8 * of);
  // Both columns of both pages have rows.
  for (const sheet of [1, 2])
    for (const col of [0, 1])
      expect(rows.some((r) => r.sheet === sheet && r.col === col)).toBe(true);

  // ---- The figure across both columns on page 2: a picture of the PDF, at its rectangle.
  const wide = map.rects.find((r) => r.env === 'figure*' && r.page === 2)!;
  expect(wide, 'the build has a rectangle for the figure* on page 2').toBeTruthy();
  expect(wide.fit).toBe('text');
  inPlace(await pictureAt(page, `${GALLEY} > [data-crop="figure*"]`), wide, rows);

  // ---- A word typed at the end of a line in the right column of page 1.
  const word = 'guessing';
  const line = rows.find((r) => r.sheet === 1 && r.col === 1 && r.text.includes(word));
  expect(line, `“${word}” is in the right column of page 1`).toBeTruthy();
  // Between builds: the page is held on this build's lines while the next one is made.
  await page.route('**/builds/*/lines', (route) =>
    route.fulfill({ status: 202, json: { pending: true } }),
  );
  await clickAfter(page, GALLEY, word);
  await page.keyboard.type(' Kestrel', { delay: 20 });
  const want = main.replace(`${word}.`, `${word} Kestrel.`);
  expect(want).not.toBe(main);
  await savedBytes(page, want, () => exported(page), { within: 30_000 });
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
  await atRest(page, { held: true });
  await expectNoHiddenRows(page);
  const live = await drawnRows(page);
  const typed = live.find((r) => r.text.includes('Kestrel'));
  expect(typed && { sheet: typed.sheet, col: typed.col }).toEqual({ sheet: 1, col: 1 });
  expect(misplaced(live, printed, false).wrong, 'rows in another column between builds').toEqual(
    [],
  );
  // And the paper builds again, with the word.
  expect((await built(page, build)).status).toBe('succeeded');
  await page.unrouteAll({ behavior: 'ignoreErrors' });

  // ---- Settled on that build: Figure 1's caption (its \dawn{} drawn as LaTeX, in more lines than
  // the PDF has) is the PDF's own, as the build is fresh, and the bar's Caption button still puts
  // the caret in it.
  await settledOn(page, build);
  const fig1 = page.locator(`${GALLEY} > [data-crop="figure"]`).first();
  const caption = fig1.getByRole('textbox', { name: 'Caption of Figure 1' });
  await expect(caption).toBeHidden();
  await fig1.locator('canvas.pg-hard-crop').first().click();
  await expect(
    page.locator(`${GALLEY} > .ProseMirror-selectednode[data-crop="figure"]`),
  ).toHaveCount(1);
  await page.keyboard.press('Tab');
  const bar = page.getByRole('toolbar', { name: 'Figure 1' });
  await expect(bar.getByRole('button', { name: 'LaTeX' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(bar.getByRole('button', { name: 'Caption' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(caption).toBeVisible();
  await expect(caption).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(caption).not.toBeFocused();
});

test('Copied and Perturbed (acmart, sigconf): it builds, its title is a picture across both columns where the PDF prints it, and a word typed is saved there', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const files = paper('copied-perturbed');
  const main = files.find((f) => f.path === 'main.tex')!.text.toString();
  const { page, email } = await person(browser, 'pages-columns-acm');
  await openInPages(page, email, files);
  // (Its acknowledgements environment is drawn as its LaTeX: only the title need be a picture.)
  // The comment before the first `\author` puts it and its `\affiliation` in a paragraph.
  // The breaker makes room for the start of the affiliation. The page root records two hidden
  // continuation rows. The source-form `\method` keeps the abstract's row pitch, leaving its last
  // row uncovered.
  const { build, map } = await settledOn(
    page,
    '',
    '[data-crop="maketitle"]',
    undefined,
    /^2 lines are hidden, the first on page 1: “”\.$/,
  );

  // ---- The title, across both columns: the part of what \maketitle printed that spans them.
  const title = map.rects.find((r) => r.env === 'maketitle' && r.fit === 'text')!;
  expect(title, 'the build has a rectangle for the title across the columns').toBeTruthy();
  const rows = await drawnRows(page);
  inPlace(await pictureAt(page, `${GALLEY} > [data-crop="maketitle"]`), title, rows);

  const sourceCommand = (text: RegExp) =>
    page.locator('span.pw-raw_inline.pw-c-source').filter({ hasText: text });
  const author = sourceCommand(/^\\author\{Joshua Ward\}$/);
  const frontMatter = page.locator(`${GALLEY} > p`).filter({ has: author });
  for (const [command, prefix] of [
    [frontMatter.locator(author), String.raw`\author{Joshua Ward}`],
    [frontMatter.locator(sourceCommand(/^\\affiliation\{/)), String.raw`\affiliation{%`],
  ] as const) {
    expect(
      await command.evaluate((atom, prefix) => {
        const text = atom.firstChild;
        if (!(text instanceof Text) || !text.data.startsWith(prefix)) return false;
        const range = document.createRange();
        range.setStart(text, 0);
        range.setEnd(text, prefix.length);
        const { left, right, top, bottom } = range.getBoundingClientRect();
        const bounds = atom.closest('p')!.getBoundingClientRect();
        const middle = (top + bottom) / 2;
        return (
          left >= bounds.left &&
          right <= bounds.right &&
          middle >= bounds.top &&
          middle <= bounds.bottom &&
          [left + 2, right - 2].every((x) => atom.contains(document.elementFromPoint(x, middle)))
        );
      }, prefix),
      `${prefix} is visible in the front-matter paragraph`,
    ).toBe(true);
  }

  const abstractEnd = 'defenses offer little protection against the attack.';
  expect(rows.find((row) => norm(row.text) === norm(abstractEnd))).toMatchObject({ sheet: 1 });
  const lastAbstractLine = page.locator(`${GALLEY} [data-line]`, { hasText: abstractEnd });
  await expect(lastAbstractLine).toBeVisible();
  expect(
    await lastAbstractLine.evaluate((line) => {
      const { left, right, top, bottom } = line.getBoundingClientRect();
      return [left + 2, right - 2].every((x) =>
        line.contains(document.elementFromPoint(x, (top + bottom) / 2)),
      );
    }),
    'the front-matter picture leaves the last abstract row uncovered',
  ).toBe(true);

  // ---- A word typed in its acknowledgement (the text of this file: its sections are others).
  const word = 'financially';
  const line = rows.find((r) => r.text.includes(word));
  expect(line, `“${word}” is drawn`).toBeTruthy();
  await clickAfter(page, GALLEY, word);
  await page.keyboard.type(' Kestrel', { delay: 20 });
  const want = main.replace(`${word} supported`, `${word} Kestrel supported`);
  expect(want).not.toBe(main);
  await savedBytes(page, want, () => exported(page), { within: 30_000 });
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
  const typed = (await drawnRows(page)).find((r) => r.text.includes('Kestrel'));
  expect(typed && { sheet: typed.sheet, col: typed.col }).toEqual({
    sheet: line!.sheet,
    col: line!.col,
  });
  expect(
    (await built(page, build)).status,
    'it builds with pdfLaTeX: its class tests the engine',
  ).toBe('succeeded');
});

// ICML's template ends with `\newpage \appendix \onecolumn`: the appendix starts a page and is set
// in one column across the whole text. Pages ignored `\onecolumn`: the appendix was laid out in
// the narrow column, its TeX lines (as wide as the text) cut at the column's edge, and the real
// ICML 2026 paper's status said lines were hidden there. Between builds the page builder set the
// appendix on the page the two columns ended on, in its columns.
//
// The fixture (fixtures/pages-columns/icml-appendix, letter paper, one inch margins: the text is
// 468 pt wide, from 72 pt) ends its two columns in the first column of page 2; its appendix fills
// page 3 and goes on to page 4, a paragraph across the two.
test('ICML’s appendix after \\onecolumn: a new page, then one column across the whole text, settled and between builds', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const files = paper('pages-columns/icml-appendix', FIXTURES);
  const main = files.find((f) => f.path === 'main.tex')!.text.toString();
  const { page, email } = await person(browser, 'pages-columns-onecolumn');
  await openInPages(page, email, files);
  const { build } = await settledOn(page);
  await expectNoHiddenRows(page);
  const printed = await printedLines(page, build);
  const first = printed.find((l) => norm(l.text).startsWith(norm('Every bound below is')))!;
  expect(first && { page: first.page, col: first.col }).toEqual({ page: 3, col: 0 });
  expect(printed.filter((l) => l.page === 2 && l.col === 1 && norm(l.text).length > 6)).toEqual([]);

  /** The appendix's rows (pages 3 and 4): none in a second column, nor in page 2's; and each that
   * is a line the PDF prints past the first column's right edge (301 pt) starts where the PDF's
   * does and is drawn past that edge too, within the text (to 540 pt). */
  const across = (rows: Row[]) => {
    const app = rows.filter((r) => r.sheet >= 3);
    expect(app.filter((r) => r.col !== 0).map((r) => r.text.slice(0, 30))).toEqual([]);
    expect(
      rows.filter((r) => r.sheet === 2 && r.col === 1).map((r) => r.text.slice(0, 30)),
    ).toEqual([]);
    // (A row of a few words can end many lines: only rows long enough to be one line's.)
    const wide = app.flatMap((r) => {
      const text = norm(r.text);
      const l = printed.find(
        (l) => l.page >= 3 && l.right > 320 && text.length >= 30 && isLine(text, norm(l.text)),
      );
      return l ? [{ r, l }] : [];
    });
    expect(wide.length, 'rows the PDF prints wider than a column').toBeGreaterThan(30);
    expect(
      wide
        .filter(({ r, l }) => Math.abs(r.left - l.left) > 1 || r.right < 320 || r.right > 541)
        .map(
          ({ r, l }) =>
            `page ${r.sheet}, ${r.left.toFixed(0)}–${r.right.toFixed(0)} pt (the PDF's ${l.left.toFixed(0)}–${l.right.toFixed(0)}): ${r.text.slice(0, 30)}`,
        ),
      'rows not drawn across the text as the PDF prints them',
    ).toEqual([]);
  };

  // ---- Settled on the build: each row of the appendix where the PDF prints it.
  const rows = await drawnRows(page);
  const { wrong, checked, of } = misplaced(rows, printed, true, [3, 4]);
  expect(wrong, 'rows of pages 3 and 4 not where the PDF prints them').toEqual([]);
  // (75 lines; the first of each paragraph is not a row of its own here: `drawnRows`.)
  expect(of, 'rows on pages 3 and 4').toBeGreaterThan(50);
  expect(checked, 'rows of pages 3 and 4 held to the PDF').toBeGreaterThanOrEqual(0.9 * of);
  across(rows);

  // ---- Between builds (the next build's line map held back), a word typed in its first
  // paragraph: the page builder sets the appendix from there, on page 3, across the text.
  await page.route('**/builds/*/lines', (route) =>
    route.fulfill({ status: 202, json: { pending: true } }),
  );
  await clickAfter(page, GALLEY, 'Lipschitz');
  await page.keyboard.type(' Kestrel', { delay: 20 });
  const want = main.replace('Lipschitz in', 'Lipschitz Kestrel in');
  expect(want).not.toBe(main);
  await savedBytes(page, want, () => exported(page), { within: 30_000 });
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
  await atRest(page, { held: true });
  await expectNoHiddenRows(page);
  const live = await drawnRows(page);
  const typed = live.find((r) => r.text.includes('Kestrel'));
  expect(typed && { sheet: typed.sheet, col: typed.col }).toEqual({ sheet: 3, col: 0 });
  // (Where the page builder ends page 3 is its own, not TeX's: a line may go over, or back.)
  expect([...new Set(live.filter((r) => r.sheet >= 3).map((r) => r.sheet))]).toEqual([3, 4]);
  across(live);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

// An ICML paper whose appendix after `\onecolumn` runs longer than its two columns: the build's
// rectangles took the paper for one of one column (the box across the whole text was on more
// pages than either column, packages/latex/src/blockrects.ts), so a `figure*` was a column's
// block. Pages drew it in the left column, cut off at its edge, and set the right column's text
// at the head of the page, where the PDF has the figure. The fixture
// (fixtures/pages-columns/icml-long-appendix) has its figure* at the head of page 2 and five
// pages of appendix after it.
test('ICML’s appendix after \\onecolumn longer than its two columns: a figure* is still a picture across both, at its place', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const files = paper('pages-columns/icml-long-appendix', FIXTURES);
  const { page, email } = await person(browser, 'pages-columns-long-appendix');
  await openInPages(page, email, files);
  const { map } = await settledOn(page);
  await expectNoHiddenRows(page);
  const wide = map.rects.find((r) => r.env === 'figure*')!;
  expect(wide, 'the build has a rectangle for the figure*').toBeTruthy();
  expect({ page: wide.page, fit: wide.fit }).toEqual({ page: 2, fit: 'text' });
  inPlace(await pictureAt(page, `${GALLEY} > [data-crop="figure*"]`), wide, await drawnRows(page));
});

/**
 * A row of text drawn on a sheet, in the order the document has it: the pieces of one line side
 * by side, in one block and one list item. `item`: the first words of the list item it is in ('' if
 * none). Places in points from the sheet's top left; `col`, the column its middle is in.
 */
type Drawn = {
  block: number;
  item: string;
  sheet: number;
  col: number;
  top: number;
  bottom: number;
  left: number;
  right: number;
  text: string;
};

/** Every row of text drawn on the sheets (`Drawn`), each where the reader sees it. */
async function rowsInOrder(page: Page): Promise<Drawn[]> {
  return page.evaluate((GALLEY) => {
    const PX = 96 / 72;
    const sheets = [...document.querySelectorAll<HTMLElement>('.pg-sheet')].map((s) => ({
      n: Number(s.dataset.page),
      r: s.getBoundingClientRect(),
    }));
    const rows: Drawn[] = [];
    [...document.querySelector(GALLEY)!.children].forEach((block, b) => {
      if (block.matches('[data-crop], .pg-covered')) return;
      let row: Drawn | null = null;
      for (const piece of block.querySelectorAll<HTMLElement>('[data-line]')) {
        const item = (piece.closest('li')?.textContent ?? '').trim().slice(0, 30);
        // An element over several rows has a rect on each; its words are said on the first.
        let words = piece.textContent ?? '';
        for (const r of piece.getClientRects()) {
          if (r.height <= 1 || r.width <= 0) continue;
          const mid = (r.top + r.bottom) / 2;
          const sheet = sheets.find((s) => mid >= s.r.top && mid < s.r.bottom);
          if (!sheet) continue;
          const at = {
            top: (r.top - sheet.r.top) / PX,
            bottom: (r.bottom - sheet.r.top) / PX,
            left: (r.left - sheet.r.left) / PX,
            right: (r.right - sheet.r.left) / PX,
          };
          const middle = (at.top + at.bottom) / 2;
          if (
            row &&
            row.sheet === sheet.n &&
            row.item === item &&
            middle > row.top &&
            middle < row.bottom &&
            at.left >= row.right - 2 &&
            at.left < row.right + 30
          ) {
            row.right = at.right;
            row.text += words;
          } else {
            const col = (at.left + at.right) / 2 < sheet.r.width / PX / 2 ? 0 : 1;
            row = { block: b, item, sheet: sheet.n, col, ...at, text: words };
            rows.push(row);
          }
          words = '';
        }
      }
    });
    return rows;
    type Drawn = {
      block: number;
      item: string;
      sheet: number;
      col: number;
      top: number;
      bottom: number;
      left: number;
      right: number;
      text: string;
    };
  }, GALLEY);
}

/**
 * Every two rows on a sheet drawn over each other: across by more than a pixel, and down by more
 * than a quarter of the shorter one's height (a line box is taller than its ink: honest.ts
 * `OVERLAP_SHARE`, as the status counts an overlap).
 */
const drawnOver = (rows: Drawn[]) =>
  rows.flatMap((a, i) =>
    rows
      .slice(i + 1)
      .filter(
        (b) =>
          b.sheet === a.sheet &&
          Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 / PX &&
          Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) >
            0.25 * Math.min(a.bottom - a.top, b.bottom - b.top),
      )
      .map(
        (b) =>
          `page ${a.sheet}: “${a.text.slice(0, 30)}” (${a.left.toFixed(0)}, ${a.top.toFixed(0)} pt) and “${b.text.slice(0, 30)}” (${b.left.toFixed(0)}, ${b.top.toFixed(0)} pt)`,
      ),
  );

// The owner's ICML paper, its title changed from two lines to one (9 December: "now there is an
// issue with overwriting"). Settled on the new build, page 1's list was set by the page builder
// (the settled walk did not come back in step after ICML's notice, which prints nothing where it
// stands), which split it inside an item: the item started at the foot of the left column and went
// on at the head of the right. Each of its lines there was drawn past an offset a column wide, in
// the item's box; TeX's line (ICML indents lists 2em, the page 2.5em) did not fit beside the
// offset and wrapped under it, into the left column: "from inside the graphic file itself)" over
// "Abstract", and the item's last line over the next item's first. Only an item that started in
// the right column was kept from wrapping (view.ts, `pg-set`).
//
// The fixture (fixtures/pages-columns/list-across: \twocolumn[…] around a one-line title, ICML's
// notice at the foot of the left column, written with comment lines in its paragraph as the kit
// writes it, lists indented 2em) has a list whose second item starts near the foot of the left
// column and ends in the right. Settled on a build, the walk is in step again after the notice
// (packages/layout/src/settled.ts, `rejoins`): every row of the list is where the build set it,
// and none can wrap (`pg-set` on the list). Those two states are controls. Between builds, words
// typed in a paragraph above the list give it one more line, so the text after it cannot be where
// the build set it: the page builder sets the list, and splits it inside the item, as on the
// owner's page. That is the state that wraps without the fix, and the test checks first that the
// page builder sets the list there. In each state, no row is drawn over another, and the item
// reads down the left column, then down the right.
test('a list item that goes on from the left column to the right: none of its lines drawn over another or back in the left column, settled and between builds', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const files = paper('pages-columns/list-across', FIXTURES);
  const main = files.find((f) => f.path === 'main.tex')!.text.toString();
  const { page, email } = await person(browser, 'pages-columns-list-across');
  await openInPages(page, email, files);
  const { build } = await settledOn(page);
  const ITEM = 'A partial fold is dropped';

  /** Page 1 as drawn: no two rows over each other, and the item read in its columns' order. */
  const inColumns = async (when: string) => {
    const rows = (await rowsInOrder(page)).filter((r) => r.sheet === 1);
    expect(rows.length, `rows on page 1 (${when})`).toBeGreaterThan(60);
    expect(drawnOver(rows), `rows drawn over each other (${when})`).toEqual([]);
    const item = rows.filter((r) => r.item.startsWith(ITEM));
    expect(
      item.length > 2 && { first: item[0]!.col, last: item.at(-1)!.col },
      `the item starts in the left column and goes on in the right (${when})`,
    ).toEqual({ first: 0, last: 1 });
    // Each row below the one before it in its column, and none back in the left column.
    const back = item.flatMap((r, i) => {
      const before = item[i - 1];
      return before && (r.col < before.col || (r.col === before.col && r.top <= before.top))
        ? [
            `“${r.text.slice(0, 30)}” (column ${r.col + 1}, ${r.top.toFixed(0)} pt) after “${before.text.slice(0, 30)}” (column ${before.col + 1}, ${before.top.toFixed(0)} pt)`,
          ]
        : [];
    });
    expect(back, `rows of the item out of the order of its columns (${when})`).toEqual([]);
  };

  // ---- Settled on the build (a control: the list on TeX's lines).
  await inColumns('settled');

  // ---- Between builds (the next build's line map held back): words typed in the paragraph
  // above the list, enough for one more line. The page builder sets the list, its items on
  // TeX's lines, not at the build's places.
  let lineMapHeld = true;
  await page.route('**/builds/*/lines', (route) =>
    lineMapHeld ? route.fulfill({ status: 202, json: { pending: true } }) : route.fallback(),
  );
  await clickAfter(page, GALLEY, 'equally');
  const WORDS = ', and in every way we could measure them just as';
  await page.keyboard.type(WORDS, { delay: 20 });
  const want = main.replace('equally hard', `equally${WORDS} hard`);
  expect(want).not.toBe(main);
  await savedBytes(page, want, () => exported(page), { within: 30_000 });
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
  await atRest(page, { held: true });
  await expect(
    page.locator(`${GALLEY} > .pg-multicolumn`, { hasText: ITEM }),
    'between builds, the page builder sets the list: not every row of it is where the build set it',
  ).not.toHaveClass(/(^|\s)pg-set(\s|$)/);
  await inColumns('between builds');

  // ---- Settled on the next build, of the text with the words (a control, as settled).
  expect((await built(page, build)).status).toBe('succeeded');
  // Removing the route while Chromium is dispatching a request can leave the fetch unresolved.
  lineMapHeld = false;
  await settledOn(page, build);
  await inColumns('settled on the next build');
  expect(await exported(page)).toBe(want);
});

test('typing in the first list item in the right column keeps the measured left items and the caret in its column', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const main = String.raw`\documentclass[10pt,twocolumn]{article}
\setlength{\textheight}{145pt}
\setlength{\leftmargini}{20pt}
\raggedbottom
\begin{document}
Samples are recorded in this order.

\begin{itemize}\setlength{\itemsep}{24pt}\setlength{\parsep}{0pt}
\item Alder sample from the valley.
\item Birch sample from the meadow.
\item Cedar sample from the ridge.
\item Dogwood sample from the hillside.
\item Quartz sample from the river.
\item Slate sample from the opening.
\item Marble sample from the shore.
\item Flint sample from the plateau.
\end{itemize}
\end{document}
`;
  const { page, email } = await person(browser, 'pages-columns-edit-list-item');
  await openInPages(page, email, [{ path: 'main.tex', text: Buffer.from(main) }]);
  const { build } = await settledOn(page);
  const leftItems = /^(Alder|Birch|Cedar|Dogwood)\b/;
  const left = async () => (await rowsInOrder(page)).filter((r) => leftItems.test(r.item));
  const first = await left();
  expect(first.map(({ sheet, col }) => [sheet, col])).toEqual(Array(4).fill([1, 0]));
  expect(first[3].top - first[0].top).toBeGreaterThan(90);
  const quartz = async () => (await rowsInOrder(page)).filter((r) => r.item.startsWith('Quartz'));
  const suffix = async () =>
    (await rowsInOrder(page))
      .filter((r) => /^(Slate|Marble|Flint)\b/.test(r.item))
      .map(({ text, sheet, col }) => ({ text, sheet, col }));
  expect(await quartz()).toMatchObject([{ sheet: 1, col: 1 }]);
  const afterQuartz = await suffix();
  expect(afterQuartz).toMatchObject(Array(3).fill({ sheet: 1, col: 1 }));
  const caretInRight = () =>
    page.evaluate(() => {
      const selection = getSelection();
      const sheet = document.querySelector('.pg-sheet[data-page="1"]')?.getBoundingClientRect();
      if (!selection?.rangeCount || !selection.isCollapsed || !sheet) return false;
      const line = selection.focusNode?.parentElement?.closest('li');
      const caret = selection.getRangeAt(0).getBoundingClientRect();
      return !!line?.textContent?.startsWith('Quartz') && caret.left > sheet.left + sheet.width / 2;
    });

  let hold = true;
  await page.route('**/builds/*/lines', (route) =>
    hold ? route.fulfill({ status: 202, json: { pending: true } }) : route.fallback(),
  );
  await clickAfter(page, GALLEY, 'Quartz');
  await expect.poll(caretInRight).toBe(true);
  await page.keyboard.type(' revised', { delay: 20 });
  const revised = main.replace('Quartz sample', 'Quartz revised sample');
  const heldWith = async (source: string, count: number) => {
    await savedBytes(page, source, () => exported(page), { within: 30_000 });
    await atRest(page, { held: true });
    await expect(page.locator(`${VIEW} .pg-root`)).toHaveAttribute('data-settled', build);
    expect(await quartz()).toMatchObject(Array(count).fill({ sheet: 1, col: 1 }));
    await expect.poll(caretInRight).toBe(true);
    const held = await left();
    expect(held.map(({ text, col }) => [text, col])).toEqual(
      first.map(({ text, col }) => [text, col]),
    );
    held.forEach((row, i) => {
      expect(row.top).toBeCloseTo(first[i]!.top, 1);
      expect(row.left).toBeCloseTo(first[i]!.left, 1);
    });
    expect(await suffix()).toEqual(afterQuartz);
    expect(drawnOver((await rowsInOrder(page)).filter((r) => r.sheet === 1))).toEqual([]);
  };
  await heldWith(revised, 1);
  expect((await quartz())[0].text).toBe('Quartz revised sample from the river.');

  const more = ' from a sheltered bend below the old stone bridge';
  await page.keyboard.type(more, { delay: 20 });
  const want = revised.replace('Quartz revised', `Quartz revised${more}`);
  await heldWith(want, 2);

  hold = false;
  await settledOn(page, build);
  expect(await quartz()).toMatchObject(Array(2).fill({ sheet: 1, col: 1 }));
  expect(await suffix()).toEqual(afterQuartz);
  await expect.poll(caretInRight).toBe(true);
  expect(await exported(page)).toBe(want);
});
