// Pages: copy and paste keep what the page made (G1-F21; the second G1 run's phd-student N2 and N7).
//
// - Copy and cut on the page put the selection's LaTeX on the clipboard beside its words
//   (`application/x-paperweave-latex`), and paste into Pages gives the same commands back, byte
//   for byte: `\ref`, `\cite`, an inline formula, the paper's own macro, `\emph`. Not their words.
// - `text/plain` is what a reader sees ("Section 1", "[1]", a formula's LaTeX), for other apps.
// - Pasted into Source, what Pages copied is its LaTeX, not what the page printed.
// - An insert (Reference, Citation, Equation, Figure) replaces what is selected, in one undo step.
// - HTML from outside the app stays as it was: its words, escaped.
//
// The bytes checked are the paper's own, as its export gives them once the editor says they are
// saved: not what the page draws. Runs only where the web server was started with PAGES=1
// (README.md, "Test slots").
import { expect, type Browser, type Page, test } from '@playwright/test';
import { readZip } from '../../packages/server/src/archive';
import { atRest, person, pointAfter, run, selectWord } from './helpers';
import { signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');
test.use({ viewport: { width: 1280, height: 900 } });

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;

/** The stretch that is moved: a space, then a sentence with every kind of atom the page makes. */
const SENTENCE =
  ' Section~\\ref{sec:method} and Section~\\ref{sec:results} hold, as~\\cite{knuth1984} showed $x^2+1$ and \\sys{} with \\emph{very} well.';

const MAIN = [
  '\\documentclass{article}',
  '\\newcommand{\\sys}{Foo}',
  '\\begin{document}',
  '',
  '\\section{Method}\\label{sec:method}',
  '',
  'Opening words of the method.',
  '',
  '\\section{Results}\\label{sec:results}',
  '',
  `Moved:${SENTENCE}`,
  '',
  'The target paragraph ends here.',
  '',
  'Alpha one is here.',
  '',
  'Beta two is here.',
  '',
  'Gamma three is here.',
  '',
  'Delta four is here.',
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
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await signInWithPaper(page, email, `${who} ${run}`, [
    { path: 'main.tex', text: MAIN },
    { path: 'refs.bib', text: BIB },
  ]);
  await expect(page.locator(GALLEY)).toBeVisible();
  await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 180_000 });
  await atRest(page);
  await expect(page.locator(GALLEY)).toContainText('Delta four is here.');
  // What the build printed has reached the page: the citation is its number, the macro its text.
  await expect(page.locator(GALLEY)).toContainText('showed');
  await expect(page.locator(GALLEY)).toContainText('[1]');
  await expect(page.locator(GALLEY)).toContainText('Foo with very well');
  expect(await exported(page)).toBe(MAIN);
  return page;
}

/** The text before the caret in its block, and whether it is a caret. */
const beforeCaret = (page: Page) =>
  page.evaluate(() => {
    const sel = getSelection()!;
    if (!sel.focusNode) return null;
    const block = (
      sel.focusNode instanceof Element ? sel.focusNode : sel.focusNode.parentElement
    )!.closest('p, h2, h3, h4, li');
    if (!block) return null;
    const range = document.createRange();
    range.setStart(block, 0);
    range.setEnd(sel.focusNode, sel.focusOffset);
    return { text: range.toString(), collapsed: sel.isCollapsed };
  });

/** A click just after `word`, and the caret there. */
async function clickAfterWord(page: Page, word: string) {
  const at = await pointAfter(page, GALLEY, word);
  await page.mouse.click(at.x, at.y);
  await expect(page.locator(GALLEY)).toBeFocused();
  await expect.poll(async () => (await beforeCaret(page))?.text.endsWith(word)).toBe(true);
}

/** Select from just after `from` to just after `to`: a click, then a click with Shift held. */
async function selectBetween(page: Page, from: string, to: string) {
  await clickAfterWord(page, from);
  const at = await pointAfter(page, GALLEY, to);
  await page.keyboard.down('Shift');
  await page.mouse.click(at.x, at.y);
  await page.keyboard.up('Shift');
  await expect
    .poll(() => page.evaluate(() => getSelection()!.toString()), {
      message: `${from} to ${to} is selected`,
    })
    .toMatch(new RegExp(`${to.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
}

/** Record what the page puts on the clipboard at the next copy or cut. */
const listen = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __clip?: Record<string, string> };
    for (const type of ['copy', 'cut'])
      document.addEventListener(type, (e) => {
        const d = (e as ClipboardEvent).clipboardData!;
        w.__clip = {
          type: e.type,
          plain: d.getData('text/plain'),
          html: d.getData('text/html'),
          latex: d.getData('application/x-paperweave-latex'),
        };
      });
  });
const clip = (page: Page) =>
  page.evaluate(() => (window as unknown as { __clip?: Record<string, string> }).__clip ?? null);

test('cut and paste a sentence keep its commands byte for byte; copy gives the printed words; Source gets the LaTeX', async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const page = await open(browser, 'pages-clipboard-move');
  await listen(page);

  // Copy: the LaTeX of the stretch is on the clipboard, and its words are what the page prints.
  await selectBetween(page, 'Moved:', 'well.');
  await page.keyboard.press('ControlOrMeta+c');
  await expect.poll(() => clip(page)).not.toBeNull();
  const copied = (await clip(page))!;
  expect(copied.latex).toBe(SENTENCE);
  expect(copied.plain).toBe(
    ' Section 1 and Section 2 hold, as [1] showed $x^2+1$ and Foo with very well.',
  );
  await savedAs(page, MAIN);

  // Cut it, and paste it into the next paragraph: the same commands, not their words.
  await page.keyboard.press('ControlOrMeta+x');
  await savedAs(page, MAIN.replace(SENTENCE, ''));
  await clickAfterWord(page, 'The target');
  await page.keyboard.press('ControlOrMeta+v');
  const moved = MAIN.replace(SENTENCE, '').replace(
    'The target paragraph',
    `The target${SENTENCE} paragraph`,
  );
  await savedAs(page, moved);

  // Undo takes the paste back in one step.
  await page.keyboard.press('ControlOrMeta+z');
  await savedAs(page, MAIN.replace(SENTENCE, ''));
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await savedAs(page, moved);

  // Pasted into Source, it is the LaTeX.
  await page.keyboard.press('ControlOrMeta+Shift+L');
  const code = page.locator('.editor .cm-content');
  await expect(code).toBeVisible();
  const end = await pointAfter(page, '.editor .cm-content', 'Beta two is here.');
  await page.mouse.click(end.x, end.y);
  await page.keyboard.press('End');
  await page.keyboard.press('ControlOrMeta+v');
  await savedAs(page, moved.replace('Beta two is here.', `Beta two is here.${SENTENCE}`));
});

test('an outside HTML paste stays escaped words, and a paste of one paragraph of plain text does too', async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const page = await open(browser, 'pages-clipboard-outside');
  await clickAfterWord(page, 'Method');
  await page.locator(GALLEY).evaluate((galley) => {
    // Move the browser caret and paste in the same task, before selectionchange reaches the editor.
    const word = 'Alpha one';
    const walker = document.createTreeWalker(galley, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node && !node.textContent?.includes(word)) node = walker.nextNode();
    if (!node) throw new Error(`"${word}" is missing from the page`);
    getSelection()!.collapse(node, node.textContent!.indexOf(word) + word.length);
    const data = new DataTransfer();
    data.setData(
      'text/html',
      '<p>caf&eacute; <b>bold</b> \\ref{sec:method} \\cite{knuth1984} &lt;tag&gt; {x} $y$ 50%</p>',
    );
    data.setData('text/plain', 'café bold \\ref{sec:method} \\cite{knuth1984} <tag> {x} $y$ 50%');
    galley.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
  });
  await savedAs(
    page,
    MAIN.replace(
      'Alpha one is',
      'Alpha one' +
        'café bold \\textbackslash{}ref\\{sec:method\\} \\textbackslash{}cite\\{knuth1984\\} \\textless{}tag\\textgreater{} \\{x\\} \\$y\\$ 50\\%' +
        ' is',
    ),
  );
});

test('an insert replaces what is selected, in one undo step', async ({ browser }) => {
  test.setTimeout(420_000);
  const page = await open(browser, 'pages-clipboard-insert');
  const tool = (name: string) =>
    page
      .getByRole('toolbar', { name: 'Editor tools' })
      .getByRole('button', { name, exact: true })
      .click();
  let want = MAIN;

  // Reference over "Alpha".
  await selectWord(page, GALLEY, 'Alpha');
  await tool('Reference');
  const refs = page.getByRole('dialog', { name: 'Insert a reference' });
  await refs.getByLabel('Find a label').fill('sec:method');
  await expect(refs.getByRole('option')).toHaveText([/^sec:method/]);
  await page.keyboard.press('Enter');
  await expect(refs).toBeHidden();
  want = want.replace('Alpha one', '\\ref{sec:method} one');
  await savedAs(page, want);

  // One undo takes the reference out and gives the word back.
  await page.keyboard.press('ControlOrMeta+z');
  await savedAs(page, MAIN);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await savedAs(page, want);

  // Citation over "Beta".
  await selectWord(page, GALLEY, 'Beta');
  await tool('Citation');
  const cites = page.getByRole('dialog', { name: 'Insert a citation' });
  await cites.getByLabel(/^Find an entry/).fill('knuth');
  await expect(cites.getByRole('option')).toHaveText([/^knuth1984: /]);
  await page.keyboard.press('Enter');
  await expect(cites).toBeHidden();
  want = want.replace('Beta two', '\\cite{knuth1984} two');
  await savedAs(page, want);

  // Equation over "Gamma".
  await selectWord(page, GALLEY, 'Gamma');
  await tool('Equation');
  const maths = page.getByRole('dialog', { name: 'Insert an equation' });
  await maths.getByLabel('LaTeX').fill('a+b');
  await maths.getByRole('button', { name: 'Insert' }).click();
  await expect(maths).toBeHidden();
  want = want.replace('Gamma three', '$a+b$ three');
  await savedAs(page, want);

  // Figure over "Delta": the figure stands where the word was.
  await selectWord(page, GALLEY, 'Delta');
  await tool('Figure');
  const figure = page.getByRole('dialog', { name: 'Insert a figure' });
  await figure.getByLabel('Caption').fill('Four deltas');
  await figure.getByRole('button', { name: 'Insert' }).click();
  await expect(figure).toBeHidden();
  await expect.poll(() => exported(page), { timeout: 15_000 }).toContain('Four deltas');
  const saved = await exported(page);
  const placed =
    /\\begin\{figure\}\[t\]\n {2}\\centering\n {2}\\caption\{Four deltas\}\n {2}\\label\{fig:[\w-]+\}\n\\end\{figure\}/.exec(
      saved,
    );
  expect(placed, 'the figure is in the file').not.toBeNull();
  // It stands where the word was, in blank lines; the rest of the paragraph is what followed it.
  await savedAs(page, want.replace('Delta four is here.', `${placed![0]}\n\n four is here.`));
});
