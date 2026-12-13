// Pages, a conflict on a formula (G1-F19): the choice shows both sides.
// A in Pages, B in Source, on the same paper.
//
// - A's open formula is changed by B. The callout under it draws A's version and B's side by side,
//   with Use mine / Use theirs / Open in Source in it. The status line keeps its words, its dot
//   turns amber, and a chip on the page repeats "1 edit not saved: conflict".
// - Use mine and Use theirs leave exactly the bytes they say. Use mine tells B, once, that A
//   replaced their change.
// - A draft the box marks invalid is never written: Use mine is disabled, with the reason; Fix
//   it here goes back to the box.
// - An edit that is saved is never said to be "not saved"; a draft held (not saved) survives a
//   trip to Source and back and a reload, and the chip reopens it.
// - The box holds what is inside the $ delimiters; they cannot be deleted.
// Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { clickAfter, PAGES_BAR, person, run, showSource, typingSaved } from './helpers';
import { inviteAndJoin, signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley`;
const INLINE = `${GALLEY} .pw-m-i`;
const SOURCE = '.editor .source .cm-content';

const FORMULA = '$2 \\times 10^{-3}$';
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

const fileText = (page: Page) =>
  page.locator(SOURCE).evaluate((content) => {
    type View = { state: { doc: { toString(): string } } };
    const view = (content as Element & { cmTile?: { root?: { view?: View } } }).cmTile?.root?.view;
    return view ? view.state.doc.toString() : null;
  });

const editor = (page: Page) => page.getByRole('region', { name: /^Editor for/ });
const status = (page: Page) => editor(page).locator('.editor-bar [role="status"]');
const field = (page: Page) => page.getByRole('textbox', { name: 'LaTeX of formula' });
const barChoices = (page: Page) => page.getByRole('group', { name: 'Your edit that is not saved' });
const callout = (page: Page) =>
  page.getByRole('group', { name: 'Your edit is not saved', exact: true });
const chip = (page: Page) =>
  page.locator(PAGES_BAR).getByRole('button', { name: /edit not saved/ });
const toast = (page: Page) => editor(page).locator('span.note');
const showPages = (page: Page) =>
  page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Pages' }).click();

async function settled(page: Page) {
  await expect(page.locator(GALLEY)).toContainText('Closing words', { timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready.then(() => null));
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
  await expect(page.locator(`${INLINE} .katex`)).toHaveCount(1);
}

/** Pages is drawn again (a formula open in it has its renderings, so they are not counted). */
async function drawn(page: Page) {
  await expect(page.locator(GALLEY)).toContainText('Closing words', { timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready.then(() => null));
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
}

/** A on Pages, B on Source, both editors of one paper. */
async function together(browser: Parameters<typeof person>[0], who: string) {
  const a = await person(browser, `${who}-a`);
  const b = await person(browser, `${who}-b`);
  for (const p of [a.page, b.page]) await p.setViewportSize({ width: 1440, height: 900 });
  await signInWithPaper(a.page, a.email, `Conflict ${run}`, [{ path: 'main.tex', text: MAIN }]);
  await settled(a.page);
  await inviteAndJoin(a.page, b.page, b.email, 'editor');
  await settled(a.page);
  await settled(b.page);
  await showSource(b.page);
  await expect(b.page.locator(SOURCE)).toContainText('epochs');
  return { a: a.page, b: b.page };
}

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

/** B, in Source, changes the formula's exponent from `from` to `digit`. */
async function bChanges(b: Page, from: string, digit: string) {
  await caretAfter(b, `10^{-${from}`);
  await b.keyboard.press('Backspace');
  await b.keyboard.type(digit);
  await expect.poll(() => fileText(b)).toContain(`10^{-${digit}}`);
}

/** A opens the formula and changes its mantissa to `digit` (the field holds what is inside the $). */
async function aOpens(a: Page) {
  await a.locator(INLINE).first().click();
  await expect(field(a)).toBeFocused();
}
async function aMantissa(a: Page, digit: string) {
  await aOpens(a);
  await a.keyboard.press('Home');
  await a.keyboard.press('Delete');
  await a.keyboard.type(digit);
  await expect(field(a)).toHaveValue(`${digit} \\times 10^{-3}`);
}

/** The ingrid case: A's mantissa 7, B's exponent −5, A moves on. */
async function conflict(a: Page, b: Page) {
  await aMantissa(a, '7');
  await bChanges(b, '3', '5');
  await expect.poll(() => fileText(a)).toContain('10^{-5}');
  await clickAfter(a, GALLEY, 'Closing words');
  await expect(status(a)).toContainText('1 edit not saved: conflict');
}

/** The colour of the status dot. */
const dot = (page: Page) =>
  status(page).evaluate((el) => getComputedStyle(el, '::before').backgroundColor);

const rgb = (c: string) =>
  c
    .match(/\d+(\.\d+)?/g)!
    .slice(0, 3)
    .map(Number) as [number, number, number];

test('the callout shows yours and theirs side by side, with the buttons, in view; the dot turns amber', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { a, b } = await together(browser, 'pc-both');
  await typingSaved(a);
  const green = rgb(await dot(a));
  await conflict(a, b);

  const box = callout(a);
  await expect(box).toBeVisible();
  await expect(box).toBeInViewport();
  const mine = box.locator('[data-side="mine"]');
  const theirs = box.locator('[data-side="theirs"]');
  await expect(mine.locator('code')).toHaveText('7 \\times 10^{-3}');
  await expect(theirs.locator('code')).toHaveText('2 \\times 10^{-5}');
  await expect(mine).toContainText('Yours');
  await expect(theirs).toContainText('Theirs');
  // Side by side: one row, mine on the left.
  const [m, t] = [(await mine.boundingBox())!, (await theirs.boundingBox())!];
  expect(m.x + m.width).toBeLessThanOrEqual(t.x + 1);
  expect(Math.abs(m.y - t.y)).toBeLessThan(4);
  // The buttons are right there, and the status line keeps its words.
  for (const name of ['Use mine', 'Use theirs', 'Open in Source'])
    await expect(box.getByRole('button', { name })).toBeEnabled();
  await expect(status(a)).toContainText('Someone else changed this formula');

  // The dot is amber (not the green of "saved"); the chip on the page repeats the status.
  const amber = rgb(await dot(a));
  expect(amber).not.toEqual(green);
  expect(amber[0]).toBeGreaterThan(amber[1]);
  expect(amber[1]).toBeGreaterThan(amber[2]);
  await expect(chip(a)).toHaveText('1 edit not saved: conflict');
  await expect(chip(a)).toBeInViewport();

  // The callout takes room in the page: no line of text is under it, and the lines below it
  // are where they were pushed to (the paragraph after it is still readable and clickable).
  const covered = await a.evaluate(
    ([galley, note]) => {
      const c = document.querySelector(note)!.getBoundingClientRect();
      return [...document.querySelectorAll(`${galley} .pg-l`)]
        .filter((l) => !l.contains(document.querySelector(note)))
        .filter((l) => {
          const r = l.getBoundingClientRect();
          return (
            r.width > 0 &&
            r.height > 0 &&
            r.left < c.right - 1 &&
            r.right > c.left + 1 &&
            r.top < c.bottom - 1 &&
            r.bottom > c.top + 1 &&
            (l.textContent ?? '').trim() !== ''
          );
        })
        .map((l) => l.textContent);
    },
    [GALLEY, '.pw-m-callout'],
  );
  expect(covered).toEqual([]);

  // Nothing in the callout breaks the rules of access.
  const { violations } = await new AxeBuilder({ page: a })
    .include('.pw-m-callout')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
});

test('Use mine writes exactly mine and tells the co-author once; Use theirs leaves exactly theirs and tells no one', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { a, b } = await together(browser, 'pc-choose');
  const original = (await fileText(a))!;
  await conflict(a, b);
  // The paper holds B's version, byte for byte, until A chooses.
  expect(await fileText(a)).toBe(original.replace('10^{-3}', '10^{-5}'));
  await expect(toast(b)).not.toContainText('replaced your change');

  // Use mine, in the callout.
  await callout(a).getByRole('button', { name: 'Use mine' }).click();
  await expect
    .poll(() => fileText(b))
    .toBe(original.replace('$2 \\times 10^{-3}$', '$7 \\times 10^{-3}$'));
  await typingSaved(a);
  await typingSaved(b);
  await expect(callout(a)).toHaveCount(0);
  await expect(chip(a)).toBeHidden();
  expect(rgb(await dot(a))[1]).toBeGreaterThan(rgb(await dot(a))[0]);
  // B is told, in B's own window, who replaced what and where; A is not told of A's own act.
  await expect(toast(b)).toContainText(/replaced your change to a formula in §1/);
  await expect(toast(a)).not.toContainText('replaced your change');

  // The same collision again, left with Use theirs: B's version stays, A's goes, B is not told.
  await aOpens(a);
  await a.keyboard.press('Home');
  await a.keyboard.press('Delete');
  await a.keyboard.type('9');
  await bChanges(b, '3', '4');
  await expect.poll(() => fileText(a)).toContain('10^{-4}');
  await expect(callout(a)).toBeVisible();
  const before = (await fileText(b))!;
  await callout(a).getByRole('button', { name: 'Use theirs' }).click();
  await expect(field(a)).toHaveCount(0);
  await typingSaved(a);
  expect(await fileText(a)).toBe(before);
  expect(await fileText(a)).toContain('rate of $7 \\times 10^{-4}$ for 40');
  await expect(chip(a)).toBeHidden();
  await expect(toast(b)).not.toContainText('Use theirs');
});

test('a draft the box marks invalid is never written: Use mine is disabled with the reason; Fix it here goes back to the box', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { a, b } = await together(browser, 'pc-invalid');
  const original = (await fileText(a))!;
  await aOpens(a);
  await a.keyboard.press('ControlOrMeta+a');
  await a.keyboard.type('\\frac{1}{');
  await clickAfter(a, GALLEY, 'Closing words');

  const box = callout(a);
  await expect(box).toBeVisible();
  const use = box.getByRole('button', { name: 'Use mine' });
  await expect(use).toBeDisabled();
  await expect(box).toContainText("Your version isn't valid LaTeX");
  await expect(barChoices(a).getByRole('button', { name: 'Use mine' })).toBeDisabled();
  await use.click({ force: true });
  await expect(status(a)).toContainText('1 edit not saved');
  await expect(chip(a)).toBeVisible();
  // Nothing was written, for A or for B.
  expect(await fileText(a)).toBe(original);
  expect(await fileText(b)).toBe(original);

  // Fix it here: the box again, with the draft, and a valid one is saved.
  await box.getByRole('button', { name: 'Fix it here' }).click();
  await expect(field(a)).toBeFocused();
  await expect(field(a)).toHaveValue('\\frac{1}{');
  await a.keyboard.type('2}');
  await a.keyboard.press('Escape');
  await expect(field(a)).toHaveCount(0);
  await expect.poll(() => fileText(b)).toContain('rate of $\\frac{1}{2}$ for 40');
  await typingSaved(a);
  await expect(chip(a)).toBeHidden();
});

test('a held draft survives a trip to Source and back, the chip reopens it, and nothing invalid is written', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { a, b } = await together(browser, 'pc-trip');
  await conflict(a, b);
  const theirs = (await fileText(a))!;

  await showSource(a);
  await expect(a.locator(SOURCE)).toBeVisible();
  await expect(status(a)).toContainText('1 edit not saved: conflict');
  expect(await fileText(a)).toBe(theirs);
  await showPages(a);
  await drawn(a);

  // Back on Pages the chip is there, on screen; it reopens the draft with both sides.
  await expect(chip(a)).toBeInViewport();
  await chip(a).click();
  await expect(field(a)).toHaveValue('7 \\times 10^{-3}');
  await expect(callout(a).locator('[data-side="theirs"] code')).toHaveText('2 \\times 10^{-5}');
  await expect(callout(a).locator('[data-side="mine"] code')).toHaveText('7 \\times 10^{-3}');

  // Use mine from the bar writes it, exactly.
  await barChoices(a).getByRole('button', { name: 'Use mine' }).click();
  await expect
    .poll(() => fileText(b))
    .toBe(theirs.replace('$2 \\times 10^{-5}$', '$7 \\times 10^{-3}$'));
  await typingSaved(a);
  await typingSaved(b);

  // An invalid draft held, then Source and back: Use mine stays disabled, and nothing is written.
  await aOpens(a);
  await a.keyboard.press('ControlOrMeta+a');
  await a.keyboard.type('\\frac{1}{');
  await clickAfter(a, GALLEY, 'Closing words');
  await expect(status(a)).toContainText('1 edit not saved');
  const kept = (await fileText(a))!;
  await showSource(a);
  await showPages(a);
  await drawn(a);
  await expect(chip(a)).toBeVisible();
  await expect(barChoices(a).getByRole('button', { name: 'Use mine' })).toBeDisabled();
  await chip(a).click();
  await expect(field(a)).toHaveValue('\\frac{1}{');
  await expect(callout(a).getByRole('button', { name: 'Use mine' })).toBeDisabled();
  expect(await fileText(a)).toBe(kept);
  expect(await fileText(b)).toBe(kept);
});

test('a formula KaTeX cannot draw is warned of, and still saved with exactly the bytes typed', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { a, b } = await together(browser, 'pc-unknown');
  const original = (await fileText(a))!;
  await aOpens(a);
  await a.keyboard.press('ControlOrMeta+a');
  await a.keyboard.type('\\mathfrak{x} \\foo{y}');
  await expect(a.locator(`${INLINE} .pw-m-note`)).toContainText('can still be applied');
  await a.keyboard.press('Escape');
  await expect(field(a)).toHaveCount(0);
  const saved = original.replace(FORMULA, '$\\mathfrak{x} \\foo{y}$');
  await expect.poll(() => fileText(b)).toBe(saved);
  await typingSaved(a);
  await expect(chip(a)).toBeHidden();
});

test('an edit that is saved is never said to be not saved, however the formula was left', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { a, b } = await together(browser, 'pc-saved');
  // A valid edit, left by going straight to Source (the field is still open as the view goes).
  await aOpens(a);
  await a.keyboard.press('End');
  await a.keyboard.press('Backspace');
  await a.keyboard.press('Backspace');
  await a.keyboard.type('4}');
  await expect(field(a)).toHaveValue('2 \\times 10^{-4}');
  await showSource(a);
  await expect.poll(() => fileText(a)).toContain('rate of $2 \\times 10^{-4}$ for 40');
  await expect.poll(() => fileText(b)).toContain('rate of $2 \\times 10^{-4}$ for 40');
  await typingSaved(a);
  await showPages(a);
  await drawn(a);
  await expect(status(a)).toHaveText('All edits saved.');
  await expect(chip(a)).toBeHidden();
  await showSource(a);
  await showPages(a);
  await drawn(a);
  await expect(status(a)).toHaveText('All edits saved.');
  await expect(callout(a)).toHaveCount(0);
});

test('the box holds what is inside the $: they cannot be deleted, and a reload keeps a held draft', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { a, b } = await together(browser, 'pc-dollar');
  await aOpens(a);
  await expect(field(a)).toHaveValue('2 \\times 10^{-3}');
  // End, then Backspace as far as it goes, and once more: the delimiters are not there to go.
  await a.keyboard.press('End');
  for (let i = 0; i < 40; i++) await a.keyboard.press('Backspace');
  await expect(field(a)).toHaveValue('');
  await a.keyboard.type('y');
  await a.keyboard.press('Escape');
  await expect(field(a)).toHaveCount(0);
  await expect.poll(() => fileText(b)).toContain('rate of $y$ for 40');
  await typingSaved(a);
  // A `$` typed inside would end the formula early: it is held, not written.
  await aOpens(a);
  await a.keyboard.press('ControlOrMeta+a');
  await a.keyboard.type('a $ b');
  await clickAfter(a, GALLEY, 'Closing words');
  await expect(callout(a).getByRole('button', { name: 'Use mine' })).toBeDisabled();
  expect(await fileText(b)).toContain('rate of $y$ for 40');

  // Reload: the held draft is not lost; it is there to choose about, beside the formula. The
  // formula is drawn as the paper has it, and no box is open in the text for a key to go into
  // (G1-F25: before, the box was open with it, and took the keys typed elsewhere). The chip
  // brings the box back, with the draft.
  await a.reload();
  await expect(a.locator(GALLEY)).toContainText('Closing words', { timeout: 30_000 });
  await expect(chip(a)).toBeVisible();
  await expect(callout(a).locator('[data-side="mine"] code')).toHaveText('a $ b');
  await expect(a.locator(`${INLINE} .pw-m-still .katex`)).toHaveCount(1);
  await expect(field(a)).toHaveCount(0);
  await chip(a).click();
  await expect(field(a)).toBeFocused();
  await expect(field(a)).toHaveValue('a $ b');
  await expect(callout(a)).toBeVisible();
  await expect(callout(a).getByRole('button', { name: 'Use mine' })).toBeDisabled();
  await callout(a).getByRole('button', { name: 'Drop mine' }).click();
  await expect(chip(a)).toBeHidden();
  await typingSaved(a);
  expect(await fileText(a)).toContain('rate of $y$ for 40');
});
