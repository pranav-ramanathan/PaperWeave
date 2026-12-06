// Pages: keys go where the caret is (G1-F25). What the third persona run's testers did, each
// done here as they did it, and the saved file compared with what they meant to write.
//
// 1. A formula left with LaTeX that is not valid takes none of the keys typed elsewhere after
//    it: the draft is kept beside the formula ("Fix it here"), and the saved formula is as it was.
// 2. Backspace or Delete next to a formula selects it and says so; the second press deletes it.
// 3. An insert asked for while a formula is open goes in after that formula, never where the
//    insert before it went.
// 4. After a numbered display is inserted, what is typed next is a paragraph right after it.
// 5. After Escape from a picture's LaTeX, or from a dialog, typing goes where the caret was.
//
// The bytes checked are the paper's own, as its export gives them once the editor says they are
// saved. Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import { expect, type Page, test } from '@playwright/test';
import { lineMapNext } from '../../apps/workers/src/linemap';
import { readZip } from '../../packages/server/src/archive';
import { blobStore } from '../../packages/server/src/blobs';
import { connect } from '../../packages/server/src/db';
import { atRest, person, pointAfter, run, typingSaved } from './helpers';
import { signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');
test.use({ viewport: { width: 1366, height: 768 } });

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;
const INLINE = `${GALLEY} .pw-m-i`;

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;

/** The saved text of main.tex, as the paper's export gives it. */
async function exported(page: Page): Promise<string> {
  const res = await page.request.get(`/projects/${projectOf(page)}/export`);
  expect(res.status()).toBe(200);
  const { entries } = await readZip(new Uint8Array(await res.body()));
  return Buffer.from(entries.find((e) => e.path === 'main.tex')!.bytes).toString();
}

/**
 * The saved file is `text`: asked of the paper's export until it is (what is typed is saved a
 * moment after the last key). Not of the editor's status, which rightly says "1 edit not saved"
 * while a draft is held.
 */
const savedIs = (page: Page, text: string, message: string) =>
  expect.poll(() => exported(page), { message, timeout: 20_000 }).toBe(text);

type B = { id: string; status: string; stale: boolean };
const builds = async (page: Page) =>
  (await (await page.request.get(`/projects/${projectOf(page)}/builds`)).json()) as {
    latest: B | null;
  };

/** Run the worker's line-map job until it has nothing left to map (as the worker would). */
async function mapBuilds() {
  const pool = connect(
    process.env.DATABASE_URL ?? 'postgres://paperweave:paperweave@localhost:5432/paperweave',
  );
  try {
    const store = blobStore({
      S3_ENDPOINT: process.env.S3_ENDPOINT ?? 'http://localhost:8333',
      S3_BUCKET: process.env.S3_BUCKET ?? 'paperweave',
      S3_ACCESS_KEY: process.env.S3_ACCESS_KEY ?? 'dev',
      S3_SECRET_KEY: process.env.S3_SECRET_KEY ?? 'dev',
    });
    while (await lineMapNext(pool, store));
  } finally {
    await pool.end();
  }
}

/**
 * The paper open in Pages as a tester had it: built, the page settled on that build's lines and
 * drawn in the paper's own look, at rest.
 */
async function open(page: Page, email: string, name: string, main: string, shown: string) {
  await signInWithPaper(page, email, `${name} ${run}`, [{ path: 'main.tex', text: main }]);
  await expect(page.locator(GALLEY)).toContainText(shown, { timeout: 30_000 });
  let build = '';
  await expect
    .poll(
      async () => {
        const b = (await builds(page)).latest;
        if (b?.status === 'succeeded' && !b.stale) build = b.id;
        return b?.status ?? 'waiting';
      },
      { message: 'the paper has built', timeout: 180_000, intervals: [500] },
    )
    .toBe('succeeded');
  await expect
    .poll(
      async () => {
        await mapBuilds();
        return (
          await page.request.get(`/projects/${projectOf(page)}/builds/${build}/lines`)
        ).status();
      },
      { message: 'the build has a line map', timeout: 60_000, intervals: [500] },
    )
    .toBe(200);
  await expect(page.locator(`${VIEW} .pg-root`)).toHaveAttribute('data-settled', build, {
    timeout: 90_000,
  });
  await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 90_000 });
  await page.evaluate(() => document.fonts.ready.then(() => null));
  await atRest(page);
}

/** The editor's save status. */
const status = (page: Page) =>
  page.getByRole('region', { name: /^Editor for/ }).locator('.editor-bar').getByRole('status');

const field = (page: Page) => page.getByRole('textbox', { name: 'LaTeX of formula' });

/** A click on the first letter of the paragraph that holds `word`: the caret before it. */
async function clickAtStartOf(page: Page, word: string) {
  const at = await page.evaluate(
    ([galley, w]) => {
      const p = [...document.querySelectorAll(`${galley} p`)].find((p) =>
        p.textContent!.includes(w),
      );
      const first = p && document.createTreeWalker(p, NodeFilter.SHOW_TEXT).nextNode();
      if (!first) return null;
      const range = document.createRange();
      range.setStart(first, 0);
      range.setEnd(first, 1);
      const r = range.getBoundingClientRect();
      return { x: r.left + 1, y: r.top + r.height / 2 };
    },
    [GALLEY, word] as const,
  );
  expect(at, `a paragraph holds "${word}"`).not.toBeNull();
  await page.mouse.click(at!.x, at!.y);
}

/** The text before and after the caret in its paragraph, or null where there is no caret. */
const aroundCaret = (page: Page) =>
  page.evaluate(() => {
    const sel = getSelection()!;
    if (!sel.focusNode || !sel.isCollapsed) return null;
    const block = (
      sel.focusNode instanceof Element ? sel.focusNode : sel.focusNode.parentElement
    )!.closest('p, h2, h3, h4, li');
    if (!block) return null;
    const before = document.createRange();
    before.setStart(block, 0);
    before.setEnd(sel.focusNode, sel.focusOffset);
    const after = document.createRange();
    after.setStart(sel.focusNode, sel.focusOffset);
    after.setEnd(block, block.childNodes.length);
    return { before: before.toString(), after: after.toString() };
  });

/** What the page's live region last said. */
const announced = (page: Page) => page.locator(`${VIEW} [data-testid="pages-said"]`);

// The formula sits in the middle of its paragraph, on the second line: what is typed at the
// paragraph's start breaks that line again, and the formula's box is drawn again with it. That
// is when the tester's keys went to the formula.
const METHOD =
  'We surveyed 412 families in six rural clinics. For those families the expected uptake is $\\bar{x} = 0.7$ at most, which is lower than the national figure by a wide margin and lower than any figure reported for the neighbouring districts in the same two seasons of the survey.';
const VACCINE = [
  '\\documentclass{article}',
  '\\begin{document}',
  '\\section{Method}',
  METHOD,
  '',
  'Distance to the clinic mattered more than distrust did.',
  '\\end{document}',
  '',
].join('\n');

for (const leaving of ['a click', 'Escape, then a click'] as const) {
  test(`a formula left broken by ${leaving} takes none of the keys typed elsewhere`, async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    const { page, email } = await person(browser, 'pages-keys-broken');
    await open(page, email, 'Vaccine uptake', VACCINE, 'Distance to the clinic');
    const before = await exported(page);
    expect(before).toContain(METHOD);

    // The caret just after the formula, and ← into it: the box shows its LaTeX.
    const at = await pointAfter(page, GALLEY, 'at most,');
    await page.mouse.click(at.x, at.y);
    for (let i = 0; i < ' at most,'.length; i++) await page.keyboard.press('ArrowLeft');
    await expect
      .poll(async () => (await aroundCaret(page))?.after)
      .toMatch(/^ at most, which is lower/);
    await page.keyboard.press('ArrowLeft');
    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveValue('\\bar{x} = 0.7');

    // The `}` deleted: the box says it is not valid LaTeX yet.
    for (let i = 0; i < ' = 0.7'.length; i++) await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Backspace');
    await expect(field(page)).toHaveValue('\\bar{x = 0.7');
    await expect(page.locator(`${INLINE} .pw-m-note`)).toContainText('Not valid LaTeX yet');

    if (leaving !== 'a click') {
      // Escape: refused, the draft stays in the box, with the reason.
      await page.keyboard.press('Escape');
      await expect(page.locator(`${INLINE} .pw-m-note`)).toContainText('Not saved');
      await expect(field(page)).toBeFocused();
    }

    // A click at the start of the paragraph: the caret is there, and the page says the draft is
    // not saved.
    await clickAtStartOf(page, 'We surveyed');
    await expect(page.locator(GALLEY)).toBeFocused();
    await expect.poll(async () => (await aroundCaret(page))?.before).toBe('');
    await expect(page.locator(VIEW)).toContainText('Not saved');
    await expect(page.locator(VIEW)).toContainText('Fix it here');

    // Typed at a person's pace: every key lands at the click.
    await page.keyboard.type('Overall, we plainly see', { delay: 90 });
    await expect(page.locator(GALLEY)).toContainText('Overall, we plainly seeWe surveyed');
    // The formula is drawn as it is saved, and the draft is beside it, not in the text.
    await expect(page.locator(`${INLINE} .katex`)).toHaveCount(1);
    await expect(field(page)).toHaveCount(0);

    // A Backspace too goes where the caret is.
    for (const _ of ' plainly see') await page.keyboard.press('Backspace');

    await savedIs(
      page,
      before.replace(METHOD, `Overall, we${METHOD}`),
      'the saved file: the words at the click, the formula as it was',
    );
    // And it stays so: the status still says the draft is not saved.
    await expect(status(page)).toContainText('1 edit not saved');

    // Fix it here: the box again, with the draft that was kept.
    await page.locator(VIEW).getByRole('button', { name: 'Fix it here' }).first().click();
    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveValue('\\bar{x = 0.7');
    // Put right and left: now it is saved, and nothing is held.
    await page.keyboard.press('End');
    for (let i = 0; i < ' = 0.7'.length; i++) await page.keyboard.press('ArrowLeft');
    await page.keyboard.type('}+1');
    await page.keyboard.press('Escape');
    await expect(field(page)).toHaveCount(0);
    await savedIs(
      page,
      before.replace(METHOD, `Overall, we${METHOD}`).replace('\\bar{x} = 0.7', '\\bar{x}+1 = 0.7'),
      'the formula as it was put right',
    );
    await typingSaved(page);
    await expect(page.locator(VIEW)).not.toContainText('Fix it here');
  });
}
