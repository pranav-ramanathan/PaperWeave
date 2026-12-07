// Pages, LaTeX habits on the page (G1-F10). A person who writes LaTeX types it: `$…$` for a
// formula, `\` and a command's name for a command. On the page, `$f$` was saved as `\$f\$` and
// `\tau` as `\textbackslash{}tau`, with no word of it. Now:
//
// - a closing `$` after `$` and some maths makes an inline formula with exactly the typed TeX in
//   it, the caret is after it, the view says so, and undo gives back the typed text;
// - a `$` that is never closed stays text ("$5"), and nothing converts inside `\texttt`;
// - `\` and letters offers the paper's commands in a list (a listbox, the keyboard's: arrows,
//   Enter, Escape); choosing one makes the right node; Escape keeps the typed text as text;
// - the shortcuts the toolbar advertises work from the page.
//
// The bytes checked are the paper's own, as its export gives them once the editor says they are
// saved: not what the page draws. Runs only where the web server was started with PAGES=1
// (README.md, "Test slots").
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { readZip } from '../../packages/server/src/archive';
import { atRest, person, pointAfter, run } from './helpers';
import { signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');
test.use({ viewport: { width: 1280, height: 900 } });

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;
const SAID = `${VIEW} .pg-said`;
const FORMULAS = `${GALLEY} .pw-m-i`;

/** The words the caret is put after, one paragraph each. */
const BIRDS = ['Kestrel', 'Heron', 'Plover', 'Wren', 'Osprey', 'Swift', 'Tern', 'Gannet', 'Petrel'];
const about = (bird: string) => `${bird} is noted at the site on every visit.`;
/** A paragraph with TeX's dash and quote ligatures, which the page draws as – and “ ”. */
const DASH = "Ibis counts 12--15 birds -- ``quoted'' ones.";
const CODE = 'The command is \\texttt{run} in the shell.';

const MAIN = [
  '\\documentclass[11pt]{article}',
  '\\newcommand{\\method}{PaperWeave}',
  '\\begin{document}',
  '',
  '\\section{Introduction}',
  '',
  ...BIRDS.flatMap((bird) => [about(bird), '']),
  DASH,
  '',
  CODE,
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

/** The look of a paper's build, which the view asks for once there is one. */
const LOOK = /\/projects\/[0-9a-f-]+\/builds\/[0-9a-f-]+\/look$/;

/** The paper, open in Pages and drawn in its own look (the view is drawn again when that comes). */
async function open(page: Page, email: string, name: string) {
  let looked = false;
  await page.route(LOOK, async (route) => {
    const res = await route.fetch();
    if (res.status() === 200) {
      await page
        .locator(`${VIEW} .pg-root`)
        .evaluateAll((roots) => roots.forEach((r) => r.setAttribute('data-before-look', '')));
      looked = true;
    }
    await route.fulfill({ response: res });
  });
  await signInWithPaper(page, email, `${name} ${run}`, [
    { path: 'main.tex', text: MAIN },
    { path: 'refs.bib', text: BIB },
  ]);
  await expect
    .poll(() => looked, { message: 'the paper’s own look has come', timeout: 180_000 })
    .toBe(true);
  await expect(page.locator(`${VIEW} .pg-root[data-before-look]`)).toHaveCount(0, {
    timeout: 30_000,
  });
  await expect(page.locator(GALLEY)).toContainText('Petrel');
  await page.evaluate(() => document.fonts.ready.then(() => null));
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
}

/** The text just before the caret in its paragraph. */
const beforeCaret = (page: Page) =>
  page.evaluate(() => {
    const sel = getSelection()!;
    if (!sel.focusNode) return null;
    const range = document.createRange();
    range.setStart(sel.focusNode, sel.focusOffset);
    range.collapse(true);
    const block = (
      sel.focusNode instanceof Element ? sel.focusNode : sel.focusNode.parentElement
    )!.closest('p, h2, h3, h4, li');
    if (!block) return null;
    range.setStart(block, 0);
    return { text: range.toString(), collapsed: sel.isCollapsed };
  });

/** Where the last press in the text was made (a quick press on one place is a double click). */
const lastPress = new WeakMap<Page, { x: number; y: number }>();

/** A click just after `word`, and the caret is there. */
async function clickAfterWord(page: Page, word: string) {
  const at = await pointAfter(page, GALLEY, word);
  const was = lastPress.get(page);
  if (was && Math.hypot(at.x - was.x, at.y - was.y) < 10) {
    // A press on the paragraph's first letter first, away from the last press: then the press
    // after the word is a click of its own, as a person's next click would be.
    const start = await page.evaluate(({ x, y }) => {
      const block = document.elementFromPoint(x, y)?.closest('p');
      const first = block && document.createTreeWalker(block, 4).nextNode();
      if (!first) return null;
      const range = document.createRange();
      range.setStart(first, 0);
      range.setEnd(first, 1);
      const r = range.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }, at);
    expect(start, 'the word is in a paragraph').not.toBeNull();
    await page.mouse.click(start!.x, start!.y);
  }
  await page.mouse.click(at.x, at.y);
  lastPress.set(page, at);
  await expect(page.locator(GALLEY)).toBeFocused();
  await expect.poll(async () => (await beforeCaret(page))?.text.endsWith(word)).toBe(true);
}

/** The file is saved as `want`: the paper's export gives it, and the editor says it is saved. */
async function savedAs(page: Page, want: string) {
  await expect.poll(() => exported(page), { timeout: 15_000 }).toBe(want);
  await expect(page.locator('.editor-bar > [role="status"][data-state]')).toHaveText(
    'All edits saved.',
    { timeout: 15_000 },
  );
}

/** `text` with `paragraph` (which is in it once) changed by `to`. */
function change(text: string, paragraph: string, to: (p: string) => string) {
  expect(text.split(paragraph).length - 1, `"${paragraph}" is in the file once`).toBe(1);
  return text.replace(paragraph, to(paragraph));
}
const after = (word: string, put: string) => (p: string) => p.replace(word, `${word}${put}`);

const said = (page: Page) => page.locator(SAID);
const list = (page: Page) => page.getByRole('listbox', { name: 'LaTeX commands' });
/** The commands the list offers, by name, in its order. */
const offered = (page: Page) =>
  list(page)
    .getByRole('option')
    .evaluateAll((options) => options.map((o) => (o as HTMLElement).dataset.command));
/** The command the list has active. */
const activeName = (page: Page) =>
  list(page)
    .getByRole('option', { selected: true })
    .evaluate((o) => (o as HTMLElement).dataset.command);

/** What axe finds in the view and its list (WCAG 2.1 A and AA), one line each. */
async function axeFound(page: Page, what: string) {
  await atRest(page);
  const { violations } = await new AxeBuilder({ page })
    .include(VIEW)
    .include('[role="listbox"]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return violations.map((v) => `${what}: ${v.id}: ${v.nodes.map((n) => n.target).join('; ')}`);
}

test('typing $…$ makes an inline formula with the typed TeX in it; a lone $ stays text', async ({
  browser,
}) => {
  test.setTimeout(360_000);
  const { page, email } = await person(browser, 'pages-habits-dollar');
  await open(page, email, 'Pages habits dollar');
  let want = await exported(page);
  expect(want).toBe(MAIN);

  // $x^2$ after a word, then more text: the formula is made, the caret is after it.
  await clickAfterWord(page, 'Kestrel');
  await page.keyboard.type(' so $x^2$');
  await expect(page.locator(FORMULAS)).toHaveCount(1);
  await expect(said(page)).toHaveText('Formula made from $x^2$');
  await page.keyboard.type(' kept');
  want = change(want, about('Kestrel'), after('Kestrel', ' so $x^2$ kept'));
  await savedAs(page, want);
  await expect(page.locator(FORMULAS)).toHaveCount(1);

  // Exactly the TeX typed: a command and its backslash are the formula's, not text.
  await clickAfterWord(page, 'Heron');
  await page.keyboard.type(' every $\\tau$');
  await expect(page.locator(FORMULAS)).toHaveCount(2);
  await page.keyboard.type(' ms');
  want = change(want, about('Heron'), after('Heron', ' every $\\tau$ ms'));
  await savedAs(page, want);

  // A price is a price: a `$` with no closing `$` right after maths stays text, as it was.
  await clickAfterWord(page, 'Plover');
  await page.keyboard.type(' costs $5 and $10 each');
  want = change(want, about('Plover'), after('Plover', ' costs \\$5 and \\$10 each'));
  await savedAs(page, want);
  await expect(page.locator(FORMULAS)).toHaveCount(2);

  // Undo after the conversion gives back the text as typed, as with other input rules.
  await clickAfterWord(page, 'Wren');
  await page.keyboard.type(' is $y$');
  await expect(page.locator(FORMULAS)).toHaveCount(3);
  await savedAs(page, change(want, about('Wren'), after('Wren', ' is $y$')));
  await page.keyboard.press('ControlOrMeta+Z');
  want = change(want, about('Wren'), after('Wren', ' is \\$y\\$'));
  await savedAs(page, want);
  await expect(page.locator(FORMULAS)).toHaveCount(2);
  await expect(page.locator(GALLEY)).toContainText('Wren is $y$');

  // Beside TeX's ligatures (`--`, ``''): the page draws them as one character, the formula is
  // made all the same, and the dashes and quotes in the source are not touched.
  await clickAfterWord(page, 'Ibis');
  await page.keyboard.type(' -- $d$');
  await expect(page.locator(FORMULAS)).toHaveCount(3);
  await page.keyboard.type(' ok');
  want = change(want, DASH, (p) => p.replace('Ibis', 'Ibis -- $d$ ok'));
  await savedAs(page, want);

  // Nothing converts inside \texttt: the dollar signs are text there.
  await clickAfterWord(page, 'run');
  await page.keyboard.type(' $z$');
  want = change(want, CODE, (p) => p.replace('run}', 'run \\$z\\$}'));
  await savedAs(page, want);
  await expect(page.locator(FORMULAS)).toHaveCount(3);
});

test('a backslash and letters offers the commands: choosing makes the node, Escape keeps the text', async ({
  browser,
}) => {
  test.setTimeout(360_000);
  const { page, email } = await person(browser, 'pages-habits-command');
  await open(page, email, 'Pages habits command');
  let want = await exported(page);

  // `\alp`: the list opens, keyboard first. The text stays in the page and the page tells the
  // list's active option (aria-activedescendant); nothing is chosen until Enter.
  await clickAfterWord(page, 'Kestrel');
  await page.keyboard.type(' see \\alp');
  await expect(list(page)).toBeVisible();
  await expect.poll(() => offered(page)).toEqual(['alpha']);
  const galley = page.locator(GALLEY);
  const active = list(page).getByRole('option', { selected: true });
  await expect(active).toHaveText(/^\\alpha/);
  await expect(galley).toHaveAttribute('aria-activedescendant', (await active.getAttribute('id'))!);
  await expect(galley).toHaveAttribute('aria-controls', (await list(page).getAttribute('id'))!);
  expect(await axeFound(page, 'the command list')).toEqual([]);
  await page.keyboard.press('Enter');
  await expect(list(page)).toBeHidden();
  await expect(galley).not.toHaveAttribute('aria-activedescendant', /./);
  await expect(page.locator(FORMULAS)).toHaveCount(1);
  await page.keyboard.type(' more');
  want = change(want, about('Kestrel'), after('Kestrel', ' see $\\alpha$ more'));
  await savedAs(page, want);

  // The arrows move through the list: the whole name first, then the shorter names.
  await clickAfterWord(page, 'Heron');
  await page.keyboard.type(' \\in');
  // Text commands first (G1-F20), the whole name typed before all.
  await expect.poll(() => offered(page)).toEqual(['in', 'includegraphics', 'int', 'infty']);
  await expect.poll(() => activeName(page)).toBe('in');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => activeName(page)).toBe('infty');
  await page.keyboard.press('ArrowUp');
  await expect.poll(() => activeName(page)).toBe('int');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.keyboard.type(' bound');
  want = change(want, about('Heron'), after('Heron', ' $\\infty$ bound'));
  await savedAs(page, want);

  // Escape: what was typed stays as text, the list stays away for that backslash, and the page
  // says what it does with such text.
  await clickAfterWord(page, 'Plover');
  await page.keyboard.type(' \\alp');
  await expect(list(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(list(page)).toBeHidden();
  await expect(said(page)).toHaveText('Typed as text: \\alp. Undo to keep it as a command');
  await page.keyboard.type('ha');
  await expect(list(page)).toBeHidden();
  want = change(want, about('Plover'), after('Plover', ' \\textbackslash{}alpha'));
  await savedAs(page, want);
  await expect(page.locator(FORMULAS)).toHaveCount(2);

  // The paper's own \newcommand is offered, and goes in as the command the page shows for it.
  await clickAfterWord(page, 'Wren');
  await page.keyboard.type(' by \\meth');
  await expect.poll(() => offered(page)).toEqual(['method']);
  await page.keyboard.press('Enter');
  await page.keyboard.type(' too');
  want = change(want, about('Wren'), after('Wren', ' by \\method{} too'));
  await savedAs(page, want);

  // A command that has a tool of its own opens it: \cite is the citation window.
  await clickAfterWord(page, 'Osprey');
  await page.keyboard.type(' \\cit');
  await expect.poll(() => offered(page)).toEqual(['cite', 'citep', 'citet']);
  await page.keyboard.press('Enter');
  const box = page.getByRole('dialog', { name: 'Insert a citation' });
  await expect(box).toBeVisible();
  await box.getByLabel(/^Find an entry/).fill('knuth');
  await expect(box.getByRole('option')).toHaveText([/^knuth1984: /]);
  await page.keyboard.press('Enter');
  await expect(box).toBeHidden();
  await page.keyboard.type(' ok');
  want = change(want, about('Osprey'), after('Osprey', ' \\cite{knuth1984} ok'));
  await savedAs(page, want);

  // A command with arguments opens its field for them: \frac is a formula, opened.
  await clickAfterWord(page, 'Swift');
  await page.keyboard.type(' \\frac');
  await expect.poll(() => offered(page)).toEqual(['frac']);
  await page.keyboard.press('Enter');
  await expect(page.locator(`${FORMULAS}.pw-open`)).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator(`${FORMULAS}.pw-open`)).toHaveCount(0);
  want = change(want, about('Swift'), after('Swift', ' $\\frac{}{}$'));
  await savedAs(page, want);

  // Inside \texttt a backslash is a backslash: no list.
  await clickAfterWord(page, 'run');
  await page.keyboard.type(' \\al');
  await expect(list(page)).toBeHidden();
  want = change(want, CODE, (p) => p.replace('run}', 'run \\textbackslash{}al}'));
  await savedAs(page, want);
});

test('a backslash nothing was made of stays text, and the page says so once; a new paragraph offers commands too', async ({
  browser,
}) => {
  test.setTimeout(360_000);
  const { page, email } = await person(browser, 'pages-habits-kept');
  await open(page, email, 'Pages habits kept');
  let want = await exported(page);

  // `\textsc{` has no node on the page: nothing is offered, the letters stay as typed, and the
  // page says what it did with them, each time (G1-F20).
  await clickAfterWord(page, 'Kestrel');
  await page.keyboard.type(' \\textsc');
  await expect(list(page)).toBeHidden();
  await expect(said(page)).toBeEmpty();
  await page.keyboard.type('{');
  await expect(said(page)).toHaveText('Typed as text: \\textsc. Undo to keep it as a command');
  await page.keyboard.type('a} and \\foo ');
  await expect(said(page)).toHaveText('Typed as text: \\foo. Undo to keep it as a command');
  want = change(
    want,
    about('Kestrel'),
    after('Kestrel', ' \\textbackslash{}textsc\\{a\\} and \\textbackslash{}foo '),
  );
  await savedAs(page, want);

  // A paragraph just opened with Enter: its first key is a backslash, and the list is there.
  await clickAfterWord(page, 'shell.');
  await page.keyboard.press('Enter');
  await page.keyboard.type('\\alp');
  await expect.poll(() => offered(page)).toEqual(['alpha']);
  await page.keyboard.press('Tab');
  await page.keyboard.type(' last');
  want = change(want, CODE, (p) => `${p}\n\n$\\alpha$ last`);
  await savedAs(page, want);
});

test('the shortcuts the toolbar advertises work from the page', async ({ browser }) => {
  test.setTimeout(360_000);
  const { page, email } = await person(browser, 'pages-habits-keys');
  await open(page, email, 'Pages habits keys');
  const tools = page.getByRole('toolbar', { name: 'Editor tools' });

  // What the toolbar advertises is what works: each key opens the window of its tool, from the
  // text, and Escape gives the keyboard back to the text.
  const advertised: [tool: string, keys: string, dialog: string][] = [
    ['Equation', 'ControlOrMeta+Shift+E', 'Insert an equation'],
    ['Citation', 'ControlOrMeta+Alt+K', 'Insert a citation'],
    ['Reference', 'ControlOrMeta+Alt+R', 'Insert a reference'],
    ['Footnote', 'ControlOrMeta+Alt+F', 'Insert a footnote'],
  ];
  await clickAfterWord(page, 'Swift');
  for (const [tool, keys, dialog] of advertised) {
    const announced = keys.replace(
      'ControlOrMeta',
      process.platform === 'darwin' ? 'Meta' : 'Control',
    );
    await expect(
      tools.getByRole('button', { name: tool, exact: true }),
      `${tool} advertises ${announced}`,
    ).toHaveAttribute('aria-keyshortcuts', new RegExp(announced.replaceAll('+', '\\+')));
    await page.keyboard.press(keys);
    const win = page.getByRole('dialog', { name: dialog });
    await expect(win, `${keys} opens "${dialog}"`).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(win).toBeHidden();
    await expect(page.locator(GALLEY)).toBeFocused();
  }
  // The Alt letters (where Alt leaves the key as it is): a citation and an equation.
  for (const [keys, dialog] of [
    ['Alt+c', 'Insert a citation'],
    ['Alt+=', 'Insert an equation'],
  ] as const) {
    await page.keyboard.press(keys);
    const win = page.getByRole('dialog', { name: dialog });
    await expect(win, `${keys} opens "${dialog}"`).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(win).toBeHidden();
    await expect(page.locator(GALLEY)).toBeFocused();
  }

  // Ctrl+I: emphasis on a selected word.
  await clickAfterWord(page, 'Tern');
  for (let i = 0; i < 'Tern'.length; i++) await page.keyboard.press('Shift+ArrowLeft');
  await expect.poll(() => page.evaluate(() => getSelection()!.toString())).toBe('Tern');
  await page.keyboard.press('ControlOrMeta+I');
  await savedAs(
    page,
    change(MAIN, about('Tern'), (p) => p.replace('Tern', '\\emph{Tern}')),
  );
});
