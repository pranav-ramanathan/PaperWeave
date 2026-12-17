// Between the text and the PDF: a line is shown in the PDF, and a place in the PDF leads to its
// line, in this file or another. Needs Docker, the TeX image, the services and the worker.
import { expect, type Page, test } from '@playwright/test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeZip } from '../../packages/server/src/archive';
import { blobStore } from '../../packages/server/src/blobs';
import { connect } from '../../packages/server/src/db';
import {
  audit,
  caretLine,
  clickAfter,
  person,
  run,
  showSource,
  showVisual,
  signIn,
} from './helpers';
import { importZip } from './start';

// Two pages: the second section starts the second page, and is in a file of its own.
const MAIN = [
  '\\documentclass{article}',
  '\\begin{document}',
  '\\section{First}',
  'The opening paragraph of the paper.',
  '',
  'A second paragraph, further down the first page.',
  '\\newpage',
  '\\input{second}',
  '\\end{document}',
  '',
].join('\n');
const SECOND = [
  '\\section{Second}',
  'Text on the second page.',
  '',
  'Its last paragraph.',
  '',
].join('\n');
const build = (page: Page) => page.locator('.build');

test('a line is shown in the PDF, and a place in the PDF leads back to its line', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page, email } = await person(browser, 'synctex-owner');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `SyncTeX ${run}.zip`);
  writeFileSync(
    zip,
    await writeZip([
      { path: 'main.tex', bytes: Buffer.from(MAIN) },
      { path: 'second.tex', bytes: Buffer.from(SECOND) },
    ]),
  );
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, zip);
  await page.getByRole('link', { name: 'second.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for second.tex' })).toBeVisible();
  await expect(build(page).getByRole('status')).toHaveText('The PDF is up to date.', {
    timeout: 90_000,
  });
  await expect(build(page).getByRole('group', { name: 'Page 2 of 2' })).toBeAttached();
  // The pages are not only pictures: their words are there to be read and selected.
  await expect(build(page).getByRole('group', { name: 'Page 1 of 2' })).toContainText(
    'The opening paragraph of the paper.',
  );

  // From the visual view: the caret's line is on the second page, and the pane goes there.
  await clickAfter(page, '.editor .visual .ProseMirror', 'last paragraph');
  await page
    .getByRole('group', { name: 'Go to' })
    .getByRole('button', { name: 'Show in PDF' })
    .click();
  await expect(build(page).locator('.pdf-said')).toHaveText('Shown on page 2 of the PDF.');
  const mark = build(page).locator('.pdf-mark');
  await expect(mark).toHaveAttribute('data-page', '2');
  await expect(mark).toBeInViewport();

  // From the PDF: a double-click on the first page's second paragraph leads to main.tex, line 6.
  // Find the paragraph the way a reader would: ask where line 6 is, then click there.
  const at = await page.evaluate(async () => {
    const link = document.querySelector<HTMLAnchorElement>('.build a[href$="/pdf"]')!;
    const files = [...document.querySelectorAll<HTMLAnchorElement>('nav[aria-label=Files] a')];
    const main = files
      .find((a) => a.textContent === 'main.tex')!
      .href.split('/')
      .pop();
    const res = await fetch(`${link.href.replace(/pdf$/, 'sync')}?file=${main}&line=6`);
    return res.json() as Promise<{ page: number; x: number; y: number; height: number }>;
  });
  expect(at.page).toBe(1);
  /** Double-click that paragraph on the first page, wherever the page now is on the screen. */
  const pickIt = async () => {
    const shown = build(page).getByRole('group', { name: 'Page 1 of 2' });
    await build(page)
      .locator('.pdf')
      .evaluate((el) => {
        el.scrollTo(0, 0);
        el.scrollIntoView({ block: 'start' });
      });
    await expect(shown).toHaveAttribute('data-drawn', 'yes');
    const box = (await shown.boundingBox())!;
    const size = await shown.evaluate((el: HTMLElement) => ({
      w: Number(el.dataset.width),
      h: Number(el.dataset.height),
    }));
    await page.mouse.dblclick(
      box.x + ((at.x + 30) / size.w) * box.width,
      box.y + ((at.y + at.height * 0.7) / size.h) * box.height,
    );
  };
  await pickIt();
  // The other file opens, with the caret on that line.
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  await expect(page).toHaveURL(/line=6$/);
  await showSource(page);
  await expect.poll(() => caretLine(page)).toBe(6);

  // And within one file, in the source view: line 4 is on page 1.
  await clickAfter(page, '.editor .cm-content', 'opening paragraph');
  await expect.poll(() => caretLine(page)).toBe(4);
  await page.getByRole('button', { name: 'Show in PDF' }).click();
  await expect(build(page).locator('.pdf-said')).toHaveText('Shown on page 1 of the PDF.', {
    timeout: 60_000,
  });
  await expect(build(page).locator('.pdf-mark')).toHaveAttribute('data-page', '1');
  // From the PDF again, now that the line is in the file that is open: the caret goes to it,
  // and the pane says where that was.
  await pickIt();
  await expect(build(page).locator('.pdf-said')).toHaveText('That is line 6 of main.tex.');
  await expect.poll(() => caretLine(page)).toBe(6);

  // The same without a pointer. The pages are scrolled from the keyboard until the passage is
  // in the middle of the pane, and a button goes to the text for what is there. With the first
  // page at the top, the middle of the pane is below its two paragraphs: the nearer is line 6.
  await clickAfter(page, '.editor .cm-content', 'opening paragraph');
  await expect.poll(() => caretLine(page)).toBe(4);
  const pages = build(page).getByRole('region', { name: 'Pages of the PDF' });
  await pages.focus();
  await page.keyboard.press('ControlOrMeta+Home');
  await expect.poll(() => pages.evaluate((el) => el.scrollTop)).toBe(0);
  const go = build(page).getByRole('button', { name: 'Jump to source' });
  await go.focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => caretLine(page)).toBe(6);
  // And further down, the second page, which is another file. Arrow keys scroll the pages
  // until the top of the second page's text is in the middle of the pane.
  await pages.focus();
  const wanted = await pages.evaluate((el) => {
    const second = el.querySelector<HTMLElement>('[data-page="2"]')!;
    return second.offsetTop + second.offsetHeight * 0.16 - el.clientHeight / 2;
  });
  // A key's scroll is animated, and goes on after the key: the place is read once the pages
  // are at rest (the same over two frames). Read while they move, it is behind the keys already
  // pressed, more of them are pressed, and the pane comes to rest past the text, at the foot of
  // the page, which is the main file's (its last line prints the page number).
  const resting = () =>
    pages.evaluate(
      (el) =>
        new Promise<number>((done) => {
          let last = el.scrollTop;
          let still = 0;
          const frame = () => {
            if (el.scrollTop !== last) [last, still] = [el.scrollTop, 0];
            else if (++still === 2) return done(last);
            requestAnimationFrame(frame);
          };
          requestAnimationFrame(frame);
        }),
    );
  for (let i = 0; i < 300 && (await resting()) < wanted; i++)
    await page.keyboard.press('ArrowDown');
  await go.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: 'Editor for second.tex' })).toBeVisible();
});

test('a long PDF read to its end keeps pictures only of the pages near the window', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'synctex-long');
  const LONG = [
    '\\documentclass{article}',
    '\\begin{document}',
    ...Array.from({ length: 30 }, (_, i) => `Page ${i + 1}.\n\\newpage`),
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Long ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(LONG) }]));
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  await expect(build(page).getByRole('status')).toHaveText('The PDF is up to date.', {
    timeout: 120_000,
  });
  await expect(build(page).getByRole('group', { name: 'Page 30 of 30' })).toBeAttached({
    timeout: 120_000,
  });
  const holder = (n: number) => build(page).locator(`.pdf-page[data-page="${n}"]`);
  const pictures = () =>
    build(page)
      .locator('.pdf-page canvas')
      .evaluateAll((all) => all.filter((c) => (c as HTMLCanvasElement).width > 0).length);
  // Read it through, a page at a time.
  for (let n = 1; n <= 30; n++) {
    await holder(n).evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await expect(holder(n)).toHaveAttribute('data-drawn', 'yes', { timeout: 30_000 });
  }
  // The pages far behind have let go of their pictures; the one at the end has its own.
  await expect.poll(pictures).toBeLessThanOrEqual(8);
  await expect(holder(30).locator('canvas')).not.toHaveJSProperty('width', 0);
  // Back at the first: drawn again, with its words once and still readable.
  await holder(1).evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await expect(holder(1)).toHaveAttribute('data-drawn', 'yes', { timeout: 30_000 });
  await expect(holder(1).locator('canvas')).not.toHaveJSProperty('width', 0);
  await expect(holder(1).locator('.textLayer')).toHaveCount(1);
  await expect(holder(1)).toContainText('Page 1.');
});

// A PDF of 30,001 pages: the first 30,000 blank, the last with one line of text. Written here, as
// pdfTeX writes a PDF without compression, so that no build of a minute is waited for: it is put in
// the store and recorded as the paper's build, with a SyncTeX that places the paper's line 5 on the
// last page. The viewer and the server read them as they read any build.
function manyPages(pages: number) {
  const objects: string[] = [];
  const kids = Array.from({ length: pages }, (_, i) => `${i + 4} 0 R`).join(' ');
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${kids}] /Count ${pages} >>`;
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  for (let i = 0; i < pages; i++)
    objects[i + 4] =
      i < pages - 1
        ? '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>'
        : `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pages + 4} 0 R >>`;
  const text = 'BT /F1 12 Tf 72 700 Td (The last page.) Tj ET';
  objects[pages + 4] = `<< /Length ${text.length} >>\nstream\n${text}\nendstream`;
  let pdf = '%PDF-1.5\n';
  const at: number[] = [];
  for (let n = 1; n < objects.length; n++) {
    at[n] = pdf.length;
    pdf += `${n} 0 obj\n${objects[n]}\nendobj\n`;
  }
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let n = 1; n < objects.length; n++) pdf += `${String(at[n]).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}
/** SyncTeX's measure: 65536 to the TeX point, 72.27 TeX points to the PDF's 72. */
const sp = (pt: number) => Math.round(pt * 65536 * (72.27 / 72));
const manySync = (pages: number, line: number) =>
  gzipSync(
    [
      'SyncTeX Version:1',
      'Input:1:/work/./main.tex',
      'Output:pdf',
      'Magnification:1000',
      'Unit:1',
      'X Offset:0',
      'Y Offset:0',
      'Content:',
      `{${pages}`,
      `(1,${line}:${sp(72)},${sp(92)}:${sp(300)},${sp(10)},${sp(2)}`,
      `x1,${line}:${sp(72)},${sp(92)}`,
      `k1,${line}:${sp(150)},${sp(92)}:${sp(4)}`,
      ')',
      `}${pages}`,
      'Postamble:',
      '',
    ].join('\n'),
  );

test('a PDF of very many pages opens at once, and a jump to a far page still lands there', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const PAGES = 30_001;
  const { page, email } = await person(browser, 'synctex-many');
  const MANY = [
    '\\documentclass{article}',
    '\\newcount\\pwi',
    '\\begin{document}',
    '\\loop\\null\\newpage\\advance\\pwi by 1 \\ifnum\\pwi<30000 \\repeat',
    'The last page.',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Many ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(MANY) }]));
  await page.goto('/sign-in');
  await signIn(page, email);
  const paper = await importZip(page, zip);
  // The paper as it stands, as a revision, and a build of it: the stored PDF and SyncTeX.
  await page.getByLabel('Name for the paper as it is now').fill('Many');
  await page.getByRole('button', { name: 'Save revision' }).click();
  await expect(page.getByRole('status')).toContainText('Saved as revision');
  const projectId = paper.split('/projects/')[1].split('/')[0];
  const pool = connect(
    process.env.DATABASE_URL ?? 'postgres://paperweave:paperweave@localhost:5432/paperweave',
  );
  const store = blobStore({
    S3_ENDPOINT: process.env.S3_ENDPOINT ?? 'http://localhost:8333',
    S3_BUCKET: process.env.S3_BUCKET ?? 'paperweave',
    S3_ACCESS_KEY: process.env.S3_ACCESS_KEY ?? 'dev',
    S3_SECRET_KEY: process.env.S3_SECRET_KEY ?? 'dev',
  });
  try {
    const revision = (
      await pool.query(
        'select id from revisions where project_id = $1 order by number desc limit 1',
        [projectId],
      )
    ).rows[0].id;
    await pool.query(
      `insert into builds (project_id, status, revision_id, pdf_digest, synctex_digest, finished_at)
       values ($1, 'succeeded', $2, $3, $4, now())`,
      [
        projectId,
        revision,
        await store.put(manyPages(PAGES)),
        await store.put(manySync(PAGES, MANY.split('\n').indexOf('The last page.') + 1)),
      ],
    );
  } finally {
    await pool.end();
  }

  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  await showSource(page);
  await expect(build(page).getByRole('status')).toHaveText('The PDF is up to date.', {
    timeout: 60_000,
  });
  // The first page is drawn, and the pages that are far off are not drawn one by one: what is
  // counted is how many pages have a picture, not how long it took.
  const first = build(page).locator('.pdf-page[data-page="1"]');
  await expect(first).toHaveAttribute('data-drawn', 'yes', { timeout: 30_000 });
  await expect(first).toHaveAttribute('aria-label', `Page 1 of ${PAGES}`);
  const pictures = () =>
    build(page)
      .locator('.pdf-page canvas')
      .evaluateAll((all) => all.filter((c) => (c as HTMLCanvasElement).width > 0).length);
  expect(await pictures()).toBeLessThanOrEqual(8);

  // The line of the last page is shown there, far down: the pane goes to it and draws it.
  await clickAfter(page, '.editor .cm-content', 'The last page');
  await page.getByRole('button', { name: 'Show in PDF' }).click();
  await expect(build(page).locator('.pdf-said')).toHaveText(`Shown on page ${PAGES} of the PDF.`, {
    timeout: 60_000,
  });
  const mark = build(page).locator('.pdf-mark');
  await expect(mark).toHaveAttribute('data-page', String(PAGES));
  await expect(mark).toBeInViewport();
  await expect(build(page).locator(`.pdf-page[data-page="${PAGES}"]`)).toHaveAttribute(
    'data-drawn',
    'yes',
    { timeout: 30_000 },
  );
  await expect.poll(pictures).toBeLessThanOrEqual(8);
});

// A two-column paper whose paragraphs wrap: each is three lines of text, with a marker word on the
// second, so that the PDF has several lines for each of them.
const paragraph = (m: string) =>
  `Para line one before the marker, with enough ordinary words to fill a column line here.\nThe word ${m} sits on the second line of this paragraph with more words after it to wrap.\nA third line closes the paragraph, nothing special about it at all, just filler text.\n`;
const WRAPPED = [
  '\\documentclass[twocolumn]{article}',
  '\\begin{document}',
  '\\section{Wrapped}',
  '',
  paragraph('MARKERA'),
  paragraph('MARKERB'),
  '\\end{document}',
  '',
].join('\n');
const lineOf = (word: string) => WRAPPED.split('\n').findIndex((l) => l.includes(word)) + 1;

async function openWrapped(browser: Parameters<typeof person>[0], who: string) {
  const { page, email } = await person(browser, who);
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Wrapped ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(WRAPPED) }]));
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  await showSource(page);
  await expect(build(page).getByRole('status')).toHaveText('The PDF is up to date.', {
    timeout: 120_000,
  });
  const holder = build(page).locator('.pdf-page[data-page="1"]');
  await holder.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await expect(holder).toHaveAttribute('data-drawn', 'yes', { timeout: 30_000 });
  return page;
}

/**
 * Double-click the left edge of the line of the PDF a word is on, where the line's own first
 * word begins: a place that is before everything the line made.
 */
async function pickLeftEdge(page: Page, word: string) {
  const holder = build(page).locator('.pdf-page[data-page="1"]');
  const at = await holder.evaluate((el, w) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const i = n.textContent!.indexOf(w);
      if (i < 0) continue;
      const range = document.createRange();
      range.setStart(n, i);
      range.setEnd(n, i + w.length);
      const word = range.getBoundingClientRect();
      // The line the word is on: the first thing on it begins at its left edge.
      let left = Infinity;
      const all = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let m = all.nextNode(); m; m = all.nextNode()) {
        const r = document.createRange();
        r.selectNodeContents(m);
        for (const q of r.getClientRects())
          if (Math.abs(q.y + q.height / 2 - (word.y + word.height / 2)) < 2 && q.x <= word.x)
            left = Math.min(left, q.x);
      }
      const h = el.getBoundingClientRect();
      return { x: left + 1.5 - h.x, y: word.y + word.height / 2 - h.y, w: h.width, h: h.height };
    }
    return null;
  }, word);
  expect(at).not.toBeNull();
  // Bring the place to the middle of the pane and of the window, then click it.
  await holder.evaluate((el, y) => {
    const c = el.closest('.pdf') as HTMLElement;
    const h = el.getBoundingClientRect();
    c.scrollBy(0, h.y + y - (c.getBoundingClientRect().y + c.clientHeight / 2));
    const h2 = el.getBoundingClientRect();
    window.scrollBy(0, h2.y + y - window.innerHeight / 2);
  }, at!.y);
  const box = (await holder.boundingBox())!;
  await page.mouse.dblclick(
    box.x + (at!.x / at!.w) * box.width,
    box.y + (at!.y / at!.h) * box.height,
  );
}

/**
 * How page 1 of the PDF sits in its pane: the widths of the page, the pane and the picture, and
 * how much of the page's width a word of the text layer takes (the same share while the words
 * lie on the picture, whatever the width).
 */
const shape = (page: Page) =>
  build(page)
    .locator('.pdf-page[data-page="1"]')
    .evaluate((el) => {
      const pane = el.closest('.pdf') as HTMLElement;
      let share = 0;
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const i = n.textContent!.indexOf('MARKERA');
        if (i < 0) continue;
        const range = document.createRange();
        range.setStart(n, i);
        range.setEnd(n, i + 'MARKERA'.length);
        share = range.getBoundingClientRect().width / el.clientWidth;
        break;
      }
      return {
        holderW: el.clientWidth,
        paneW: pane.clientWidth,
        paneScrollW: pane.scrollWidth,
        canvasW: el.querySelector('canvas')!.width,
        wordShare: share,
      };
    });

test('the pages of the PDF can be made larger, and stay right when the window changes', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const page = await openWrapped(browser, 'synctex-zoom');
  const sizes = build(page).getByRole('group', { name: 'Size of the pages' });
  const state = sizes.locator('[aria-live="polite"]');
  const smaller = sizes.getByRole('button', { name: 'Zoom out' });
  const larger = sizes.getByRole('button', { name: 'Zoom in' });
  const fit = sizes.getByRole('button', { name: 'Fit width' });
  const base = (await shape(page)).wordShare;
  expect(base).toBeGreaterThan(0);
  await expect(state).toHaveText('100%');
  await expect(smaller).toHaveAttribute('aria-disabled', 'true');
  await expect(fit).toHaveAttribute('aria-disabled', 'true');

  await larger.click();
  await expect(state).toHaveText('125%');
  await expect
    .poll(async () => {
      const s = await shape(page);
      return Math.abs(s.holderW / s.paneW - 1.25) < 0.03 && Math.abs(s.canvasW - s.holderW) <= 2;
    })
    .toBe(true);
  expect(Math.abs((await shape(page)).wordShare - base)).toBeLessThan(0.01);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );

  // Still larger: a double-click leads to the line, and "Show in PDF" comes back to it.
  await pickLeftEdge(page, 'MARKERB');
  await expect(build(page).locator('.pdf-said')).toHaveText(
    `That is line ${lineOf('MARKERB')} of main.tex.`,
  );
  await expect.poll(() => caretLine(page)).toBe(lineOf('MARKERB'));
  await page.getByRole('button', { name: 'Show in PDF' }).click();
  await expect(build(page).locator('.pdf-mark')).toBeInViewport();

  // A wider window: the picture is drawn again at the new width and the words follow it.
  await page.setViewportSize({ width: 1600, height: 720 });
  await expect
    .poll(async () => {
      const s = await shape(page);
      return Math.abs(s.canvasW - s.holderW) <= 2 && Math.abs(s.wordShare - base) < 0.01;
    })
    .toBe(true);

  await page.reload();
  await expect(build(page).locator('.pdf-page[data-page="1"]')).toHaveAttribute(
    'data-drawn',
    'yes',
    { timeout: 60_000 },
  );
  await expect(state).toHaveText('125%');

  await fit.click();
  await expect(state).toHaveText('100%');
  await expect
    .poll(async () => {
      const s = await shape(page);
      return s.paneScrollW <= s.paneW + 1 && Math.abs(s.holderW - s.paneW) <= 2;
    })
    .toBe(true);
  await audit(page, 'the PDF pane with its size buttons');
});

// Words, not only lines. A two-column paper whose paragraphs are each one line of the source and
// run over many lines of the PDF, with a marker in the middle of one and at the end of another.
const filler = (from: number, n: number) =>
  Array.from({ length: n }, (_, i) => `Sentence number ${from + i} is ordinary filler text.`);
const longLine = (parts: string[]) => parts.join(' ');
const WORDS_MAIN = [
  '\\documentclass[twocolumn]{article}',
  '\\begin{document}',
  '\\section{Words}',
  '',
  longLine(filler(1, 40)),
  '',
  longLine([...filler(41, 20), 'Here WORDMID stands in the middle.', ...filler(61, 20)]),
  '',
  longLine([...filler(81, 40), 'The very last word is WORDEND']) + '.',
  '',
  '\\input{second}',
  '\\end{document}',
  '',
].join('\n');
const WORDS_SECOND = [
  '\\section{Second}',
  'A closing paragraph holding SECONDWORD and more.',
  '',
].join('\n');
const WORDS_LINE = (word: string, text = WORDS_MAIN) =>
  text.split('\n').findIndex((l) => l.includes(word)) + 1;

async function openPaper(
  browser: Parameters<typeof person>[0],
  who: string,
  files: Record<string, string>,
) {
  const { page, email } = await person(browser, who);
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Words ${run}.zip`);
  writeFileSync(
    zip,
    await writeZip(Object.entries(files).map(([path, b]) => ({ path, bytes: Buffer.from(b) }))),
  );
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  await expect(build(page).getByRole('status')).toHaveText('The PDF is up to date.', {
    timeout: 120_000,
  });
  return page;
}

/**
 * Bring a word of the PDF's text into view, wherever it is, and say where it is: its page, and its
 * rectangle as shares of the page's size, and in the window.
 */
async function wordOnPage(page: Page, word: string) {
  // The pages are made once the PDF has been read: the first says how many there are.
  const first = build(page).locator('.pdf-page[data-page="1"]');
  await expect(first).toBeAttached({ timeout: 30_000 });
  const pages = Number(/of (\d+)$/.exec((await first.getAttribute('aria-label')) ?? '')?.[1]);
  for (let n = 1; n <= pages; n++) {
    const holder = build(page).locator(`.pdf-page[data-page="${n}"]`);
    await holder.evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await expect(holder).toHaveAttribute('data-drawn', 'yes', { timeout: 30_000 });
    const found = await holder.evaluate((el, w) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let t = walker.nextNode(); t; t = walker.nextNode()) {
        const i = t.textContent!.indexOf(w);
        if (i < 0) continue;
        (t.parentElement as HTMLElement).scrollIntoView({ block: 'center', inline: 'center' });
        const range = document.createRange();
        range.setStart(t, i);
        range.setEnd(t, i + w.length);
        const r = range.getBoundingClientRect();
        const h = el.getBoundingClientRect();
        return {
          x: r.x + r.width / 2,
          y: r.y + r.height / 2,
          height: r.height,
          top: (r.top - h.top) / h.height,
          bottom: (r.bottom - h.top) / h.height,
        };
      }
      return null;
    }, word);
    if (found) return { n, ...found };
  }
  throw new Error(`${word} is not in the PDF`);
}
/** Double-click the middle of a word of the PDF's text. */
async function clickWord(page: Page, word: string) {
  const at = await wordOnPage(page, word);
  await page.mouse.dblclick(at.x, at.y);
}
/** What is selected in the editor (not what is selected in the PDF's own words). */
const selected = (page: Page) =>
  page.evaluate(() => {
    const sel = getSelection();
    const node = sel?.anchorNode;
    const el = node instanceof Element ? node : node?.parentElement;
    return el?.closest('.cm-content, .ProseMirror') ? sel!.toString() : '';
  });

test('a double-click on a word of the PDF selects that word, and a place in a line is shown at its word', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const page = await openPaper(browser, 'synctex-words', {
    'main.tex': WORDS_MAIN,
    'second.tex': WORDS_SECOND,
  });
  // What is asked of the server about a place never says which word it was.
  const asked: string[] = [];
  const urls: string[] = [];
  page.on('request', (r) => {
    urls.push(r.url());
    if (r.url().includes('/sync?')) asked.push(new URL(r.url()).search.slice(1));
  });
  await showSource(page);
  const mid = WORDS_LINE('WORDMID');

  // A double-click in the middle of the word selects it in the source, and says its line.
  await clickWord(page, 'WORDMID');
  await expect.poll(() => selected(page)).toBe('WORDMID');
  await expect(build(page).locator('.pdf-said')).toHaveText(`That is line ${mid} of main.tex.`);
  await expect.poll(() => caretLine(page)).toBe(mid);
  // And in the visual view.
  await showVisual(page);
  await clickWord(page, 'WORDEND');
  await expect.poll(() => selected(page)).toBe('WORDEND');
  await expect(build(page).locator('.pdf-said')).toHaveText(
    `That is line ${WORDS_LINE('WORDEND')} of main.tex.`,
  );

  // From the caret after a word: the band is on that word's line, as wide as its column.
  await showSource(page);
  await clickAfter(page, '.editor .cm-content', 'WORDEND');
  await page.getByRole('button', { name: 'Show in PDF' }).click();
  const mark = build(page).locator('.pdf-mark');
  await expect(build(page).locator('.pdf-said')).toHaveText(/^Shown on page \d+ of the PDF\.$/);
  const end = await wordOnPage(page, 'WORDEND');
  await expect(mark).toHaveAttribute('data-page', String(end.n));
  const placed = () =>
    mark.evaluate((el) => {
      const h = el.parentElement!.getBoundingClientRect();
      const m = el.getBoundingClientRect();
      const pane = el.closest('.pdf')!.getBoundingClientRect();
      return {
        top: (m.top - h.top) / h.height,
        bottom: (m.bottom - h.top) / h.height,
        width: m.width / h.width,
        inPane: m.left >= pane.left - 1 && m.right <= pane.right + 1,
      };
    });
  const line = end.bottom - end.top;
  const band = await placed();
  expect(band.top).toBeLessThan(end.bottom + line);
  expect(band.bottom).toBeGreaterThan(end.top - line);
  expect(band.width).toBeLessThan(0.6);
  await audit(page, 'the PDF pane with a place shown in its column');

  // Enlarged to 200%, the band is still in view across the pane.
  const larger = build(page).getByRole('button', { name: 'Zoom in' });
  for (let i = 0; i < 3; i++) await larger.click();
  await expect(build(page).getByRole('group', { name: 'Size of the pages' })).toContainText('200%');
  // The band of the first press stays until the answer to this one replaces it: wait for the
  // new band, not for one that is about to be swapped out.
  await mark.evaluate((el) => (el.dataset.replaced = 'yes'));
  await page.getByRole('button', { name: 'Show in PDF' }).click();
  const shown = build(page).locator('.pdf-mark:not([data-replaced])');
  await expect(shown).toHaveAttribute('data-page', String(end.n));
  await expect(shown).toBeInViewport();
  await expect.poll(async () => (await placed()).inPane).toBe(true);
  await build(page).getByRole('button', { name: 'Fit width' }).click();

  // A word of the other file opens it, and the address carries only the line.
  await clickWord(page, 'SECONDWORD');
  await expect(page.getByRole('region', { name: 'Editor for second.tex' })).toBeVisible();
  const second = WORDS_LINE('SECONDWORD', WORDS_SECOND);
  await expect(page).toHaveURL(new RegExp(`/files/[^/?]+\\?line=${second}$`));
  await expect.poll(() => selected(page)).toBe('SECONDWORD');

  // Nothing that was asked of the server, or fetched at all, names a word.
  expect(asked.length).toBeGreaterThan(3);
  for (const q of asked)
    expect(q).toMatch(
      /^(page=\d+&x=[\d.]+&y=[\d.]+(&nearest=1)?|file=[^&]+&line=\d+(&share=[\d.]+)?)$/,
    );
  expect(urls.filter((u) => /WORD|SECOND/.test(decodeURIComponent(u)))).toEqual([]);
});

// A paragraph typed in lines that do not end where the lines of the PDF do: the first word of a
// source line is where the line above ends, as far as the PDF knows.
const HARD = [
  '\\documentclass{article}',
  '\\begin{document}',
  ...[
    'First0Z of the method and system model data results approach analysis network Last0Z',
    'First1Z in a paper study show using based new problem the of with that Last1Z',
    'First2Z which from these between over into the system and method analysis Last2Z',
    'First3Z the model results data network paper study show using based new Last3Z',
    'First4Z problem in for with that this which from these between over into Last4Z',
  ],
  '',
  '\\end{document}',
  '',
].join('\n');

test('a double-click on the first word of a source line is on that line, not the one above', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const page = await openPaper(browser, 'synctex-hard', { 'main.tex': HARD });
  await showSource(page);
  for (const n of [1, 2, 3, 4]) {
    const word = `First${n}Z`;
    await clickWord(page, word);
    await expect(build(page).locator('.pdf-said')).toHaveText(
      `That is line ${WORDS_LINE(word, HARD)} of main.tex.`,
    );
    await expect.poll(() => caretLine(page)).toBe(WORDS_LINE(word, HARD));
    await expect.poll(() => selected(page)).toBe(word);
  }
});

test('in a narrow window, where the PDF is under the editor, "Show in PDF" brings the line onto the screen', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page, email } = await person(browser, 'synctex-narrow');
  // Under 60rem the files, the editor and the PDF are one under another: half a laptop's screen.
  await page.setViewportSize({ width: 700, height: 800 });
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `SyncTeX narrow ${run}.zip`);
  writeFileSync(
    zip,
    await writeZip([
      { path: 'main.tex', bytes: Buffer.from(MAIN) },
      { path: 'second.tex', bytes: Buffer.from(SECOND) },
    ]),
  );
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, zip);
  await page.getByRole('link', { name: 'second.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for second.tex' })).toBeVisible();
  await expect(build(page).getByRole('status')).toHaveText('The PDF is up to date.', {
    timeout: 90_000,
  });
  await expect(build(page).getByRole('group', { name: 'Page 2 of 2' })).toBeAttached();
  const mark = build(page).locator('.pdf-mark');
  const show = page
    .getByRole('group', { name: 'Go to' })
    .getByRole('button', { name: 'Show in PDF' });

  // From the visual view. The band is on the screen, all of it, and so is what was said.
  await clickAfter(page, '.editor .visual .ProseMirror', 'last paragraph');
  await show.click();
  await expect(mark).toHaveAttribute('data-page', '2');
  await expect(mark).toBeInViewport({ ratio: 1 });
  await expect(build(page).locator('.pdf-said')).toHaveText('Shown on page 2 of the PDF.');
  // The way back is the pane's own: the caret returns to the text, on the screen.
  await build(page).getByRole('button', { name: 'Jump to source' }).click();
  await expect(build(page).locator('.pdf-said')).toHaveText(/^That is line \d+ of second\.tex\./);
  await expect(page.locator('.editor .visual .ProseMirror')).toBeFocused();
  // (The editor and the PDF now share the screen at this width, so the band may stay in view;
  // what matters is that the caret is on the screen.)
  await expect
    .poll(() =>
      page.evaluate(() => {
        const r = getSelection()!.getRangeAt(0).getBoundingClientRect();
        return r.top >= 0 && r.bottom <= innerHeight;
      }),
    )
    .toBe(true);

  // From the source view, and at the width of a window zoomed to 400%.
  await page.setViewportSize({ width: 320, height: 568 });
  await showSource(page);
  await clickAfter(page, '.editor .cm-content', 'Text on the second page');
  await show.click();
  await expect(mark).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('the arrows on the divider go to the PDF and back, as does Jump to source', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page, email } = await person(browser, 'synctex-arrows');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Arrows ${run}.zip`);
  writeFileSync(
    zip,
    await writeZip([
      { path: 'main.tex', bytes: Buffer.from(MAIN) },
      { path: 'second.tex', bytes: Buffer.from(SECOND) },
    ]),
  );
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, zip);
  await page.getByRole('link', { name: 'second.tex' }).first().click();
  await expect(build(page).getByRole('status')).toHaveText('The PDF is up to date.', {
    timeout: 90_000,
  });
  await expect(build(page).getByRole('group', { name: 'Page 2 of 2' })).toBeAttached();
  const arrows = page.getByRole('group', { name: 'Source and PDF navigation' });
  const mark = build(page).locator('.pdf-mark');
  const pages = build(page).getByRole('region', { name: 'Pages of the PDF' });

  // → shows the caret's line in the PDF.
  await clickAfter(page, '.editor .visual .ProseMirror', 'last paragraph');
  await arrows.getByRole('button', { name: 'Jump to PDF' }).click();
  await expect(build(page).locator('.pdf-said')).toHaveText('Shown on page 2 of the PDF.');
  await expect(mark).toHaveAttribute('data-page', '2');
  await expect(mark).toBeInViewport();

  // ← goes to the text of the middle of the pages shown: with the first page at the top, that is
  // in main.tex, which opens.
  await pages.evaluate((el) => el.scrollTo(0, 0));
  await expect.poll(() => pages.evaluate((el) => el.scrollTop)).toBe(0);
  await arrows.getByRole('button', { name: 'Jump to source' }).click();
  await expect(build(page).locator('.pdf-said')).toHaveText(/^That is line \d+ of main\.tex\./);
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  await showSource(page);
  await expect.poll(() => caretLine(page)).toBeGreaterThan(2);

  // The toolbar's Jump to source does the same, from the second page: back to second.tex.
  await pages.evaluate((el) => {
    const second = el.querySelector<HTMLElement>('[data-page="2"]')!;
    el.scrollTop = second.offsetTop + second.offsetHeight * 0.16 - el.clientHeight / 2;
  });
  await build(page).getByRole('button', { name: 'Jump to source' }).click();
  await expect(build(page).locator('.pdf-said')).toHaveText(/^That is line \d+ of second\.tex\./);
  await expect(page.getByRole('region', { name: 'Editor for second.tex' })).toBeVisible();
});
