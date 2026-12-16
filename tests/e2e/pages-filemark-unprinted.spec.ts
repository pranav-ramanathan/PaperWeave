// Pages, the marks that name where an included file starts (P36, lib/pages/nodes/filemark.ts), for
// a file of table rows read by a command defined in the preamble. TeX sets the rows where the
// command is used, in a table late in the paper; in the paper's text, the file's text is where its
// `\input` is, inside the preamble. Its mark was put on the preamble's block, which prints nothing
// and is drawn at the head of the first column of page 1: the name of the rows' file stood over
// the abstract, above the abstract's own mark.
//
// Now a mark is put on the first block of the file's text that prints where it stands, and on none
// where there is no such block.
//
// Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import { expect, test } from '@playwright/test';
import { GALLEY, settledPaper } from './pages-drawn';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const MAIN = String.raw`\documentclass[twocolumn]{article}
\newcommand{\resultsrows}{\input{tables/results_rows}}
\begin{document}
\input{sections/abstract}

\input{sections/results}
\end{document}
`;
const ABSTRACT = `The abstract opens the paper, and its file's mark stands beside it.
`;
const RESULTS = String.raw`\section{Results}

The routed model keeps most of the dense model's quality at a third of its cost.

\begin{table}[b]
\centering
\begin{tabular}{lr}
Model & Score \\
\resultsrows
\end{tabular}
\caption{Scores.}
\end{table}
`;
const ROWS = String.raw`Dense & 1.0 \\
Routed & 0.9 \\
`;

test('a file read by a command defined in the preamble has no mark over page 1', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page } = await settledPaper(browser, {
    name: 'filemark-unprinted',
    files: [
      { path: 'main.tex', text: MAIN },
      { path: 'sections/abstract.tex', text: ABSTRACT },
      { path: 'sections/results.tex', text: RESULTS },
      { path: 'tables/results_rows.tex', text: ROWS },
    ],
  });
  const marks = page.locator(`${GALLEY} .pg-filemark`);
  await expect(marks).toHaveCount(2);
  expect(await marks.evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.name))).toEqual(
    ['abstract.tex', 'results.tex'],
  );
  await expect(page.locator(`${GALLEY} .pg-nil.pg-filemark`)).toHaveCount(0);
});
