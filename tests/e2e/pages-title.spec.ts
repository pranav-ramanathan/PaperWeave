// Pages, the title block (P20; DESIGN 3.2, "Title block"). Where the build printed the title, the
// authors and the keywords on page 1 as their source has them, each is drawn as text over the
// lines the PDF printed it on, in its size, and typed in as words: every key is a splice of that
// field's bytes inside its braces and nothing else (the bridge's `titlePart`, typed in as a
// caption is). A title that gains a line makes the block that much taller, and what is below it,
// in the block and after it, moves down. An author in a class's own markup (IEEEtran's
// `\IEEEauthorblockN`) is not read as words: its part of the picture opens its LaTeX in place.
// A block whose title the PDF does not print as written stays the PDF's picture, and opens as the
// title's LaTeX.
//
// Runs on the class templates of the fixtures: article, amsart and IEEEtran. ICML's front matter
// is not here: no fixture holds one (P20a found none), and none is made for this.
//
// The bytes checked are the paper's own, as its export gives them once the editor says they are
// saved. Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { readZip } from '../../packages/server/src/archive';
import { GALLEY, settledOn, settledPaper, VIEW } from './pages-drawn';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const REPO = join(import.meta.dirname, '..', '..');
const BLOCK = `${GALLEY} > .pg-hard-wrap[data-crop="maketitle"]`;
const MINI = `${BLOCK} .pw-mini`;

/** Every file of a fixture folder. */
function fixture(name: string) {
  const dir = join(REPO, 'fixtures', name);
  const out: { path: string; text: string }[] = [];
  const walk = (at: string) => {
    for (const f of readdirSync(at)) {
      const p = join(at, f);
      if (statSync(p).isDirectory()) walk(p);
      else out.push({ path: relative(dir, p), text: readFileSync(p, 'utf8') });
    }
  };
  walk(dir);
  return out;
}

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;

/** The saved text of main.tex, as the paper's export gives it. */
async function exported(page: Page): Promise<string> {
  const res = await page.request.get(`/projects/${projectOf(page)}/export`);
  expect(res.status()).toBe(200);
  const { entries } = await readZip(new Uint8Array(await res.body()));
  return Buffer.from(entries.find((e) => e.path === 'main.tex')!.bytes).toString();
}

/** The file is saved as `want`: the paper's export gives it, and the editor says it is saved. */
async function savedAs(page: Page, want: string) {
  await expect.poll(() => exported(page), { timeout: 15_000 }).toBe(want);
  await expect(page.locator('.editor-bar > [role="status"][data-state]')).toHaveText(
    'All edits saved.',
    { timeout: 15_000 },
  );
}

/** What axe says about the page, as a list of what is wrong. */
async function wrong(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .include(VIEW)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join('; ')}`);
}

const box = async (l: Locator) => (await l.boundingBox())!;

/** The rows a field's words are drawn on: its height over its own line height. */
const rows = (l: Locator) =>
  l.evaluate((e) =>
    Math.round(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight)),
  );

/** Put the caret at the end of a field's words. */
async function toEnd(page: Page, field: Locator) {
  await field.click();
  await expect(field).toBeFocused();
  await page.keyboard.press('ControlOrMeta+End');
}

/**
 * A field is drawn in the block's room: its lines' middle in it, and its foot. (Its first line's
 * box may start a little above the picture: a line's box is taller than its ink.)
 */
async function drawnOver(block: Locator, field: Locator) {
  const [b, f] = [await box(block), await box(field)];
  expect(f.y + f.height / 2, 'the field is in the block').toBeGreaterThan(b.y);
  expect(f.y + f.height, 'the field is in the block').toBeLessThanOrEqual(b.y + b.height + 1);
}

/**
 * A word typed at the end of the abstract's first paragraph is saved as only those bytes: the
 * abstract is prose in Pages, as it was before P20.
 */
async function abstractIsProse(page: Page, before: string, first: string, word: string) {
  const para = page.locator(`${GALLEY} p.pg-abs`).filter({ hasText: first });
  await expect(para).toHaveCount(1);
  await para
    .locator('text=' + first)
    .first()
    .click();
  await page.keyboard.press('Home');
  await page.keyboard.type(word);
  const want = before.replace(first, `${word}${first}`);
  await savedAs(page, want);
  return want;
}

test('article: the title and the authors drawn as text, typed in, and the block reflows', async ({
  browser,
}) => {
  test.setTimeout(480_000);
  const files = fixture('article-basic');
  const MAIN = files.find((f) => f.path === 'main.tex')!.text;
  const built = await settledPaper(browser, { name: 'article', files }, 'pages-title-article');
  const { page } = built;
  const block = page.locator(BLOCK);
  await expect(block).toHaveCount(1);

  // ---- Drawn: the title is the page's heading, as text; the authors as their words.
  const title = block.getByRole('textbox', { name: 'Paper title' });
  await expect(title).toHaveText('A Small Study of Merge Latency');
  await expect(page.locator(VIEW).getByRole('heading', { level: 1 })).toHaveText(
    'A Small Study of Merge Latency',
  );
  const authors = block.getByRole('textbox', { name: 'Authors' });
  await expect(authors).toHaveText('A. Researcher B. Colleague');
  await drawnOver(block, title);
  await drawnOver(block, authors);
  // One line each, as the PDF printed them.
  expect(await rows(title)).toBe(1);
  expect(await rows(authors)).toBe(1);
  expect(await wrong(page)).toEqual([]);

  // ---- An author's word, typed in place: only its bytes are saved.
  await toEnd(page, authors);
  for (let i = 0; i < 'Colleague'.length; i++) await page.keyboard.press('Backspace');
  await page.keyboard.type('Coauthor');
  let want = MAIN.replace(
    '\\author{A. Researcher \\and B. Colleague}',
    '\\author{A. Researcher \\and B. Coauthor}',
  );
  await savedAs(page, want);
  await expect(authors).toHaveText('A. Researcher B. Coauthor');

  // ---- The title, typed in place: saved byte-exact, and the block reflows at once.
  const [blockWas, authorsWas, titleWas] = [await box(block), await box(authors), await box(title)];
  const abstract = page.locator(`${GALLEY} .pg-abs-title`);
  const abstractWas = await box(abstract);
  await toEnd(page, title);
  const MORE = ' under Three Concurrent Writers on a Slow Network';
  await page.keyboard.type(MORE);
  want = want.replace(
    '\\title{A Small Study of Merge Latency}',
    `\\title{A Small Study of Merge Latency${MORE}}`,
  );
  await savedAs(page, want);
  await expect(title).toHaveText(`A Small Study of Merge Latency${MORE}`);
  await expect.poll(() => rows(title), { message: 'the title takes two lines' }).toBe(2);
  const [blockNow, authorsNow, titleNow, abstractNow] = [
    await box(block),
    await box(authors),
    await box(title),
    await box(abstract),
  ];
  const line = titleWas.height;
  // One title line more: the block is that much taller, the authors and the abstract that much lower.
  expect(blockNow.height - blockWas.height).toBeCloseTo(line, 0);
  expect(authorsNow.y - authorsWas.y).toBeCloseTo(line, 0);
  expect(abstractNow.y - abstractWas.y).toBeCloseTo(line, 0);
  expect(authorsNow.y, 'the authors are below the title').toBeGreaterThanOrEqual(
    titleNow.y + titleNow.height - 1,
  );
  expect(await wrong(page)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(title).not.toBeFocused();

  // ---- The next build printed the new title: it is matched again, and drawn as text on two lines.
  await settledOn(page, built.build);
  await expect(title).toHaveText(`A Small Study of Merge Latency${MORE}`);
  expect(await rows(title)).toBe(2);
  await drawnOver(block, title);

  // ---- The abstract is prose, as before.
  await abstractIsProse(page, want, 'We measure how long', 'Here ');
});

test('article title history selects the printed title and Enter edits it again', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const files = fixture('article-basic');
  const original = files.find((f) => f.path === 'main.tex')!.text;
  const { page } = await settledPaper(browser, { name: 'article', files }, 'pages-title-history');
  const block = page.locator(BLOCK);
  const title = block.getByRole('textbox', { name: 'Paper title' });
  const printed = 'A Small Study of Merge Latency';
  const retitled = original.replace(`\\title{${printed}}`, `\\title{${printed}!}`);
  await expect(title).toHaveText(printed);
  await toEnd(page, title);
  await page.keyboard.type('!');
  await savedAs(page, retitled);
  await expect(title).toBeFocused();

  await page.keyboard.press('ControlOrMeta+z');
  await savedAs(page, original);
  await expect(page.locator(GALLEY)).toBeFocused();
  await expect(block, 'undo selects the printed title').toHaveClass(/ProseMirror-selectednode/);

  await page.keyboard.press('ControlOrMeta+Shift+z');
  await savedAs(page, retitled);
  await expect(page.locator(GALLEY)).toBeFocused();
  await expect(block, 'redo selects the printed title').toHaveClass(/ProseMirror-selectednode/);

  await page.keyboard.press('Enter');
  await expect(title).toBeFocused();
  await page.keyboard.type('?');
  await savedAs(page, original.replace(`\\title{${printed}}`, `\\title{${printed}!?}`));
});

test('article whose title the PDF does not print as written: the block is the picture, and opens as the title’s LaTeX', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const files = fixture('article-basic');
  const main = files.find((f) => f.path === 'main.tex')!;
  const TITLE = '\\title{A Small Study of \\method{} Latency}';
  main.text = main.text.replace('\\title{A Small Study of Merge Latency}', TITLE);
  const MAIN = main.text;
  const { page } = await settledPaper(browser, { name: 'unmatched', files }, 'pages-title-crop');
  const block = page.locator(BLOCK);
  await expect(block.locator('canvas.pg-hard-crop')).toBeVisible();
  await expect(block.getByRole('textbox')).toHaveCount(0);
  // Selected, Enter opens the title's LaTeX in place: `\title{…}` as written.
  await block.click();
  await expect(block).toHaveClass(/ProseMirror-selectednode/);
  await page.keyboard.press('Enter');
  const mini = page.locator(MINI);
  await expect(mini).toBeFocused();
  await expect(mini).toHaveValue(TITLE);
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.type(' Today');
  expect(await wrong(page)).toEqual([]);
  await page.keyboard.press('Escape');
  await savedAs(page, MAIN.replace(TITLE, '\\title{A Small Study of \\method{} Latency Today}'));
});

test('amsart: the title and author drawn as text in capitals, typed in, and the block reflows', async ({
  browser,
}) => {
  test.setTimeout(480_000);
  const files = fixture('ams-multifile');
  const MAIN = files.find((f) => f.path === 'main.tex')!.text;
  const { page } = await settledPaper(browser, { name: 'amsart', files }, 'pages-title-ams');
  const block = page.locator(BLOCK);
  await expect(block).toHaveCount(1);
  const title = block.getByRole('textbox', { name: 'Paper title' });
  await expect(title).toHaveText('Convergence of Splice Sequences');
  // Drawn as the class prints it: in capitals.
  await expect(title).toHaveCSS('text-transform', 'uppercase');
  await expect(page.locator(VIEW).getByRole('heading', { level: 1 })).toHaveText(
    'Convergence of Splice Sequences',
  );
  const authors = block.getByRole('textbox', { name: 'Authors' });
  await expect(authors).toHaveText('A. Mathematician');
  await drawnOver(block, title);
  await drawnOver(block, authors);
  expect(await wrong(page)).toEqual([]);

  // ---- The author's word.
  await toEnd(page, authors);
  await page.keyboard.type(' Jr.');
  let want = MAIN.replace('\\author{A. Mathematician}', '\\author{A. Mathematician Jr.}');
  await savedAs(page, want);

  // ---- The keywords, printed at the foot of page 1 after the class's label: drawn, typed in.
  const keywords = block.getByRole('textbox', { name: 'Keywords' });
  await expect(keywords).toHaveText('splices, convergence');
  await toEnd(page, keywords);
  await page.keyboard.type(', order');
  want = want.replace(
    '\\keywords{splices, convergence}',
    '\\keywords{splices, convergence, order}',
  );
  await savedAs(page, want);

  // ---- The title: saved byte-exact; a line more makes the block a line taller.
  const [blockWas, authorsWas, titleWas] = [await box(block), await box(authors), await box(title)];
  await toEnd(page, title);
  const MORE = ' under Every Order of Delivery';
  await page.keyboard.type(MORE);
  want = want.replace(
    '\\title{Convergence of Splice Sequences}',
    `\\title{Convergence of Splice Sequences${MORE}}`,
  );
  await savedAs(page, want);
  await expect.poll(() => rows(title), { message: 'the title takes two lines' }).toBe(2);
  const [blockNow, authorsNow] = [await box(block), await box(authors)];
  expect(blockNow.height - blockWas.height).toBeCloseTo(titleWas.height, 0);
  expect(authorsNow.y - authorsWas.y).toBeCloseTo(titleWas.height, 0);
  expect(await wrong(page)).toEqual([]);
  await page.keyboard.press('Escape');

  // ---- The abstract is prose, as before.
  await abstractIsProse(page, want, 'We prove that', 'Here ');
});

test('IEEEtran: the title drawn as text on its two lines, and the authors in the class’s markup open as their LaTeX in place', async ({
  browser,
}) => {
  test.setTimeout(480_000);
  const files = fixture('ieee-multifile');
  const MAIN = files.find((f) => f.path === 'main.tex')!.text;
  // Only the title block's picture is waited for: the class's IEEEkeywords environment is not
  // drawn in Pages yet (no rectangle of the build is its own), and is not what this is about.
  const { page } = await settledPaper(
    browser,
    { name: 'ieee', files },
    'pages-title-ieee',
    '[data-crop="maketitle"]',
  );
  const block = page.locator(BLOCK);
  await expect(block).toHaveCount(1);
  const title = block.getByRole('textbox', { name: 'Paper title' });
  await expect(title).toHaveText(/^Byte-Preserving Visual Editing\s*of Structured Source$/);
  expect(await rows(title)).toBe(2);
  await drawnOver(block, title);
  // The authors are not words the page can type in: no field, but their LaTeX, in place.
  await expect(block.getByRole('textbox', { name: 'Authors' })).toHaveCount(0);
  const authors = block.getByRole('button', { name: 'Authors: edit their LaTeX' });
  await expect(authors).toBeVisible();
  expect(await wrong(page)).toEqual([]);

  // ---- The title: a word at the end of its second line; a line more reflows the block.
  const [blockWas, authorsWas, titleWas] = [await box(block), await box(authors), await box(title)];
  await toEnd(page, title);
  const MORE = ' and of Every Picture Drawn from the PDF';
  await page.keyboard.type(MORE);
  let want = MAIN.replace(
    '\\title{Byte-Preserving Visual Editing\\\\of Structured Source}',
    `\\title{Byte-Preserving Visual Editing\\\\of Structured Source${MORE}}`,
  );
  await savedAs(page, want);
  await expect.poll(() => rows(title), { message: 'the title takes three lines' }).toBe(3);
  const [blockNow, authorsNow] = [await box(block), await box(authors)];
  const line = titleWas.height / 2;
  expect(blockNow.height - blockWas.height).toBeCloseTo(line, 0);
  expect(authorsNow.y - authorsWas.y, 'the authors’ picture moves down').toBeCloseTo(line, 0);
  await page.keyboard.press('Escape');

  // ---- The authors' LaTeX, opened in place over their picture, and saved byte-exact.
  await authors.click();
  const mini = page.locator(MINI);
  await expect(mini).toBeFocused();
  const AUTHOR = MAIN.slice(MAIN.indexOf('\\author{'), MAIN.indexOf('\n\n\\maketitle'));
  await expect(mini).toHaveValue(AUTHOR);
  const [m, a] = [await box(mini), await box(authors)];
  expect(Math.abs(m.y - a.y), 'opened where the authors are').toBeLessThan(2);
  await mini.evaluate((e: HTMLTextAreaElement) => {
    const at = e.value.indexOf('Example Labs') + 'Example Labs'.length;
    e.setSelectionRange(at, at);
  });
  await page.keyboard.type(' West');
  expect(await wrong(page)).toEqual([]);
  await page.keyboard.press('Escape');
  want = want.replace('Example Labs\\\\', 'Example Labs West\\\\');
  await savedAs(page, want);

  // ---- The abstract is prose, as before.
  await abstractIsProse(page, want, 'Visual editors for structured', 'Here ');
});
