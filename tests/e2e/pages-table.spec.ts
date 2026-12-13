// Pages, tables (P30; DESIGN 2.4 and 3.2, "Tables"). A simple table (a plain grid in a table
// float) is drawn as a real table in the class's style over the room the build gave it: its
// rules where the LaTeX has them, its columns aligned as its specification says, its caption set
// as the PDF sets it ("Table 1: …"). A click selects it, as any picture; a click in a cell of the
// selected table puts the caret there, and each key is saved as only that cell's bytes (the
// bridge's `floatPart`). Tab moves from cell to cell. Its bar (Tab from the selected table) adds a
// row, and shows its LaTeX, from which Escape comes back to the table. A table that is not a
// plain grid (a cell across columns) stays the picture from the PDF.
//
// The paper is fixtures/article-basic, with a second table after its own, across two columns.
// The bytes checked are the paper's own, as its export gives them once the editor says they are
// saved. Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readZip } from '../../packages/server/src/archive';
import { atRest, PAGES_SAID } from './helpers';
import { GALLEY, lookHeldPaper, settledOn, settledPaper, VIEW } from './pages-drawn';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const SAID = PAGES_SAID;
const FIXTURE = join(import.meta.dirname, '..', '..', 'fixtures', 'article-basic');
const BASIC = readFileSync(join(FIXTURE, 'main.tex'), 'utf8');
const REFS = readFileSync(join(FIXTURE, 'refs.bib'), 'utf8');

/** A table that is not a plain grid: its first row has a cell across two columns. */
const GROUPED = String.raw`\begin{table}[h]
  \centering
  \begin{tabular}{lrr}
     & \multicolumn{2}{c}{Latency (ms)} \\
    Writers & Median & p95 \\
    \hline
    5 & 19 & 61 \\
  \end{tabular}
  \caption{Latency with five writers.}
  \label{tab:grouped}
\end{table}`;
const MAIN = BASIC.replace(
  'Latency grows with the number of writers',
  `${GROUPED}\n\nLatency grows with the number of writers`,
);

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

/** What axe says about the page, as a list of what is wrong. */
async function wrong(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .include(VIEW)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join('; ')}`);
}

/** The cells of `table`, row by row, as shown. */
const shown = (page: Page, name: string) =>
  page
    .getByRole('table', { name })
    .getByRole('row')
    .evaluateAll((rows) =>
      rows.map((r) =>
        [...r.querySelectorAll('[role="textbox"]')].map((c) => (c.textContent ?? '').trim()),
      ),
    );

test('a simple table: drawn as a table, a cell edited in place, a row added, its LaTeX and back; a table across columns stays a picture', async ({
  browser,
}) => {
  test.setTimeout(480_000);
  const { page, build } = await settledPaper(
    browser,
    {
      name: 'table',
      files: [
        { path: 'main.tex', text: MAIN },
        { path: 'refs.bib', text: REFS },
      ],
    },
    'pages-table',
  );
  expect(await exported(page)).toBe(MAIN);

  // ---- Drawn: a table named by its caption as printed, its cells as text, its rule and columns
  // as the LaTeX has them, over the picture from the PDF, which is not shown.
  const NAME = 'Table 1: Merge latency by number of concurrent writers.';
  const table = page.getByRole('table', { name: NAME });
  await expect(table).toBeVisible();
  expect(await shown(page, NAME)).toEqual([
    ['Writers', 'Median (ms)', 'p95 (ms)'],
    ['1', '4', '9'],
    ['3', '11', '38'],
  ]);
  // The row before the `\hline` is the table's head.
  await expect(table.getByRole('columnheader')).toHaveText(['Writers', 'Median (ms)', 'p95 (ms)']);
  // `lrr`: the first column to the left, the others to the right; the `\hline` a rule under the head.
  const looks = await table.getByRole('row').evaluateAll((rows) =>
    rows.map((r) => {
      const cells = [...r.children].map((c) => getComputedStyle(c));
      return {
        align: cells.map((c) => c.textAlign),
        ruleAbove: parseFloat(cells[0]!.borderTopWidth) > 0,
      };
    }),
  );
  expect(looks).toEqual([
    { align: ['left', 'right', 'right'], ruleAbove: false },
    { align: ['left', 'right', 'right'], ruleAbove: true },
    { align: ['left', 'right', 'right'], ruleAbove: false },
  ]);
  const simple = page.locator(`${GALLEY} > [data-crop="table"]`).first();
  await expect(simple.locator('canvas.pg-hard-crop')).toBeHidden();
  await expect(page.getByRole('textbox', { name: 'Caption of Table 1' })).toHaveText(
    'Merge latency by number of concurrent writers.',
  );

  // ---- A table that is not a plain grid stays the picture from the PDF.
  const grouped = page.locator(`${GALLEY} > [data-crop="table"]`).nth(1);
  await expect(grouped.locator('canvas.pg-hard-crop')).toBeVisible();
  await expect(grouped.getByRole('table')).toHaveCount(0);
  await expect(page.getByRole('table')).toHaveCount(1);

  // ---- A cell, edited in place: a click selects the table, a click in a cell of the selected
  // table puts the caret there. Only the cell's bytes are saved.
  const cell = (row: number, column: number) =>
    table.getByRole('textbox', { name: `Row ${row}, column ${column}` });
  await cell(3, 2).click();
  await expect(
    page.locator(`${GALLEY} > .ProseMirror-selectednode[data-crop="table"]`),
  ).toHaveCount(1);
  await expect(cell(3, 2)).not.toBeFocused();
  await cell(3, 2).click();
  await expect(cell(3, 2)).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('2');
  let want = MAIN.replace('    3 & 11 & 38 \\\\', '    3 & 12 & 38 \\\\');
  await savedAs(page, want);
  await expect(cell(3, 2)).toHaveText('12');
  // Tab goes to the next cell; a percent sign typed in a cell is written `\%` (F29-PERCENT): it
  // never hides the rest of the row from LaTeX.
  await page.keyboard.press('Tab');
  await expect(cell(3, 3)).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.type('%');
  want = want.replace('    3 & 12 & 38 \\\\', '    3 & 12 & 38\\% \\\\');
  await savedAs(page, want);
  await expect(cell(3, 3)).toHaveText('38%');
  await page.keyboard.press('Backspace');
  want = want.replace('38\\% \\\\', '38 \\\\');
  await savedAs(page, want);
  // Escape leaves the cell with the table selected, and the keyboard on the page.
  await page.keyboard.press('Escape');
  await expect(cell(3, 3)).not.toBeFocused();
  await expect(page.locator(GALLEY)).toBeFocused();
  await expect(
    page.locator(`${GALLEY} > .ProseMirror-selectednode[data-crop="table"]`),
  ).toHaveCount(1);

  // ---- The bar: Tab from the selected table goes into it. Nothing is wrong with it to axe.
  const bar = page.getByRole('toolbar', { name: 'Table 1' });
  await page.keyboard.press('Tab');
  await expect(bar.getByRole('button', { name: 'LaTeX' })).toBeFocused();
  expect(await wrong(page)).toEqual([]);

  // ---- A row added from the bar: an empty row after the last, the caret in its first cell.
  const before = (await simple.boundingBox())!.height;
  await page.keyboard.press('Tab');
  await expect(bar.getByRole('button', { name: 'Add a row' })).toBeFocused();
  await page.keyboard.press('Enter');
  want = want.replace('    3 & 12 & 38 \\\\\n', '    3 & 12 & 38 \\\\\n     &  &  \\\\\n');
  await savedAs(page, want);
  await expect(page.locator(SAID)).toHaveText('Row 4 added to Table 1.');
  await expect(cell(4, 1)).toBeFocused();
  await page.keyboard.type('5');
  await page.keyboard.press('Tab');
  await page.keyboard.type('19');
  await page.keyboard.press('Tab');
  await page.keyboard.type('61');
  want = want.replace('     &  &  \\\\\n', '    5 & 19 & 61 \\\\\n');
  await savedAs(page, want);
  expect(await shown(page, NAME)).toEqual([
    ['Writers', 'Median (ms)', 'p95 (ms)'],
    ['1', '4', '9'],
    ['3', '12', '38'],
    ['5', '19', '61'],
  ]);
  // The table takes the room of its new row: nothing after it is drawn under it.
  expect((await simple.boundingBox())!.height).toBeGreaterThan(before);
  expect(await wrong(page)).toEqual([]);

  // ---- Its LaTeX, from the bar, and back: Escape gives the table back, drawn as cells.
  await page.keyboard.press('Escape');
  await expect(page.locator(GALLEY)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(bar.getByRole('button', { name: 'LaTeX' })).toBeFocused();
  await page.keyboard.press('Enter');
  const latex = page.getByRole('textbox', { name: /^LaTeX of Table 1/ });
  await expect(latex).toBeFocused();
  await expect(latex).toHaveValue(/ {4}3 & 12 & 38 \\\\\n {4}5 & 19 & 61 \\\\\n/);
  await page.keyboard.press('Escape');
  await expect(latex).toHaveCount(0);
  await expect(table).toBeVisible();
  expect(await shown(page, NAME)).toEqual([
    ['Writers', 'Median (ms)', 'p95 (ms)'],
    ['1', '4', '9'],
    ['3', '12', '38'],
    ['5', '19', '61'],
  ]);
  expect(await exported(page)).toBe(want);

  // ---- Built: the table is drawn again over the new build's picture, with its four rows.
  await settledOn(page, build);
  await expect(simple).toHaveAttribute('data-state', 'fresh');
  await expect(table).toBeVisible();
  await expect(table.getByRole('row')).toHaveCount(4);
  await expect(simple.locator('canvas.pg-hard-crop')).toBeHidden();
  await atRest(page);
});

test('a cell being typed in is not drawn again under the keys as the paper’s look arrives', async ({
  browser,
}) => {
  test.setTimeout(420_000);
  // The paper's own look is held back until a cell is being typed in: it arrives then, and the
  // page is drawn again in it, a new view. Drawn again under the cell, the cell was taken down
  // mid-word and the keys after it went nowhere (FIELDOPEN-PARTS, as P20 for a title).
  const { page, release } = await lookHeldPaper(
    browser,
    {
      name: 'table look',
      files: [
        { path: 'main.tex', text: MAIN },
        { path: 'refs.bib', text: REFS },
      ],
    },
    'pages-table-look',
  );
  const table = page.getByRole('table', {
    name: 'Table 1: Merge latency by number of concurrent writers.',
  });
  await expect(table).toBeVisible({ timeout: 60_000 });
  const cell = table.getByRole('textbox', { name: 'Row 3, column 2' });
  await cell.click();
  await expect(
    page.locator(`${GALLEY} > .ProseMirror-selectednode[data-crop="table"]`),
  ).toHaveCount(1);
  await cell.click();
  await expect(cell).toBeFocused();
  await expect(cell).toHaveText('11');
  await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'pending');
  await page.locator(GALLEY).evaluate((el) => el.setAttribute('data-was', ''));
  // A build of the typed text is not settled on while the test reads the page.
  const buildLines = '**/builds/*/lines';
  await page.route(buildLines, (route) => route.fulfill({ status: 202, json: { pending: true } }));
  await page.keyboard.press('End');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('2');
  const arrived = page.waitForResponse('**/builds/*/look');
  release();
  await arrived;
  await page.keyboard.type(' to 13');
  // Not drawn again while the cell has the keyboard: the cell is the one typed in.
  await expect(cell).toBeFocused();
  await expect(cell).toHaveText('12 to 13');
  await expect(page.locator(`${GALLEY}[data-was]`)).toHaveCount(1);
  await page.keyboard.press('Escape');
  // Left, the page is drawn again in the paper's look, with the cell as typed.
  await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 60_000 });
  await expect(page.locator(`${GALLEY}[data-was]`), 'the page was drawn again').toHaveCount(0);
  await expect(cell).toHaveText('12 to 13');
  await savedAs(page, MAIN.replace('    3 & 11 & 38 \\\\', '    3 & 12 to 13 & 38 \\\\'));
  await page.unroute(buildLines);
});
