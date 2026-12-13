// Pages, typed LaTeX saves the bytes typed (G1-F24). The third persona run typed LaTeX straight on,
// as a person who writes it does, and the file held something else:
//
// - `$x \le y$` was saved as `\$x $\le$ y\$`: a command typed after other characters inside an
//   open `$` was made a formula of its own (G1-F20's completion), and the closing `$` then found
//   an atom between it and its opening one and stayed text. Now, from a typed `$` to its closing
//   one, nothing is made of what is typed: it is the one formula's source.
// - `\cite{key}` opened the citation window at its `{`, and the key, the `}` and the rest of the
//   sentence went into its search box; Escape threw them away and left `\textbackslash{}cite`.
//   Now the key is typed on the page, `}` makes the citation as typed (drawn "[?]" where the
//   bibliography has no such key), and Escape only puts the list of keys away.
// - `\begin{itemize}` and unknown commands were kept as text with a notice that the next key
//   cleared. Now the notice stays, with an Undo, until the caret leaves the paragraph.
// - `\EnKF{}` was saved as `\EnKF{}\{\}`, and `\mathcal` and a space left the caret after `{}`.
//
// Every string is typed at 50 ms a key and at 300 ms a key, and the saved file is compared with
// the bytes typed. Runs only where the web server was started with PAGES=1 (README.md, "Test
// slots").
import { expect, type Page, test } from '@playwright/test';
import { readZip } from '../../packages/server/src/archive';
import { keysArrive, PAGES_BAR, PAGES_SAID, person, pointAfter, run, savedBytes } from './helpers';
import { signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');
test.use({ viewport: { width: 1280, height: 900 } });

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;
const SAID = PAGES_SAID;
const FORMULAS = `${GALLEY} .pw-m-i`;

/** The words the caret is put after, one paragraph each. */
const BIRDS = (
  'Kestrel Heron Plover Wren Osprey Swift Tern Gannet Petrel Dunlin Curlew Godwit Avocet ' +
  'Lapwing Redshank Whimbrel Bittern Garganey Smew Scoter Fulmar Shearwater Skua Guillemot ' +
  'Razorbill Puffin Chough Dipper Wheatear Stonechat'
).split(' ');
const about = (bird: string) => `${bird} is noted at the site on every visit.`;

const MAIN = [
  '\\documentclass[11pt]{article}',
  '\\usepackage{amsmath,amssymb}',
  '\\newcommand{\\E}{\\mathbb{E}}',
  '\\newcommand{\\Var}{\\operatorname{Var}}',
  '\\newcommand{\\norm}[1]{\\lVert #1\\rVert}',
  '\\newcommand{\\EnKF}{EnKF}',
  '\\begin{document}',
  '',
  '\\section{Introduction}',
  '\\label{sec:intro}',
  '',
  ...BIRDS.flatMap((bird) => [about(bird), '']),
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
  await expect(page.locator(GALLEY)).toContainText(BIRDS[BIRDS.length - 1]!);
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
  await savedBytes(page, want, () => exported(page), { within: 15_000 });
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
const keys = (page: Page) => page.getByRole('listbox', { name: 'Keys of the bibliography' });
const undo = (page: Page) =>
  page.locator(PAGES_BAR).getByRole('button', { name: /^Undo: remove / });
const cite = (page: Page) => page.getByRole('dialog', { name: 'Insert a citation' });
const KEPT = (word: string) => `Typed as text: ${word}. Undo to remove it`;

/**
 * What is typed after a bird's name, and what the file then holds there. `saved` is the bytes
 * typed unless the page makes something else of them and says so (a formula of a lone command).
 */
type Row = { typed: string; saved?: string; formulas?: number };

/** A `$` open: everything to the closing `$` is one formula's source, as typed. */
const DOLLARS: Row[] = [
  { typed: ' has $x \\le y$ ok', formulas: 1 },
  { typed: ' has $a = \\int g$ ok', formulas: 1 },
  { typed: ' has $\\E_t[\\norm{Z}^2] \\le \\Var(Z)$ ok', formulas: 1 },
  { typed: ' has $\\E_t[f] = \\int g$ ok', formulas: 1 },
  { typed: ' has $\\sum_{k=0}^{n-1}\\norm{A^k}^2 \\ge 0$ ok', formulas: 1 },
  { typed: ' has $a~b \\emph{c} \\cite{k}$ ok', formulas: 1 },
  // What was right in the third run stays right.
  { typed: ' has $\\int g$, $\\alpha+\\beta$, $\\E[X]$ and $\\sum_k a_k$ ok', formulas: 4 },
  // A price is no formula: the closing `$` has a space before it.
  { typed: ' costs $5 to $8 ok', saved: ' costs \\$5 to \\$8 ok', formulas: 0 },
];

/** What a space or a brace completes outside a `$`, as before (G1-F20). */
const HABITS: Row[] = [
  { typed: ' is \\emph{every} and \\textbf{bold} a~b ok', formulas: 0 },
  {
    typed: ' for \\alpha small, rate \\le one',
    saved: ' for $\\alpha$ small, rate $\\le$ one',
    formulas: 2,
  },
  // The paper's own macro with its empty braces typed, and a maths command's argument.
  { typed: ' by \\EnKF{} runs', formulas: 0 },
  { typed: ' in \\mathcal{F} done', saved: ' in $\\mathcal{F}$ done', formulas: 1 },
  { typed: ' in \\mathcal F} done', saved: ' in $\\mathcal{F}$ done', formulas: 1 },
  { typed: ' is \\frac{a_{1}}{b} of it', saved: ' is $\\frac{a_{1}}{b}$ of it', formulas: 1 },
  { typed: ' is \\frac a}{b} of it', saved: ' is $\\frac{a}{b}$ of it', formulas: 1 },
  { typed: ' has\\footnote{a note} ok', formulas: 0 },
];

/** `\cite{key}` and `\ref{label}` typed with their closing brace: the command as typed. */
const KEYS: Row[] = [
  { typed: ' See~\\cite{knuth1984} C-done.' },
  { typed: ' See~\\cite{danezis2004} and \\emph{key} and \\textbf{bold} and $x^2+y$ too.' },
  { typed: ' in~\\ref{sec:intro} and \\citep{knuth1984,chaum1981} ok' },
];

test('INV-FIX-D: math typed inside emphasis after undo saves as a formula', async ({ browser }) => {
  const { page, email } = await person(browser, 'pages-typed-latex-mark-undo');
  await open(page, email, 'Pages math in emphasis after undo');
  const atTern = (text: string) => change(MAIN, about('Tern'), after('Tern', text));
  await clickAfterWord(page, 'Tern');
  await page.keyboard.type(' is \\emph{a measured rate} and', { delay: 300 });
  await savedAs(page, atTern(' is \\emph{a measured rate} and'));
  await page.keyboard.press('ControlOrMeta+Z');
  await savedAs(page, atTern(' is \\emph{a measured rate}'));
  await clickAfterWord(page, 'measured');
  await page.keyboard.type(' $x \\le y$', { delay: 50 });
  await savedAs(page, atTern(' is \\emph{a measured $x \\le y$ rate}'));
  await expect(page.locator(`${GALLEY} em .pw-m-i`)).toHaveCount(1);
});

// F24-NORM: the paper's `\norm` (a body of `\lVert … \rVert`) typed in prose was kept as a command
// in the text, and `\norm{x}` was saved raw, outside `$`, which TeX refuses.
test('F24-NORM: a maths macro of the paper typed in prose saves as a formula', async ({
  browser,
}) => {
  const { page, email } = await person(browser, 'pages-typed-latex-norm');
  await open(page, email, 'Pages norm typed in prose');
  const atSkua = (text: string) => change(MAIN, about('Skua'), after('Skua', text));
  await clickAfterWord(page, 'Skua');
  const before = await page.locator(FORMULAS).count();
  const typed = ' of \\norm{x} done';
  await keysArrive(page, typed.length, () => page.keyboard.type(typed, { delay: 50 }));
  await savedAs(page, atSkua(' of $\\norm{x}$ done'));
  await expect(page.locator(FORMULAS)).toHaveCount(before + 1);
});

test('INV-FIX-D: keyboard undo keeps an unknown command literal and buildable', async ({
  browser,
}) => {
  const { page, email } = await person(browser, 'pages-typed-latex-unknown-undo');
  await open(page, email, 'Pages undo unknown command');
  const atWren = (text: string) => change(MAIN, about('Wren'), after('Wren', text));
  await clickAfterWord(page, 'Wren');
  await page.keyboard.type(' with \\foo ', { delay: 120 });
  await savedAs(page, atWren(' with \\textbackslash{}foo '));
  await page.keyboard.press('ControlOrMeta+Z');
  await savedAs(page, atWren(' with \\textbackslash{}foo'));

  await expect(page.locator(GALLEY)).toBeFocused();
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect
    .poll(
      async () => {
        const res = await page.request.get(`/projects/${projectOf(page)}/builds`);
        const { latest } = (await res.json()) as {
          latest: { status: string; stale: boolean } | null;
        };
        return latest?.stale ? 'stale' : latest?.status;
      },
      { timeout: 15_000 },
    )
    .toBe('succeeded');
});

for (const delay of [50, 300]) {
  const title = `typed LaTeX saves the bytes typed, at ${delay} ms a key`;
  const tag = delay === 300 ? ['@extended'] : [];
  test(title, { tag }, async ({ browser }) => {
    test.setTimeout(900_000);
    const { page, email } = await person(browser, `pages-typed-latex-${delay}`);
    await open(page, email, `Pages typed latex ${delay}`);
    let want = await exported(page);
    expect(want).toBe(MAIN);
    const birds = [...BIRDS];
    /** Type `text` after the next bird's name, a key every `delay` ms. */
    const typeAt = async (text: string) => {
      const bird = birds.shift()!;
      await clickAfterWord(page, bird);
      await keysArrive(page, text.length, () => page.keyboard.type(text, { delay }));
      return bird;
    };
    /** The rows typed, and each saved as it should be. */
    const rows = async (all: Row[]) => {
      for (const row of all) {
        const before = await page.locator(FORMULAS).count();
        const bird = await typeAt(row.typed);
        want = change(want, about(bird), after(bird, row.saved ?? row.typed));
        await savedAs(page, want);
        if (row.formulas !== undefined)
          await expect(page.locator(FORMULAS)).toHaveCount(before + row.formulas);
        await expect(cite(page)).toBeHidden();
      }
    };

    await test.step('a $ open: one formula of everything to the closing $', () => rows(DOLLARS));

    await test.step('undo after a typed formula gives back the text as typed', async () => {
      const bird = await typeAt(' has $x \\le y$');
      const made = change(want, about(bird), after(bird, ' has $x \\le y$'));
      await savedAs(page, made);
      await page.keyboard.press('ControlOrMeta+Z');
      want = change(want, about(bird), after(bird, ' has \\$x \\textbackslash{}le y\\$'));
      await savedAs(page, want);
    });

    await test.step('outside a $, a space or a brace completes a command', () => rows(HABITS));

    await test.step('\\cite{key} typed with its brace is the citation as typed', async () => {
      await rows(KEYS);
      // A key the bibliography has is drawn as one; one it has not is drawn as TeX prints it.
      const cites = page.locator(`${GALLEY} .pw-cite`);
      await expect(cites.filter({ hasText: '[?]' })).toHaveCount(1);
    });

    await test.step('Escape puts the list of keys away and keeps what was typed', async () => {
      const bird = await typeAt(' See~\\cite{kn');
      await expect(keys(page).getByRole('option')).toHaveText([/^knuth1984/]);
      await page.keyboard.press('Escape');
      await expect(keys(page)).toBeHidden();
      await page.keyboard.type('uth1984} ok', { delay });
      want = change(want, about(bird), after(bird, ' See~\\cite{knuth1984} ok'));
      await savedAs(page, want);
    });

    await test.step('a key chosen from the list is the citation', async () => {
      const bird = await typeAt(' See~\\cite{kn');
      await expect(keys(page).getByRole('option')).toHaveText([/^knuth1984/]);
      await page.keyboard.press('Enter');
      await page.keyboard.type(' ok', { delay });
      want = change(want, about(bird), after(bird, ' See~\\cite{knuth1984} ok'));
      await savedAs(page, want);
    });

    await test.step('the citation window cancelled leaves LaTeX, never \\textbackslash{}cite', async () => {
      const bird = await typeAt(' See \\cite');
      await expect(list(page).getByRole('option', { selected: true })).toHaveAttribute(
        'data-command',
        'cite',
      );
      await page.keyboard.press('Enter');
      await expect(cite(page)).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(cite(page)).toBeHidden();
      await expect(page.locator(GALLEY)).toBeFocused();
      await page.keyboard.type(' ok', { delay });
      want = change(want, about(bird), after(bird, ' See \\cite{} ok'));
      await savedAs(page, want);
    });

    await test.step('what is kept as text says so, and goes on saying so, with an Undo', async () => {
      // An environment: the notice names all of it, and stays while the sentence goes on.
      let bird = await typeAt(' next. \\begin{itemize}');
      await expect(said(page)).toContainText(KEPT('\\begin{itemize}'));
      await page.keyboard.press('Escape');
      await page.keyboard.type(' tail.', { delay });
      await expect(said(page)).toContainText(KEPT('\\begin{itemize}'));
      await expect(undo(page)).toBeVisible();
      want = change(
        want,
        about(bird),
        after(bird, ' next. \\textbackslash{}begin\\{itemize\\} tail.'),
      );
      await savedAs(page, want);

      // Undo in the notice removes the literal command after more text was typed.
      bird = await typeAt(' with \\foo bar');
      await expect(said(page)).toContainText(KEPT('\\foo'));
      await savedAs(page, change(want, about(bird), after(bird, ' with \\textbackslash{}foo bar')));
      await expect(undo(page)).toHaveAccessibleName('Undo: remove \\foo');
      await undo(page).click();
      want = change(want, about(bird), after(bird, ' with  bar'));
      await savedAs(page, want);
      await expect(said(page)).toHaveText('Removed typed text: \\foo');
      await expect(page.locator(GALLEY)).toBeFocused();

      bird = await typeAt(' in \\textcolor{red} ink');
      await expect(said(page)).toContainText(KEPT('\\textcolor'));
      want = change(want, about(bird), after(bird, ' in \\textbackslash{}textcolor\\{red\\} ink'));
      await savedAs(page, want);

      // The caret in another paragraph: the notice has gone.
      await clickAfterWord(page, birds[0]!);
      await expect(said(page)).toBeEmpty();
    });

    await test.step('a $ nothing closes is text, and the page says so when the paragraph is left', async () => {
      const bird = await typeAt(' costs $5 for \\alpha units');
      want = change(want, about(bird), after(bird, ' costs \\$5 for \\textbackslash{}alpha units'));
      await savedAs(page, want);
      await clickAfterWord(page, birds[0]!);
      await expect(said(page)).toContainText('Typed as text: $5 for \\alpha units');
    });

    // Nothing the testers saw is in the file.
    const text = await exported(page);
    expect(text).not.toContain('\\textbackslash{}cite');
    expect(text).not.toContain('{}\\{\\}');
  });
}
