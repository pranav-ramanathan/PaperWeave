// Pages, a table float opened where LaTeX set it (DESIGN 2.4, "A TikZ figure and a table opened
// in place"). A double-click on a table drawn as its picture opens its LaTeX under the picture,
// and the table stays on the page the build set it on: opening it moves no float. Open, a float
// was laid out from where it is written, not where the build set it (a two-column paper's
// Table 1, at the head of page 4's right column, went to page 5).
//
// The paper is fixtures/article-basic with its table made `[t]`, not a plain grid (a cell across
// two columns: it stays the PDF's picture) and written in the introduction, and paragraphs at the
// end enough to fill the first page: `\maketitle` lets no float go at the head of the title page,
// so LaTeX sets the table at the head of page 2. Open, laid out where it is written, it went to
// page 1. Runs only where the web server was started with PAGES=1
// (README.md, "Test slots").
import { expect, type Page, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GALLEY, settledPaper } from './pages-drawn';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const FIXTURE = join(import.meta.dirname, '..', '..', 'fixtures', 'article-basic');
const BASIC = readFileSync(join(FIXTURE, 'main.tex'), 'utf8');
const REFS = readFileSync(join(FIXTURE, 'refs.bib'), 'utf8');

const TABLE = String.raw`\begin{table}[t]
  \centering
  \begin{tabular}{lrr}
     & \multicolumn{2}{c}{Latency (ms)} \\
    Writers & Median & p95 \\
    \hline
    1 & 4 & 9 \\
    3 & 11 & 38 \\
  \end{tabular}
  \caption{Merge latency by number of concurrent writers.}
  \label{tab:latency}
\end{table}`;
const TOPICS = [
  'retries',
  'reconnects',
  'snapshots',
  'compaction',
  'presence',
  'undo',
  'cursors',
  'permissions',
  'exports',
  'history',
  'comments',
  'offline work',
];
const MORE = TOPICS.map(
  (t, i) =>
    `Paragraph ${i + 1} is about ${t}. Each replica keeps its own log of ${t} and sends it ` +
    'to the others when it reconnects, so that no acknowledged edit is lost and every ' +
    'replica converges on the same text after the last message has been delivered. We ' +
    `measured ${t} on the same machine as the rest, with the same budget per replica.`,
).join('\n\n');
const MAIN = BASIC.replace(/\\begin\{table\}\[h\][\s\S]*?\\end\{table\}\n\n/, '')
  .replace('Our contributions are:', `${TABLE}\n\nOur contributions are:`)
  .replace('stays under our 40~ms target.', `stays under our 40~ms target.\n\n${MORE}`);

const TABLE_WRAP = `${GALLEY} > [data-crop="table"]`;

/** The number of the sheet the table's picture starts on. */
const sheetOf = (page: Page) =>
  page.locator(TABLE_WRAP).evaluate((w) => {
    const top = w.getBoundingClientRect().top + 1;
    const sheet = [
      ...document.querySelectorAll<HTMLElement>('[data-testid="pages-view"] .pg-sheet'),
    ].find((s) => {
      const r = s.getBoundingClientRect();
      return top >= r.top && top < r.bottom;
    });
    return sheet?.dataset.page ?? null;
  });

test('a [t] table opened by a double-click stays on the page the build set it on', async ({
  browser,
}) => {
  test.setTimeout(480_000);
  expect(MAIN).toContain(`${TABLE}\n\nOur contributions are:`);
  expect(MAIN).not.toContain('\\begin{table}[h]');
  expect(MAIN).toContain('Paragraph 12 is about offline work.');
  const { page } = await settledPaper(
    browser,
    {
      name: 'table-open',
      files: [
        { path: 'main.tex', text: MAIN },
        { path: 'refs.bib', text: REFS },
      ],
    },
    'pages-table-open',
  );
  const table = page.locator(TABLE_WRAP);
  const picture = table.locator('canvas.pg-hard-crop');
  await expect(picture).toBeVisible();
  // Not a plain grid: the picture from the PDF, which a double-click opens into its LaTeX.
  await expect(table.getByRole('table')).toHaveCount(0);
  // LaTeX set it at the head of page 2, after text written after it on page 1.
  expect(await sheetOf(page)).toBe('2');

  await picture.scrollIntoViewIfNeeded();
  await picture.dblclick();
  const latex = page.getByRole('textbox', { name: /^LaTeX of Table 1/ });
  await expect(latex).toBeFocused();
  // The layout has given the block the room of its picture and its open field.
  await expect
    .poll(() =>
      table.evaluate((w) => {
        const field = w.querySelector('.pw-mini')!.getBoundingClientRect();
        return parseFloat(w.style.height) >= field.bottom - w.getBoundingClientRect().top - 1;
      }),
    )
    .toBe(true);
  await expect(table).toHaveClass(/pg-hard-open/);
  // And the table is where it was: on page 2, not where it is written.
  expect(await sheetOf(page)).toBe('2');
});
