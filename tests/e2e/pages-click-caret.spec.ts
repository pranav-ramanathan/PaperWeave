// Pages, a click acts on the lines the person saw (CLICK-CARET). `pages-typed-latex.spec.ts`
// failed one run in ten under load: after a click just after a word, the caret was after a word
// of the next paragraph. The cause was in the page, and a person meets it as lost text:
//
// - While a paragraph is typed in, its lines above the caret stay as they are, and it is broken
//   whole again once the caret leaves it (DESIGN 4.2). After a long typed `\citep{…}` became a
//   citation, or after some of what was typed was taken back, it is then a line shorter, and
//   every line below it moves up a line.
// - A press in another paragraph is the caret leaving. The editor hears of it a task after the
//   pointer went down: the lines moved from under the pointer inside the click. A second press
//   (a double click) selected a word a line below the one pressed on; a pointer moved a pixel
//   before it was let go dragged a selection over a line of text, and the next key replaced it.
// - A build that settles while the pointer is down did the same.
//
// Now the layout is not made again while a press is under way (view.ts, `pressOf`). Each test
// here presses as a person does, checks that the line pressed on is still under the pointer, and
// compares the saved file with what was typed. Runs only where the web server was started with
// PAGES=1 (README.md, "Test slots").
import { expect, type Page, test } from '@playwright/test';
import { readZip } from '../../packages/server/src/archive';
import { atRest, PAGES_STATUS, person, pointAfter, run, savedBytes } from './helpers';
import { signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');
test.use({ viewport: { width: 1280, height: 900 } });

const VIEW = '[data-testid="pages-view"]';
const ROOT = `${VIEW} .pg-root`;
const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;

/** The words the caret is put after, one paragraph each. */
const BIRDS = 'Kestrel Heron Plover Wren Scoter Fulmar Shearwater Skua Guillemot Puffin'.split(' ');
const about = (bird: string) => `${bird} is noted at the site on every visit.`;

const MAIN = [
  '\\documentclass[11pt]{article}',
  '\\begin{document}',
  '',
  '\\section{Introduction}',
  '\\label{sec:intro}',
  '',
  ...BIRDS.flatMap((bird) => [about(bird), '']),
  '\\end{document}',
  '',
].join('\n');

/**
 * What is typed after a bird's name: a few words, and a number too long for the rest of the first
 * line, which goes to a second. All but two of its digits are then taken back (`BACK`): what is
 * left would stand on the first line, but that line stays as it was typed while the caret is in
 * the paragraph, and the paragraph is a line longer than it needs.
 */
const KEPT = ' was seen, as 12';
const TYPED = `${KEPT}${'3456789012'.repeat(6)}`;
const BACK = TYPED.length - KEPT.length;

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;

/** The saved text of main.tex, as the paper's export gives it. */
async function exported(page: Page): Promise<string> {
  const res = await page.request.get(`/projects/${projectOf(page)}/export`);
  expect(res.status()).toBe(200);
  const { entries } = await readZip(new Uint8Array(await res.body()));
  return Buffer.from(entries.find((e) => e.path === 'main.tex')!.bytes).toString();
}

async function savedAs(page: Page, want: string) {
  await savedBytes(page, want, () => exported(page), { within: 15_000 });
  await expect(page.locator('.editor-bar > [role="status"][data-state]')).toHaveText(
    'All edits saved.',
    { timeout: 15_000 },
  );
}

/** The look of a paper's build, which the view asks for once there is one. */
const LOOK = /\/projects\/[0-9a-f-]+\/builds\/[0-9a-f-]+\/look$/;

/**
 * The paper, open in Pages, drawn in its own look and settled on its first build. What later
 * builds tell the page (their line maps and labels) is held back; gives how to let it through.
 */
async function open(page: Page, email: string, name: string) {
  let looked = false;
  await page.route(LOOK, async (route) => {
    const res = await route.fetch();
    if (res.status() === 200) {
      await page
        .locator(ROOT)
        .evaluateAll((roots) => roots.forEach((r) => r.setAttribute('data-before-look', '')));
      looked = true;
    }
    await route.fulfill({ response: res });
  });
  await signInWithPaper(page, email, `${name} ${run}`, [{ path: 'main.tex', text: MAIN }]);
  await expect
    .poll(() => looked, { message: 'the paper’s own look has come', timeout: 180_000 })
    .toBe(true);
  await expect(page.locator(`${ROOT}[data-before-look]`)).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator(GALLEY)).toContainText(BIRDS[BIRDS.length - 1]!);
  await page.evaluate(() => document.fonts.ready.then(() => null));
  await expect
    .poll(() => settledOn(page), { message: 'settled on the first build', timeout: 60_000 })
    .not.toBeNull();
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');

  // From here on no build settles the page, or has it draw its labels again, until the test lets
  // it: the paragraph typed in stays as it was typed until the caret leaves it, not until a build
  // happens to come first.
  let through = false;
  let release!: () => void;
  const let_ = new Promise<void>((r) => (release = r));
  const wait = async (route: { fallback(): Promise<void> }) => {
    if (!through) await let_;
    await route.fallback();
  };
  await page.route('**/projects/*/builds/*/lines', wait);
  await page.route('**/projects/*/builds/*/labels', wait);
  return () => {
    through = true;
    release();
  };
}

/** The build the page is settled on, or null while a newer one is still to settle. */
const settledOn = (page: Page) =>
  page.locator(ROOT).evaluate((root) => {
    const { settled, newest } = (root as HTMLElement).dataset;
    return settled && settled === newest ? settled : null;
  });

/** The text just before the caret in its paragraph, and whether it is a caret. */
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
    return { text: range.toString(), collapsed: sel.isCollapsed, selected: sel.toString() };
  });

/** Where a word's line is on the pages: its top, from the top of the text. */
const topOf = (page: Page, word: string) =>
  page.evaluate(
    ([sel, w]) => {
      const galley = document.querySelector(sel!)!;
      const walker = document.createTreeWalker(galley, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const i = n.textContent!.indexOf(w!);
        if (i < 0) continue;
        const range = document.createRange();
        range.setStart(n, i);
        range.setEnd(n, i + w!.length);
        return range.getBoundingClientRect().top - galley.getBoundingClientRect().top;
      }
      return null;
    },
    [GALLEY, word],
  );

/** The words of the paragraph under a point of the window, once the page has drawn two frames. */
const under = (page: Page, at: { x: number; y: number }) =>
  page.evaluate(async ({ x, y }) => {
    await new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)));
    return document.elementFromPoint(x, y)?.closest('p')?.textContent ?? null;
  }, at);

/**
 * `TYPED` typed after `bird` and taken back to `KEPT`: its paragraph is left a line longer than it
 * needs, and the caret is still in it. Gives the file as it then is, and where the line of
 * `next` (in the paragraph below) was before.
 */
async function typed(page: Page, bird = 'Scoter', next = 'Fulmar') {
  const below = await topOf(page, next);
  const at = await pointAfter(page, GALLEY, bird);
  await page.mouse.click(at.x, at.y);
  await expect(page.locator(GALLEY)).toBeFocused();
  await expect.poll(async () => (await beforeCaret(page))?.text).toBe(bird);
  await page.keyboard.type(TYPED, { delay: 30 });
  for (let i = 0; i < BACK; i++) await page.keyboard.press('Backspace', { delay: 30 });
  const want = MAIN.replace(about(bird), about(bird).replace(bird, `${bird}${KEPT}`));
  await savedAs(page, want);
  expect(
    (await topOf(page, next))! - below!,
    'the paragraph typed in keeps its first line as typed: it is a line longer for now',
  ).toBeGreaterThan(10);
  return { want, below: below! };
}

/** `text` with the paragraph about `bird` changed. */
const changed = (text: string, bird: string, to: string) => {
  expect(text.split(about(bird)).length - 1, `"${about(bird)}" is in the file once`).toBe(1);
  return text.replace(about(bird), to);
};

test('a press in the paragraph below one just typed in stays on its line', async ({ browser }) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-click-caret-press');
  await open(page, email, 'Pages click caret press');
  const { want, below } = await typed(page);

  // The pointer down just after "Fulmar", and held: the caret has left the paragraph typed in.
  const at = await pointAfter(page, GALLEY, 'Fulmar');
  await page.mouse.down();
  expect(await under(page, at), 'the line pressed on is still under the pointer').toContain(
    'Fulmar',
  );
  // Let go a pixel away, as a hand does: a click, not a selection dragged to another line.
  await page.mouse.move(at.x + 1, at.y + 1);
  await page.mouse.up();
  expect(await beforeCaret(page)).toMatchObject({ text: 'Fulmar', collapsed: true });

  // The press over, the paragraph typed in is broken whole again: a line shorter.
  await expect
    .poll(() => topOf(page, 'Fulmar'), { message: 'the lines below are back where they were' })
    .toBeCloseTo(below, 0);
  expect(await beforeCaret(page)).toMatchObject({ text: 'Fulmar', collapsed: true });

  await page.keyboard.type(' flies', { delay: 30 });
  await savedAs(page, changed(want, 'Fulmar', about('Fulmar').replace('Fulmar', 'Fulmar flies')));
});

test('a double click below a paragraph just typed in selects the word pressed on', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-click-caret-double');
  await open(page, email, 'Pages click caret double');
  const { want } = await typed(page);

  const at = await pointAfter(page, GALLEY, 'Fulmar', 'middle');
  await page.mouse.down();
  await page.mouse.up();
  // The editor has heard of the first press by the second: two frames have been drawn.
  expect(await under(page, at), 'the line pressed on is still under the pointer').toContain(
    'Fulmar',
  );
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  expect((await beforeCaret(page))?.selected).toBe('Fulmar');

  await page.keyboard.type('Gull', { delay: 30 });
  await savedAs(page, changed(want, 'Fulmar', about('Fulmar').replace('Fulmar', 'Gull')));
});

test('a build that settles while the pointer is down does not move the line under it', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-click-caret-settle');
  const through = await open(page, email, 'Pages click caret settle');
  const { want, below } = await typed(page, 'Kestrel', 'Heron');
  // The build of what was typed is made; what it tells the page is held back.
  await expect
    .poll(() => page.locator(PAGES_STATUS).getAttribute('data-pdf'), {
      message: 'the PDF is of the text as typed',
      timeout: 120_000,
    })
    .toBe('current');
  expect(await settledOn(page), 'the page has not settled on it yet').toBeNull();

  // The pointer down in the paragraph typed in, on its second line: the caret stays in it.
  const at = await pointAfter(page, GALLEY, '12');
  expect(await under(page, at)).toContain('Kestrel');
  await page.mouse.down();
  // The build settles, the pointer still down: it sets the paragraph on one line. The page is
  // laid out for it (the paragraph below is back up a line), or says that it is still to be.
  // A hand that holds a button down is not still: the pointer moves a pixel to and fro meanwhile
  // (a pointer not heard of for a second and a half is taken to have been let go, press.ts).
  let n = 0;
  const held = () => page.mouse.move(at.x + (n++ % 2), at.y);
  through();
  await expect
    .poll(async () => (await held(), settledOn(page)), {
      message: 'settled on the new build',
      timeout: 60_000,
      intervals: [200],
    })
    .not.toBeNull();
  await expect
    .poll(
      async () => (
        await held(),
        (await page.locator(VIEW).getAttribute('data-pending')) === 'true' ||
          Math.abs((await topOf(page, 'Heron'))! - below) < 1
      ),
      { message: 'the build’s lines are drawn, or are waiting to be', intervals: [200] },
    )
    .toBe(true);
  expect(await under(page, at), 'the line pressed on is still under the pointer').toContain(
    'Kestrel',
  );
  await page.mouse.move(at.x + 1, at.y + 1);
  await page.mouse.up();
  const caret = await beforeCaret(page);
  expect(caret?.collapsed, 'a caret, not a selection').toBe(true);
  expect(caret?.text, 'the caret is after "12"').toBe(`Kestrel${KEPT}`);

  // The press over, the page is laid out as the build has it.
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
  await expect
    .poll(() => topOf(page, 'Heron'), { message: 'the lines below are back where they were' })
    .toBeCloseTo(below, 0);
  expect(await beforeCaret(page)).toMatchObject({ collapsed: true });

  await page.keyboard.type(' single', { delay: 30 });
  await savedAs(page, want.replace(`${KEPT} is noted`, `${KEPT} single is noted`));
});

// OVERTAKEN-LOOK. The acceptance check (pages-accept.spec.ts) failed in the nightly run on its two
// longest papers: "the caret could not be put after …", or the phrase was never still for a press.
// The worker reads the look of a paper's latest build only. A build that a newer one overtook
// before it was read has no look for good, and `/look` answers 404 for it; the page asks for it in
// the seconds before it hears of the newer build. It took the answer for a paper with no look of
// its own: the view was taken down and drawn again in the class's look, and again in the paper's
// own when the next build's look came, seconds each on a long paper, with its text and its scroll
// elsewhere meanwhile. Here every build after the first is answered as an overtaken one is.
test('a build with no look of its own leaves the page as it is, and a press lands where it is aimed', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-click-caret-look');
  const through = await open(page, email, 'Pages click caret look');
  const first = await settledOn(page);
  expect(first, 'settled on the first build').not.toBeNull();
  // The view as drawn now, in the paper's own look: drawn again, it is a new root.
  await page.locator(ROOT).evaluate((root) => root.setAttribute('data-was', ''));
  let none = 0;
  await page.route(LOOK, (route) => {
    if (route.request().url().includes(`/builds/${first}/`)) return route.fallback();
    none++;
    return route.fulfill({ status: 404, json: { error: 'This build has no look.' } });
  });
  through();

  const at = await pointAfter(page, GALLEY, 'Kestrel');
  await page.mouse.click(at.x, at.y);
  await expect.poll(async () => (await beforeCaret(page))?.text).toBe('Kestrel');
  await page.keyboard.type(' flies', { delay: 30 });
  const want = changed(MAIN, 'Kestrel', about('Kestrel').replace('Kestrel', 'Kestrel flies'));
  await savedAs(page, want);

  // The build of what was typed: the page asks for its look, is told it has none, and settles.
  await expect
    .poll(() => none, { message: 'the new build’s look was asked for', timeout: 120_000 })
    .toBeGreaterThan(0);
  await atRest(page);
  expect(await settledOn(page), 'settled on the new build').not.toBe(first);
  await expect(page.locator(`${ROOT}[data-was]`), 'the view is not drawn again').toHaveCount(1);
  // In the look of the build before, and saying so: never "Matches the PDF" (G1-F7).
  await expect(page.locator(PAGES_STATUS)).toContainText('Approximate');

  const next = await pointAfter(page, GALLEY, 'Fulmar');
  await page.mouse.click(next.x, next.y);
  expect(await beforeCaret(page)).toMatchObject({ text: 'Fulmar', collapsed: true });
  await page.keyboard.type(' dives', { delay: 30 });
  await savedAs(page, changed(want, 'Fulmar', about('Fulmar').replace('Fulmar', 'Fulmar dives')));
});
