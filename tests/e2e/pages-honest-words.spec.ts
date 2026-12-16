// Pages, whole words and honest messages for every reader (G1-F31), as the third G1 persona run
// met them. Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
//
// - (a) keyboard-sr F2: End on a line TeX ended inside a word goes to the end of the word, and
//   what is typed there is saved after it, not inside it.
// - (b) keyboard-sr F3: the PDF overlay answers whether the page matches the PDF in the reading
//   layout too (at 640×400 and at 320×200, which is 400% zoom), and at 320×200 its pages are
//   there to read.
// - (c) pi-reviewer F5, overleaf-power NF9: a failed build, seen from Pages, says its first error
//   and where, and "Show line n" puts the caret on that line of the page.
// - (d) overleaf-power NF5: Find in Pages finds what a macro prints and what a citation prints, as
//   the page shows them, and selects the whole atom.
import { expect, type Page, test } from '@playwright/test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lineMapNext } from '../../apps/workers/src/linemap';
import { writeZip } from '../../packages/server/src/archive';
import { blobStore } from '../../packages/server/src/blobs';
import type { Build, Diagnostic } from '../../packages/server/src/builds';
import { connect } from '../../packages/server/src/db';
import {
  atRest,
  axeFound,
  clickAfter,
  openDetails,
  PAGES_BAR,
  PAGES_DETAILS,
  PAGES_STATUS,
  person,
  run,
  signIn,
  typingSaved,
} from './helpers';
import { importZip } from './start';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;
const ROOT = `${VIEW} .pg-root`;
const STATUS = PAGES_STATUS;

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;
type B = { id: string; status: string; stale: boolean };
const builds = async (page: Page) =>
  (await (await page.request.get(`/projects/${projectOf(page)}/builds`)).json()) as {
    latest: B | null;
    lastGood: B | null;
  };

/** The whole text of the file open on a page, from the source editor bound to it. */
const fileText = (page: Page) =>
  page.locator('.editor .source .cm-content').evaluate((content) => {
    type View = { state: { doc: { toString(): string } } };
    const view = (content as Element & { cmTile?: { root?: { view?: View } } }).cmTile?.root?.view;
    return view ? view.state.doc.toString() : null;
  });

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

const FIXTURE = join(import.meta.dirname, '..', '..', 'fixtures', 'article-basic');
/** article-basic, which Pages draws as the PDF is (pages-status.spec.ts, c). */
const CLEAN = readFileSync(join(FIXTURE, 'main.tex'), 'utf8');
/** A paragraph of long words: TeX breaks one of them at a line's end, with a hyphen. */
const LONG =
  'Interdisciplinary acknowledgement of characteristically uncomfortable responsibilities ' +
  'notwithstanding, internationalisation of telecommunication infrastructures necessitates ' +
  'extraordinarily comprehensive documentation, unquestionably demonstrating indistinguishable ' +
  'interoperability among heterogeneous implementations, counterintuitively.';
/** The overleaf-power tester's macro, printed twice in a sentence. */
const SYS = 'We call the system \\sys{}, and \\sys{} merges what it hears~\\cite{shapiro2011}.';
const WORDS = CLEAN.replace(
  '\\newcommand{\\method}{\\textsc{Weave}}',
  '\\newcommand{\\method}{\\textsc{Weave}}\n\\newcommand{\\sys}{\\textsf{Ward}}',
).replace('Our contributions are:', `${LONG}\n\n${SYS}\n\nOur contributions are:`);

/** A person, signed in, with the paper imported and open in Pages, built and settled. */
async function open(browser: Parameters<typeof person>[0], who: string, text: string) {
  const { page, email } = await person(browser, who);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/sign-in');
  await signIn(page, email);
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `${who} ${run}.zip`);
  writeFileSync(
    zip,
    await writeZip([
      { path: 'main.tex', bytes: Buffer.from(text) },
      { path: 'refs.bib', bytes: readFileSync(join(FIXTURE, 'refs.bib')) },
    ]),
  );
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  let build = '';
  await expect
    .poll(
      async () => {
        const b = (await builds(page)).latest;
        if (b && b.status === 'succeeded' && !b.stale) build = b.id;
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
  await expect(page.locator(ROOT)).toHaveAttribute('data-settled', build, { timeout: 90_000 });
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false', { timeout: 30_000 });
  await expect(page.locator(STATUS)).not.toHaveText(/^$|Building…|Built\. Matching|Not built yet/, {
    timeout: 90_000,
  });
  await atRest(page);
  return { page, build };
}

/** Paper WORDS open in Pages, and the word TeX broke at a line's end in the long paragraph. */
async function broken(browser: Parameters<typeof person>[0], who: string) {
  const { page } = await open(browser, who, WORDS);
  const para = page.locator(`${GALLEY} p`).filter({ hasText: 'Interdisciplinary' });
  // TeX broke a word of the paragraph at a line's end: the line before the hyphen.
  await expect(para.locator('.pg-hy')).toHaveCount(1);
  // The word: the last word of the line that ends in the hyphen, made whole from the text.
  const lineText = await para.evaluate((p) => {
    const hy = p.querySelector('.pg-hy')!;
    let el = hy.previousElementSibling;
    while (el && !el.classList.contains('pg-l')) el = el.previousElementSibling;
    return el!.textContent!;
  });
  const head = lineText.trim().split(/\s+/).at(-1)!;
  const word = LONG.split(/\s+/).find((w) => w.startsWith(head) && w !== head)!;
  expect(word, `the word broken after "${head}"`).toBeTruthy();
  return { page, word, first: lineText.trim().split(/\s+/)[0]! };
}

test('(a) End on a line that ends inside a word goes to the word’s end, and typing goes after it', async ({
  browser,
}) => {
  test.setTimeout(360_000);
  const { page, word, first } = await broken(browser, 'pages-words-end');
  // End from the line's first word, then a sentence typed: it goes after the whole word.
  await clickAfter(page, GALLEY, first);
  await page.keyboard.press('End');
  await page.keyboard.type(' Zanzibar.', { delay: 30 });
  await typingSaved(page);
  expect(await fileText(page)).toBe(WORDS.replace(`${word} `, `${word} Zanzibar. `));
});

test('(b) the PDF overlay answers “does it match?” in the reading layout, and shows the PDF at 400%', async ({
  browser,
}) => {
  test.setTimeout(360_000);
  const { page } = await open(browser, 'pages-words-overlay', CLEAN);
  // Drawn as pages, the paper matches its PDF.
  await expect(page.locator(STATUS)).toHaveText('Matches the PDF');
  const dialog = page.getByRole('dialog', { name: 'Compiled PDF' });
  const status = dialog.getByRole('status');
  for (const [width, height] of [
    [640, 400],
    [320, 200],
  ] as const) {
    // The tester's zooms: 200% and 400% of a 1280×800 window. The reading layout is on by itself.
    await page.setViewportSize({ width, height });
    await expect(page.locator(ROOT)).toHaveAttribute('data-reading', '');
    await expect(page.locator(STATUS)).toHaveText(
      'Reading layout: the text in one column, not laid out as the PDF’s pages.',
    );
    await page.getByRole('button', { name: 'PDF', exact: true }).click();
    await expect(dialog).toBeVisible();
    await expect
      .soft(status, `${width}×${height}`)
      .toHaveText('In page layout, the page matches this PDF.');
    // The pages are there to read: a page is drawn in the box, and the box is most of the window
    // high (the dialog scrolls to show the rest of it).
    const pane = dialog.getByRole('region', { name: 'Pages of the PDF' });
    const canvas = dialog.locator('.pdf-page canvas').first();
    await expect(canvas).toBeVisible({ timeout: 30_000 });
    const tall = await pane.evaluate((el) => el.clientHeight);
    expect(tall, `${width}×${height}: the pages' box is ${tall} px high`).toBeGreaterThanOrEqual(
      height / 2,
    );
    await pane.scrollIntoViewIfNeeded();
    await expect(canvas).toBeInViewport();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  }
});

test('(c) a failed build says its first error and where, and “Show line” goes there', async ({
  browser,
}) => {
  test.setTimeout(360_000);
  const { page, build } = await open(browser, 'pages-words-failed', CLEAN);
  // In Source, as the tester did: a command LaTeX does not know, then build.
  await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Source' }).click();
  const at = CLEAN.indexOf('Our contributions are:');
  const line = CLEAN.slice(0, at).split('\n').length;
  await page.locator('.editor .source .cm-content').evaluate(
    (content, { at }) => {
      type View = { dispatch(tr: unknown): void };
      const view = (content as Element & { cmTile?: { root?: { view?: View } } }).cmTile!.root!
        .view!;
      view.dispatch({ changes: { from: at, insert: 'We compare \\tabref{tab:cost}. ' } });
    },
    { at },
  );
  await typingSaved(page);
  await expect
    .poll(
      async () => {
        const b = (await builds(page)).latest;
        return b && b.id !== build ? b.status : 'waiting';
      },
      { message: 'the build fails', timeout: 180_000, intervals: [500] },
    )
    .toBe('failed');
  await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Pages' }).click();
  // The first error, in the build's words, and where.
  const message = `The last build failed: Undefined control sequence. LaTeX does not know \\tabref (main.tex, line ${line}).`;
  await expect(page.locator(STATUS)).toHaveText(message, { timeout: 60_000 });

  // Match Safari's mouse behavior: the detail buttons do not take focus from the editor.
  await page.locator(GALLEY).focus();
  await page.locator(PAGES_BAR).evaluate((bar) => {
    bar.addEventListener('mousedown', (e) => e.preventDefault());
  });
  await openDetails(page);
  const details = page.locator(PAGES_DETAILS);
  await expect(page.locator(GALLEY)).toBeFocused();
  await expect(details.getByText(message, { exact: true })).toBeVisible();
  const go = details.getByRole('button', { name: `Show line ${line}` });
  await go.click();
  await expect(details).toBeHidden();
  await expect(page.locator(GALLEY)).toBeFocused();
  // The caret is on that line of the page: at the start of what was written on it.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const s = getSelection()!;
        const block = (s.anchorNode as Node).parentElement?.closest('.pg-b, p, li');
        return {
          collapsed: s.isCollapsed,
          inText: !!(s.anchorNode && document.querySelector('.pg-galley')?.contains(s.anchorNode)),
          block: block?.textContent?.slice(0, 22),
          before: s.anchorNode?.textContent?.slice(0, s.anchorOffset),
        };
      }),
    )
    .toEqual({ collapsed: true, inText: true, block: 'We compare \\tabref{tab', before: '' });
  // Typed there, it goes in at the line's start in the file.
  await page.keyboard.type('Q');
  await typingSaved(page);
  expect(await fileText(page)).toBe(
    CLEAN.replace(
      'Our contributions are:',
      'QWe compare \\tabref{tab:cost}. Our contributions are:',
    ),
  );
});

test('Pages details show the full build error without a jump to the open file', async ({
  browser,
}) => {
  test.setTimeout(360_000);
  const { page } = await open(browser, 'pages-words-other-file', CLEAN);
  const message = 'An imported command is missing a required argument';
  let diagnostic: Diagnostic = { severity: 'error', message, file: 'appendix.tex', line: 12 };
  await page.route('**/projects/*/builds', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    const builds = (await response.json()) as { latest: Build | null };
    if (!builds.latest) return route.fulfill({ response });
    await route.fulfill({
      response,
      json: {
        ...builds,
        latest: { ...builds.latest, status: 'failed', diagnostics: [diagnostic] },
      },
    });
  });

  let words = `The last build failed: ${message} (appendix.tex, line 12).`;
  await expect(page.locator(STATUS)).toHaveText(words, { timeout: 20_000 });
  await openDetails(page);
  const details = page.locator(PAGES_DETAILS);
  await expect(details.getByText(words, { exact: true })).toBeVisible();
  await expect(details.getByRole('button', { name: /^Show line/ })).toHaveCount(0);

  diagnostic = { severity: 'error', message };
  words = `The last build failed: ${message}.`;
  await expect(details.getByText(words, { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(details.getByRole('button', { name: /^Show line/ })).toHaveCount(0);
});

test('(d) Find in Pages finds what a macro and a citation print, as the page shows them', async ({
  browser,
}) => {
  test.setTimeout(360_000);
  const { page } = await open(browser, 'pages-words-find', WORDS);
  const sys = page.locator(`${GALLEY} p`).filter({ hasText: 'We call the system' });
  // The page shows what they print: "Ward" twice, and the citation's label.
  await expect(sys).toContainText('We call the system Ward, and Ward merges what it hears [2].');
  await page.locator(GALLEY).first().focus();
  await page.keyboard.press('ControlOrMeta+Home');
  await page.keyboard.press('ControlOrMeta+f');
  const find = page.getByRole('search', { name: 'Find and replace in the text' });
  const box = find.getByRole('searchbox', { name: 'Find' });
  const count = find.locator('span[aria-live="polite"]:not(.note)');
  await expect(box).toBeFocused();
  // Which one is first depends on where the caret was; how many there are does not.
  await box.fill('Ward');
  await expect(count).toHaveText(/^[12] of 2$/);
  // The introduction cites shapiro2011 too: "[2]" there, and here.
  await box.fill('[2]');
  await expect(count).toHaveText(/^[12] of 2$/);
  // Across the text and the citation: the whole citation is in the match.
  await box.fill('hears [2]');
  await expect(count).toHaveText('1 of 1');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await expect(find).toBeHidden();
  // The page's selection: the word, the tie (a no-break space) and the whole citation.
  await expect.poll(() => page.evaluate(() => getSelection()!.toString())).toBe('hears\u00a0[2]');
});

test('(e) a screen reader reads whole words line by line, where TeX broke a word with a hyphen', async ({
  browser,
}) => {
  test.setTimeout(360_000);
  const { page, word } = await broken(browser, 'pages-words-said');
  const para = page.locator(`${GALLEY} p`).filter({ hasText: 'Interdisciplinary' });
  // The drawn lines, from the top: each is one [data-line] element (an atom carries one of its
  // own; this paragraph has none), and the line before the hyphen is still drawn ending inside
  // the word (TeX's line, as the PDF has it).
  await expect(para.locator('.pw-atom')).toHaveCount(0);
  const drawn = await para.evaluate((p) =>
    [...p.querySelectorAll<HTMLElement>('[data-line]:not(.pw-atom)')].map((l) => ({
      top: l.getBoundingClientRect().top,
      text: l.textContent!,
      hyphen: !!l.nextElementSibling?.classList.contains('pg-hy'),
    })),
  );
  expect(new Set(drawn.map((l) => Math.round(l.top))).size).toBe(drawn.length);
  const cut = drawn.findIndex((l) => l.hyphen);
  expect(word.startsWith(drawn[cut]!.text.trim().split(/\s+/).at(-1)!)).toBe(true);
  expect(drawn[cut]!.text.endsWith(word)).toBe(false);
  // The line after the hyphen is drawn one row below it, as every other line is below the last.
  const step = drawn[1]!.top - drawn[0]!.top;
  expect(drawn[cut + 1]!.top - drawn[cut]!.top).toBeCloseTo(step, 1);

  // What the accessibility tree says, in its order, put on the drawn line it is on.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.getDocument', { depth: -1 });
  const { result } = await cdp.send('Runtime.evaluate', {
    expression: `[...document.querySelectorAll('${GALLEY} p')].find((p) => p.textContent.includes('Interdisciplinary'))`,
  });
  const backend = (await cdp.send('DOM.describeNode', { objectId: result.objectId! })).node
    .backendNodeId;
  const { nodes } = await cdp.send('Accessibility.getFullAXTree');
  const byId = new Map(nodes.map((n) => [n.nodeId, n]));
  // Text the style sheet puts in (`content`) is on the row of the element it is put in.
  const generated = await para.evaluate((p) =>
    [...p.querySelectorAll('*')].flatMap((e) =>
      ['::before', '::after'].map((at) => ({
        content: getComputedStyle(e, at).content,
        top: e.getBoundingClientRect().top,
      })),
    ),
  );
  const top = async (n: (typeof nodes)[number]): Promise<number> => {
    if (n.backendDOMNodeId !== undefined) {
      const { model } = await cdp.send('DOM.getBoxModel', { backendNodeId: n.backendDOMNodeId });
      return model.content[1]!;
    }
    const name = JSON.stringify(String(n.name?.value));
    return generated.find((g) => g.content.split(' / ').at(-1) === name)!.top;
  };
  const rows = drawn.map(() => '');
  const walk = async (n: (typeof nodes)[number]) => {
    if (n.role?.value === 'StaticText' && !n.ignored) {
      const y = await top(n);
      let i = 0;
      drawn.forEach((l, k) => {
        if (Math.abs(l.top - y) < Math.abs(drawn[i]!.top - y)) i = k;
      });
      rows[i] += String(n.name?.value ?? '');
      return;
    }
    for (const c of n.childIds ?? []) await walk(byId.get(c)!);
  };
  await walk(nodes.find((n) => n.backendDOMNodeId === backend)!);

  // Line by line, every word said is a whole word of the paragraph, and each is said once.
  const words = new Set(LONG.split(/\s+/));
  const said = rows.map((r) => r.replace(/\s+/g, ' ').trim());
  const halves = said.flatMap((r) => r.split(' ').filter((w) => !words.has(w)));
  expect(halves, `the lines said: ${JSON.stringify(said)}`).toEqual([]);
  expect(said.join(' ')).toBe(LONG);
  expect(said[cut]!.endsWith(word)).toBe(true);
  // And the page, with a drawn piece hidden from the reader, is still clean for axe.
  expect(await axeFound(page, 'Pages, a word broken by a hyphen')).toEqual([]);
});
