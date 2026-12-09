// Pages: the caret has a place after every hand-off (G1-F17; the second G1 run's phd-student N1
// and N6, keyboard-sr re-check 3 and N8, overleaf-power N6 and B1, mathematician M4).
//
// Wherever the keyboard leaves the text and comes back, it comes back to the text, with the
// caret where the next keys belong, and those keys are saved there:
//
// - A display equation or a figure put in at a paragraph's end: the caret is in a new paragraph
//   after it, never in the heading after it (the words typed were saved in `\section{...}`).
// - Enter at the start of a heading opens a paragraph above it; Enter at the end of the last
//   paragraph opens one before `\bibliographystyle`, and a paste of two paragraphs goes in there.
// - In the reading layout (a 320 px window) the ends of the paper stop the caret, as G1-F12 made
//   them do in the page layout: the browser took the selection out of the text, into the page's
//   scripts or onto "Skip to the text", and what was typed went nowhere.
// - Closing the PDF overlay, every insert window (cancelled too), Find, and Escape in the
//   toolbar give the keyboard back to the text, at the caret. Opening a window never scrolls.
// - An inline formula edited and left by End then Right: the keys after it go just after it,
//   in the abstract as in the body.
// - "Skip to the text" lands in the text, at the caret.
//
// The bytes checked are the paper's own, as its export gives them once the editor says they are
// saved. Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import { expect, type Browser, type Page, test } from '@playwright/test';
import { readZip } from '../../packages/server/src/archive';
import { atRest, audit, PAGES_SAID, person, pointAfter, run } from './helpers';
import { signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');
test.use({ viewport: { width: 1280, height: 900 } });

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley.ProseMirror`;
const SAID = PAGES_SAID;

/** Prose that reads as prose, the same every run (as pages-keys.spec.ts makes it). */
function prose(seed: number, words: number) {
  const vocabulary = (
    'the a measured signal of each run improves when its window is held steady and every ' +
    'sample is weighed against the noise floor that the instrument reports so that a ' +
    'reader can follow how one change in the method moves the result through the table ' +
    'below while the second experiment repeats it with fresh data from another site'
  ).split(' ');
  let s = seed >>> 0;
  const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const out: string[] = [];
  for (let i = 0; i < words; i++) out.push(vocabulary[Math.floor(rnd() * vocabulary.length)]);
  out[0] = out[0][0].toUpperCase() + out[0].slice(1);
  return `${out.join(' ')}.`;
}

/** The abstract as the mathematician's paper had it: formulas in a sentence over two lines. */
const ABSTRACT =
  'We prove a bound on the error of the filter. The bound depends only\non $\\tr(Q)$ and the observability constant of the pair $(A,H)$.';
const BODY_MATH = 'The gain is $\\tr(K)$ at Heron.';
const MODEL = 'We fitted a logistic model:';
const KESTREL = 'The sites were sampled at Kestrel.';
const LAST = 'The list of sites ends at Bunting.';

const MAIN = [
  '\\documentclass[11pt]{article}',
  '\\usepackage{amsmath}',
  '\\DeclareMathOperator{\\tr}{tr}',
  '\\title{Stability of a Filter}',
  '\\author{A. Writer}',
  '\\date{}',
  '\\begin{document}',
  '\\maketitle',
  '',
  '\\begin{abstract}',
  ABSTRACT,
  '\\end{abstract}',
  '',
  '\\section{Method}',
  '',
  prose(1, 160),
  '',
  prose(3, 160),
  '',
  MODEL,
  '',
  '\\section{Results}',
  '',
  KESTREL,
  '',
  '\\section{Conclusion}',
  '',
  BODY_MATH,
  '',
  prose(2, 60),
  '',
  LAST,
  '',
  '\\bibliographystyle{plain}',
  '\\bibliography{refs}',
  '',
  '\\end{document}',
  '',
].join('\n');
const BIB =
  '@book{knuth1984,\n  author = {Donald Knuth},\n  title = {The TeXbook},\n  year = {1984}\n}\n';

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;

/** The saved text of main.tex, as the paper's export gives it. */
async function exported(page: Page): Promise<string> {
  const res = await page.request.get(`/projects/${projectOf(page)}/export`);
  expect(res.status()).toBe(200);
  const { entries } = await readZip(new Uint8Array(await res.body()));
  return Buffer.from(entries.find((e) => e.path === 'main.tex')!.bytes).toString();
}

/** The file is saved as `want`: the export gives it, and the editor says its edits are saved. */
async function savedAs(page: Page, want: string) {
  await expect.poll(() => exported(page), { timeout: 15_000 }).toBe(want);
  await expect(page.locator('.editor-bar > [role="status"][data-state]')).toHaveText(
    'All edits saved.',
    { timeout: 15_000 },
  );
}

/** Sign in, import the paper, and open it in Pages, drawn in its own look and at rest. */
async function open(browser: Browser, who: string) {
  const { page, email } = await person(browser, who);
  await signInWithPaper(page, email, `${who} ${run}`, [
    { path: 'main.tex', text: MAIN },
    { path: 'refs.bib', text: BIB },
  ]);
  await expect(page.locator(GALLEY)).toBeVisible();
  await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 180_000 });
  await atRest(page);
  expect(await exported(page)).toBe(MAIN);
  return page;
}

/** Where the keyboard is: in the text, the browser's selection with it, and what is before it. */
const where = (page: Page) =>
  page.evaluate((galley) => {
    const text = document.querySelector(galley);
    const sel = getSelection();
    const inside = (n: Node | null) => !!n && !!text?.contains(n);
    const el = (n: Node | null) => (n instanceof Element ? n : (n?.parentElement ?? null));
    const block = el(sel?.focusNode ?? null)?.closest('p, h2, h3, h4, li');
    let before = '';
    if (block && sel?.focusNode && inside(block)) {
      const range = document.createRange();
      range.setStart(block, 0);
      range.setEnd(sel.focusNode, sel.focusOffset);
      before = range.toString();
    }
    return {
      focused: document.activeElement === text,
      active: document.activeElement?.tagName.toLowerCase() ?? null,
      selectionInText: inside(sel?.anchorNode ?? null) && inside(sel?.focusNode ?? null),
      tag: block?.tagName.toLowerCase() ?? null,
      before,
      /** A box selected whole (the title, the bibliography). */
      atom: !!document.querySelector(`${galley} .ProseMirror-selectednode`),
    };
  }, GALLEY);

/** The keyboard is in the text, with a caret just after `words` (the end of what is before it). */
async function caretAfter(page: Page, words: string) {
  await expect
    .poll(
      async () => {
        const at = await where(page);
        return at.focused && at.selectionInText && at.before.endsWith(words);
      },
      { message: `the keyboard is in the text, just after "${words}"` },
    )
    .toBe(true);
}

/** A click just after `word`, and the caret there. */
async function clickAfterWord(page: Page, word: string) {
  const at = await pointAfter(page, GALLEY, word);
  await page.mouse.click(at.x, at.y);
  await caretAfter(page, word);
}

/** Silence the page's status, so that what it says next is what the next key made it say. */
const hush = (page: Page) => page.locator(SAID).evaluate((el) => void (el.textContent = ''));

/** Press a key and wait for the page to say `words` in answer. */
async function pressSays(page: Page, key: string, words: string) {
  await hush(page);
  await page.keyboard.press(key);
  await expect(page.locator(SAID), `${key} says "${words}"`).toHaveText(words);
}

/**
 * Press `key` (Up or Down) on past the end of the text: each press selects the next box whole
 * (the title, the bibliography), until one says `words`. The keyboard stays in the text
 * throughout, and the last box stays selected.
 */
async function pastTheEnd(page: Page, key: 'ArrowUp' | 'ArrowDown', words: string) {
  /** Which block of the text is selected whole, or -1. */
  const box = () =>
    page.locator(GALLEY).evaluate((text) => {
      const node = text.querySelector('.ProseMirror-selectednode');
      return node ? [...text.children].indexOf(node) : -1;
    });
  for (let presses = 1; ; presses++) {
    expect(presses, `${key} reaches "${words}"`).toBeLessThan(6);
    const was = await box();
    await hush(page);
    await page.keyboard.press(key);
    // Either another box is selected, or the end is said.
    await expect
      .poll(async () => (await page.locator(SAID).textContent()) === words || (await box()) !== was)
      .toBe(true);
    expect(await where(page), `after ${key} ${presses}`).toMatchObject({
      focused: true,
      selectionInText: true,
      atom: true,
    });
    if ((await page.locator(SAID).textContent()) === words) return;
  }
}

const toolbar = (page: Page) => page.getByRole('toolbar', { name: 'Editor tools' });
const tool = (page: Page, name: string) => toolbar(page).getByRole('button', { name, exact: true });

/** Where every box that scrolls stands: opening a window must leave them all where they are. */
const scrolls = (page: Page) =>
  page.evaluate(() => {
    const at: string[] = [`window ${scrollX},${scrollY}`];
    for (const el of document.querySelectorAll('*'))
      if (el.scrollTop || el.scrollLeft)
        at.push(`${el.tagName.toLowerCase()}.${el.className} ${el.scrollLeft},${el.scrollTop}`);
    return at;
  });

test('after a display equation or a figure put in at a paragraph’s end, the caret is in a new paragraph and the heading after it is as it was', async ({
  browser,
}) => {
  test.setTimeout(360_000);
  const page = await open(browser, 'pages-handoffs-blocks');
  let want = MAIN;

  // A numbered equation after "model:", which is followed by a heading.
  await clickAfterWord(page, 'model:');
  await tool(page, 'Equation').click();
  const eq = page.getByRole('dialog', { name: 'Insert an equation' });
  await eq.getByLabel('On a line of its own, numbered').check();
  await eq.getByLabel('LaTeX').fill('p = 1/(1+e^{-d})');
  await eq.getByRole('button', { name: 'Insert' }).click();
  await expect(eq).toBeHidden();
  await expect
    .poll(() => where(page))
    .toMatchObject({
      focused: true,
      selectionInText: true,
      tag: 'p',
      before: '',
    });
  await page.keyboard.type('where d is the distance.');
  // The equation goes in on lines of its own (the blank line after the paragraph stays after
  // it), and the new paragraph after it; the heading is as it was.
  want = want.replace(
    `${MODEL}\n`,
    `${MODEL}\n\\begin{equation}\n  p = 1/(1+e^{-d})\n\\end{equation}\n\nwhere d is the distance.\n\n`,
  );
  await savedAs(page, want);
  expect(want).toContain('distance.\n\n\n\\section{Results}\n');

  // A figure after "Kestrel.", which is followed by a heading too.
  await clickAfterWord(page, 'Kestrel.');
  await tool(page, 'Figure').click();
  const fig = page.getByRole('dialog', { name: 'Insert a figure' });
  await fig.getByLabel('Caption').fill('Sites');
  await fig.getByRole('button', { name: 'Insert' }).click();
  await expect(fig).toBeHidden();
  await expect
    .poll(() => where(page))
    .toMatchObject({
      focused: true,
      selectionInText: true,
      tag: 'p',
      before: '',
    });
  await page.keyboard.type('Next');
  want = want.replace(
    `${KESTREL}\n`,
    `${KESTREL}\n\n\\begin{figure}[t]\n  \\centering\n  \\caption{Sites}\n  \\label{fig:sites}\n\\end{figure}\n\nNext\n`,
  );
  await savedAs(page, want);
  expect(want).toContain('Next\n\n\\section{Conclusion}\n');
  await audit(page, 'pages after a block put in at a paragraph’s end');
});

test('Enter at the start of a heading opens a paragraph above it', async ({ browser }) => {
  test.setTimeout(360_000);
  const page = await open(browser, 'pages-handoffs-heading');
  await clickAfterWord(page, 'Conclusion');
  await page.keyboard.press('Home');
  // Nothing before the caret but the heading's number, which is drawn, not typed.
  await expect.poll(() => where(page)).toMatchObject({ tag: 'h2', before: '3' });
  await page.keyboard.press('Enter');
  await expect
    .poll(() => where(page))
    .toMatchObject({
      focused: true,
      tag: 'p',
      before: '',
    });
  await page.keyboard.type('Above it.');
  await savedAs(
    page,
    MAIN.replace('\n\\section{Conclusion}', '\nAbove it.\n\n\\section{Conclusion}'),
  );
});

test('Enter at the end of the last paragraph opens one before the bibliography style, and a paste of two paragraphs goes in there', async ({
  browser,
}) => {
  test.setTimeout(360_000);
  const page = await open(browser, 'pages-handoffs-end');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  let want = MAIN;
  await clickAfterWord(page, 'Bunting.');
  await page.keyboard.press('Enter');
  await expect.poll(() => where(page)).toMatchObject({ focused: true, tag: 'p', before: '' });
  await page.keyboard.type('Closing words.');
  want = want.replace(`${LAST}\n`, `${LAST}\n\nClosing words.\n`);
  await savedAs(page, want);

  // And a paste of two paragraphs there goes in as two paragraphs.
  await caretAfter(page, 'Closing words.');
  await page.evaluate(() => navigator.clipboard.writeText('First pasted.\n\nSecond pasted.'));
  await page.keyboard.press('ControlOrMeta+V');
  want = want.replace('Closing words.\n', 'Closing words.First pasted.\n\nSecond pasted.\n');
  await savedAs(page, want);
  await caretAfter(page, 'Second pasted.');

  // And in the middle of the paragraph before: its tail goes on after what was pasted.
  await clickAfterWord(page, 'sites ends');
  await page.evaluate(() => navigator.clipboard.writeText(' here.\n\nThe list'));
  await page.keyboard.press('ControlOrMeta+V');
  want = want.replace(LAST, 'The list of sites ends here.\n\nThe list at Bunting.');
  await savedAs(page, want);
  await caretAfter(page, 'The list');
  await audit(page, 'pages after the hand-offs of blocks');
});

test('the insert windows, the PDF overlay, Find and the toolbar give the keyboard back to the text at the caret; a window opens without scrolling', async ({
  browser,
}) => {
  test.setTimeout(360_000);
  const page = await open(browser, 'pages-handoffs-windows');
  let want = MAIN;
  await clickAfterWord(page, 'Kestrel');
  expect((await scrolls(page)).length, 'the page is scrolled to the caret').toBeGreaterThan(1);

  // Every insert window, opened by its shortcut and by its button, and cancelled by Escape and
  // by its Cancel button. The button is clicked where it is on the screen: the toolbar scrolls
  // away with the page, and is brought into view first, as a person scrolls up to it.
  for (const [name, keys, title] of [
    ['Equation', 'ControlOrMeta+Shift+E', 'Insert an equation'],
    ['Reference', 'ControlOrMeta+Alt+R', 'Insert a reference'],
    ['Citation', 'ControlOrMeta+Alt+K', 'Insert a citation'],
    ['Footnote', 'ControlOrMeta+Alt+F', 'Insert a footnote'],
    ['Figure', 'ControlOrMeta+Alt+G', 'Insert a figure'],
    ['Table', 'ControlOrMeta+Alt+T', 'Insert a table'],
    ['Heading', 'ControlOrMeta+Alt+1', 'Insert a heading'],
  ] as const) {
    for (const [way, how] of [
      ['shortcut', 'Escape'],
      ['button', 'Cancel'],
    ] as const) {
      const button = tool(page, name);
      if (way === 'button') await button.scrollIntoViewIfNeeded();
      const before = await scrolls(page);
      if (way === 'shortcut') await page.keyboard.press(keys);
      else {
        const at = (await button.boundingBox())!;
        await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
      }
      const box = page.getByRole('dialog', { name: title });
      await expect(box).toBeVisible();
      await expect(box.locator(':focus')).toHaveCount(1);
      expect(await scrolls(page), `opening "${title}" by its ${way} scrolls nothing`).toEqual(
        before,
      );
      if (how === 'Escape') await page.keyboard.press('Escape');
      else await box.getByRole('button', { name: 'Cancel' }).click();
      await expect(box).toBeHidden();
      await caretAfter(page, 'Kestrel');
    }
  }

  // The PDF overlay: Escape gives the keyboard back to the text, at the caret.
  await tool(page, 'PDF').click();
  const pdf = page.getByRole('dialog', { name: 'Compiled PDF' });
  await expect(pdf).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(pdf).toBeHidden();
  await caretAfter(page, 'Kestrel');

  // Find (G1-F12): Escape gives the keyboard back to the text.
  await page.keyboard.press('ControlOrMeta+F');
  const find = page.getByRole('search', { name: 'Find and replace in the text' });
  await expect(find.getByRole('searchbox', { name: 'Find' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(find).toBeHidden();
  await expect.poll(() => where(page)).toMatchObject({ focused: true, selectionInText: true });
  await clickAfterWord(page, 'Kestrel');

  // Escape in the toolbar.
  for (
    let presses = 0;
    !(await toolbar(page).evaluate((b) => b.contains(document.activeElement)));
    presses++
  ) {
    expect(presses, 'Shift+Tab reaches the toolbar from the text').toBeLessThan(8);
    await page.keyboard.press('Shift+Tab');
  }
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Escape');
  await caretAfter(page, 'Kestrel');

  // What is typed now goes in at the caret.
  await page.keyboard.type(' kept');
  want = want.replace('Kestrel.', 'Kestrel kept.');
  await savedAs(page, want);
});

test('an inline formula edited and left by End then Right keeps the keys after it, in the abstract and the body', async ({
  browser,
}) => {
  test.setTimeout(360_000);
  const page = await open(browser, 'pages-handoffs-formula');
  const end = process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End';
  let want = MAIN;
  for (const [formula, edited, then] of [
    ['\\tr(Q)', '\\tr(Q^{1/2})', ' only'],
    ['(A,H)', '(A,H^{1/2})', ' too'],
    ['\\tr(K)', '\\tr(K^{1/2})', ' also'],
  ] as const) {
    // The formula, by the letter it ends in (each is the only one with it).
    const math = page.locator(`${GALLEY} .pw-m-i`).filter({ hasText: formula.at(-2)! });
    await math.scrollIntoViewIfNeeded();
    await math.click();
    const field = page.getByRole('textbox', { name: 'LaTeX of formula' });
    await expect(field).toBeFocused();
    // (The field holds what is inside the dollars, G1-F19.)
    await expect(field).toHaveValue(formula);
    // Just before the closing `)`: End, then back over `)`.
    await page.keyboard.press(end);
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.type('^{1/2}');
    await page.keyboard.press(end);
    await page.keyboard.press('ArrowRight');
    await expect(field).toBeHidden();
    await expect.poll(() => where(page)).toMatchObject({ focused: true, selectionInText: true });
    await page.keyboard.type(then);
    want = want.replace(`$${formula}$`, `$${edited}$${then}`);
    await savedAs(page, want);
  }
});

test('"Skip to the text" lands in the text, at the caret', async ({ browser }) => {
  test.setTimeout(360_000);
  const page = await open(browser, 'pages-handoffs-skip');
  await clickAfterWord(page, 'Kestrel');
  // The link is the page's first stop for the keyboard (it shows once it has the focus).
  const skip = page.getByRole('link', { name: 'Skip to the text' });
  await skip.focus();
  await expect(skip).toBeFocused();
  await page.keyboard.press('Enter');
  await caretAfter(page, 'Kestrel');
  await page.keyboard.type(' skipped');
  await savedAs(page, MAIN.replace('Kestrel.', 'Kestrel skipped.'));
});

test.describe('in the reading layout, 320 px wide', () => {
  test.use({ viewport: { width: 320, height: 640 } });

  test('the ends of the paper stop the caret, and what is typed there is saved there', async ({
    browser,
  }) => {
    test.setTimeout(360_000);
    const page = await open(browser, 'pages-handoffs-reading');
    await expect(page.locator(`${VIEW} .pg-root`)).toHaveAttribute('data-reading', '');
    const text = page.locator(GALLEY);
    await text.focus();
    await page.keyboard.press('ControlOrMeta+End');
    await expect.poll(() => where(page)).toMatchObject({ focused: true, selectionInText: true });
    const kept = { focused: true, selectionInText: true };
    // Page Down three times: each is the end of the paper, and the caret stays in the text.
    for (const key of ['PageDown', 'PageDown', 'PageDown']) {
      await pressSays(page, key, 'End of paper');
      expect(await where(page), `after ${key} at the end`).toMatchObject(kept);
    }
    // Down selects the boxes after the text whole (the bibliography), past the style that
    // prints nothing, and then is the end; the last box stays selected.
    await pastTheEnd(page, 'ArrowDown', 'End of paper');
    // Mod+End: the last place of the text, where what is typed goes.
    await page.keyboard.press('ControlOrMeta+End');
    await expect.poll(() => where(page)).toMatchObject({ ...kept, atom: false, tag: 'p' });
    await page.keyboard.type(' QQ');
    let want = MAIN.replace(LAST, `${LAST} QQ`);
    await savedAs(page, want);

    // And the same at the start: Page Up, then Up over the title's boxes, then the start.
    await page.keyboard.press('ControlOrMeta+Home');
    await expect.poll(() => where(page)).toMatchObject({ ...kept, before: '' });
    await pressSays(page, 'PageUp', 'Start of paper');
    expect(await where(page), 'after PageUp at the start').toMatchObject(kept);
    await pastTheEnd(page, 'ArrowUp', 'Start of paper');
    await page.keyboard.press('ControlOrMeta+Home');
    await expect.poll(() => where(page)).toMatchObject({ ...kept, atom: false, before: '' });
    await page.keyboard.type('ZZ ');
    want = want.replace(ABSTRACT, `ZZ ${ABSTRACT}`);
    await savedAs(page, want);
    await audit(page, 'pages in the reading layout at its ends');
  });
});
