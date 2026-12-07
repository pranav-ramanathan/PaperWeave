// Pages, typed LaTeX is never escaped silently (G1-F20). A person who writes LaTeX types it, at
// speed, and does not stop to pick from the `\` list. On the page that was saved as text:
// `~\cite{k}` as `\textasciitilde{}\textbackslash{}cite\{k\}`, `\emph{x}` and `\alpha` as
// `\textbackslash{}…`, and the person was told nothing. Now:
//
// - a space or `{` after a known command completes it: `\emph{` starts an emphasis (`}` ends it),
//   `\cite{key}` and `\ref{label}` are typed on and made at their `}` (G1-F24), `\alpha` is an inline formula, the paper's own text
//   macro (`\method`) is the command as the page draws it, never `$\method$`;
// - `~` is a tie (saved as `~`, drawn as a non-breaking space), `\textasciitilde` a tilde;
// - a command chosen right after Enter goes in the new paragraph;
// - what is kept as text says so ("Typed as text: \word. Undo to keep it as a command"), and Undo
//   gives the command back; every conversion's Undo gives back the text as typed;
// - the `\` list stays a textbox that points at the list and says how many commands it offers and which is first, and in
//   prose it offers text commands before maths ones.
//
// Every key is typed at speed, with nothing awaited between. The bytes checked are the paper's own,
// as its export gives them once the editor says they are saved. Runs only where the web server was
// started with PAGES=1 (README.md, "Test slots").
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
  '\\newcommand{\\sys}{\\textsc{Weave}}',
  '\\begin{document}',
  '',
  '\\section{Introduction}',
  '\\label{sec:intro}',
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

const live = (page: Page) => page.locator(`${VIEW} .pg-cmds-live`);
const cite = (page: Page) => page.getByRole('dialog', { name: 'Insert a citation' });
const reference = (page: Page) => page.getByRole('dialog', { name: 'Insert a reference' });

/** The citation window, with the one entry chosen. */
async function pickCitation(page: Page) {
  const box = cite(page);
  await expect(box).toBeVisible();
  await box.getByLabel(/^Find an entry/).fill('knuth');
  await expect(box.getByRole('option')).toHaveText([/^knuth1984: /]);
  await page.keyboard.press('Enter');
  await expect(box).toBeHidden();
}

/** The reference window, with the section's label chosen. */
async function pickReference(page: Page) {
  const box = reference(page);
  await expect(box).toBeVisible();
  await box.getByLabel('Find a label').fill('sec:intro');
  await expect(box.getByRole('option')).toHaveText([/^sec:intro/]);
  await page.keyboard.press('Enter');
  await expect(box).toBeHidden();
}

const TYPED = (word: string) => `Typed as text: ${word}. Undo to keep it as a command`;

test('typed straight on, a text command completes at its space or brace and nothing is escaped', async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const { page, email } = await person(browser, 'pages-latex-typing-text');
  await open(page, email, 'Pages latex typing text');
  let want = await exported(page);
  expect(want).toBe(MAIN);

  // \emph{every}: an emphasis, typed on without a pause, and `}` ends it.
  await clickAfterWord(page, 'Kestrel');
  await page.keyboard.type(' \\emph{every} rate');
  want = change(want, about('Kestrel'), after('Kestrel', ' \\emph{every} rate'));
  await savedAs(page, want);
  await expect(page.locator(`${GALLEY} em`)).toHaveText('every');

  // \textbf, \textit and \texttt are the same.
  await clickAfterWord(page, 'Heron');
  await page.keyboard.type(' \\textbf{bold} and \\textit{slanted} and \\texttt{mono} ok');
  want = change(
    want,
    about('Heron'),
    after('Heron', ' \\textbf{bold} and \\textit{slanted} and \\texttt{mono} ok'),
  );
  await savedAs(page, want);
  await expect(page.locator(`${GALLEY} strong`)).toHaveText('bold');

  // \cite{key} is typed on, and is the citation at its `}`. No window opens in the sentence
  // (G1-F24: it took the key, the brace and the words after it into its search box).
  await clickAfterWord(page, 'Plover');
  await page.keyboard.type(' see \\cite{knuth1984} ok');
  await expect(cite(page)).toBeHidden();
  want = change(want, about('Plover'), after('Plover', ' see \\cite{knuth1984} ok'));
  await savedAs(page, want);
  await expect(page.locator(`${GALLEY} .pw-cite`)).toHaveCount(1);

  // \ref{label} the same.
  await clickAfterWord(page, 'Wren');
  await page.keyboard.type(' in \\ref{sec:intro} ok');
  await expect(reference(page)).toBeHidden();
  want = change(want, about('Wren'), after('Wren', ' in \\ref{sec:intro} ok'));
  await savedAs(page, want);

  // Maths in prose is an inline formula, and the words go on after it.
  await clickAfterWord(page, 'Osprey');
  await page.keyboard.type(' For \\alpha small, \\emph{every} rate \\le one');
  await expect(page.locator(FORMULAS)).toHaveCount(2);
  want = change(
    want,
    about('Osprey'),
    after('Osprey', ' For $\\alpha$ small, \\emph{every} rate $\\le$ one'),
  );
  await savedAs(page, want);

  // The paper's own text macros are commands, as the page draws them, never formulas.
  await clickAfterWord(page, 'Swift');
  await page.keyboard.type(' by \\method and \\sys too');
  want = change(want, about('Swift'), after('Swift', ' by \\method{} and \\sys{} too'));
  await savedAs(page, want);
  await expect(page.locator(FORMULAS)).toHaveCount(2);

  // ~ is a tie: saved as ~, drawn as a non-breaking space. A tilde is \textasciitilde.
  await clickAfterWord(page, 'Tern');
  await page.keyboard.type(' a~b and \\textasciitilde c');
  want = change(want, about('Tern'), after('Tern', ' a~b and \\textasciitilde{} c'));
  await savedAs(page, want);
  await expect(page.locator(GALLEY)).toContainText('Tern a b and ~ c');
});

test('every conversion undoes to the text as typed; what is kept as text says so, and undoes to the command', async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const { page, email } = await person(browser, 'pages-latex-typing-undo');
  await open(page, email, 'Pages latex typing undo');
  let want = await exported(page);

  // A conversion made by a space or a brace: one Undo gives back what was typed.
  await clickAfterWord(page, 'Kestrel');
  await page.keyboard.type(' \\alpha ');
  await expect(page.locator(FORMULAS)).toHaveCount(1);
  await page.keyboard.press('ControlOrMeta+Z');
  await expect(page.locator(FORMULAS)).toHaveCount(0);
  want = change(want, about('Kestrel'), after('Kestrel', ' \\textbackslash{}alpha '));
  await savedAs(page, want);

  await clickAfterWord(page, 'Heron');
  await page.keyboard.type(' \\emph{');
  await page.keyboard.press('ControlOrMeta+Z');
  want = change(want, about('Heron'), after('Heron', ' \\textbackslash{}emph\\{'));
  await savedAs(page, want);

  await clickAfterWord(page, 'Plover');
  await page.keyboard.type(' a~');
  await page.keyboard.press('ControlOrMeta+Z');
  want = change(want, about('Plover'), after('Plover', ' a\\textasciitilde{}'));
  await savedAs(page, want);

  // What no command was made of is kept as text, said so, and Undo gives the command.
  await clickAfterWord(page, 'Wren');
  await page.keyboard.type(' \\foo ');
  await expect(said(page)).toHaveText(TYPED('\\foo'));
  const typedFoo = change(want, about('Wren'), after('Wren', ' \\textbackslash{}foo '));
  await savedAs(page, typedFoo);
  await page.keyboard.press('ControlOrMeta+Z');
  want = change(want, about('Wren'), after('Wren', ' \\foo{}'));
  await savedAs(page, want);

  // An environment typed in prose is kept as text, with the notice at its brace.
  await clickAfterWord(page, 'Osprey');
  await page.keyboard.type(' \\begin{');
  await expect(said(page)).toHaveText(TYPED('\\begin'));
  await page.keyboard.type('itemize}');
  want = change(want, about('Osprey'), after('Osprey', ' \\textbackslash{}begin\\{itemize\\}'));
  await savedAs(page, want);

  // A command no node is made for: its brace says the same.
  await clickAfterWord(page, 'Swift');
  await page.keyboard.type(' \\textsc{');
  await expect(said(page)).toHaveText(TYPED('\\textsc'));
  await page.keyboard.type('a}');
  want = change(want, about('Swift'), after('Swift', ' \\textbackslash{}textsc\\{a\\}'));
  await savedAs(page, want);

  // Escape keeps the letters as text and says so.
  await clickAfterWord(page, 'Tern');
  await page.keyboard.type(' \\ci');
  await expect(list(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(list(page)).toBeHidden();
  await expect(said(page)).toHaveText(TYPED('\\ci'));
  want = change(want, about('Tern'), after('Tern', ' \\textbackslash{}ci'));
  await savedAs(page, want);
});

test('a command chosen after Enter goes in the new paragraph', async ({ browser }) => {
  test.setTimeout(420_000);
  const { page, email } = await person(browser, 'pages-latex-typing-enter');
  await open(page, email, 'Pages latex typing enter');
  let want = await exported(page);

  // Enter, then `\ref` and the list's Enter straight away: the window opens, and the reference
  // is in the new paragraph.
  await clickAfterWord(page, 'shell.');
  await page.keyboard.press('Enter');
  await page.keyboard.type('\\ref');
  await page.keyboard.press('Enter');
  await pickReference(page);
  await page.keyboard.type(' ok');
  want = change(want, CODE, (p) => `${p}\n\n\\ref{sec:intro} ok`);
  await savedAs(page, want);

  // Enter, then `\cit` and the list's Enter: the citation is in the next new paragraph.
  await page.keyboard.press('Enter');
  await page.keyboard.type('\\cit');
  await expect.poll(() => offered(page)).toEqual(['cite', 'citep', 'citet']);
  await page.keyboard.press('Enter');
  await pickCitation(page);
  await page.keyboard.type(' ok');
  want = want.replace('\\ref{sec:intro} ok', '\\ref{sec:intro} ok\n\n\\cite{knuth1984} ok');
  await savedAs(page, want);
  // And the window cancelled keeps the new paragraph and its caret.
  await page.keyboard.press('Enter');
  await page.keyboard.type('\\ref');
  await page.keyboard.press('Enter');
  await expect(reference(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(reference(page)).toBeHidden();
  await expect(page.locator(GALLEY)).toBeFocused();
});

test('the command list is announced and controlled from the textbox, and says how many commands it has; text commands come first', async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const { page, email } = await person(browser, 'pages-latex-typing-combobox');
  await open(page, email, 'Pages latex typing combobox');
  const galley = page.locator(GALLEY);

  await clickAfterWord(page, 'Kestrel');
  await expect(galley).toHaveAttribute('role', 'textbox');
  await expect(galley).toHaveAttribute('aria-multiline', 'true');
  await expect(galley).not.toHaveAttribute('aria-expanded', /./);
  await expect(galley).not.toHaveAttribute('aria-controls', /./);
  await expect(galley).not.toHaveAttribute('aria-activedescendant', /./);
  expect(await axeFound(page, 'the closed list')).toEqual([]);

  // Text commands before maths ones: the paper's own, then \emph and its kin, then \text.
  await page.keyboard.type(' \\te');
  await expect(list(page)).toBeVisible();
  await expect
    .poll(() => offered(page))
    .toEqual(['textbf', 'textit', 'texttt', 'textasciitilde', 'text']);
  await expect(galley).toHaveAttribute('role', 'textbox');
  await expect(galley).toHaveAttribute('aria-multiline', 'true');
  await expect(galley).not.toHaveAttribute('aria-expanded', /./);
  await expect(galley).toHaveAttribute('aria-controls', (await list(page).getAttribute('id'))!);
  const first = list(page).getByRole('option').first();
  await expect(galley).toHaveAttribute('aria-activedescendant', (await first.getAttribute('id'))!);
  await expect(live(page)).toHaveText('5 LaTeX commands; \\textbf, Bold text');
  expect(await axeFound(page, 'the open list')).toEqual([]);

  // More letters, fewer commands, said again: one command, in the singular.
  await page.keyboard.type('xta');
  await expect.poll(() => offered(page)).toEqual(['textasciitilde']);
  await expect(live(page)).toHaveText(
    '1 LaTeX command; \\textasciitilde, A tilde character (~ is a tie)',
  );
  await page.keyboard.press('Escape');
  await expect(galley).not.toHaveAttribute('aria-controls', /./);
  await expect(galley).not.toHaveAttribute('aria-activedescendant', /./);

  // The paper's own macro comes before the maths commands that start with the same letters.
  await clickAfterWord(page, 'Heron');
  await page.keyboard.type(' \\m');
  await expect
    .poll(() => offered(page))
    .toEqual(['method', 'mu', 'mathbb', 'mathrm', 'mathbf', 'mathcal']);
  await expect(live(page)).toHaveText('6 LaTeX commands; \\method, Defined in this paper');
});
