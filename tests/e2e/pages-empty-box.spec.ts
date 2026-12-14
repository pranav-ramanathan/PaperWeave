// Pages, an environment emptied of its words (the owner's report on the ICML kit: "When I
// completely delete the abstract and then try to reinsert text, it just gets pasted" before it).
// The abstract's paragraph had gone with its last word, so the caret fell to the paragraph before
// `\begin{abstract}`, and the next words were written there.
//
// - Emptied, the abstract stays: its `\begin` and `\end` lines in the file with nothing between,
//   its heading on the page, and an empty paragraph that says "Abstract" where its words go.
// - Words typed there, at once or after the caret has been elsewhere, are written inside it.
// - It goes only on purpose: Backspace in the empty paragraph warns, Backspace again deletes the
//   whole of it and says so, and undo brings it back byte for byte.
//
// The bytes checked are the paper's own, as its export gives them once the editor says they are
// saved. Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import { expect, type Page, test } from '@playwright/test';
import { readZip } from '../../packages/server/src/archive';
import { atRest, PAGES_SAID } from './helpers';
import { GALLEY, settledPaper } from './pages-drawn';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const WORDS =
  'We measure how long concurrent edits take to converge in a shared document.\n  Latency stays low for nearly every edit, and no acknowledged edit is lost.';
/** One column: `article` as it comes. */
const ARTICLE = `\\documentclass{article}
\\title{A Small Study of Merge Latency}
\\author{A. Researcher}
\\date{}

\\begin{document}
\\maketitle

\\begin{abstract}
  ${WORDS}
\\end{abstract}

\\section{Introduction}

Collaborative editors must merge concurrent changes without losing work.

\\end{document}
`;
/**
 * Two columns, in the shape of the ICML kit the owner was editing: the title across both columns
 * in \twocolumn[...], a command among comment lines before the abstract (the paragraph the words
 * went into), and the abstract at the head of the left column.
 */
const TWO_COLUMNS = `\\documentclass[twocolumn]{article}
\\begin{document}

\\twocolumn[
\\begin{center}
{\\Large\\bf A Small Study of Merge Latency}
\\end{center}
\\vskip 0.3in
]

% Keep the next line, even when it is empty:
\\relax  % no special notice
% \\relax

\\begin{abstract}
  ${WORDS}
\\end{abstract}

\\section{Introduction}

Collaborative editors must merge concurrent changes without losing work. Earlier systems used a
central server to order the edits; later ones let every copy order them alike without one.

\\end{document}
`;

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;

/** The saved text of main.tex, as the paper's export gives it. */
async function exported(page: Page): Promise<string> {
  const res = await page.request.get(`/projects/${projectOf(page)}/export`);
  expect(res.status()).toBe(200);
  const { entries } = await readZip(new Uint8Array(await res.body()));
  return Buffer.from(entries.find((e) => e.path === 'main.tex')!.bytes).toString();
}

/** The file is saved as `want`: the paper's export gives it, and the editor says it is saved. */
async function savedAs(page: Page, want: string) {
  await expect.poll(() => exported(page), { timeout: 15_000 }).toBe(want);
  await expect(page.locator('.editor-bar > [role="status"][data-state]')).toHaveText(
    'All edits saved.',
    { timeout: 15_000 },
  );
}

/** Which block of the galley the caret is in, by its classes. */
const caretBlock = (page: Page) =>
  page.evaluate((galley) => {
    const s = getSelection();
    const at = s?.anchorNode instanceof Element ? s.anchorNode : s?.anchorNode?.parentElement;
    return at?.closest(`${galley} > *`)?.className ?? null;
  }, GALLEY);

for (const [layout, MAIN] of [
  ['one column', ARTICLE],
  ['two columns', TWO_COLUMNS],
] as const)
  test(`${layout}: an emptied abstract stays and is typed in again; it is deleted only on purpose, and undo brings it back`, async ({
    browser,
  }) => {
    test.setTimeout(480_000);
    const EMPTY = MAIN.replace(WORDS, '');
    const GONE = EMPTY.replace('\\begin{abstract}\n  \n\\end{abstract}\n\n', '');
    expect(MAIN).toContain(WORDS);
    expect(GONE).not.toContain('abstract');
    const { page } = await settledPaper(
      browser,
      { name: 'empty-box', files: [{ path: 'main.tex', text: MAIN }] },
      `pages-empty-box-${layout.replace(' ', '-')}`,
    );
    expect(await exported(page)).toBe(MAIN);
    const abstract = page.locator(`${GALLEY} > p.pg-abs`);
    const heading = page.locator(`${GALLEY} > .pg-abs-title`);
    const empty = page.locator(`${GALLEY} > p.pg-abs.pg-empty-box`);
    const said = page.locator(PAGES_SAID);
    await expect(abstract).toHaveCount(1);
    await expect(empty).toHaveCount(0);

    // ---- Everything in the abstract selected (three clicks: the paragraph) and deleted.
    const selectAll = async () => {
      await abstract.click({ clickCount: 3, position: { x: 80, y: 8 } });
      await expect
        .poll(() => page.evaluate(() => getSelection()!.toString().replace(/\s+/g, ' ').trim()))
        .toBe((await abstract.innerText()).replace(/\s+/g, ' ').trim());
    };
    await selectAll();
    await page.keyboard.press('Backspace');
    // The abstract is still in the file, with nothing in it; on the page its heading, and a place
    // for its words that says what goes there, with the caret in it.
    await savedAs(page, EMPTY);
    await expect(heading).toHaveText('Abstract');
    await expect(empty).toHaveCount(1);
    await expect(empty).toHaveAttribute('data-placeholder', 'Abstract');
    await expect(empty).toHaveText('');
    expect(
      await empty.evaluate((p) => getComputedStyle(p, '::before').content),
      'the place says what it is',
    ).toBe('"Abstract"');
    expect(await caretBlock(page)).toContain('pg-empty-box');
    // Under its heading, in the heading's column (the left one of two).
    const [h, e] = [(await heading.boundingBox())!, (await empty.boundingBox())!];
    expect(e.y, 'under its heading').toBeGreaterThanOrEqual(h.y + h.height - 1);
    expect(e.y, 'just under it').toBeLessThan(h.y + 3 * h.height);
    expect([e.x >= h.x - 1, e.x + e.width <= h.x + h.width + 1], "in its heading's column").toEqual(
      [true, true],
    );

    // ---- Typed again, from elsewhere: a click in the body, a click back in the empty abstract.
    await page.locator(`${GALLEY} > p`).filter({ hasText: 'Collaborative editors' }).click();
    expect(await caretBlock(page)).not.toContain('pg-empty-box');
    await empty.click();
    expect(await caretBlock(page)).toContain('pg-empty-box');
    await page.keyboard.type('Back again.');
    await savedAs(page, MAIN.replace(WORDS, 'Back again.'));
    await expect(abstract).toHaveText('Back again.');
    await expect(empty).toHaveCount(0);

    // ---- Emptied once more, then deleted on purpose: a warning first, then the whole of it.
    await selectAll();
    await page.keyboard.press('Backspace');
    await savedAs(page, EMPTY);
    await expect(empty).toHaveCount(1);
    await page.keyboard.press('Backspace');
    await expect(said).toHaveText('Abstract is empty; Backspace again to delete it.');
    await expect(empty).toHaveCount(1);
    expect(await exported(page)).toBe(EMPTY);
    await page.keyboard.press('Backspace');
    await expect(said).toHaveText('Abstract deleted. Undo brings it back.');
    await savedAs(page, GONE);
    await expect(heading).toHaveCount(0);
    await expect(abstract).toHaveCount(0);

    // ---- Undo brings it back, byte for byte, empty as it was and ready for words.
    await page.keyboard.press('ControlOrMeta+z');
    await savedAs(page, EMPTY);
    await expect(heading).toHaveText('Abstract');
    await expect(empty).toHaveCount(1);
    await empty.click();
    await page.keyboard.type('Here again.');
    await savedAs(page, MAIN.replace(WORDS, 'Here again.'));
    await atRest(page);
  });
