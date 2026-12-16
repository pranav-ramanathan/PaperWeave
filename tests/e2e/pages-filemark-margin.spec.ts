// Pages, the marks that name where an included file starts (P36, lib/pages/nodes/filemark.ts), on
// a paper in two columns with narrow margins (three quarters of an inch, as ICML's). On such a
// paper the marks were drawn cut off at the page's left edge ("…oduction.tex"), and a file that
// starts in the right column had its mark in the gutter, over the left column's text.
//
// The cause: the mark was set 12px to the left of its block, as wide as its name. A name wider
// than the left margin less 12px ran past the sheet's edge, where the view clips what it draws
// (`.pg-root{overflow:clip}`); a block in the right column has the gutter (a quarter of an inch)
// to its left, and the left column's text beyond it. Now a mark is in the margin outside its
// column (the left margin for the first column, the right margin for the others), no wider than
// the margin, its name wrapped where it is longer.
//
// Here, settled on its build: each mark is wholly on its sheet and over no row of text, the first
// file's beside the left column and the second's beside the right one.
//
// Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import { expect, test } from '@playwright/test';
import { GALLEY, settledPaper } from './pages-drawn';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const MAIN = String.raw`\documentclass[10pt,twocolumn,letterpaper]{article}
\usepackage[margin=0.75in]{geometry}
\begin{document}
\input{sections/introduction}
\input{sections/results_rows}
\end{document}
`;

const SENTENCES = [
  'Small language models run where large ones cannot, on phones and in browsers.',
  'Their weakness is quality, and the usual remedy takes away the reason to use them.',
  'Sparse routing offers a way out: each token uses only part of the model.',
  'A gate that is too sharp wastes the experts it never picks, and one too soft saves nothing.',
  'Memory traffic and the time to load each expert count for more than the arithmetic.',
];
// Enough to fill the left column of page 1, so that the second file starts in the right one.
const INTRO =
  '\\section{Introduction}\n\n' +
  Array.from({ length: 10 }, (_, i) =>
    Array.from({ length: 5 }, (_, j) => SENTENCES[(i + j) % SENTENCES.length]).join(' '),
  ).join('\n\n') +
  '\n';
const RESULTS = `\\section{Results}

The routed model keeps most of the dense model's quality at a third of its cost.
`;

test('the marks of included files are in the margin beside their column: on the sheet, over no text', async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const { page } = await settledPaper(browser, {
    name: 'filemark-margin',
    files: [
      { path: 'main.tex', text: MAIN },
      { path: 'sections/introduction.tex', text: INTRO },
      { path: 'sections/results_rows.tex', text: RESULTS },
    ],
  });
  const marks = await page.evaluate((GALLEY) => {
    const sheets = [...document.querySelectorAll('.pg-sheet')].map((s) =>
      s.getBoundingClientRect(),
    );
    const rows = [...document.querySelectorAll(`${GALLEY} [data-line]`)].flatMap((el) =>
      [...el.getClientRects()].filter((r) => r.width > 0 && r.height > 1),
    );
    return [...document.querySelectorAll<HTMLElement>(`${GALLEY} .pg-filemark`)].map((block) => {
      const b = block.getBoundingClientRect();
      // The mark is the block's `::before`, set out of the flow: where it is, from its used box.
      const s = getComputedStyle(block, '::before');
      const [left, top, width, height] = [s.left, s.top, s.width, s.height].map(parseFloat);
      const mark = { left: b.left + left!, top: b.top + top!, right: 0, bottom: 0 };
      mark.right = mark.left + width!;
      mark.bottom = mark.top + height!;
      const sheet = sheets.find((r) => b.top >= r.top && b.top < r.bottom)!;
      const over = rows.filter(
        (r) =>
          Math.min(r.right, mark.right) - Math.max(r.left, mark.left) > 1 &&
          Math.min(r.bottom, mark.bottom) - Math.max(r.top, mark.top) > 1,
      );
      return {
        name: block.dataset.name,
        column: b.left - sheet.left < sheet.width / 2 ? 'left' : 'right',
        onSheet: mark.left >= sheet.left && mark.right <= sheet.right,
        side: mark.right <= b.left ? 'left' : mark.left >= b.right ? 'right' : 'over',
        over: over.length,
      };
    });
  }, GALLEY);
  expect(marks).toEqual([
    { name: 'introduction.tex', column: 'left', onSheet: true, side: 'left', over: 0 },
    { name: 'results_rows.tex', column: 'right', onSheet: true, side: 'right', over: 0 },
  ]);
});
