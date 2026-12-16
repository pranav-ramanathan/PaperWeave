// Pages, a citation whose author has an accent written the TeX way in the .bib (`W{\"u}st`). In a
// face without precomposed accents (OT1: Computer Modern here, Times as ICML's style loads it), TeX
// sets `\"u` as a spacing "¨" kerned over a "u", and pdf.js reads the two glyphs as they are, often
// in two text items. The page drew what the PDF has between the proven text around a citation, so
// "(Wüst and Lee, 2020)" was drawn "(W¨ust and Lee, 2020)". Now each accent glyph is put on its
// letter (lib/pages/printed.ts `composed`); the cedilla, which TeX sets after its letter, too.
//
// Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import { expect, test } from '@playwright/test';
import { GALLEY, settledPaper } from './pages-drawn';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const MAIN = String.raw`\documentclass{article}
\usepackage[round]{natbib}
\begin{document}
Earlier work by W{\"u}st \citep{wust} and by \citet{cafe} on Fran\c{c}ois \citep{gar} came first.

A second paragraph closes the paper.

\bibliographystyle{plainnat}
\bibliography{refs}
\end{document}
`;
const BIB = String.raw`@article{wust, author = {Anna W{\"u}st and Bo Lee}, title = {Composing marks},
  journal = {J. Tests}, year = {2020}}
@article{cafe, author = {Jos{\'e} Caf{\`a} and Mar{\^o}t Pe{\~n}a}, title = {Five accents},
  journal = {J. Tests}, year = {2021}}
@article{gar, author = {Fran{\c{c}}ois S{\o}rensen and Karl Gro{\ss}}, title = {Letters},
  journal = {J. Tests}, year = {2019}}
`;

test('a citation of an author with a TeX accent is drawn with the accented letter', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page } = await settledPaper(browser, {
    name: 'cite-accents',
    files: [
      { path: 'main.tex', text: MAIN },
      { path: 'refs.bib', text: BIB },
    ],
  });
  // Read from the PDF: its paragraph is proven, the accented body text around them included.
  await expect(page.locator(`${GALLEY} .pw-cite`)).toHaveText([
    '(Wüst and Lee, 2020)',
    'Cafà and Peña (2021)',
    '(Sørensen and Groß, 2019)',
  ]);
  await expect(page.locator(GALLEY)).toContainText('Earlier work by Wüst');
});
