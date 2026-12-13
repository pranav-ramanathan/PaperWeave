// Pages: the caret stays in the text (G1-F12; the keyboard-sr report, findings 3, 9, 10 and 12).
//
// - Ends: Page Down, Down, Up and Page Up clamp at the last and first place of the text, and say
//   "End of paper" or "Start of paper" in the page's polite status. Before, the browser moved its
//   selection out of the text (into the page's own script elements) while the text kept the
//   focus, and what was typed went nowhere.
// - Find: Escape from the find bar gives the keyboard to the text, with the current match
//   selected. Before, the focus dropped to the page's body.
// - Down and Up pass over what prints nothing (the end of the abstract, a label under a
//   heading, the bibliography style), as the eye does.
// - Mod+Alt+Down and Up (Control+Alt on Linux) say "Page n of m", and leave the caret's line in
//   the upper third of the view.
//
// Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import { expect, type Page, test } from '@playwright/test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeZip } from '../../packages/server/src/archive';
import { atRest, PAGES_SAID, person, run, signIn } from './helpers';
import { importZip } from './start';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');
test.use({ viewport: { width: 1280, height: 720 } });

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley.ProseMirror`;
const SAID = PAGES_SAID;

/** Prose that reads as prose, the same every run. */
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

/**
 * A paper that has what prints nothing: the preamble, a label on its own line under a heading,
 * the end of the abstract, the bibliography style and the end of the document.
 */
function paper(sections: number, words = 90) {
  const parts = [
    '\\documentclass[11pt]{article}',
    '\\begin{document}',
    '\\begin{abstract}',
    'Zebra abstract text that is short.',
    '\\end{abstract}',
    '',
  ];
  for (let i = 0; i < sections; i++)
    parts.push(
      `\\section{Part ${i + 1}}`,
      `\\label{sec:part${i + 1}}`,
      '',
      prose(i + 1, words),
      '',
      prose(i + 101, words),
      '',
    );
  parts.push('\\bibliographystyle{plain}', '\\end{document}', '');
  return parts.join('\n');
}

/**
 * A paper with a printed box at either end of its text: `\maketitle` before the first line, and
 * a table after the last.
 */
function boxed() {
  return [
    '\\documentclass[11pt]{article}',
    '\\title{A Small Study}',
    '\\author{A. Writer}',
    '\\date{}',
    '\\begin{document}',
    '\\maketitle',
    '',
    prose(1, 40),
    '',
    prose(2, 40),
    '',
    '\\begin{table}[h]',
    '\\centering',
    '\\begin{tabular}{ll}',
    'a & b \\\\',
    '\\end{tabular}',
    '\\caption{A table.}',
    '\\end{table}',
    '\\end{document}',
    '',
  ].join('\n');
}

/** Sign in, import a one-file paper, open its main.tex in Pages and wait until it is at rest. */
async function openPages(browser: Parameters<typeof person>[0], who: string, main: string) {
  const { page, email } = await person(browser, who);
  await page.goto('/sign-in');
  await signIn(page, email);
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `${who} ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.locator(`${VIEW} .pg-sheet`).first()).toBeVisible();
  await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 120_000 });
  await atRest(page);
  return page;
}

/** Where the keyboard is: in the text, and the browser's selection with it. */
const where = (page: Page) =>
  page.evaluate((galley) => {
    const text = document.querySelector(galley);
    const sel = getSelection();
    const inside = (n: Node | null) => !!n && !!text?.contains(n);
    const block = (n: Node | null) =>
      (n instanceof Element ? n : n?.parentElement)?.closest(`${galley} > *`);
    const head = block(sel?.focusNode ?? null);
    return {
      focused: document.activeElement === text,
      selectionInText: inside(sel?.anchorNode ?? null) && inside(sel?.focusNode ?? null),
      /** The block the caret is in: its tag and its start. */
      tag: head?.tagName.toLowerCase() ?? null,
      words: (head?.textContent ?? '').slice(0, 40),
      collapsed: !!sel?.isCollapsed,
      selected: sel?.toString() ?? '',
      /** A node selected in the editor: an atom (what prints nothing, or a box). */
      atom: !!document.querySelector(`${galley} .ProseMirror-selectednode`),
    };
  }, GALLEY);

/** Silence the status, so that what it says next is what the next key made it say. */
const hush = (page: Page) => page.locator(SAID).evaluate((el) => void (el.textContent = ''));

/** Press a key and wait for the page to say `words` in answer. */
async function pressSays(page: Page, key: string, words: string) {
  await hush(page);
  await page.keyboard.press(key);
  await expect(page.locator(SAID), `${key} says "${words}"`).toHaveText(words);
}

/**
 * Where the caret is drawn, in the window (the middle of its line). A collapsed range in an
 * element, not in text, has no box: the letter after it has, or else the one before.
 */
const caretY = (page: Page) =>
  page.evaluate(() => {
    const sel = getSelection()!;
    const node = sel.focusNode!;
    const range = document.createRange();
    range.setStart(node, sel.focusOffset);
    range.collapse(true);
    let r = range.getBoundingClientRect();
    if (!r.height) {
      let t: Text | null = node.nodeType === 3 ? (node as Text) : null;
      let o = sel.focusOffset;
      if (!t) {
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        const after = node.childNodes[o];
        walker.currentNode = after ?? node;
        t = (after?.nodeType === 3 ? after : walker.nextNode()) as Text | null;
        o = 0;
      }
      if (t && o < t.length) {
        range.setStart(t, o);
        range.setEnd(t, o + 1);
        r = range.getClientRects()[0];
      } else if (t && o > 0) {
        range.setStart(t, o - 1);
        range.setEnd(t, o);
        const rects = range.getClientRects();
        r = rects[rects.length - 1];
      }
    }
    return r.top + r.height / 2;
  });

test('the caret stays in the text at either end, and the page says so', async ({ browser }) => {
  test.setTimeout(240_000);
  const page = await openPages(browser, 'pages-caret-ends', paper(3));
  const text = page.locator(`${GALLEY}`);
  // Into the text, at its end.
  await text.focus();
  await page.keyboard.press('ControlOrMeta+End');
  await expect.poll(() => where(page)).toMatchObject({ focused: true, selectionInText: true });

  // Page Down three times, and Down: each is the end of the paper, and the caret has not left.
  for (const key of ['PageDown', 'PageDown', 'PageDown', 'ArrowDown']) {
    await pressSays(page, key, 'End of paper');
    expect(await where(page), `after ${key} at the end`).toMatchObject({
      focused: true,
      selectionInText: true,
      atom: false,
    });
  }
  // What is typed goes in at the end, where the caret is.
  await page.keyboard.type('QQ');
  await expect(page.locator(`${GALLEY} p`).last()).toContainText(/QQ\s*$/);

  // And the same at the start.
  await page.keyboard.press('ControlOrMeta+Home');
  await expect.poll(() => where(page)).toMatchObject({ focused: true, selectionInText: true });
  for (const key of ['PageUp', 'PageUp', 'PageUp']) {
    await pressSays(page, key, 'Start of paper');
    expect(await where(page), `after ${key} at the start`).toMatchObject({
      focused: true,
      selectionInText: true,
      atom: false,
    });
  }
  await page.keyboard.type('ZZ');
  await expect(page.locator(`${GALLEY}`)).toContainText(/ZZ/);
});

test('Escape from Find gives the keyboard to the text, with the current match selected', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const page = await openPages(browser, 'pages-caret-find', paper(2));
  const find = page.getByRole('search', { name: 'Find and replace in the text' });
  await page.locator(`${GALLEY}`).focus();
  await page.keyboard.press('ControlOrMeta+Home');
  await expect.poll(() => where(page)).toMatchObject({ focused: true, selectionInText: true });
  await page.keyboard.press('ControlOrMeta+F');
  const box = find.getByRole('searchbox', { name: 'Find' });
  await expect(box).toBeFocused();
  // "Zebra" is in the abstract only; "Part" is the title of every section. Go to the second.
  await box.fill('part');
  await expect(find).toContainText('1 of');
  await page.keyboard.press('Enter');
  await expect(find).toContainText('2 of');
  await page.keyboard.press('Escape');
  await expect(find).toBeHidden();
  await expect
    .poll(() => where(page), { message: 'the keyboard is in the text, on the second match' })
    .toMatchObject({
      focused: true,
      selectionInText: true,
      collapsed: false,
      selected: 'Part',
      tag: 'h2',
      words: expect.stringContaining('2'),
    });
  // Typing replaces the match: it is where the keyboard is.
  await page.keyboard.type('Piece');
  await expect(page.locator(`${GALLEY} h2`).nth(1)).toContainText('Piece 2');
});

test('Down and Up pass over what prints nothing', async ({ browser }) => {
  test.setTimeout(240_000);
  const page = await openPages(browser, 'pages-caret-unprinted', paper(2, 30));
  const text = page.locator(`${GALLEY}`);
  // What prints nothing is there, as blocks of the text.
  await expect(text.locator('.pg-nil')).not.toHaveCount(0);

  // The abstract's last line: Down goes past the end of the abstract to the heading.
  const abstract = text.locator('p', { hasText: 'Zebra abstract text' });
  await abstract.click();
  await page.keyboard.press('End');
  await expect.poll(() => where(page)).toMatchObject({ tag: 'p', atom: false });
  await page.keyboard.press('ArrowDown');
  await expect
    .poll(() => where(page), { message: 'Down from the abstract is in the first heading' })
    .toMatchObject({ tag: 'h2', words: expect.stringContaining('Part 1'), atom: false });
  // The heading's label is not stopped on: Down is in the paragraph under it.
  await page.keyboard.press('ArrowDown');
  await expect
    .poll(() => where(page), { message: 'Down from the heading is in its first paragraph' })
    .toMatchObject({ tag: 'p', atom: false, collapsed: true });
  const first = (await where(page)).words;
  expect(first).not.toContain('Zebra');
  // And Up comes back over it, into the heading.
  await page.keyboard.press('ArrowUp');
  await expect
    .poll(() => where(page), { message: 'Up from the paragraph is in the heading' })
    .toMatchObject({ tag: 'h2', words: expect.stringContaining('Part 1'), atom: false });
  // The abstract again, over the end of it.
  await page.keyboard.press('ArrowUp');
  await expect
    .poll(() => where(page), { message: 'Up from the heading is in the abstract' })
    .toMatchObject({ tag: 'p', words: expect.stringContaining('Zebra'), atom: false });

  // The last paragraph, then Down: past the bibliography style and the end of the document
  // there is no more text, and the caret stays in the paragraph.
  await text.locator('p').last().click();
  await page.keyboard.press('ControlOrMeta+End');
  await pressSays(page, 'ArrowDown', 'End of paper');
  expect(await where(page)).toMatchObject({ focused: true, selectionInText: true, atom: false });
});

test('Mod+Alt+Down and Up say the page, and leave the caret in the upper third', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const page = await openPages(browser, 'pages-caret-pages', paper(6));
  const pages = await page.locator(`${VIEW} .pg-sheet`).count();
  expect(pages, 'a paper of several pages').toBeGreaterThanOrEqual(3);
  const text = page.locator(`${GALLEY}`);
  await text.focus();
  await page.keyboard.press('ControlOrMeta+Home');
  await expect.poll(() => where(page)).toMatchObject({ focused: true, selectionInText: true });

  const height = page.viewportSize()!.height;
  const inUpperThird = (y: number) => y > 0 && y < height / 3;
  for (const n of [2, 3]) {
    await pressSays(page, 'ControlOrMeta+Alt+ArrowDown', `Page ${n} of ${pages}`);
    // The line is in the upper third of the window (the bar and the toolbar are above it).
    await expect
      .poll(async () => inUpperThird(await caretY(page)), {
        message: `page ${n} starts in the upper third of the view`,
      })
      .toBe(true);
  }
  // Up goes to the head of this page first, if the caret is not there yet, and then to the one before.
  await page.keyboard.press('ArrowDown');
  await pressSays(page, 'ControlOrMeta+Alt+ArrowUp', `Page 3 of ${pages}`);
  await pressSays(page, 'ControlOrMeta+Alt+ArrowUp', `Page 2 of ${pages}`);
  await expect
    .poll(async () => inUpperThird(await caretY(page)), {
      message: 'page 2 starts in the upper third of the view',
    })
    .toBe(true);
});

/** Nothing said, or the picture a key arrived on (G1-F16): never the paper's end. */
const ARRIVED_ONLY = /^(|.+, picture from the PDF\. Enter to edit its LaTeX\.)$/;
/** The same for a standard title, which is edited as text in place: nothing, or exactly that. */
const TITLE_ARRIVED_ONLY = /^(|Paper title\. Enter to edit it\.)$/;

test('a box at either end of the text is reached by Up and Down, and stays selected at the end', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const page = await openPages(browser, 'pages-caret-boxes', boxed());
  const text = page.locator(GALLEY);
  await text.focus();
  await page.keyboard.press('ControlOrMeta+Home');
  await expect.poll(() => where(page)).toMatchObject({ focused: true, selectionInText: true });

  // Up from the first line selects the title box (an atom), as it always did.
  await hush(page);
  await page.keyboard.press('ArrowUp');
  await expect
    .poll(() => where(page), { message: 'Up from the first line selects the title box' })
    .toMatchObject({ atom: true });
  // Not the start of the paper yet. The title box is a standard title, edited as text in place:
  // what is said is nothing, or that, exactly as pages-pictures pins it (never the paper's start).
  await expect(page.locator(SAID)).toHaveText(TITLE_ARRIVED_ONLY);
  // On again from the box: the start of the paper, and the box stays selected.
  await pressSays(page, 'ArrowUp', 'Start of paper');
  expect(await where(page)).toMatchObject({ focused: true, atom: true });

  // The same at the end: Down from the last line selects the table, then says so.
  await page.keyboard.press('ControlOrMeta+End');
  await expect.poll(() => where(page)).toMatchObject({ selectionInText: true, atom: false });
  await hush(page);
  await page.keyboard.press('ArrowDown');
  await expect
    .poll(() => where(page), { message: 'Down from the last line selects the table' })
    .toMatchObject({ atom: true });
  await expect(page.locator(SAID)).toHaveText(ARRIVED_ONLY);
  await pressSays(page, 'ArrowDown', 'End of paper');
  expect(await where(page)).toMatchObject({ focused: true, atom: true });
});
