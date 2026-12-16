// Pages, the page's furniture (G1-F15): what the G1 personas found round the text.
//
// - (a) Source's →/← SyncTeX arrows belong to Source's divider: in Pages they floated over the
//   paper, and "Jump to PDF" said "Shown on page 1" and showed nothing.
// - (b) The page number is drawn where the class prints it: at the foot, on every sheet, in the
//   text block's middle, and never beside a heading (it was at the top, beside "3 Results").
// - (c) A plain `article` is not "new to PaperWeave": the Blank Article, and a longer paper of
//   article-basic (whose look took a short last line that recurs for a column).
// - (d) TeX's ligatures, drawn and read as the PDF has them: `--`, `---`, ``` `` ```, `''`, `"`.
//   The source keeps what was typed; the caret goes over a ligature as one character.
// Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import { expect, type Page, test } from '@playwright/test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeZip } from '../../packages/server/src/archive';
import {
  atRest,
  audit,
  newPaper,
  PAGES_BAR,
  PAGES_STATUS,
  partsListed,
  person,
  run,
  showSource,
  signIn,
} from './helpers';
import { importZip } from './start';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;
const STATUS = PAGES_STATUS;
const FIXTURE = join(import.meta.dirname, '..', '..', 'fixtures', 'article-basic');
const PX = 96 / 72;

const WORDS =
  'the measured signal improves when the estimate of noise is robust and the proposed method ' +
  'holds for sparse networks in the general case where convergence remains linear and bounded';

/** article-basic, with paragraphs added to its Introduction until it is four pages long. */
const LONG = (() => {
  const more = Array.from(
    { length: 20 },
    // Each paragraph says its own number, so that no two are alike.
    (_, i) => `Paragraph number ${i + 1}: ${WORDS} ${WORDS}.`,
  );
  return readFileSync(join(FIXTURE, 'main.tex'), 'utf8').replace(
    'and describe it in Section~\\ref{sec:method}.\n',
    `and describe it in Section~\\ref{sec:method}.\n\n${more.join('\n\n')}\n`,
  );
})();
const BASIC = readFileSync(join(FIXTURE, 'main.tex'), 'utf8');
const REFS = readFileSync(join(FIXTURE, 'refs.bib'));

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;

/** A person, signed in, with a paper of these files imported and open in Pages. */
async function open(
  browser: Parameters<typeof person>[0],
  who: string,
  files: { path: string; text: string | Buffer }[],
) {
  const { page, email } = await person(browser, who);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/sign-in');
  await signIn(page, email);
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `${who} ${run}.zip`);
  writeFileSync(
    zip,
    await writeZip(files.map((f) => ({ path: f.path, bytes: Buffer.from(f.text) }))),
  );
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false', { timeout: 60_000 });
  return page;
}

/**
 * The paper has a PDF of the text as it is, and the page is settled on it, in the look it keeps
 * (`data-look="final"`), with nothing left to lay out (helpers.ts `atRest`). Returns the build.
 */
async function atRestHere(page: Page) {
  const view = page.locator(VIEW);
  await expect(page.locator(STATUS)).toHaveAttribute(
    'data-state',
    /^(matches|approximate|reading)$/,
    { timeout: 180_000 },
  );
  await expect(view).toHaveAttribute('data-look', 'final', { timeout: 120_000 });
  await atRest(page);
  const settled = await view.locator('.pg-root').getAttribute('data-settled');
  const { latest } = (await (
    await page.request.get(`/projects/${projectOf(page)}/builds`)
  ).json()) as {
    latest: { id: string; stale: boolean } | null;
  };
  expect(latest && !latest.stale ? latest.id : null).toBe(settled);
  await expect(view).toHaveAttribute('data-pending', 'false');
  return settled!;
}

/** The look of a build, as the server serves it to the page. */
const lookOf = async (page: Page, build: string) =>
  (await (await page.request.get(`/projects/${projectOf(page)}/builds/${build}/look`)).json()) as {
    confidence: 'high' | 'low';
    reasons: string[];
    columnChanges: number[];
    columns: { left: number; width: number }[];
    page: { width: number; height: number };
    folio: { x: number; y: number } | null;
  };

const toPages = (page: Page) =>
  page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Pages' }).click();

/** The whole text of the file, as the editor holds it (the source view stays under Pages). */
const sourceOf = (page: Page) =>
  page.locator('.editor .source .cm-content').evaluate((content) => {
    type View = { state: { doc: { toString(): string } } };
    const view = (content as Element & { cmTile?: { root?: { view?: View } } }).cmTile?.root?.view;
    return view ? view.state.doc.toString() : null;
  });

/** Put the caret just after `word` in the page's text, as a click at its end would. */
async function caretAfter(page: Page, word: string) {
  await page.evaluate(
    ({ galley, word }) => {
      const root = document.querySelector<HTMLElement>(galley)!;
      root.focus();
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const at = (n as Text).data.indexOf(word);
        if (at < 0) continue;
        const r = document.createRange();
        r.setStart(n, at + word.length);
        r.collapse(true);
        const sel = document.getSelection()!;
        sel.removeAllRanges();
        sel.addRange(r);
        return;
      }
      throw new Error(`"${word}" is not on the page`);
    },
    { galley: GALLEY, word },
  );
  // The editor has taken the selection: it is in the word's own text.
  await expect
    .poll(() =>
      page.evaluate(
        (w) => document.getSelection()!.anchorNode?.textContent?.includes(w) ?? false,
        word,
      ),
    )
    .toBe(true);
}

test('(a) Source’s →/← arrows are not drawn over the paper in Pages', async ({ browser }) => {
  test.setTimeout(360_000);
  const page = await open(browser, 'pages-furniture-sync', [
    { path: 'main.tex', text: BASIC },
    { path: 'refs.bib', text: REFS },
  ]);
  await atRestHere(page);
  const arrows = page.getByRole('group', { name: 'Source and PDF navigation' });
  // Nowhere in Pages: not drawn, so not over the paper, not in the tab order, not read out.
  await expect(arrows).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Jump to PDF' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Jump to source' })).toHaveCount(0);

  // They are Source's: on its divider, both of them, working.
  await showSource(page);
  await expect(arrows).toBeVisible();
  await expect(arrows.getByRole('button', { name: 'Jump to PDF' })).toBeVisible();
  await expect(arrows.getByRole('button', { name: 'Jump to source' })).toBeVisible();

  // And gone again where the page is.
  await toPages(page);
  await expect(page.locator(VIEW)).toBeVisible();
  await expect(arrows).toHaveCount(0);
});

test('(b) the folio is at the foot of every sheet, in the middle of the text, beside no line', async ({
  browser,
}) => {
  test.setTimeout(360_000);
  const page = await open(browser, 'pages-furniture-folio', [
    { path: 'main.tex', text: LONG },
    { path: 'refs.bib', text: REFS },
  ]);
  const build = await atRestHere(page);
  const look = await lookOf(page, build);
  // The class prints it centred at the foot: the PDF's own number, up from the page's foot.
  expect(look.folio).not.toBeNull();

  const sheets = page.locator(`${VIEW} .pg-sheet`);
  const n = await sheets.count();
  expect(n).toBeGreaterThanOrEqual(3);
  const found = await page.evaluate(
    ({ galley }) => {
      const sheets = [...document.querySelectorAll<HTMLElement>('.pg-sheet')];
      const text: DOMRect[] = [];
      const walk = document.createTreeWalker(
        document.querySelector(galley)!.closest('.pg-root')!,
        NodeFilter.SHOW_TEXT,
      );
      for (let t = walk.nextNode(); t; t = walk.nextNode()) {
        if ((t.parentElement as HTMLElement).closest('.pg-sheets')) continue;
        const r = document.createRange();
        r.selectNodeContents(t);
        for (const box of r.getClientRects()) if (box.width > 0) text.push(box);
      }
      return sheets.map((sheet) => {
        const s = sheet.getBoundingClientRect();
        const folios = [...sheet.querySelectorAll<HTMLElement>('.pg-folio')];
        const f = folios[0]?.getBoundingClientRect();
        return {
          page: sheet.dataset.page,
          n: folios.length,
          said: folios[0]?.textContent,
          // From the sheet's top and left, in CSS pixels, to the folio's middle and baseline-ish.
          x: f ? f.left + f.width / 2 - s.left : null,
          bottom: f ? f.bottom - s.top : null,
          height: s.height,
          // Text of the paper on this sheet that shares the folio's rows.
          beside: f
            ? text.filter(
                (b) =>
                  b.bottom > s.top &&
                  b.top < s.bottom &&
                  b.bottom > f.top &&
                  b.top < f.bottom &&
                  b.right > s.left &&
                  b.left < s.right,
              ).length
            : -1,
        };
      });
    },
    { galley: GALLEY },
  );
  expect(found).toHaveLength(n);
  for (const s of found) {
    expect(s.n, `sheet ${s.page} has one folio`).toBe(1);
    expect(s.said).toBe(s.page);
    // At the foot of the sheet: where the PDF has it (the look's y is up from the foot).
    expect(s.bottom!, `folio ${s.page} is at the foot`).toBeGreaterThan(0.83 * s.height);
    expect(s.bottom!).toBeLessThanOrEqual(s.height);
    expect(
      Math.abs(s.bottom! - (look.page.height - look.folio!.y) * PX),
      `folio ${s.page}`,
    ).toBeLessThan(5);
    // Centred on the text block, as the class does, not on the sheet.
    expect(
      Math.abs(s.x! - look.folio!.x * PX),
      `folio ${s.page} is centred on the text`,
    ).toBeLessThan(1.5);
    // And beside no line of text, a heading's least of all.
    expect(s.beside, `text beside the folio on sheet ${s.page}`).toBe(0);
  }
  await audit(page, 'Pages with the folio');
});

test('(c) a plain article is not "new to PaperWeave": the app’s Blank Article', async ({
  browser,
}) => {
  test.setTimeout(360_000);
  const { page, email } = await person(browser, 'pages-furniture-blank');
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/sign-in');
  await signIn(page, email);
  await newPaper(page, `Pages furniture blank ${run}`, 'article');
  await expect(page.locator(VIEW)).toBeVisible();
  await atRestHere(page);

  const view = page.locator(VIEW);
  await expect(view).not.toContainText('Approximate layout');
  await expect(view).not.toContainText('this class is new');
  await expect(page.locator(STATUS)).not.toContainText(/class is new|Approximate layout/);
  // Nor the indicator's details (where a poor look's note is said), nor their list.
  await expect(page.locator(PAGES_BAR)).not.toContainText(/class is new|Approximate layout/);
  expect((await partsListed(page)).join('\n')).not.toMatch(/class is new|the paper’s look/);
});

test('(c) a longer one-column article: its look is high, and the page does not say it is new', async ({
  browser,
}) => {
  test.setTimeout(360_000);
  const page = await open(browser, 'pages-furniture-long', [
    { path: 'main.tex', text: LONG },
    { path: 'refs.bib', text: REFS },
  ]);
  const build = await atRestHere(page);
  // The cause: the look took a short last line that falls in the same place on every page for a
  // column, found the real one overlapping it, and saw the columns change after page 1.
  const look = await lookOf(page, build);
  expect(look.columnChanges).toEqual([]);
  expect(look.reasons).toEqual([]);
  expect(look.confidence).toBe('high');
  expect(look.columns).toHaveLength(1);
  expect(look.columns[0].width).toBeGreaterThan(350);

  const view = page.locator(VIEW);
  await expect(view).not.toContainText('Approximate layout');
  await expect(view).not.toContainText('this class is new');
  await expect(page.locator(PAGES_BAR)).not.toContainText(/class is new|Approximate layout/);
});

test('(d) TeX’s ligatures are drawn and read as the PDF has them, and typed on as one character', async ({
  browser,
}) => {
  test.setTimeout(360_000);
  const SENTENCE = 'One machine -- no hops --- none. The ``slow path\'\' says "yes" to 3--4 runs.';
  const main = [
    '\\documentclass{article}',
    '\\begin{document}',
    '\\section{Dashes and quotes}',
    SENTENCE,
    '',
    'A well-known result stands, and a-b is no ligature.',
    '\\end{document}',
    '',
  ].join('\n');
  const page = await open(browser, 'pages-furniture-lig', [{ path: 'main.tex', text: main }]);
  await atRestHere(page);

  const para = page.locator(`${GALLEY} p`).filter({ hasText: 'One machine' });
  const SHOWN = 'One machine – no hops — none. The “slow path” says ”yes” to 3–4 runs.';
  // Drawn: the characters the PDF has.
  await expect(para).toHaveText(SHOWN);
  // Read: the accessible text is the same, so that a screen reader does not say "dash dash".
  const aria = await para.ariaSnapshot();
  expect(aria).toContain('One machine – no hops — none.');
  expect(aria).not.toContain('--');
  expect(aria).not.toContain("''");
  expect(aria).not.toContain('``');
  // A hyphen is a hyphen.
  await expect(page.locator(`${GALLEY} p`).filter({ hasText: 'well-known' })).toContainText(
    'A well-known result stands, and a-b is',
  );

  // Display only: the source holds what was typed.
  expect(await sourceOf(page)).toContain(SENTENCE);

  // The caret goes over a ligature as one character, and the splice is exact.
  await caretAfter(page, 'One machine ');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.type('X');
  await expect(para).toContainText('One machine –X no hops');
  await expect.poll(() => sourceOf(page)).toContain('One machine --X no hops');
  // Backspace takes X, then the whole en dash (both bytes), and nothing else.
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await expect(para).toContainText('One machine  no hops — none.');
  await expect.poll(() => sourceOf(page)).toContain('One machine  no hops --- none.');

  // Typed: two hyphens are an en dash at once, in the page and (as typed) in the source.
  await caretAfter(page, 'no hops');
  await page.keyboard.type('--');
  await expect(para).toContainText('no hops– — none.');
  await expect.poll(() => sourceOf(page)).toContain('no hops-- --- none.');

  await audit(page, 'Pages with ligatures');
});
