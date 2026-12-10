// The feel check's recorder (scripts/pages/feel/record.ts) on a page made by hand: what it counts
// for criteria 2 and 7 (docs/pages-feel.md). It must see everything of the view that is drawn on or
// over a sheet and that a PDF does not print, wherever it is held: in a bar that stays at the
// window's top as the pages scroll under it, in an element held sticky or fixed, or in the galley
// beside the paper's text (a mark in the margin, a box round a part typed in). The caret and the
// selection are all a PDF viewer draws there. No server: the page is set from a string.
import { expect, type Page, test } from '@playwright/test';
import { foreign, hidden } from '../../scripts/pages/feel/frames.ts';
import { type Frame, installRecorder, type RecorderApi } from '../../scripts/pages/feel/record.ts';

test.skip(process.env.PAGES !== '1', 'runs with the Pages specs (PAGES=1)');

/** A sheet of letter paper at 96/72 px a point, a galley of three blocks on it, and the view's own
 * parts as `extra` puts them (inside the view, before the root). The title is a field of its own,
 * as the page draws it: a block the galley does not edit, holding a text that is edited. */
const view = (extra: string, galley = '', block = '') => `<!doctype html>
<html><body style="margin:0;font:13.33px serif">
<div data-testid="pages-view" style="position:relative">
  ${extra}
  <div class="pg-root" data-settled="b1" data-newest="b1" style="position:relative;height:1200px">
    <div class="pg-sheet" data-page="1"
      style="position:absolute;left:40px;top:40px;width:816px;height:1056px;background:#fff"></div>
    <div class="pg-galley" contenteditable="true"
      style="position:absolute;left:136px;top:136px;width:624px;outline:none">
      <p style="margin:0 0 16px"><span data-line="0">A line of the paper, with words across the column of the sheet</span></p>
      <p style="margin:0 0 16px;position:relative"><span data-line="0">A second line of the paper</span>${galley}</p>
      ${block}
      <div contenteditable="false"><div role="textbox" contenteditable="true" class="pg-front-text">A Title</div></div>
    </div>
  </div>
</div>
</body></html>`;

async function read(page: Page, html: string, focus?: string): Promise<Frame> {
  await page.setViewportSize({ width: 1000, height: 1200 });
  await page.setContent(html);
  if (focus) await page.locator(focus).focus();
  await page.evaluate(installRecorder);
  return page.evaluate(() => (window as unknown as { __feel: RecorderApi }).__feel.snapshot('x'));
}

/** Over the middle of the first line (its baseline is 10 px under the galley's top). */
const OVER_LINE = 'left:400px;top:140px;width:160px;height:14px;background:#f2f2f2';

test('the recorder counts a note in a bar that stays at the window’s top, over a sheet and a line', async ({
  page,
}) => {
  const f = await read(
    page,
    view(
      `<div class="pages-bar" style="position:sticky;top:0;height:0;z-index:2">
         <span class="chip" style="position:absolute;${OVER_LINE}">Approximate: 3 parts</span>
       </div>`,
    ),
  );
  expect(foreign(f)).toEqual(['p1 span.chip: "Approximate: 3 parts"']);
  const under = hidden(f);
  expect(under).toHaveLength(1);
  expect(under[0]).toMatch(/^p1 covered by span\.chip: "A line of the paper/);
});

test('the recorder counts a note held fixed or sticky over a sheet', async ({ page }) => {
  const f = await read(
    page,
    view(
      `<div class="pg-note" style="position:fixed;left:600px;top:900px;background:#ffe">A line is hidden</div>
       <div class="pg-strip" style="position:sticky;top:0;height:0;z-index:2">
         <span class="pg-setup" style="position:absolute;left:300px;top:600px;border:1px solid #888">Set up</span>
       </div>`,
    ),
  );
  expect(foreign(f).sort()).toEqual([
    'p1 div.pg-note: "A line is hidden"',
    'p1 span.pg-setup: "Set up"',
  ]);
});

test('the recorder counts a mark in the margin', async ({ page }) => {
  const mark = `<button class="pg-mark" aria-label="\\label{intro}"
    style="position:absolute;left:-30px;top:0;width:16px;height:16px">¶</button>`;
  const f = await read(page, view('', mark));
  expect(foreign(f)).toEqual(['p1 a mark in the margin: "\\label{intro}"']);
});

test('the recorder exempts a selected margin mark and counts it when idle', async ({ page }) => {
  const mark = `<div class="pw-atom pg-nil" style="position:relative;height:0">
    <button class="pg-mark" aria-label="\\label{selected}"
      style="position:absolute;left:-30px;top:0;width:16px;height:16px">¶</button>
  </div>`;
  // Put the unprinted block directly in the galley, as the editor does when it is selectable.
  await read(page, view('', '', mark));
  await page.mouse.move(10, 10);
  const block = page.locator('.pg-nil');
  const button = block.locator('.pg-mark');
  const readForeign = async () =>
    foreign(
      await page.evaluate(() =>
        (window as unknown as { __feel: RecorderApi }).__feel.snapshot('mark'),
      ),
    );
  await expect(button).toBeVisible();
  expect(await readForeign()).toEqual(['p1 a mark in the margin: "\\label{selected}"']);
  await block.evaluate((el) => el.classList.add('ProseMirror-selectednode'));
  await expect(button).toBeVisible();
  expect(await readForeign()).toEqual([]);
});

test('the recorder counts a box round the part typed in', async ({ page }) => {
  // The title typed in, with a ring round it (the page's style for a field that has the keys).
  const ring = await read(
    page,
    view('<style>.pg-front-text:focus{box-shadow:0 0 0 1.5px #2f6fd0}</style>'),
    '.pg-front-text',
  );
  expect(foreign(ring)).toEqual(['p1 a box round the part typed in: "A Title"']);
  // Nothing of the view beside the paper: nothing counted.
  expect(foreign(await read(page, view('')))).toEqual([]);
});
