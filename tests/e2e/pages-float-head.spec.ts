// Pages, a figure LaTeX set at the head of the right column of a two-column paper's first page,
// under a title set across both columns by \twocolumn[...] (as ICML's template starts a paper),
// with a paragraph under the figure that starts the column's text ("Samuel (1959) studied ...").
// Pages drew one line of that paragraph alone at the very top of the right column, level with the
// foot of the title's author line, above the figure; the figure and the rest of the paragraph
// came below it. The PDF starts that column with the figure.
//
// The cause: where the build proved no text in the right column (here the paragraph is typed in
// and the next build has not landed; or its lines were not proven), the column was started under
// the title, not under the figure. A float counted as at the column's head only if it was above
// the first row the build proved in that column, and there was none. \twocolumn[...] leaves room
// between the title and the columns (ICML's \vskip 0.3in), a line's worth and more: the page
// builder put the paragraph's first line there, and the rest after the figure. Now a column with
// no proven row starts where the page's other columns start, and a float set there is at its head
// (packages/layout/src/settled.ts, `openHead`).
//
// Here: settled on its build, the paragraph is below the figure in the right column, as in the
// PDF; with a word typed into it, and the next build's line map held back, every row still is.
//
// Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import { expect, type Page, test } from '@playwright/test';
import { atRest, clickAfter } from './helpers';
import { expectNoHiddenRows, GALLEY, PX, settledPaper } from './pages-drawn';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

// The figure is written late enough in the left column that LaTeX cannot set it at that column's
// head, so it heads the right one; the paragraph after the figure is the right column's only text.
const MAIN = String.raw`\documentclass[10pt,letterpaper]{article}
\usepackage[margin=0.75in]{geometry}
\usepackage[round]{natbib}
\usepackage{tikz}

\begin{document}

\twocolumn[
\begin{center}
  {\Large\bfseries Sparse Routing for Small Language Models\par}
  \vspace{1em}
  Ada Example \quad Ben Sample\par
\end{center}
\vskip 0.3in
]

\begin{abstract}
We study sparse routing in small language models and show that a simple gate keeps most of the
quality of a dense model at a third of the cost. The gate is trained with the rest of the model
and needs no extra data. It runs on phones and in browsers, where large models cannot.
\end{abstract}

\section{Introduction}

Small language models run where large ones cannot, on phones and in browsers. Their weakness is
quality, and the usual remedy, more parameters, takes away the reason to use them.

Sparse routing offers a way out: each token uses only part of the model, so the model can be
large while each step stays cheap. The idea is old, and it has been studied at scale many times;
at a small scale it has been studied far less, and the habits of large models may not carry over.
We set out what changes when the model is small, and what stays the same, in
Figure~\ref{fig:gate}.

Routing decides, for each token, which experts see it. A gate that is too sharp sends every token
to the same expert and wastes the others; a gate that is too soft sends each token everywhere and
saves nothing. Between the two lies a narrow band where the model is both cheap and good, and the
width of that band is what we measure. We find that it is wider for small models than for large
ones, which is the opposite of what we expected when we began.

\begin{figure}[t]
  \centering
  \begin{tikzpicture}
    \draw[fill=gray!30] (0,0) rectangle (7,10);
    \node at (3.5,5) {routed tokens per expert};
  \end{tikzpicture}
  \caption{Tokens routed to each expert by the gate, over one epoch of training.}
  \label{fig:gate}
\end{figure}

The cost of a model is not only its arithmetic. Memory traffic, the time to load the weights of
each expert, and the overhead of the gate itself all count, and on a phone they count for more
than the arithmetic does. We measure each of them on three devices.

We describe the gate, then the models we train, then the devices we run them on, and last what
we found and what we did not find. Each device has its own limits: the phone is short of memory,
the browser of threads, and the small board of both. On each we time the gate apart from the
experts, so that its own cost is seen, and we count the bytes each step reads from memory. The
three are the devices people carry or leave running at home, and the ones a small model is for.
None of them has a fan, and all of them slow down when they warm. We let each cool between runs,
and we report the median of five runs on each, with the slowest and the fastest of the five
beside it, so that a reader can see how much they vary from one run to the next, and from one
device to another. It took a week.

\citet{samuel59} studied machine learning in the game of checkers, and many have followed since.
Our setting is different: the model must decide quickly, with little memory, and without a
second chance. We show that a gate trained with the model, with no extra data, is enough.

\clearpage

\section{Method}

Our gate scores each expert with a single linear map and keeps the top two.

\begin{thebibliography}{1}
\bibitem[Samuel(1959)]{samuel59}
A.~L. Samuel. Some studies in machine learning using the game of checkers. \emph{IBM Journal of
Research and Development}, 3(3):211--229, 1959.
\end{thebibliography}

\end{document}
`;

type Box = { top: number; bottom: number; right: boolean; first: boolean };

/** The figure's picture and the rows of the paragraph after it, in points from page 1's top. */
async function headOfRightColumn(page: Page): Promise<{ figure: Box; rows: Box[] }> {
  return page.evaluate(
    ({ GALLEY, PX }) => {
      const s = document.querySelector('.pg-sheet[data-page="1"]')!.getBoundingClientRect();
      const at = (r: DOMRect) => ({
        top: (r.top - s.top) / PX,
        bottom: (r.bottom - s.top) / PX,
        right: r.left - s.left > s.width / 2,
        first: r.top >= s.top && r.bottom <= s.bottom,
      });
      const figure = document.querySelector(`${GALLEY} > [data-crop="figure"] canvas`)!;
      const block = [...document.querySelector(GALLEY)!.children].find((b) =>
        b.textContent!.includes('studied machine learning'),
      )!;
      const rows: ReturnType<typeof at>[] = [];
      for (const piece of block.querySelectorAll('[data-line]'))
        for (const r of piece.getClientRects()) {
          const row = at(r);
          if (r.height > 1 && r.width > 0 && !rows.some((o) => Math.abs(o.top - row.top) < 2))
            rows.push(row);
        }
      return { figure: at(figure.getBoundingClientRect()), rows };
    },
    { GALLEY, PX },
  );
}

/**
 * Every row of the paragraph is on page 1, in the right column, below the figure: a row may reach
 * less than 4 pt into its picture (a line box is taller than its ink, as pages-drawn.ts `covered`
 * counts it).
 */
function belowTheFigure({ figure, rows }: { figure: Box; rows: Box[] }) {
  expect(figure, 'the figure heads the right column of page 1').toMatchObject({
    right: true,
    first: true,
  });
  expect(rows.length, 'the paragraph’s rows').toBeGreaterThanOrEqual(6);
  expect(
    rows
      .filter((r) => !r.first || !r.right || r.top <= figure.bottom - 4)
      .map((r) => `${r.right ? 'right' : 'left'} column at ${r.top.toFixed(1)} pt`),
    `rows of the paragraph not under the figure (its foot at ${figure.bottom.toFixed(1)} pt)`,
  ).toEqual([]);
}

test('a figure at the head of the right column, under a title across both, stays above that column’s text: settled, and while it is typed in', async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const { page } = await settledPaper(browser, {
    name: 'float-head',
    files: [{ path: 'main.tex', text: MAIN }],
  });
  belowTheFigure(await headOfRightColumn(page));

  // A word typed into the paragraph, the next build's line map held back: the page shows the
  // paragraph as typed (its rows laid out by the page builder) until a build of it lands.
  await page.route('**/builds/*/lines', (route) =>
    route.fulfill({ status: 202, json: { pending: true } }),
  );
  await clickAfter(page, GALLEY, 'checkers,');
  await page.keyboard.type(' Kestrel', { delay: 20 });
  await expect(page.locator(GALLEY)).toContainText('checkers, Kestrel');
  await atRest(page, { held: true });
  await expectNoHiddenRows(page);
  belowTheFigure(await headOfRightColumn(page));
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});
