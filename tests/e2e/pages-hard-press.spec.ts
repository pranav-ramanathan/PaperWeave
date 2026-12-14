// Pages: a press on the text after a picture that runs past its block (G1-F16). A picture the PDF
// prints across pages is set as one box on one page (hardview.ts `role`), and its block shows only
// that much of it: the rest is drawn below the block, clipped away, under the text that follows.
// A press there is on that text, as the person sees it, and puts the caret where it was pressed.
// It was taken as a press on the picture (`pictureAt` measured the whole picture, not the part
// shown): the picture was selected, and a second press opened it (the acceptance check, iclr-main
// and adenkf, after a reference list and an itemize longer than a page).
//
// Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import { expect, test } from '@playwright/test';
import { atRest, pointAfter, person, run } from './helpers';
import { paperId, signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const GALLEY = '[data-testid="pages-view"] .pg-galley:not(.pg-probe)';
const HARD = `${GALLEY} .pg-hard-wrap`;

// A verbatim block a little over two pages long, and a paragraph after it.
const MAIN = [
  '\\documentclass{article}',
  '\\begin{document}',
  'Opening words come first.',
  '',
  '\\begin{verbatim}',
  ...Array.from({ length: 110 }, (_, i) => `listing line ${i + 1}`),
  '\\end{verbatim}',
  '',
  'Closing words stay put after the long listing.',
  '\\end{document}',
  '',
].join('\n');

test('a press on the text below a picture longer than its block puts the caret there', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const { page, email } = await person(browser, 'hard-press');
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInWithPaper(page, email, `Hard press ${run}`, [{ path: 'main.tex', text: MAIN }]);
  await expect
    .poll(
      async () => {
        const res = await page.request.get(`/projects/${paperId(page)}/builds`);
        const { latest } = (await res.json()) as { latest: { status: string } | null };
        return latest?.status ?? 'none';
      },
      { timeout: 150_000, intervals: [1000] },
    )
    .toBe('succeeded');
  const wrap = page.locator(HARD).filter({ has: page.locator('canvas.pg-hard-crop') });
  await expect(wrap).toHaveCount(1, { timeout: 60_000 });
  await expect(wrap).toHaveAttribute('data-state', 'fresh');
  await atRest(page);

  // The picture runs on below its block, under the paragraph after it.
  const word = 'Closing';
  await page.locator(GALLEY).getByText('Closing words').scrollIntoViewIfNeeded();
  const at = await pointAfter(page, GALLEY, word);
  const over = await wrap.evaluate((w, y) => {
    const shown = w.getBoundingClientRect();
    const drawn = w.querySelector('.pg-hard')!.getBoundingClientRect();
    return drawn.bottom > shown.bottom && drawn.top <= y && y <= drawn.bottom && y > shown.bottom;
  }, at.y);
  expect(over, 'the picture is drawn on under the paragraph, clipped').toBe(true);

  // Pressed twice, as the acceptance check does: the caret is after the word each time, and the
  // picture is neither selected nor opened.
  for (let i = 0; i < 2; i++) {
    await page.mouse.click(at.x, at.y);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const s = getSelection();
          const text = s?.focusNode?.nodeType === Node.TEXT_NODE ? s.focusNode.textContent! : '';
          return text.slice(0, s?.focusOffset ?? 0).endsWith('Closing') && !!s?.isCollapsed;
        }),
      )
      .toBe(true);
    await expect(wrap).not.toHaveClass(/ProseMirror-selectednode|pg-hard-open/);
  }
});
