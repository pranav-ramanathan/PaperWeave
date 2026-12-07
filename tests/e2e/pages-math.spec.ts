// Pages, maths in place (P25; DESIGN 2.3, 3.2). A formula is drawn by KaTeX; an arrow into it, a
// click or Enter opens it into its LaTeX where it sits, and leaving draws it again.
//
// - Arrow into an inline formula: it opens with a rendering above it; typing changes nothing in the
//   file while it is open; Escape puts the new LaTeX in place of the old and nothing else changes.
// - A display formula opens on a click, keeps its rendering under it, and is committed when left.
// - A co-author's concurrent edit of the same formula is not overwritten (two people); what the
//   first person typed stays in their field, and a second Escape drops it.
// - axe finds nothing wrong with the page open or closed.
// Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { clickAfter, person, run } from './helpers';
import { inviteAndJoin, signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley`;
const INLINE = `${GALLEY} .pw-m-i`;
const DISPLAY = `${GALLEY} .pw-m-d`;

// On macOS, End scrolls. Command+Right moves the insertion point to the end of a line.
const LINE_END = process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End';

const BEFORE = 'The energy $E=mc^2$ is famous, and so is $a+b$ here.';
const EQUATION = '\\begin{equation}\n  x^2 + y^2 = z^2\n\\end{equation}';
const MAIN = [
  '\\documentclass{article}',
  '\\begin{document}',
  '\\section{Intro}',
  BEFORE,
  '',
  EQUATION,
  '',
  'Closing words stay put.',
  '\\end{document}',
  '',
].join('\n');

/** The whole text of the file open on a page, from the source editor bound to it (under Pages too). */
const fileText = (page: Page) =>
  page.locator('.editor .source .cm-content').evaluate((content) => {
    type View = { state: { doc: { toString(): string } } };
    const view = (content as Element & { cmTile?: { root?: { view?: View } } }).cmTile?.root?.view;
    return view ? view.state.doc.toString() : null;
  });

async function open(page: Page, email: string, who: string) {
  await signInWithPaper(page, email, `${who} ${run}`, [{ path: 'main.tex', text: MAIN }]);
  await settled(page);
}

/** The file's text is in, the faces are loaded and no page is behind. */
async function settled(page: Page) {
  await expect(page.locator(GALLEY)).toContainText('Closing words', { timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready.then(() => null));
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
  await expect(page.locator(`${INLINE} .katex`)).toHaveCount(2);
}

const field = (page: Page) => page.getByRole('textbox', { name: 'LaTeX of formula' });

/** What axe says about the pages, as a list of what is wrong. */
async function wrong(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .include(VIEW)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join('; ')}`);
}

test('arrow into a formula opens it, typing changes only its bytes, Escape renders', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const { page, email } = await person(browser, 'pages-math');
  await open(page, email, 'Maths in place');

  // Drawn: KaTeX, read through its MathML, the display numbered, and no LaTeX on the page.
  await expect(page.locator(`${DISPLAY} .katex`)).toHaveCount(1);
  await expect(page.locator(`${DISPLAY} .katex .katex-tag`)).toContainText('1');
  await expect(page.locator(GALLEY)).not.toContainText('\\begin{equation}');
  await expect(page.locator(`${INLINE} .katex-mathml`).first()).toBeAttached();
  await expect(field(page)).toHaveCount(0);
  expect(await wrong(page)).toEqual([]);

  // From the keyboard: the caret after "energy", over the space, and into the formula.
  await clickAfter(page, GALLEY, 'energy');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue('E=mc^2');
  await expect(page.locator(`${INLINE} .pw-m-pre .katex`)).toBeVisible();
  // Open: the paragraph's other words are where they were, and the page still has no stray LaTeX.
  await expect(page.locator(GALLEY)).toContainText('is famous');
  expect(await wrong(page)).toEqual([]);

  // Typed into: the file has not changed, and the field grows with the text (the paragraph
  // reflows around it).
  const was = (await fileText(page))!;
  expect(was).toContain(BEFORE);
  const narrow = (await field(page).boundingBox())!.width;
  // (The field holds what is inside the dollars. Go to the end of the line, after the "2".)
  await page.keyboard.press(LINE_END);
  await page.keyboard.type('+1234');
  expect((await field(page).boundingBox())!.width).toBeGreaterThan(narrow);
  expect(await fileText(page)).toBe(was);

  // Escape: it is drawn again, the file holds the new LaTeX in that place and nowhere else.
  await page.keyboard.press('Escape');
  await expect(field(page)).toHaveCount(0);
  await expect(page.locator(`${INLINE} .katex`)).toHaveCount(2);
  await expect.poll(() => fileText(page)).toBe(was.replace('$E=mc^2$', '$E=mc^2+1234$'));
  await expect(page.locator(GALLEY)).toBeFocused();

  // A display formula opens on a click and keeps its rendering under its source.
  await page.locator(`${DISPLAY} .katex`).click();
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue(EQUATION);
  await expect(page.locator(`${DISPLAY} .pw-m-pre .katex`)).toBeVisible();
  expect(await wrong(page)).toEqual([]);
  const now = (await fileText(page))!;
  await field(page).fill('\\begin{equation}\n  x^2 + y^2 = z^2 + w\n\\end{equation}');
  await expect(page.locator(`${DISPLAY} .pw-m-pre .katex`)).toBeVisible();
  expect(await fileText(page)).toBe(now);
  // Left by an arrow past its last line.
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.press('ArrowDown');
  await expect(field(page)).toHaveCount(0);
  await expect.poll(() => fileText(page)).toBe(now.replace('z^2\n', 'z^2 + w\n'));
  await expect(page.locator(`${DISPLAY} .katex .katex-tag`)).toContainText('1');
  expect(await wrong(page)).toEqual([]);
});

test("a co-author's concurrent edit to the same formula is not overwritten", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const a = await person(browser, 'pages-math-a');
  const b = await person(browser, 'pages-math-b');
  await open(a.page, a.email, 'Maths together');
  await inviteAndJoin(a.page, b.page, b.email, 'editor');
  await settled(b.page);
  await settled(a.page);

  // Both open the second formula. A types first but leaves second.
  await a.page.locator(INLINE).nth(1).click();
  await expect(field(a.page)).toHaveValue('a+b');
  await b.page.locator(INLINE).nth(1).click();
  await expect(field(b.page)).toHaveValue('a+b');
  await a.page.keyboard.press(LINE_END);
  await a.page.keyboard.type('+c');
  await b.page.keyboard.press(LINE_END);
  await b.page.keyboard.type('-d');

  // B leaves first: its change is in the paper, and A's open field is told that it changed.
  await b.page.keyboard.press('Escape');
  await expect(field(b.page)).toHaveCount(0);
  await expect.poll(() => fileText(a.page)).toContain('$a+b-d$');
  await expect(a.page.locator(`${INLINE} .pw-m-note`)).toContainText('changed by someone else');

  // A leaves: refused. B's formula stays, what A typed stays in A's field, with the problem named.
  await a.page.keyboard.press('Escape');
  await expect(a.page.locator(`${INLINE} .pw-m-note`)).toContainText(
    'changed before the edit arrived',
  );
  await expect(field(a.page)).toHaveValue('a+b+c');
  await expect(field(a.page)).toBeVisible();
  const text = (await fileText(a.page))!;
  expect(text).toContain('$a+b-d$');
  expect(text).not.toContain('+c');
  expect(await wrong(a.page)).toEqual([]);

  // A second Escape drops A's version; the formula is B's, drawn, and the file is as B left it.
  await a.page.keyboard.press('Escape');
  await expect(field(a.page)).toHaveCount(0);
  await expect(a.page.locator(`${INLINE} .katex`)).toHaveCount(2);
  expect(await fileText(a.page)).toBe(text);
  await expect.poll(() => fileText(b.page)).toBe(text);
});
