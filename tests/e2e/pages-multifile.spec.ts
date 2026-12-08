// Pages, a paper of several files (P36). Opened at its root, or at a file the root reads, Pages
// shows the whole paper: the root with the text of each file it reads with `\input`/`\include` in
// place of the command, and a quiet mark with the file's name where an included file starts. A key
// typed on the page is saved into the file it lands in, byte for byte, and into no other; an edit
// across the place where one file ends and the next begins follows packages/bridge/src/paper.ts:
// each file loses its own part of the stretch and what is typed goes to the file the stretch starts
// in. The paper builds from its root, and the page settles on that build from either file.
//
// The bytes checked are the paper's own, as its export gives them. Runs only where the web server
// was started with PAGES=1 (README.md, "Test slots").
import { expect, type Page, test } from '@playwright/test';
import { readZip } from '../../packages/server/src/archive';
import { builds, GALLEY, ROOT, settledOn, VIEW } from './pages-drawn';
import { clickAfter, person, run } from './helpers';
import { signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

// The root reads one file in the middle of a sentence, and one whole section between two of its
// own paragraphs.
const MAIN = [
  '\\documentclass{article}',
  '\\begin{document}',
  '\\section{Opening}',
  'The root file starts the paper here, and reads one file in the middle of this sentence:',
  '\\input{sections/middle} and the root file ends the sentence.',
  '',
  '\\input{sections/method}',
  '',
  'The root file closes the paper with a last paragraph of its own.',
  '\\end{document}',
  '',
].join('\n');
const MIDDLE = 'words that live in a file of their own\n';
const METHOD = [
  '\\section{Method}',
  'The method file holds this whole paragraph, which is long enough to wrap onto a second line',
  'of the page when it is set in the article class at its usual size.',
  '',
].join('\n');
const FILES = {
  'main.tex': MAIN,
  'sections/middle.tex': MIDDLE,
  'sections/method.tex': METHOD,
};

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;

/** Every .tex file of the paper, as its export gives it. */
async function exported(page: Page): Promise<Record<string, string>> {
  const res = await page.request.get(`/projects/${projectOf(page)}/export`);
  expect(res.status()).toBe(200);
  const { entries } = await readZip(new Uint8Array(await res.body()));
  return Object.fromEntries(
    entries
      .filter((e) => e.path.endsWith('.tex'))
      .map((e) => [e.path, Buffer.from(e.bytes).toString()]),
  );
}

/** The paper's files are saved as `want`, every one of them. */
const savedAs = (page: Page, want: Record<string, string>, message: string) =>
  expect.poll(() => exported(page), { message, timeout: 30_000 }).toEqual(want);

/**
 * The open file in Pages: chosen by hand where the paper opened in Source, as a person does (a
 * paper of several files may open there, lib/pages/opens.ts); a file open in Pages is left so.
 */
async function inPages(page: Page) {
  await expect(page.locator('.editor .source .cm-content')).toBeAttached();
  const pages = page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Pages' });
  if ((await pages.getAttribute('aria-pressed')) !== 'true') await pages.click();
  await expect(page.locator(VIEW)).toBeVisible();
}

/** The page shows the whole paper: each file's words, and the included files' marks. */
async function wholePaper(page: Page, words: string[]) {
  const galley = page.locator(GALLEY);
  for (const w of words) await expect(galley).toContainText(w, { timeout: 60_000 });
  // No include command is shown as LaTeX: each is the text of its file.
  await expect(galley).not.toContainText('\\input');
  const marks = page.locator(`${GALLEY} .pg-filemark`);
  await expect(marks).toHaveCount(2);
  expect(await marks.evaluateAll((els) => els.map((e) => e.getAttribute('data-file')))).toEqual([
    'sections/middle.tex',
    'sections/method.tex',
  ]);
}

test('a paper of several files is one document in Pages: keys saved into the file they land in, from the root or an included file', async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const { page, email } = await person(browser, 'pages-multifile');
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInWithPaper(
    page,
    email,
    `pages-multifile ${run}`,
    Object.entries(FILES).map(([path, text]) => ({ path, text })),
  );
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  await inPages(page);

  // ---- One document: the root, with each file it reads in place.
  await wholePaper(page, [
    'The root file starts the paper here',
    'words that live in a file of their own',
    'The method file holds this whole paragraph',
    'The root file closes the paper',
  ]);
  await settledOn(page);

  // ---- A word typed in an included file's paragraph: those bytes, in that file, and no other.
  await clickAfter(page, GALLEY, 'holds');
  await page.keyboard.type(' truly');
  let want = {
    ...FILES,
    'sections/method.tex': METHOD.replace('holds this', 'holds truly this'),
  };
  await savedAs(page, want, 'the word is saved into the method file alone');

  // ---- Across the end of one file and the root's text after it: from just after "their" in the
  // middle file to just after "an" of the root's " and", replaced by one letter. Each file loses
  // its own part (" own\n" and " an"), and the letter goes to the file the stretch starts in.
  await clickAfter(page, GALLEY, 'their');
  for (let i = 0; i < ' own an'.length; i++) await page.keyboard.press('Shift+ArrowRight');
  await expect
    .poll(() => page.evaluate(() => getSelection()!.toString().replace(/\s+/g, ' ')), {
      message: 'the selection runs from the middle file into the root',
    })
    .toBe(' own an');
  await page.keyboard.type('X');
  want = {
    ...want,
    'sections/middle.tex': 'words that live in a file of theirX',
    'main.tex': MAIN.replace('\\input{sections/middle} and the', '\\input{sections/middle}d the'),
  };
  await savedAs(page, want, 'each file loses its own part, and the letter goes to the middle file');

  // ---- Read again: the same text, built from the root, and the page settled on that build.
  await page.reload();
  await inPages(page);
  const after = [
    'The root file starts the paper here',
    'in a file of theirXd the root file ends',
    'The method file holds truly this whole paragraph',
    'The root file closes the paper',
  ];
  await wholePaper(page, after);
  const { build } = await settledOn(page);
  expect((await builds(page)).latest).toMatchObject({ id: build, status: 'succeeded' });

  // ---- Opened at an included file: the whole paper still, settled on the root's build.
  await page.getByRole('link', { name: 'sections/method.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for sections/method.tex' })).toBeVisible();
  await inPages(page);
  await wholePaper(page, after);
  await expect(page.locator(ROOT)).toHaveAttribute('data-settled', build, { timeout: 90_000 });

  // A word typed there goes to the file it lands in: here the root's last paragraph.
  await clickAfter(page, GALLEY, 'closes');
  await page.keyboard.type(' quietly');
  await savedAs(
    page,
    { ...want, 'main.tex': want['main.tex'].replace('closes the', 'closes quietly the') },
    'typed from the included file, the word is saved into the root',
  );
});
