// Pages, a paper of several files (P36). Opened at its root, or at a file the root reads (itself
// or through another file it reads), Pages shows the whole paper: the root with the text of each file it reads with `\input`/`\include` in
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
import { clickAfter, person, run, signIn, SYNC_SOCKET } from './helpers';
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
// No newline at its end: its last paragraph ends where the root's text after the command begins.
const METHOD = [
  '\\section{Method}',
  'The method file holds this whole paragraph, which is long enough to wrap onto a second line',
  'of the page when it is set in the article class at its usual size.',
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

/** The open file is in Pages, as a paper of several files opens: lib/pages/opens.ts sends it to Source no more. */
async function inPages(page: Page) {
  await expect(page.locator('.editor .source .cm-content')).toBeAttached();
  await expect(
    page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Pages' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('status').filter({ hasText: /^Opened in Source/ })).toHaveCount(0);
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

  // ---- At the end of the included file's last paragraph, which ends the file: that file's.
  await clickAfter(page, GALLEY, 'size.');
  await page.keyboard.type(' Done.');
  want = { ...want, 'sections/method.tex': `${want['sections/method.tex']} Done.` };
  await savedAs(page, want, "typed at the end of the method file's paragraph, saved into it");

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
    'at its usual size. Done.',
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

// A paper three files deep: the root reads a section, which reads a file of its own. That file is
// named only in the section's text.
const NESTED = {
  'main.tex': [
    '\\documentclass{article}',
    '\\begin{document}',
    '\\section{Opening}',
    'The root file opens the nested paper with a paragraph of its own.',
    '',
    '\\input{sections/method}',
    '',
    'The root file closes the nested paper.',
    '\\end{document}',
    '',
  ].join('\n'),
  'sections/method.tex': [
    '\\section{Method}',
    'The method file reads one more file below it.',
    '',
    '\\input{sections/detail}',
    '',
  ].join('\n'),
  'sections/detail.tex':
    'The detail file sits two levels below the root and keeps this paragraph.\n',
};

test('a file read through another file the root reads opens with the whole paper, and keys typed in it are saved into it', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-nested');
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInWithPaper(
    page,
    email,
    `pages-nested ${run}`,
    Object.entries(NESTED).map(([path, text]) => ({ path, text })),
  );
  await page.getByRole('link', { name: 'sections/detail.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for sections/detail.tex' })).toBeVisible();
  await inPages(page);

  // ---- The whole paper, from the root, with a mark where each file it reads starts.
  const galley = page.locator(GALLEY);
  for (const w of [
    'The root file opens the nested paper',
    'The method file reads one more file below it.',
    'The detail file sits two levels below the root',
    'The root file closes the nested paper.',
  ])
    await expect(galley).toContainText(w, { timeout: 60_000 });
  await expect(galley).not.toContainText('\\input');
  const marks = page.locator(`${GALLEY} .pg-filemark`);
  await expect(marks).toHaveCount(2);
  expect(await marks.evaluateAll((els) => els.map((e) => e.getAttribute('data-file')))).toEqual([
    'sections/method.tex',
    'sections/detail.tex',
  ]);
  await expect(
    page.locator('.pages-note').filter({ hasText: /^Pages shows this file alone/ }),
  ).toHaveCount(0);
  await settledOn(page);

  // ---- Words typed in the open file's paragraph: its bytes, and no other file's.
  await clickAfter(page, GALLEY, 'keeps');
  await page.keyboard.type(' all of');
  await savedAs(
    page,
    {
      ...NESTED,
      'sections/detail.tex': NESTED['sections/detail.tex'].replace(
        'keeps this',
        'keeps all of this',
      ),
    },
    'the words are saved into the detail file alone',
  );
});

/** The paper, opened in Pages at its root, every file's words on the page. */
async function openedInPages(page: Page, email: string, name: string) {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInWithPaper(
    page,
    email,
    `${name} ${run}`,
    Object.entries(FILES).map(([path, text]) => ({ path, text })),
  );
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  await inPages(page);
  await wholePaper(page, ['The root file starts the paper here', 'The method file holds']);
}

test('leaving with an unsent edit of another file of the paper asks first, as for the open file', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-multifile-leave');
  // The sync service can be taken away (not the browser's network, so a link still opens the next
  // page in the app), as recover.spec.ts does for the open file.
  let up = true;
  const open = new Set<{ close: () => unknown }>();
  await page.routeWebSocket(SYNC_SOCKET, (ws) => {
    if (!up) return ws.close();
    open.add(ws);
    ws.connectToServer();
  });
  await openedInPages(page, email, 'pages-multifile-leave');
  up = false;
  for (const ws of open) await ws.close();

  // Typed in the method file, which the open file (main.tex) reads: only the method file has it.
  await clickAfter(page, GALLEY, 'holds');
  await page.keyboard.type(' truly');
  await expect(page.locator(GALLEY)).toContainText('holds truly this');
  const url = page.url();
  const asked: string[] = [];
  page.on('dialog', (d) => {
    asked.push(d.message());
    void d.dismiss();
  });
  await page
    .getByRole('navigation', { name: 'Files' })
    .getByRole('link', { name: 'sections/middle.tex' })
    .click();
  await expect.poll(() => asked.length).toBe(1);
  expect(asked[0]).toBe(
    'What you typed in sections/method.tex has not been saved yet. If you leave this page now it will be lost. Leave anyway?',
  );
  expect(page.url()).toBe(url);
  await expect(page.locator(GALLEY)).toContainText('holds truly this');

  // The service back: the edit is saved, into the method file alone.
  up = true;
  await savedAs(
    page,
    { ...FILES, 'sections/method.tex': METHOD.replace('holds this', 'holds truly this') },
    'the edit kept by staying is saved',
  );
});

test("another file's edits made offline across a restore are held until the person decides", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-multifile-restore');
  await openedInPages(page, email, 'pages-multifile-restore');
  const overview = `/projects/${projectOf(page)}/overview`;
  // The same person, in another browser, keeps the paper as it is and later restores it.
  const elsewhere = await (await browser.newContext()).newPage();
  await elsewhere.goto('/sign-in');
  await signIn(elsewhere, email);
  await elsewhere.goto(overview);
  await elsewhere.getByLabel('Name for the paper as it is now').fill('Good');
  await elsewhere.getByRole('button', { name: 'Save revision' }).click();
  await expect(elsewhere.getByRole('status')).toHaveText('Saved as revision 1.');

  // A word in the method file, saved; then offline, another, unsent.
  await clickAfter(page, GALLEY, 'holds');
  await page.keyboard.type(' truly');
  const truly = METHOD.replace('holds this', 'holds truly this');
  await savedAs(page, { ...FILES, 'sections/method.tex': truly }, 'the first word is saved');
  await page.context().setOffline(true);
  await clickAfter(page, GALLEY, 'truly');
  await page.keyboard.type(' offline');
  await expect(page.locator(GALLEY)).toContainText('holds truly offline this');

  // Restored meanwhile, to the paper before either word.
  await elsewhere.goto(overview);
  await elsewhere.getByRole('button', { name: 'Restore revision 1' }).click();
  await expect(elsewhere.getByRole('status')).toContainText('Restored.');
  await page.context().setOffline(false);

  // Back: the word typed offline is held, the page is shut, and the paper is the restored one.
  await expect(
    page.getByText(
      'This paper was restored to an earlier revision while you were offline. Your edits from before that are not saved.',
    ),
  ).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(GALLEY)).toHaveAttribute('contenteditable', 'false');
  expect(await exported(page)).toEqual(FILES);

  // Applied: the word goes into the restored method file, and the page takes keys again.
  await page.getByRole('button', { name: /Apply my edits/ }).click();
  // Where in the restored text the word lands is the merge's (as for the open file's held edits,
  // recover.spec.ts): every other file is its restored bytes, and the method file is too, with the
  // word once.
  const space = (t: string) => t.replace(/\s+/g, ' ');
  await expect
    .poll(
      async () => {
        const now = await exported(page);
        const method = now['sections/method.tex'] ?? '';
        return {
          ...now,
          'sections/method.tex':
            method.split('offline').length === 2 ? space(method.replace('offline', '')) : method,
        };
      },
      { message: 'the held word is applied to the restored method file', timeout: 30_000 },
    )
    .toEqual({ ...FILES, 'sections/method.tex': space(METHOD) });
  await expect(page.locator(GALLEY)).toHaveAttribute('contenteditable', 'true');
  await elsewhere.context().close();
});
