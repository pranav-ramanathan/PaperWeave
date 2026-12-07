// Pages, the toolbar's inserts at the caret (G1-F6). Every tool acts where the person's caret is
// on the page, as it was when the keyboard left the text: by a click on the toolbar, or by
// Shift+Tab to the toolbar and Enter. What is inserted lands there in the saved file, the keyboard
// is back in the text just after it (what is typed next follows it), and it is said. The
// shortcuts the toolbar advertises do the same from the page.
//
// The bytes checked are the paper's own, as its export gives them once the editor says they are
// saved: not what the page draws. Runs only where the web server was started with PAGES=1
// (README.md, "Test slots").
import { expect, type Page, test } from '@playwright/test';
import { readZip } from '../../packages/server/src/archive';
import { person, pointAfter, run, selectWord } from './helpers';
import { signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');
test.use({ viewport: { width: 1280, height: 900 } });

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;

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

/** The words the caret is put after, one paragraph each, all on page 2. */
const BIRDS = ['Kestrel', 'Heron', 'Plover', 'Wren', 'Osprey', 'Swift', 'Tern', 'Gannet'];
const MORE = ['Petrel', 'Puffin', 'Raven', 'Egret', 'Finch', 'Linnet', 'Siskin'];
/** A paragraph that ends in a word of its own. */
const LAST = 'The list of sites ends at Bunting';
/** A paragraph that holds `bird` once, in its middle. */
const about = (bird: string, i: number) =>
  `The record for the ${bird} site shows ${prose(100 + i, 9).toLowerCase()}`;

const MAIN = [
  '\\documentclass[11pt]{article}',
  '\\begin{document}',
  '',
  '\\begin{abstract}',
  'We present a study of how a measured signal behaves at many sites.',
  '\\end{abstract}',
  '',
  '\\section{Introduction}',
  '\\label{sec:intro}',
  '',
  ...[1, 2, 3, 4, 5].flatMap((i) => [prose(i, 100), '']),
  '\\section{Results}',
  '\\label{sec:results}',
  '',
  ...[...BIRDS, ...MORE].flatMap((bird, i) => [about(bird, i), '']),
  LAST,
  '',
  ...[7, 8, 9].flatMap((i) => [prose(i, 110), '']),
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
  // The view drawn before the look came is marked before the look reaches the page: the one
  // drawn in the look is the one without the mark.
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
  await expect(page.locator(GALLEY)).toContainText('Siskin');
  await page.evaluate(() => document.fonts.ready.then(() => null));
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
  const pages: Record<string, string | null> = {};
  for (const bird of [...BIRDS, ...MORE]) pages[bird] = await pageOf(page, bird);
  expect(pages, 'every bird is on page 2').toEqual(
    Object.fromEntries([...BIRDS, ...MORE].map((b) => [b, '2'])),
  );
}

/** The page (its sheet's number) a word is drawn on. */
const pageOf = (page: Page, word: string) =>
  page.evaluate(
    ([galley, w]) => {
      const walker = document.createTreeWalker(document.querySelector(galley)!, 4);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const i = n.textContent!.indexOf(w);
        if (i < 0) continue;
        n.parentElement!.scrollIntoView({ block: 'center' });
        const range = document.createRange();
        range.setStart(n, i);
        range.setEnd(n, i + w.length);
        const r = range.getBoundingClientRect();
        const y = r.top + r.height / 2;
        for (const sheet of document.querySelectorAll<HTMLElement>('.pg-sheet')) {
          const s = sheet.getBoundingClientRect();
          if (y >= s.top && y <= s.bottom) return sheet.dataset.page ?? null;
        }
        return null;
      }
      return null;
    },
    [GALLEY, word] as const,
  );

/** The text just before the caret in the page, and whether it is a caret (nothing selected). */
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

/**
 * Where the last press in the text was made. The editor counts a person's double and triple
 * clicks by the place on the screen and the time (ProseMirror: a press within 10 px and 500 ms of
 * the last), not by what is under the pointer. Each word is scrolled to the middle of the window
 * before it is pressed, so the presses of quick steps all land on one spot: on a fast machine
 * (CI) a third press within the half second was a triple click, and selected the whole paragraph.
 */
const lastPress = new WeakMap<Page, { x: number; y: number }>();

/** A click just after `word`, on page 2, and the caret is there. */
async function clickAfterWord(page: Page, word: string) {
  const at = await pointAfter(page, GALLEY, word);
  const was = lastPress.get(page);
  if (was && Math.hypot(at.x - was.x, at.y - was.y) < 10) {
    // A press on the paragraph's first letter first, away from the last press: then the press
    // after the word is a click of its own, as a person's next click would be.
    const start = await page.evaluate(({ x, y }) => {
      // The first letter of the paragraph, where it is drawn.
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
    expect(
      Math.hypot(start!.x - at.x, start!.y - at.y),
      'its first letter is away',
    ).toBeGreaterThan(10);
    await page.mouse.click(start!.x, start!.y);
  }
  await page.mouse.click(at.x, at.y);
  lastPress.set(page, at);
  await expect(page.locator(GALLEY)).toBeFocused();
  await expect.poll(async () => (await beforeCaret(page))?.text.endsWith(word)).toBe(true);
}

/** From the text, Shift+Tab to the toolbar, along it to `tool`, and Enter (the keyboard's path). */
async function toolByKeyboard(page: Page, tool: string) {
  const toolbar = page.getByRole('toolbar', { name: 'Editor tools' });
  const inToolbar = () => toolbar.evaluate((bar) => bar.contains(document.activeElement));
  for (let presses = 0; !(await inToolbar()); presses++) {
    expect(presses, 'Shift+Tab reaches the toolbar from the text').toBeLessThan(8);
    await page.keyboard.press('Shift+Tab');
  }
  const named = () =>
    page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      return el?.querySelector('.sr-only')?.textContent ?? el?.textContent ?? '';
    });
  await page.keyboard.press('Home');
  const tools = await toolbar.locator('button:not(:disabled)').count();
  for (let moves = 0; (await named()) !== tool; moves++) {
    expect(moves, `${tool} is on the toolbar`).toBeLessThan(tools);
    await page.keyboard.press('ArrowRight');
  }
  await page.keyboard.press('Enter');
}

/**
 * Hold back the browser's word that the selection moved (`selectionchange`) from the editor, or
 * let it through again. Taken on the window, before the document's listeners hear it.
 */
const unheard = (page: Page, on: boolean) =>
  page.evaluate((hold) => {
    const w = window as unknown as { __unheard?: (e: Event) => void };
    if (hold && !w.__unheard) {
      w.__unheard = (e) => e.stopImmediatePropagation();
      window.addEventListener('selectionchange', w.__unheard, true);
    } else if (!hold && w.__unheard) {
      window.removeEventListener('selectionchange', w.__unheard, true);
      delete w.__unheard;
    }
  }, on);

/**
 * Have the page laid out again now, as it is when a face it draws with arrives (view.ts
 * `fontsChanged`: after the next paint, in a task of its own). Resolves once that task has run:
 * it is queued, in the frame, before this one's.
 */
const layOutAgain = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((done) => {
        document.fonts.dispatchEvent(new Event('loadingdone'));
        requestAnimationFrame(() => setTimeout(done));
      }),
  );

/** The note the toolbar reads out. */
const said = (page: Page) => page.getByRole('toolbar', { name: 'Editor tools' }).locator('.note');

type Way = 'mouse' | 'keyboard';

/** Open a tool's window at the caret: from the toolbar by `way`. The caret is already placed. */
async function ask(page: Page, way: Way, tool: string) {
  if (way === 'mouse')
    await page
      .getByRole('toolbar', { name: 'Editor tools' })
      .getByRole('button', { name: tool, exact: true })
      .click();
  else await toolByKeyboard(page, tool);
}

/** Place the caret by `way` after `word`: a click, or for the keyboard a click then the text's own keys. */
async function caretAfter(page: Page, way: Way, word: string) {
  if (way === 'mouse') return clickAfterWord(page, word);
  // The keyboard's path starts in the text: the caret is moved there by keys, End then back.
  await clickAfterWord(page, word);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await beforeCaret(page))?.text.endsWith(word)).toBe(true);
}

async function insertEquation(page: Page, way: Way, latex: string) {
  const box = page.getByRole('dialog', { name: 'Insert an equation' });
  await expect(box.getByLabel('In the line')).toBeChecked();
  await box.getByLabel('LaTeX').fill(latex);
  const insert = box.getByRole('button', { name: 'Insert' });
  if (way === 'mouse') await insert.click();
  else await insert.press('Enter');
  await expect(box).toBeHidden();
}

async function insertCitation(page: Page) {
  const box = page.getByRole('dialog', { name: 'Insert a citation' });
  await box.getByLabel(/^Find an entry/).fill('knuth');
  await expect(box.getByRole('option')).toHaveText([/^knuth1984: /]);
  await page.keyboard.press('Enter');
  await expect(box).toBeHidden();
}

async function insertReference(page: Page) {
  const box = page.getByRole('dialog', { name: 'Insert a reference' });
  await box.getByLabel('Find a label').fill('sec:intro');
  await expect(box.getByRole('option')).toHaveText([/^sec:intro/]);
  await page.keyboard.press('Enter');
  await expect(box).toBeHidden();
}

async function insertFigure(page: Page, way: Way, caption: string) {
  const box = page.getByRole('dialog', { name: 'Insert a figure' });
  await expect(box.getByRole('combobox')).toHaveValue('');
  await box.getByLabel('Caption').fill(caption);
  const insert = box.getByRole('button', { name: 'Insert' });
  if (way === 'mouse') await insert.click();
  else await insert.press('Enter');
  await expect(box).toBeHidden();
}

/** The next words, typed straight after a window closed: the saved text says where they went. */
const typeOn = (page: Page, words: string) => page.keyboard.type(words);

/** The paragraph about `bird`, as the file has it. */
const para = (bird: string) => {
  const i = [...BIRDS, ...MORE].indexOf(bird);
  return about(bird, i);
};
/** `text` with `bird`'s paragraph changed by `change`. */
const change = (text: string, bird: string, to: (p: string) => string) => {
  const p = para(bird);
  expect(text.split(p).length - 1, `the paragraph about ${bird} is in the file once`).toBe(1);
  return text.replace(p, to(p));
};
const after = (bird: string, put: string) => (p: string) => p.replace(bird, `${bird}${put}`);
const FIGURE = (caption: string, label: string) =>
  [
    '\\begin{figure}[t]',
    '  \\centering',
    `  \\caption{${caption}}`,
    `  \\label{fig:${label}}`,
    '\\end{figure}',
  ].join('\n');

/**
 * The file is saved as `want`: the paper's export gives it, and the editor says its edits are
 * saved. (Not helpers.ts `typingSaved`: in Pages a note about the page's fonts is a status too.)
 */
async function savedAs(page: Page, want: string) {
  await expect.poll(() => exported(page), { timeout: 15_000 }).toBe(want);
  await expect(page.locator('.editor-bar > [role="status"][data-state]')).toHaveText(
    'All edits saved.',
    {
      timeout: 15_000,
    },
  );
}

// Each step works on a paragraph above the last one's. A click moves the caret out of the
// paragraph just typed in, which is then broken into lines again (it may gain one); what is below
// it moves down as the press lands, and the press becomes a drag. Above it, nothing moves.
for (const way of ['mouse', 'keyboard'] as const)
  test(`${way}: Figure, Emphasise, Reference, Citation and Equation act at the caret on page 2, and typing goes on after`, async ({
    browser,
  }) => {
    test.setTimeout(360_000);
    const { page, email } = await person(browser, `pages-insert-${way}`);
    await open(page, email, `Pages insert ${way}`);
    let want = await exported(page);
    expect(want).toBe(MAIN);

    // A figure: after the paragraph, and the caret in a new paragraph after it (G1-F17), not at
    // the start of the next one, which may be a heading.
    await caretAfter(page, way, 'Osprey');
    await ask(page, way, 'Figure');
    await insertFigure(page, way, `Osprey ${way}`);
    await typeOn(page, 'Next ');
    want = change(
      want,
      'Swift',
      (p) => `${FIGURE(`Osprey ${way}`, `osprey-${way}`)}\n\nNext \n\n${p}`,
    );
    await savedAs(page, want);
    await expect(said(page)).toHaveText('Figure inserted.');

    // Emphasis, on a word selected inside one paragraph; the keyboard is back in the text.
    // From the keyboard, Shift+Tab can take the keyboard away before the browser has told the
    // editor where Shift+Arrow put the selection (`selectionchange` comes in a task of its own;
    // CI saw it, and Emphasise found nothing selected). That moment is made certain here: the
    // word is held back from the editor until the toolbar has the keyboard.
    if (way === 'mouse') await selectWord(page, GALLEY, 'Wren');
    else {
      await caretAfter(page, way, 'Wren');
      await unheard(page, true);
      for (let i = 0; i < 'Wren'.length; i++) await page.keyboard.press('Shift+ArrowLeft');
    }
    await expect.poll(() => page.evaluate(() => getSelection()!.toString())).toBe('Wren');
    await ask(page, way, 'Emphasise');
    if (way === 'keyboard') await unheard(page, false);
    await expect(page.locator(GALLEY)).toBeFocused();
    want = change(want, 'Wren', (p) => p.replace('Wren', '\\emph{Wren}'));
    await savedAs(page, want);

    // A reference. What is typed straight after it follows it.
    await caretAfter(page, way, 'Plover');
    await ask(page, way, 'Reference');
    await insertReference(page);
    await typeOn(page, ' kept');
    want = change(want, 'Plover', after('Plover', '\\ref{sec:intro} kept'));
    await savedAs(page, want);
    await expect(said(page)).toHaveText('Reference inserted.');

    // A citation.
    await caretAfter(page, way, 'Heron');
    await ask(page, way, 'Citation');
    await insertCitation(page);
    await typeOn(page, ' kept');
    want = change(want, 'Heron', after('Heron', '\\cite{knuth1984} kept'));
    await savedAs(page, want);
    await expect(said(page)).toHaveText('Citation inserted.');

    // An equation in the line.
    await caretAfter(page, way, 'Kestrel');
    await ask(page, way, 'Equation');
    await insertEquation(page, way, 'x^2');
    await typeOn(page, ' kept');
    want = change(want, 'Kestrel', after('Kestrel', '$x^2$ kept'));
    await savedAs(page, want);
    await expect(said(page)).toHaveText('Equation inserted.');
  });

test('a Table shortcut just after closing Figure opens its own dialog', async ({ browser }) => {
  const { page, email } = await person(browser, 'pages-float-reopen');
  await open(page, email, 'Pages float reopen');
  await clickAfterWord(page, 'Petrel');
  await page.keyboard.press('ControlOrMeta+Alt+g');
  const figure = page.getByRole('dialog', { name: 'Insert a figure' });
  await expect(figure).toBeVisible();
  await figure.evaluate((node, selector) => {
    // The close event is queued. Deliver the shortcut before the old request can receive it.
    (node as HTMLDialogElement).close();
    const mac = navigator.platform.includes('Mac');
    document.querySelector(selector)!.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 't',
        code: 'KeyT',
        altKey: true,
        ctrlKey: !mac,
        metaKey: mac,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, GALLEY);
  const table = page.getByRole('dialog', { name: 'Insert a table' });
  await expect(table).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(table).toBeHidden();
  await expect(page.locator(GALLEY)).toBeFocused();
  await expect.poll(async () => (await beforeCaret(page))?.text.endsWith('Petrel')).toBe(true);
  await savedAs(page, MAIN);
});

test('the shortcuts the toolbar advertises work on the page, at the caret', async ({ browser }) => {
  test.setTimeout(360_000);
  const { page, email } = await person(browser, 'pages-insert-keys');
  await open(page, email, 'Pages insert keys');
  let want = await exported(page);
  expect(want).toBe(MAIN);

  // A paragraph just opened with Enter is not in the file until something is typed in it: an
  // insert there is refused, and said, not put somewhere near. Once typed in, it goes in.
  await clickAfterWord(page, 'Bunting');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ControlOrMeta+Shift+E');
  await expect(said(page)).toHaveText(
    'The new paragraph is not in the paper until something is typed in it. Type in it first, then try again.',
  );
  await expect(page.getByRole('dialog', { name: 'Insert an equation' })).toBeHidden();
  await page.keyboard.type('Fresh words ');
  await page.keyboard.press('ControlOrMeta+Shift+E');
  await insertEquation(page, 'keyboard', 'y');
  await typeOn(page, ' end.');
  expect(want.split(LAST).length).toBe(2);
  want = want.replace(LAST, `${LAST}\n\nFresh words $y$ end.`);
  await savedAs(page, want);

  // Mod+F: the find bar, with the keyboard in it.
  await clickAfterWord(page, 'Puffin');
  await page.keyboard.press('ControlOrMeta+F');
  await expect(
    page
      .getByRole('search', { name: 'Find and replace in the text' })
      .getByRole('searchbox', { name: 'Find' }),
  ).toBeFocused();
  await page.keyboard.press('Escape');
  // Put away, it no longer pushes the page down: the next press is measured on the page as it stays.
  await expect(page.getByRole('search', { name: 'Find and replace in the text' })).toBeHidden();

  // The tools with a window: each opens it, and Escape gives the keyboard back to the text where
  // it was, with nothing changed.
  // (One press: presses on one place in quick turn are a double and a triple click.)
  await clickAfterWord(page, 'Petrel');
  for (const [keys, name] of [
    ['ControlOrMeta+Alt+F', 'Insert a footnote'],
    ['ControlOrMeta+Alt+G', 'Insert a figure'],
    ['ControlOrMeta+Alt+T', 'Insert a table'],
    ['ControlOrMeta+Alt+1', 'Insert a heading'],
  ] as const) {
    await page.keyboard.press(keys);
    const box = page.getByRole('dialog', { name });
    await expect(box, `${keys} opens "${name}"`).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(box).toBeHidden();
    await expect(page.locator(GALLEY)).toBeFocused();
    await expect.poll(async () => (await beforeCaret(page))?.text.endsWith('Petrel')).toBe(true);
  }
  await savedAs(page, want);

  // Mod+B and Mod+I: bold and emphasis, on a selected word. The bold one is selected while the
  // page is laid out again (as faces arriving, a build settling or the far pages being broken do,
  // at any moment) before the editor has heard where Shift+Arrow took the selection: on a loaded
  // machine Mod+B once bolded "annet" of "Gannet". Both are made certain here.
  await clickAfterWord(page, 'Gannet');
  await unheard(page, true);
  for (let i = 0; i < 'Gannet'.length; i++) await page.keyboard.press('Shift+ArrowLeft');
  await layOutAgain(page);
  await expect.poll(() => page.evaluate(() => getSelection()!.toString())).toBe('Gannet');
  await page.keyboard.press('ControlOrMeta+B');
  await unheard(page, false);
  want = change(want, 'Gannet', (p) => p.replace('Gannet', '\\textbf{Gannet}'));
  await savedAs(page, want);
  await clickAfterWord(page, 'Tern');
  for (let i = 0; i < 'Tern'.length; i++) await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('ControlOrMeta+I');
  want = change(want, 'Tern', (p) => p.replace('Tern', '\\emph{Tern}'));
  await savedAs(page, want);

  // Mod+Alt+R: a reference.
  await clickAfterWord(page, 'Swift');
  await page.keyboard.press('ControlOrMeta+Alt+R');
  await insertReference(page);
  await typeOn(page, ' five');
  want = change(want, 'Swift', after('Swift', '\\ref{sec:intro} five'));
  await savedAs(page, want);

  // Alt+C: a citation (where Alt leaves the key as it is). Pressed straight after presses on
  // two other words, as fast steps on CI did: each on the same spot of the screen, all within half
  // a second. Each must still be a click of its own (`lastPress`).
  await clickAfterWord(page, 'Tern');
  await clickAfterWord(page, 'Swift');
  await clickAfterWord(page, 'Wren');
  await page.keyboard.press('Alt+c');
  await insertCitation(page);
  await typeOn(page, ' four');
  want = change(want, 'Wren', after('Wren', '\\cite{knuth1984} four'));
  await savedAs(page, want);

  // Mod+Alt+K: a citation.
  await clickAfterWord(page, 'Plover');
  await page.keyboard.press('ControlOrMeta+Alt+K');
  await insertCitation(page);
  await typeOn(page, ' three');
  want = change(want, 'Plover', after('Plover', '\\cite{knuth1984} three'));
  await savedAs(page, want);

  // Alt+=: an equation.
  await clickAfterWord(page, 'Heron');
  await page.keyboard.press('Alt+=');
  await insertEquation(page, 'keyboard', 'c');
  await typeOn(page, ' two');
  want = change(want, 'Heron', after('Heron', '$c$ two'));
  await savedAs(page, want);

  // Mod+Shift+E: an equation.
  await clickAfterWord(page, 'Kestrel');
  await page.keyboard.press('ControlOrMeta+Shift+E');
  await insertEquation(page, 'keyboard', 'a+b');
  await typeOn(page, ' one');
  want = change(want, 'Kestrel', after('Kestrel', '$a+b$ one'));
  await savedAs(page, want);
});
