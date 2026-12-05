// Pages with a co-author (G1-F9): what the page and the status line say is what the paper holds.
// A in Pages, B in Source, on the same paper.
//
// - An open formula follows B's change to it while A has not typed in it, and A's edit then goes
//   in over B's on purpose.
// - Once A has typed, B's change is a collision: A's edit is held, never "saved". The status line
//   says "1 edit not saved: conflict" and offers Use mine, Use theirs and Open in Source; each
//   leaves the paper and the status as it says. The note on the formula reads with its spaces and
//   stays inside the page's column.
// - A's undo of a sentence B edited inside takes the whole of what is left of it, never a piece
//   of a word ("tissue.threes"); redo brings it back.
// Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import { expect, type Page, test } from '@playwright/test';
import { clickAfter, person, run, showSource, typingSaved } from './helpers';
import { inviteAndJoin, signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley`;
const INLINE = `${GALLEY} .pw-m-i`;
const SOURCE = '.editor .source .cm-content';

const FORMULA = '$3 \\times 10^{-5}$';
// A long paragraph, so that the formula is on a justified line of it (one with a word spacing of
// its own) and near the right of the column.
const LONG =
  'We train every model in the comparison with the same settings throughout, with a learning rate of ' +
  FORMULA +
  ' for 40 epochs, a batch of sixty-four slides, and the usual schedule that halves the rate ' +
  'whenever the loss on the held-out slides stops falling for three epochs in a row.';
const MAIN = [
  '\\documentclass{article}',
  '\\begin{document}',
  '\\section{Method}',
  LONG,
  '',
  'Results hold in human tissue.',
  '',
  'Closing words stay put.',
  '\\end{document}',
  '',
].join('\n');

/** The whole text of the file open on a page, from the source editor bound to it. */
const fileText = (page: Page) =>
  page.locator(SOURCE).evaluate((content) => {
    type View = { state: { doc: { toString(): string } } };
    const view = (content as Element & { cmTile?: { root?: { view?: View } } }).cmTile?.root?.view;
    return view ? view.state.doc.toString() : null;
  });

/** What is selected in the source editor, as its text. */
const selected = (page: Page) =>
  page.locator(SOURCE).evaluate((content) => {
    type View = {
      state: {
        doc: { sliceString(a: number, b: number): string };
        selection: { main: { from: number; to: number } };
      };
    };
    const view = (content as Element & { cmTile?: { root?: { view?: View } } }).cmTile?.root?.view;
    const { from, to } = view!.state.selection.main;
    return view!.state.doc.sliceString(from, to);
  });

const status = (page: Page) =>
  page.getByRole('region', { name: /^Editor for/ }).locator('.editor-bar [role="status"]');
const field = (page: Page) => page.getByRole('textbox', { name: 'LaTeX of formula' });
const choices = (page: Page) => page.getByRole('group', { name: 'Your edit that is not saved' });

/** The file's text is in, the faces are loaded and no page is behind. */
async function settled(page: Page) {
  await expect(page.locator(GALLEY)).toContainText('Closing words', { timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready.then(() => null));
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
  await expect(page.locator(`${INLINE} .katex`)).toHaveCount(1);
}

/** A on Pages, B on Source, both editors of one paper. */
async function together(browser: Parameters<typeof person>[0], who: string) {
  const a = await person(browser, `${who}-a`);
  const b = await person(browser, `${who}-b`);
  for (const p of [a.page, b.page]) await p.setViewportSize({ width: 1440, height: 900 });
  await signInWithPaper(a.page, a.email, `Together ${run}`, [{ path: 'main.tex', text: MAIN }]);
  await settled(a.page);
  await inviteAndJoin(a.page, b.page, b.email, 'editor');
  await settled(a.page);
  await settled(b.page);
  await showSource(b.page);
  await expect(b.page.locator(SOURCE)).toContainText('epochs');
  return { a: a.page, b: b.page };
}

/** B's caret, in Source, just after the first `text` (put by the editor, then B types). */
const caretAfter = (b: Page, text: string) =>
  b.locator(SOURCE).evaluate((content, t) => {
    type View = {
      state: { doc: { toString(): string } };
      dispatch(tr: { selection: { anchor: number } }): void;
      focus(): void;
    };
    const view = (content as Element & { cmTile?: { root?: { view?: View } } }).cmTile!.root!.view!;
    const at = view.state.doc.toString().indexOf(t);
    if (at < 0) throw new Error(`${t} is not in the source`);
    view.focus();
    view.dispatch({ selection: { anchor: at + t.length } });
  }, text);

/** B, in Source, changes the formula's exponent from `from` to `digit`, by the keys. */
async function bChanges(b: Page, from: string, digit: string) {
  await caretAfter(b, `10^{-${from}`);
  await b.keyboard.press('Backspace');
  await b.keyboard.type(digit);
  await expect.poll(() => fileText(b)).toContain(`10^{-${digit}}`);
  expect(await fileText(b)).not.toContain(`10^{-${from}}`);
}

/** A opens the formula and changes its exponent to `digit`, in the field. */
async function aTypes(a: Page, digit: string) {
  await a.locator(INLINE).first().click();
  await expect(field(a)).toBeFocused();
  // (The field holds what is inside the dollars: End is after the closing brace.)
  await a.keyboard.press('End');
  await a.keyboard.press('ArrowLeft');
  await a.keyboard.press('Backspace');
  await a.keyboard.type(digit);
}

test('an open formula follows a co-author until typed in, and the edit made on it is saved', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { a, b } = await together(browser, 'pages-coedit');

  // 1. A opens the formula and has not typed: B's change shows in A's field as it arrives.
  await a.locator(INLINE).first().click();
  await expect(field(a)).toHaveValue('3 \\times 10^{-5}');
  await bChanges(b, '5', '6');
  await expect(field(a)).toHaveValue('3 \\times 10^{-6}');
  // A now writes over what A sees, B's version: that is A's edit, and it is saved.
  await field(a).focus();
  await a.keyboard.press('ControlOrMeta+a');
  await a.keyboard.type('2 \\times 10^{-4}');
  await a.keyboard.press('Escape');
  await expect(field(a)).toHaveCount(0);
  await expect.poll(() => fileText(b)).toContain('rate of $2 \\times 10^{-4}$ for 40');
  await typingSaved(b);
  await typingSaved(a);

  // Opened, closed and pressed again at once: the editor takes the second press for a double
  // click (the same place, within its time), and that opens the formula as a single press does.
  await a.locator(INLINE).first().click();
  await expect(field(a)).toBeFocused();
  await a.keyboard.press('Escape');
  await expect(field(a)).toHaveCount(0);
  await a.locator(INLINE).first().click();
  await expect(field(a)).toBeFocused();
  await a.keyboard.press('Escape');
  await expect(field(a)).toHaveCount(0);
});

test('a collision with a co-author is held, never saved: Use mine, Use theirs, Open in Source', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { a, b } = await together(browser, 'pages-collide');

  // 2. A types in the field; B then changes the same formula. A's field says it changed.
  await aTypes(a, '3');
  await expect(field(a)).toHaveValue('3 \\times 10^{-3}');
  await bChanges(b, '5', '7');
  await expect.poll(() => fileText(a)).toContain('10^{-7}');
  await expect(a.locator(`${INLINE} .pw-m-note`)).toContainText('changed by someone else');
  await expect(field(a)).toHaveValue('3 \\times 10^{-3}');

  // A clicks elsewhere on the page, moving on. The paper keeps B's version; A's is held: the
  // status line says so, and goes on saying so (never "All edits saved").
  await clickAfter(a, GALLEY, 'Closing words');
  await expect(status(a)).toContainText('1 edit not saved: conflict');
  await typingSaved(b);
  expect(await fileText(a)).toContain('rate of $3 \\times 10^{-7}$ for 40');
  expect(await fileText(a)).not.toContain('10^{-3}');
  await expect(status(a)).toContainText('1 edit not saved: conflict');
  await expect(status(a)).not.toContainText('saved.');
  // A's version is on the page only as a draft that says it is not saved.
  const note = a.locator(`${INLINE} .pw-m-note`);
  await expect(note).toContainText('Not saved');
  await expect(a.locator(`${INLINE}.pw-held`)).toBeVisible();

  // The note reads with its spaces (the line's own word spacing is not put on it) and wraps
  // inside the column.
  const look = await note.evaluate((el) => {
    const line = el.closest('.pg-l') as HTMLElement | null;
    const block = el.closest('.pg-b')!.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    return {
      line: line ? getComputedStyle(line).wordSpacing : null,
      note: getComputedStyle(el).wordSpacing,
      inside: box.left >= block.left - 1 && box.right <= block.right + 1,
    };
  });
  // The formula is on a justified line: the test is of a note under a word spacing of its own.
  expect(look.line).not.toBeNull();
  expect(look.line).not.toBe('0px');
  expect(look.note).toBe('0px');
  expect(look.inside).toBe(true);

  // 3. Use mine: A's version goes in over B's, and then it is saved.
  await choices(a).getByRole('button', { name: 'Use mine' }).click();
  await expect(field(a)).toHaveCount(0);
  await expect.poll(() => fileText(b)).toContain('rate of $3 \\times 10^{-3}$ for 40');
  await typingSaved(a);
  await typingSaved(b);

  // 4. Use theirs: the same collision, left with Escape; A's version is dropped.
  await aTypes(a, '1');
  await bChanges(b, '3', '8');
  await expect.poll(() => fileText(a)).toContain('10^{-8}');
  await expect(a.locator(`${INLINE} .pw-m-note`)).toContainText('changed by someone else');
  await a.keyboard.press('Escape');
  await expect(a.locator(`${INLINE} .pw-m-note`)).toContainText('changed before the edit arrived');
  await expect(status(a)).toContainText('1 edit not saved: conflict');
  await choices(a).getByRole('button', { name: 'Use theirs' }).click();
  await expect(field(a)).toHaveCount(0);
  await expect(a.locator(`${INLINE} .katex`)).toHaveCount(1);
  await typingSaved(a);
  expect(await fileText(a)).toContain('rate of $3 \\times 10^{-8}$ for 40');

  // 5. Open in Source: A sees the place in the source. The edit is still held (in memory, the
  // field is gone with the page), and Use mine still puts it in.
  await aTypes(a, '9');
  await bChanges(b, '8', '2');
  await expect.poll(() => fileText(a)).toContain('10^{-2}');
  await expect(a.locator(`${INLINE} .pw-m-note`)).toContainText('changed by someone else');
  await clickAfter(a, GALLEY, 'Closing words');
  await expect(status(a)).toContainText('1 edit not saved: conflict');
  await choices(a).getByRole('button', { name: 'Open in Source' }).click();
  await expect(a.locator(SOURCE)).toBeVisible();
  await expect.poll(() => selected(a)).toBe('$3 \\times 10^{-2}$');
  await expect(status(a)).toContainText('1 edit not saved: conflict');
  await choices(a).getByRole('button', { name: 'Use mine' }).click();
  await expect.poll(() => fileText(b)).toContain('rate of $3 \\times 10^{-9}$ for 40');
  await typingSaved(a);
  await typingSaved(b);

  // A reload of A's page finds what the paper holds.
  await a.reload();
  await expect(a.locator(SOURCE)).toContainText('epochs', { timeout: 30_000 });
  expect(await fileText(a)).toContain('rate of $3 \\times 10^{-9}$ for 40');
});

test('undo of a sentence a co-author edited inside leaves no piece of a word; redo brings it back', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const { a, b } = await together(browser, 'pages-coundo');
  const ORIGINAL = 'Results hold in human tissue.\n';

  await clickAfter(a, GALLEY, 'human tissue.');
  await a.keyboard.type(' These numbers come from one seed.');
  await expect
    .poll(() => fileText(b))
    .toContain('human tissue. These numbers come from one seed.\n');

  // B changes "one seed" to "three seeds", inside A's sentence. B's caret is put by the editor:
  // a press measured on the source's line lands elsewhere once the line wraps there (CI's
  // monospaced face wrapped "seed." to the next row, and the "s" went in after "three ").
  await caretAfter(b, 'come from one');
  for (let i = 0; i < 3; i++) await b.keyboard.press('Backspace');
  await b.keyboard.type('three');
  await caretAfter(b, 'three seed');
  await b.keyboard.type('s');
  await expect
    .poll(() => fileText(a))
    .toContain('human tissue. These numbers come from three seeds.\n');
  await typingSaved(b);

  // A takes the sentence back: all of it goes, B's words in it too.
  await clickAfter(a, GALLEY, 'come from three seeds.');
  await a.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => fileText(b)).toContain(ORIGINAL);
  for (const p of [a, b]) {
    const text = (await fileText(p))!;
    expect(text).not.toContain('threes');
    expect(text).not.toContain('seed');
  }
  await typingSaved(a);
  await typingSaved(b);

  // Redo brings back the sentence as it was before the undo.
  await a.keyboard.press('ControlOrMeta+Shift+z');
  await expect
    .poll(() => fileText(b))
    .toContain('human tissue. These numbers come from three seeds.\n');
  await typingSaved(a);
});
