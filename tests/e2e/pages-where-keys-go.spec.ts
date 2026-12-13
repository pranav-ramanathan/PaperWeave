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
import {
  atRest,
  keysArrive,
  PAGES_SAID,
  person,
  pointAfter,
  run,
  savedBytes,
  typingSaved,
} from './helpers';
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
 * The saved file is `text`: the page's editor holds it, then the database, then the paper's
 * export (`savedBytes`: a failure says which of them is behind). Not asked of the editor's
 * status, which rightly says "1 edit not saved" while a draft is held.
 */
const savedIs = (page: Page, text: string, message: string) =>
  savedBytes(page, text, () => exported(page), { within: 20_000, message });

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
  page
    .getByRole('region', { name: /^Editor for/ })
    .locator('.editor-bar')
    .getByRole('status');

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

/** What the page last said to the person (read out, and shown in the toolbar's row). */
const SAID = PAGES_SAID;

/** Put the caret `back` characters before the end of `words`, by a click at their end and Left. */
async function caretBefore(page: Page, words: string, back: number, then: RegExp) {
  const at = await pointAfter(page, GALLEY, words);
  await page.mouse.click(at.x, at.y);
  await expect(page.locator(GALLEY)).toBeFocused();
  for (let i = 0; i < back; i++) await page.keyboard.press('ArrowLeft');
  await expect.poll(async () => (await aroundCaret(page))?.after).toMatch(then);
}

/** A tool of the editor's toolbar, pressed with the mouse. */
const tool = (page: Page, name: string) =>
  page
    .getByRole('toolbar', { name: 'Editor tools' })
    .getByRole('button', { name, exact: true })
    .click();

/** The pictures of the build are painted: `n` of them at least. */
const painted = (page: Page, n: number) =>
  expect
    .poll(
      () =>
        page
          .locator(`${GALLEY} .pg-hard-wrap[data-state="fresh"] canvas`)
          .evaluateAll(
            (cs) =>
              cs.filter((c) => (c as HTMLCanvasElement).width > 0 && c.getAttribute('aria-label'))
                .length,
          ),
      { message: 'every picture is painted', timeout: 60_000 },
    )
    .toBeGreaterThanOrEqual(n);

/** The paper's newest build has succeeded, for the text as it is. */
const buildsAsSaved = (page: Page) =>
  expect
    .poll(
      async () => {
        const b = (await builds(page)).latest;
        return b && !b.stale ? b.status : 'waiting';
      },
      { message: 'the paper builds as it is saved', timeout: 180_000, intervals: [500] },
    )
    .toBe('succeeded');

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

for (const leaving of ['a click', 'Escape, then a click', 'a click, and then dropped'] as const) {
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

    if (leaving === 'Escape, then a click') {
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
    // The callout is in the column, under the paragraph: placed where the formula stands now
    // that it is drawn again, narrower than its box was.
    const inside = await page.locator(`${INLINE} .pw-m-note`).evaluate((el) => {
      const block = el.closest('.pg-b')!.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      return box.left >= block.left - 1 && box.right <= block.right + 1;
    });
    expect(inside, 'the callout is inside the column').toBe(true);

    // Typed at a person's pace: every key lands at the click.
    await keysArrive(page, 'Overall, we plainly see'.length, () =>
      page.keyboard.type('Overall, we plainly see', { delay: 90 }),
    );
    await expect(page.locator(GALLEY)).toContainText('Overall, we plainly seeWe surveyed');
    // The formula is drawn as it is saved, and the draft is beside it, not in the text.
    await expect(page.locator(`${INLINE} .katex`)).toHaveCount(1);
    await expect(field(page)).toHaveCount(0);

    // A Backspace too goes where the caret is.
    await keysArrive(page, ' plainly see'.length, async () => {
      for (let i = 0; i < ' plainly see'.length; i++) await page.keyboard.press('Backspace');
    });
    // The page has them all (with what it said, and where the keyboard and the caret are, should
    // it not).
    await expect
      .poll(() =>
        page.evaluate(
          ([galley, said]) => {
            const sel = getSelection();
            return {
              text: document.querySelector(`${galley} p`)!.textContent!.slice(0, 24),
              said: document.querySelector(said)?.textContent ?? '',
              keyboard: document.activeElement?.className ?? '',
              caret: `${sel?.anchorNode?.nodeName}:${sel?.anchorOffset}:${(sel?.anchorNode?.textContent ?? '').slice(0, 16)}`,
            };
          },
          [GALLEY, SAID] as const,
        ),
      )
      .toMatchObject({ text: 'Overall, weWe surveyed 4' });

    await savedIs(
      page,
      before.replace(METHOD, `Overall, we${METHOD}`),
      'the saved file: the words at the click, the formula as it was',
    );
    // And it stays so: the status still says the draft is not saved.
    await expect(status(page)).toContainText('1 edit not saved');

    // Fix it here, or a click on the formula: the box again, with the draft that was kept.
    if (leaving !== 'Escape, then a click')
      await page.locator(VIEW).getByRole('button', { name: 'Fix it here' }).first().click();
    else await page.locator(`${INLINE} .pw-m-still .katex`).click();
    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveValue('\\bar{x = 0.7');
    if (leaving === 'a click, and then dropped') {
      // Drop mine, pressed with the keyboard in the box. The press takes the keyboard from the
      // box to the button: nothing under the pointer changes before the button comes up (the
      // note said its refusal again there, in more words, and the buttons moved down a line
      // from under the pointer on a narrower face: the click was lost).
      const lead = page.locator(`${INLINE} .pw-m-lead`);
      const said = await lead.textContent();
      const drop = page
        .locator(`${INLINE} .pw-m-callout`)
        .getByRole('button', { name: 'Drop mine' });
      const box = (await drop.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      expect(await lead.textContent(), 'the note is as it was while the button is down').toBe(said);
      await page.mouse.up();
      await expect(field(page)).toHaveCount(0);
      await expect(page.locator(`${INLINE} .pw-m-note`)).toHaveCount(0);
      await typingSaved(page);
      expect(await exported(page)).toBe(before.replace(METHOD, `Overall, we${METHOD}`));
      return;
    }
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

const OBSERVED =
  'The observation is $Y_t = H X_t + \\eta_t$ at each step, and the state follows a linear model.';
const FIX = 'We now fix the gain used below.';
const FILTER = [
  '\\documentclass{article}',
  '\\usepackage{amsmath,amsthm}',
  '\\newtheorem{definition}{Definition}[section]',
  '\\begin{document}',
  '\\section{Filtering}',
  OBSERVED,
  '',
  FIX,
  '',
  '\\begin{definition}',
  'The gain is the matrix $K$ that minimises the error.',
  '\\end{definition}',
  '',
  'Closing words stay put.',
  '\\end{document}',
  '',
].join('\n');

test('Backspace or Delete beside a formula selects it and says so; the second press deletes it', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const { page, email } = await person(browser, 'pages-keys-erase');
  await open(page, email, 'Filtering', FILTER, 'Closing words');
  const before = await exported(page);
  expect(before).toContain(OBSERVED);
  const formula = page.locator(INLINE).first();
  const NAME = 'Formula Y_t = H X_t + \\eta_t';

  // The caret just after the formula, and one Backspace: selected and said, nothing deleted.
  await caretBefore(page, 'at each', ' at each'.length, /^ at each step/);
  await page.keyboard.press('Backspace');
  await expect(page.locator(SAID)).toHaveText(`${NAME} selected; Backspace again to delete it.`);
  await expect(formula).toHaveClass(/ProseMirror-selectednode/);
  await expect(formula).toHaveCSS('outline-style', 'solid');
  await expect(field(page)).toHaveCount(0);
  await typingSaved(page);
  expect(await exported(page), 'one Backspace deletes nothing').toBe(before);

  // An arrow moves on, and the formula is still there. From the other side, Delete does the same.
  await caretBefore(page, 'observation is', 0, /^ .* at each step/);
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await aroundCaret(page))?.before).toBe('The observation is ');
  await page.keyboard.press('Delete');
  await expect(page.locator(SAID)).toHaveText(`${NAME} selected; Delete again to delete it.`);
  await expect(formula).toHaveClass(/ProseMirror-selectednode/);
  await typingSaved(page);
  expect(await exported(page), 'one Delete deletes nothing').toBe(before);

  // The second press deletes it, and says so.
  await page.keyboard.press('Delete');
  await expect(page.locator(SAID)).toHaveText(`${NAME} deleted. Undo brings it back.`);
  await expect(page.locator(INLINE)).toHaveCount(1);
  const gone = before.replace(OBSERVED, OBSERVED.replace('$Y_t = H X_t + \\eta_t$', ''));
  await savedIs(page, gone, 'the second press deleted the formula, and only it');
  // What is typed next goes where the formula was.
  await page.keyboard.type('noisy');
  await savedIs(
    page,
    before.replace(OBSERVED, OBSERVED.replace('$Y_t = H X_t + \\eta_t$', 'noisy')),
    'typing goes on where the formula was',
  );
});

test('after a numbered display is inserted, the next sentence is a paragraph right after it; two lines go in as align', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-keys-display');
  await open(page, email, 'Filtering', FILTER, 'Closing words');
  // The definition is drawn as the build printed it: its head as text since P32 (until then, a
  // picture, and this waited for it to be painted).
  await expect(page.locator(`${GALLEY} .pg-thm-head`)).toHaveText(['Definition 1.1.']);
  const before = await exported(page);

  // At the end of the paragraph before Definition 1.1: a numbered display.
  await caretBefore(page, 'used below.', 0, /^$/);
  await tool(page, 'Equation');
  const box = page.getByRole('dialog', { name: 'Insert an equation' });
  await box.getByLabel('On a line of its own, numbered').check();
  await box.getByLabel('LaTeX').fill('K = P H^\\top S^{-1}');
  await box.getByRole('button', { name: 'Insert' }).click();
  await expect(box).toBeHidden();
  await expect(page.locator(GALLEY)).toBeFocused();
  // The next sentence, typed straight on.
  await page.keyboard.type('This is the gain.', { delay: 40 });
  const DISPLAY = '\\begin{equation}\n  K = P H^\\top S^{-1}\n\\end{equation}';
  const one = before.replace(`${FIX}\n`, `${FIX}\n${DISPLAY}\n\nThis is the gain.\n\n`);
  await savedIs(page, one, 'the sentence is a paragraph between the display and the definition');

  // Two lines, with & and \\: the window says it goes in as align, and it does.
  await caretBefore(page, 'stay put.', 0, /^$/);
  await tool(page, 'Equation');
  await box.getByLabel('On a line of its own, numbered').check();
  await box.getByLabel('LaTeX').fill('a &= b + c \\\\\n  &= d');
  await expect(box.getByRole('status')).toContainText('it goes in as align');
  await box.getByRole('button', { name: 'Insert' }).click();
  await expect(box).toBeHidden();
  await page.keyboard.type('Both lines are numbered.', { delay: 40 });
  const ALIGN = '\\begin{align}\n  a &= b + c \\\\\n  &= d\n\\end{align}';
  const two = one.replace(
    'Closing words stay put.\n',
    `Closing words stay put.\n${ALIGN}\n\nBoth lines are numbered.\n\n`,
  );
  await savedIs(page, two, 'the two lines went in as align, and the sentence after them');
  // It builds, and nothing of the page's own is shown as the paper's.
  await buildsAsSaved(page);
  await expect(page.locator(GALLEY)).not.toContainText('pw-own');
});

const HOLDS = 'This claim is the one the paper holds.';
const RECALL = 'Recall that $n = 412$ families took part in the survey.';
const SURVEY = [
  '\\documentclass{article}',
  '\\begin{document}',
  '\\section{Introduction}',
  HOLDS,
  '',
  '\\section{Conclusion}',
  RECALL,
  '',
  'Closing words stay put.',
  '\\end{document}',
  '',
].join('\n');

test('a table asked for while a formula is open goes in after that formula, not where the last insert went', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const { page, email } = await person(browser, 'pages-keys-stale');
  await open(page, email, 'Survey', SURVEY, 'Closing words');
  const before = await exported(page);

  // A footnote in the Introduction.
  await caretBefore(page, 'paper holds', 0, /^\.$/);
  await tool(page, 'Footnote');
  const note = page.getByRole('dialog', { name: 'Insert a footnote' });
  await note.getByLabel('Text').fill('As argued before.');
  await note.getByRole('button', { name: 'Insert' }).click();
  await expect(note).toBeHidden();
  const noted = before.replace(HOLDS, HOLDS.replace('holds', 'holds\\footnote{As argued before.}'));
  await savedIs(page, noted, 'the footnote is in the Introduction');

  // In the Conclusion, a click on the formula opens it; End; then Table.
  await page.locator(INLINE).first().click();
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue('n = 412');
  await page.keyboard.press('End');
  await tool(page, 'Table');
  const table = page.getByRole('dialog', { name: 'Insert a table' });
  await table.getByLabel('Caption').fill('Stale test.');
  await table.getByRole('button', { name: 'Insert' }).click();
  await expect(table).toBeHidden();
  await expect(page.locator(GALLEY)).toBeFocused();
  await page.keyboard.type('Table 1 gives the numbers.', { delay: 40 });

  const text = await expect
    .poll(() => exported(page), { timeout: 20_000 })
    .toContain('Table 1 gives the numbers.')
    .then(() => exported(page));
  const [intro, rest] = text.split('\\section{Conclusion}');
  expect(intro, 'the Introduction has the footnote and nothing else').toBe(
    noted.split('\\section{Conclusion}')[0],
  );
  // After the paragraph the formula is in: the table, then the sentence, then what was there.
  expect(rest).toMatch(
    /^\nRecall that \$n = 412\$ families took part in the survey\.\n\n\\begin\{table\}[\s\S]*\\caption\{Stale test\.\}[\s\S]*\\end\{table\}\n\nTable 1 gives the numbers\.\n\nClosing words stay put\.\n\\end\{document\}\n$/,
  );
});

// Two pictures one after the other. (Until P32 a proof between two lemmas, each a picture: a
// theorem is drawn as text now, pages-theorem.spec.ts. Two tables are pictures still.)
const TABLES = [
  '\\documentclass{article}',
  '\\begin{document}',
  '\\section{Results}',
  'Opening words come first.',
  '',
  '\\begin{table}[h]',
  '\\centering',
  '\\begin{tabular}{lr}',
  'Bounded & 12 \\\\',
  'Unbounded & 3 \\\\',
  '\\end{tabular}',
  '\\caption{Sequences.}',
  '\\end{table}',
  '',
  '\\begin{table}[h]',
  '\\centering',
  '\\begin{tabular}{lr}',
  'Gain & 0.4 \\\\',
  '\\end{tabular}',
  '\\caption{Gains.}',
  '\\end{table}',
  '',
  'Closing words stay put.',
  '\\end{document}',
  '',
].join('\n');

test('after Escape from a picture’s LaTeX, a key typed on the next picture is not lost in silence, and typing goes on in the text', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-keys-picture');
  await open(page, email, 'Tables', TABLES, 'Closing words');
  await painted(page, 2);
  const before = await exported(page);
  const selected = () =>
    page
      .locator(`${GALLEY} .pg-hard-wrap.ProseMirror-selectednode`)
      .evaluateAll((els) =>
        els.map((e) => /^\w+( \d+)?/.exec(e.getAttribute('aria-label') ?? '')?.[0]),
      );

  // The first table: a click selects it, Enter opens its LaTeX, Escape leaves it.
  const first = page.locator(`${GALLEY} .pg-hard-wrap[data-crop="table"] canvas`).first();
  const at = (await first.boundingBox())!;
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await expect.poll(selected).toEqual(['Table 1']);
  await page.keyboard.press('Enter');
  const mini = page.locator(`${GALLEY} .pw-mini`);
  await expect(mini).toBeFocused();
  await expect(mini).toHaveValue(/^\\begin\{table\}/);
  await page.keyboard.press('Escape');
  await expect(mini).toHaveCount(0);
  await expect(page.locator(GALLEY)).toBeFocused();

  // The keyboard is on the next stop, Table 2's picture, and that is said.
  await expect.poll(selected).toEqual(['Table 2']);
  await expect(page.locator(SAID)).toContainText('Table 2');
  // Keys typed there are not typed, and the page says so, and how a picture is edited.
  await page.keyboard.type('Kx', { delay: 40 });
  await expect(page.locator(SAID)).toHaveText(
    'Press Enter to edit Table 2. Pictures are edited with Enter: nothing was typed.',
  );
  await expect.poll(selected).toEqual(['Table 2']);
  // On into the text: what is typed there is typed.
  await page.keyboard.press('ArrowDown');
  await expect.poll(async () => (await aroundCaret(page))?.after).toBe('Closing words stay put.');
  await page.keyboard.type('Cx. ', { delay: 40 });
  await savedIs(
    page,
    before.replace('Closing words stay put.', 'Cx. Closing words stay put.'),
    'only what was typed in the text is in the file',
  );
});

test('after Escape from the Equation window, with a refused formula waiting, typing goes where the caret was clicked', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const { page, email } = await person(browser, 'pages-keys-dialog');
  await open(page, email, 'Vaccine uptake', VACCINE, 'Distance to the clinic');
  const before = await exported(page);

  // A formula left with LaTeX that is refused.
  await page.locator(INLINE).first().click();
  await expect(field(page)).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.type('{');
  await page.keyboard.press('Escape');
  await expect(page.locator(`${INLINE} .pw-m-note`)).toContainText('Not saved');

  // A click in the prose, the Equation window, and Escape.
  await caretBefore(page, 'more than distrust', 0, /^ did\.$/);
  await tool(page, 'Equation');
  const box = page.getByRole('dialog', { name: 'Insert an equation' });
  await expect(box.getByLabel('LaTeX')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(box).toBeHidden();
  await expect(page.locator(GALLEY)).toBeFocused();
  await page.keyboard.type(' After eq.', { delay: 40 });
  await savedIs(
    page,
    before.replace('more than distrust did.', 'more than distrust After eq. did.'),
    'the words are where the caret was clicked, and the formula is as it was',
  );
  await expect(status(page)).toContainText('1 edit not saved');
  await expect(page.locator(`${INLINE} .katex`).first()).toBeVisible();
});
