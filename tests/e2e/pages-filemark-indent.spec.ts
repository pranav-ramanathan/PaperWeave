// Pages, the mark that names where an included file starts (P36, lib/pages/nodes/filemark.ts), for
// a file that starts an abstract set in from its column, as ICML's is (its style's `quote`, copied
// here), on a two-column page with narrow margins. The abstract's mark was drawn over the
// abstract's first word.
//
// The cause: the mark is set out from its block's own left edge by the width of the page's left
// margin, and the abstract's block starts inside its column (`--pg-shift` from the build's lines,
// and the abstract's margin), so the mark's box reached into the column by as much. And the mark
// took its block's first-line indent and unbroken lines: its name ran on in one line, past its box
// and over the abstract's first line. Now the mark is moved out by its block's inset, and is
// wrapped from its own left edge.
//
// Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import { expect, test } from '@playwright/test';
import { GALLEY, settledPaper } from './pages-drawn';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const MAIN = String.raw`\documentclass[10pt,twocolumn,letterpaper]{article}
\usepackage[margin=0.75in]{geometry}
\renewenvironment{abstract}
{\centerline{\large\bf Abstract}\vspace{-0.12in}\begin{quote}}
{\par\end{quote}\vskip 0.12in}
\begin{document}
\begin{abstract}
\input{sections/00_abstract}
\end{abstract}
\section{Introduction}
Small language models run where large ones cannot, on phones and in browsers.
\end{document}
`;
const ABSTRACT = `Abstracts are set in from both sides of their column. Their weakness is quality, and the usual
remedy takes away the reason to use them. Sparse routing offers a way out: each token uses only
part of the model, and a gate that is too sharp wastes the experts it never picks.
`;

test("an indented abstract's file mark is in the margin, wrapped, over no text", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page } = await settledPaper(browser, {
    name: 'filemark-indent',
    files: [
      { path: 'main.tex', text: MAIN },
      { path: 'sections/00_abstract.tex', text: ABSTRACT },
    ],
  });
  const mark = await page.evaluate((GALLEY) => {
    const block = document.querySelector<HTMLElement>(`${GALLEY} .pg-filemark`)!;
    const b = block.getBoundingClientRect();
    const sheet = [...document.querySelectorAll('.pg-sheet')]
      .map((s) => s.getBoundingClientRect())
      .find((r) => b.top >= r.top && b.top < r.bottom)!;
    // The column's left edge: the page's left margin from the sheet's edge.
    const column = sheet.left + parseFloat(getComputedStyle(block).getPropertyValue('--pg-x0'));
    const s = getComputedStyle(block, '::before');
    const [left, top, width, height] = [s.left, s.top, s.width, s.height].map(parseFloat);
    const box = { left: b.left + left!, top: b.top + top!, right: 0, bottom: 0 };
    box.right = box.left + width!;
    box.bottom = box.top + height!;
    const rows = [...document.querySelectorAll(`${GALLEY} [data-line]`)].flatMap((el) =>
      [...el.getClientRects()].filter((r) => r.width > 0 && r.height > 1),
    );
    const over = rows.filter(
      (r) =>
        Math.min(r.right, box.right) - Math.max(r.left, box.left) > 1 &&
        Math.min(r.bottom, box.bottom) - Math.max(r.top, box.top) > 1,
    );
    // How wide the name is set in one line, in the mark's face.
    const ctx = document.createElement('canvas').getContext('2d')!;
    ctx.font = s.font;
    return {
      name: block.dataset.name,
      inset: Math.round(b.left - column),
      inMargin: box.left >= sheet.left && box.right <= column,
      over: over.length,
      wrapped: ctx.measureText(block.dataset.name!).width <= width! || height! > 1.5 * 10 * 1.5,
    };
  }, GALLEY);
  // The abstract is set in from its column, as the case needs.
  expect(mark.inset).toBeGreaterThan(8);
  expect(mark).toMatchObject({ name: '00_abstract.tex', inMargin: true, over: 0, wrapped: true });
});
