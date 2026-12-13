// The feel check's recorder (scripts/pages/feel/record.ts) on a page made by hand. It must see
// what the view draws over a sheet that a PDF does not print, wherever it is held: in a bar that
// stays at the window's top, in an element held sticky or fixed, or in the galley beside the
// paper's text. The caret and selection are all a PDF viewer draws there. The page is set from a
// string and needs no server.
import { expect, type Page, test } from '@playwright/test';
import { foreign, hidden, spaces } from '../../scripts/pages/feel/frames.ts';
import { type Frame, installRecorder, type RecorderApi } from '../../scripts/pages/feel/record.ts';
import { rest } from '../../scripts/pages/feel/rest.ts';

test.skip(process.env.PAGES !== '1', 'runs with the Pages specs (PAGES=1)');

/** A sheet of letter paper at 96/72 px a point, a galley of three blocks on it, and the view's own
 * parts as `extra` puts them (inside the view, before the root). The title is a field of its own,
 * as the page draws it: a block the galley does not edit, holding a text that is edited. */
const view = (extra: string, galley = '', block = '', feet = '') => `<!doctype html>
<html><body style="margin:0;font:13.33px serif">
<div data-testid="pages-view" style="position:relative">
  ${extra}
  <div class="pg-root" data-settled="b1" data-newest="b1" style="position:relative;height:1200px">
    <div class="pg-sheet" data-page="1"
      style="position:absolute;left:40px;top:40px;width:816px;height:1056px;background:#fff"></div>
    <div>
      <div class="pg-galley" contenteditable="true"
        style="position:absolute;left:136px;top:136px;width:624px;outline:none">
        <p style="margin:0 0 16px"><span data-line="0">A line of the paper, with words across the column of the sheet</span></p>
        <p style="margin:0 0 16px;position:relative"><span data-line="0">A second line of the paper</span>${galley}</p>
        ${block}
        <div contenteditable="false"><div role="textbox" contenteditable="true" class="pg-front-text">A Title</div></div>
      </div>
    </div>
    ${feet}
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

test('a visible empty crop cannot exempt the PDF’s first line', async ({ page }) => {
  const frame = await read(
    page,
    view(
      '<style>[data-testid="pages-view"] {height:500px;overflow:auto}</style>',
      '',
      `<div class="pg-hard-wrap" style="position:absolute;left:0;top:-48px">
         <canvas id="first-crop" width="0" height="0" aria-label="First crop"
           style="display:block;width:240px;height:40px"></canvas>
       </div>
       <div class="pg-hard-wrap" style="position:absolute;left:0;top:520px">
         <canvas width="0" height="0" aria-label="Offscreen crop"
           style="display:block;width:240px;height:40px"></canvas>
       </div>`,
    ),
  );
  const body = 'A line of the paper, with words across the column of the sheet';
  const line = { page: 1, col: 0, size: 9, body: 9, left: 76, right: 148 };
  const starts = (f: Frame) =>
    rest(
      f,
      [
        { ...line, y: 58, text: 'Text in the first crop.' },
        { ...line, y: 83, text: body },
      ],
      { columns: [{ left: 72, right: 540 }], lineH: 12, paraGap: 0 },
      { first: 45, last: 740 },
      [{ page: 1, x: 72, y: 36, w: 180, h: 30 }],
    ).starts;
  const pictures = (f: Frame) => f.rows.filter((r) => r.kind === 'picture').map((r) => r.text);

  expect(pictures(frame)).toEqual(['Offscreen crop']);
  expect(starts(frame)).toMatchObject({
    of: 1,
    n: 1,
    what: [`p1 column 1 starts "${body.slice(0, 40)}", the PDF's "Text in the first crop."`],
  });

  await page.locator('#first-crop').evaluate((el) => {
    const canvas = el as HTMLCanvasElement;
    canvas.width = 240;
    canvas.height = 40;
    canvas.getContext('2d')!.fillRect(0, 0, 240, 40);
  });
  const painted = await page.evaluate(() =>
    (window as unknown as { __feel: RecorderApi }).__feel.snapshot('painted'),
  );
  expect(pictures(painted)).toEqual(['First crop', 'Offscreen crop']);
  expect(starts(painted)).toMatchObject({ of: 1, n: 0, what: [] });
});

test('the recorder compares footnote text and pictures at rest', async ({ page }) => {
  const f = await read(
    page,
    view(
      `<style>
         .pg-fnl, .pg-feet { position:absolute; inset:0; pointer-events:none }
         .pg-fn { display:contents }
         .pg-fnm, .pg-fnr { position:absolute; top:820px; font:12px/16px serif; white-space:pre; pointer-events:auto }
         .pg-fnm { left:136px; width:14px; text-align:right }
         .pg-fnm sup { font-size:75%; line-height:0 }
         .pg-fnr { left:150px }
         .pg-fnrule { position:absolute; left:136px; top:816px; width:90px; height:0.5px; background:black }
         .pg-foot { position:absolute; left:136px; top:900px; margin:0 }
         .pg-hard-crop { display:block; width:220px; height:30px; background:white }
       </style>`,
      '',
      '',
      `<div class="pg-fnl">
         <div class="pg-fnrule" aria-hidden="true"></div>
         <div class="pg-fn" role="note" aria-label="Footnote 1" data-pos="17">
           <div class="pg-fnm" aria-hidden="true"><sup>1</sup></div>
           <div class="pg-fnr" data-line="0">A marked footnote.<span id="baseline" style="display:inline-block;width:0;height:0"></span></div>
           <div class="pg-fnr" data-line="1" hidden>A hidden continuation.</div>
         </div>
       </div>
       <div class="pg-feet">
         <figure class="pg-hard pg-foot" data-crop="footnotetext">
           <div class="pg-hard-body"><canvas class="pg-hard-crop" width="220" height="30" aria-label="Printed notice"></canvas></div>
         </figure>
         <figure class="pg-hard pg-foot" data-crop="footnote" style="top:960px">
           <div class="pg-hard-body"><canvas class="pg-hard-crop" width="0" height="0"></canvas></div>
         </figure>
       </div>
       <script>document.querySelector('canvas').getContext('2d').fillRect(0, 0, 220, 30)</script>`,
    ),
  );
  const note = await page.evaluate(() => {
    const mark = document.querySelector('.pg-fnm sup')!.getBoundingClientRect();
    const end = document.querySelector('#baseline')!.getBoundingClientRect();
    return {
      left: (mark.left - 40) * 0.75,
      right: (end.left - 40) * 0.75,
      y: (end.top - 40) * 0.75,
    };
  });
  const line = { page: 1, col: 0, size: 9, body: 9 };
  const result = rest(
    f,
    [
      { ...line, ...note, text: '1 A marked footnote.' },
      { ...line, left: 82, right: 155, y: 660, text: 'Printed notice' },
      { ...line, left: 82, right: 155, y: 705, text: 'A crop still waiting to draw' },
      { ...line, left: 82, right: 155, y: 600, text: 'A hidden continuation.' },
    ],
    { columns: [{ left: 72, right: 540 }], lineH: 12, paraGap: 0 },
    { first: 79, last: 740 },
    [{ page: 1, x: 72, y: 645, w: 165, h: 22.5 }],
  );
  expect(result.placed.what).toEqual([
    'p1 not drawn as a line: "A crop still waiting to draw"',
    'p1 not drawn as a line: "A hidden continuation."',
  ]);
  expect(result.missing.what).toEqual([
    'p1: "A crop still waiting to draw"',
    'p1: "A hidden continuation."',
  ]);
  expect(foreign(f)).toEqual([]);

  const body = page.locator('.pg-fnr[data-line="0"]');
  await body.evaluate((row) => {
    row.style.fontFamily = 'monospace';
    row.style.fontSize = '16px';
    const fit = document.createElement('span');
    fit.className = 'pg-fit';
    fit.style.fontSize = '0.5em';
    fit.append(...row.childNodes);
    row.append(fit);
  });
  const snapshot = () =>
    page.evaluate(() => (window as unknown as { __feel: RecorderApi }).__feel.snapshot('feet'));
  expect(spaces(await snapshot())).toEqual([]);
  await body.evaluate((row) => (row.style.wordSpacing = '7px'));
  expect(spaces(await snapshot())).toEqual([expect.stringContaining('"1 A marked footnote."')]);
  await body.locator('.pg-fit').evaluate((fit) => (fit.textContent = 'OneWord'));
  const oneWord = await snapshot();
  expect(oneWord.rows).toContainEqual(expect.objectContaining({ text: '1 OneWord' }));
  expect(spaces(oneWord)).toEqual([]);
});

test('the recorder counts raw LaTeX and status text at the foot', async ({ page }) => {
  const f = await read(
    page,
    view(
      '',
      '',
      '',
      `<div class="pg-fnl" style="position:absolute;inset:0">
         <div class="pg-fn" role="note" aria-label="Footnote 2" data-pos="29" style="display:contents">
           <div class="pg-fnr" data-line="0" style="position:absolute;left:150px;top:820px"><code>\\cite{key}</code></div>
         </div>
       </div>
       <div class="pg-feet" style="position:absolute;inset:0">
         <figure class="pg-hard pg-foot" data-crop="footnote" style="position:absolute;left:136px;top:900px;margin:0">
           <div class="pg-hard-body"><pre class="pg-hard-source">\\footnote{Undrawn note}</pre></div>
           <div class="pg-hard-line" role="status">This picture could not be drawn.</div>
         </figure>
       </div>`,
    ),
  );
  expect(foreign(f)).toEqual([
    'p1 LaTeX drawn as text: "\\cite{key}"',
    'p1 pre.pg-hard-source: "\\footnote{Undrawn note}"',
    'p1 div.pg-hard-line: "This picture could not be drawn."',
  ]);
});

test('the recorder reports paper clipping for footnotes below the scrollport', async ({ page }) => {
  const f = await read(
    page,
    view(
      `<style>
         [data-testid="pages-view"] { height:500px; overflow:auto }
         .pg-fnl { position:absolute; left:136px; top:820px; width:400px }
         .pg-fn { display:contents }
         .pg-fnm { position:absolute; left:-16px }
         .pg-fnr { overflow:hidden; white-space:nowrap; line-height:20px }
         .pg-fit { display:block }
       </style>`,
      '',
      '',
      `<div class="pg-fnl">
         <div class="pg-fn" role="note">
           <div class="pg-fnm" aria-hidden="true"><sup>1</sup></div>
           <div class="pg-fnr" data-line="0"><span class="pg-fit">A printed footnote.</span></div>
         </div>
       </div>`,
    ),
  );
  expect(f.rows).toContainEqual(
    expect.objectContaining({ sheet: 1, text: '1 A printed footnote.' }),
  );
  expect(hidden(f)).toEqual([]);

  for (const [selector, width] of [
    ['.pg-fnr', '40px'],
    ['.pg-fit', '40px'],
    ['.pg-fnm', '2px'],
    ['.pg-fnl', '40px'],
  ] as const) {
    const clip = page.locator(selector);
    await clip.evaluate((el, width) => {
      el.style.width = width;
      el.style.overflow = 'hidden';
    }, width);
    const clipped = await page.evaluate(() =>
      (window as unknown as { __feel: RecorderApi }).__feel.snapshot('clipped footnote'),
    );
    expect(hidden(clipped), `clipping by ${selector}`).toEqual([
      'p1 clipped: "1 A printed footnote."',
    ]);
    await clip.evaluate((el) => {
      el.style.removeProperty('width');
      el.style.removeProperty('overflow');
    });
  }
});
