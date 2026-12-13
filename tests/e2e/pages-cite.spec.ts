// Pages, citations and references as the build printed them (P26; DESIGN 2.3). Runs only where the
// web server was started with PAGES=1 (README.md, "Test slots").
//
// - Before a build has printed them, a citation is a placeholder in the text's colour (PRINTED-
//   INLINE: it was its key, muted, which is LaTeX the PDF never shows), a reference its key, muted,
//   and the page shows no LaTeX. Once the build has, it is what the PDF has where the command stands: "[2]",
//   "[1, 2]", "2". Every paragraph the build saw is then set on TeX's own lines, and each of its
//   lines is a line of the PDF, word for word: so what the breaker measured for a citation is what
//   TeX printed, and no pinned line is wider than its column.
// - Enter on a selected citation opens its command in a field where it sits; nothing is written
//   while it is open; Enter puts the new command in place of the old and the bytes around it are
//   identical. What is not one citation or reference by itself is refused, with the field kept.
// - A co-author's concurrent change to the same command is not overwritten.
//
// What a build printed is read by the page from the PDF and the line map, which the worker makes.
// The page is held at "not yet" (its asks for the map and for the labels wait) until the spec lets
// them through, so that it can look at the page before the build's word and after it; the spec
// runs the worker's line-map job itself, as pages-settle.spec.ts does.
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { lineMapNext, pdfText } from '../../apps/workers/src/linemap';
import { canon } from '../../packages/latex/src/linemap.ts';
import { blobStore } from '../../packages/server/src/blobs';
import { connect } from '../../packages/server/src/db';
import { atRest, person, run } from './helpers';
import { inviteAndJoin, signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;
const ROOT = `${VIEW} .pg-root`;
const CITES = `${GALLEY} .pw-cite`;
const REFS = `${GALLEY} .pw-ref`;
/** The commands this task draws as what they print: their LaTeX is nowhere on the page. */
const COMMANDS = /\\(cite|ref)\b/;

const MAIN = [
  '\\documentclass[11pt]{article}',
  '\\begin{document}',
  '\\section{Introduction}',
  '\\label{sec:intro}',
  'Collaborative editors must merge concurrent changes without losing work~\\cite{shapiro2011}. Earlier systems used a central transform server; later ones use replicated data types~\\cite{nicolaescu2016,shapiro2011}. We describe the merge in Section~\\ref{sec:method} and measure it against the baseline of Section~\\ref{sec:intro}, and then we close with a short discussion of what we did not try.',
  '',
  '\\section{Method}',
  '\\label{sec:method}',
  'Each replica keeps a sequence and applies every edit it hears, in the order it hears them; the claim of Section~\\ref{sec:intro} follows~\\cite{nicolaescu2016}. Closing words stay put.',
  '',
  '\\bibliographystyle{plain}',
  '\\bibliography{refs}',
  '\\end{document}',
  '',
].join('\n');
const BIB = [
  '@inproceedings{shapiro2011,',
  '  author    = {Marc Shapiro and Nuno Preguica and Carlos Baquero and Marek Zawirski},',
  '  title     = {Conflict-Free Replicated Data Types},',
  '  booktitle = {Stabilization, Safety, and Security of Distributed Systems},',
  '  year      = {2011},',
  '  pages     = {386--400}',
  '}',
  '',
  '@inproceedings{nicolaescu2016,',
  '  author    = {Petru Nicolaescu and Kevin Jahns and Michael Derntl and Ralf Klamma},',
  '  title     = {Near Real-Time Peer-to-Peer Shared Editing on Extensible Data Types},',
  '  booktitle = {Proceedings of GROUP},',
  '  year      = {2016},',
  '  pages     = {39--49}',
  '}',
  '',
].join('\n');
const FILES = [
  { path: 'main.tex', text: MAIN },
  { path: 'refs.bib', text: BIB },
];

/** The whole text of the file open on a page, from the source editor bound to it (under Pages too). */
const fileText = (page: Page) =>
  page.locator('.editor .source .cm-content').evaluate((content) => {
    type View = { state: { doc: { toString(): string } } };
    const view = (content as Element & { cmTile?: { root?: { view?: View } } }).cmTile?.root?.view;
    return view ? view.state.doc.toString() : null;
  });

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;
type B = { id: string; status: string };
type Builds = { latest: B | null; lastGood: B | null };
const builds = async (page: Page) =>
  (await (await page.request.get(`/projects/${projectOf(page)}/builds`)).json()) as Builds;

/** The first build, once it has succeeded. */
async function firstBuild(page: Page) {
  let id = '';
  await expect
    .poll(
      async () => {
        const b = await builds(page);
        if (!b.latest) return 'waiting for a build';
        if (b.latest.status !== 'succeeded') return b.latest.status;
        id = b.latest.id;
        return 'succeeded';
      },
      { timeout: 150_000, intervals: [500] },
    )
    .toBe('succeeded');
  return id;
}

/** Run the worker's line-map job until it has nothing left to map. */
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

/** Hold the page's asks for the line map and the labels until `release()`. */
async function hold(page: Page) {
  let release!: () => void;
  const open = new Promise<void>((r) => (release = r));
  const wait = async (route: { fallback(): Promise<void> }) => {
    await open;
    await route.fallback();
  };
  await page.route('**/projects/*/builds/*/lines', wait);
  await page.route('**/projects/*/builds/*/labels', wait);
  held.set(page, true);
  return () => {
    held.set(page, false);
    release();
  };
}

/** Whether the page's line maps are held back now (`hold`): it cannot settle while they are. */
const held = new WeakMap<Page, boolean>();

/** The PDF's lines, in reading order, each as its text in the line map's spelling. */
async function pdfLines(page: Page, build: string) {
  const bytes = await (
    await page.request.get(`/projects/${projectOf(page)}/builds/${build}/pdf`)
  ).body();
  const pages = await pdfText(new Uint8Array(bytes));
  const out: string[] = [];
  for (const p of pages) {
    const rows = new Map<number, { x: number; s: string }[]>();
    for (const it of p.items) {
      if (!it.str.trim()) continue;
      const y = Math.round(it.transform[5]);
      const row = rows.get(y) ?? [];
      row.push({ x: it.transform[4], s: it.str });
      rows.set(y, row);
    }
    for (const y of [...rows.keys()].sort((a, b) => b - a))
      out.push(
        canon(
          rows
            .get(y)!
            .sort((a, b) => a.x - b.x)
            .map((r) => r.s)
            .join(''),
        ),
      );
  }
  return out;
}

type Para = { marker: string; pinned: boolean; lines: { text: string; hyphen: boolean }[] };

/**
 * Every paragraph of the page: whether it is pinned, and its rows as drawn. A row is what is on
 * one line of the screen, read character by character (a citation is a node of its own in the
 * line, so the line's elements are not the line); a line wider than its column wraps into a second
 * row, which is what this is made to see.
 */
const paragraphs = (page: Page): Promise<Para[]> =>
  page.evaluate(
    (galley) =>
      [...document.querySelectorAll(`${galley} p`)].map((p) => {
        const rows: { top: number; text: string; hyphen: boolean }[] = [];
        const walk = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
        const range = document.createRange();
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          const data = (n as Text).data;
          for (let i = 0; i < data.length; i++) {
            range.setStart(n, i);
            range.setEnd(n, i + 1);
            const box = range.getBoundingClientRect();
            if (!box.height) continue;
            let row = rows.at(-1);
            if (!row || Math.abs(row.top - box.top) > 5) {
              row = { top: box.top, text: '', hyphen: false };
              rows.push(row);
            }
            row.text += data[i];
          }
        }
        // A line that ends inside a word is followed by its hyphen (drawn, not in the text).
        for (const hy of p.querySelectorAll('.pg-hy')) {
          const top = hy.getBoundingClientRect().top;
          const row = rows.find((r) => Math.abs(r.top - top) <= 5);
          if (row) row.hyphen = true;
        }
        return {
          marker: p.textContent!.slice(-12),
          pinned: p.hasAttribute('data-pinned'),
          lines: rows.map(({ text, hyphen }) => ({ text, hyphen })),
        };
      }),
    GALLEY,
  );

/** The file's text is in, the faces are loaded and no page is behind. */
async function settled(page: Page) {
  await expect(page.locator(GALLEY)).toContainText('Closing words', { timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready.then(() => null));
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
}

/** What axe says about the pages, as a list of what is wrong. */
async function wrong(page: Page) {
  // The page as it stays (helpers.ts `atRest`): a settle that starts while axe reads fades lines
  // in from faint ink, and axe read them faint (color-contrast, pages-cite:233 at line 279).
  await atRest(page, { held: held.get(page) ?? false });
  const { violations } = await new AxeBuilder({ page })
    .include(VIEW)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join('; ')}`);
}

const field = (page: Page, what: 'citation' | 'reference') =>
  page.getByRole('textbox', { name: `LaTeX of ${what}` });

test('a citation is a placeholder until the build prints it; Enter opens the command; the bytes around it stay', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-cite');
  const release = await hold(page);
  await signInWithPaper(page, email, `Cites ${run}`, FILES);
  await settled(page);

  // Not yet printed: each citation a placeholder in the text's colour, named by its keys to a
  // reader (PRINTED-INLINE: it was its keys, muted); the references their keys, muted; and none of
  // their commands on the page.
  await expect(page.locator(CITES)).toHaveText(['…', '…', '…']);
  await expect(page.locator(CITES).nth(1)).toHaveAttribute(
    'aria-label',
    'citation, not built yet: nicolaescu2016, shapiro2011',
  );
  await expect(page.locator(REFS)).toHaveText(['sec:method', 'sec:intro', 'sec:intro']);
  await expect(page.locator(GALLEY)).not.toContainText(COMMANDS);
  const citation = page.locator(CITES).first();
  const textColor = await citation.evaluate((el) => getComputedStyle(el.parentElement!).color);
  await expect(citation).toHaveCSS('color', textColor);
  await expect(page.locator(REFS).first()).toHaveCSS('color', 'rgb(89, 89, 89)');
  expect(await wrong(page)).toEqual([]);
  // A press on one selects it, and Enter opens its command. (As wide as its keys, the first ran its
  // line past the column; the browser wrapped it onto the row below, which the page had not
  // counted, and the press went to "Earlie|r" there: Enter split the paragraph.)
  await page.locator(CITES).first().click();
  await page.keyboard.press('Enter');
  await expect(field(page, 'citation')).toHaveValue('\\cite{shapiro2011}');
  await page.keyboard.press('Escape');
  await expect(field(page, 'citation')).toHaveCount(0);
  expect(await fileText(page)).toBe(MAIN);

  // The build runs and is mapped; the page has not heard of it.
  const build = await firstBuild(page);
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
  await expect(page.locator(CITES).first()).toHaveText('…');
  const before = (await fileText(page))!;
  expect(before).toBe(MAIN);

  // Open the first citation while the lines and labels are still held. Its wider LaTeX field
  // used to rebreak the paragraph and take down the field before it received the keyboard.
  await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 90_000 });
  const early = field(page, 'citation');
  const original = '\\cite{shapiro2011}';
  const draft = '\\cite{shapiro2011,nicolaescu2016}';
  await page.locator(CITES).first().click();
  await page.keyboard.press('Enter');
  await expect(early).toBeFocused();
  await expect(early).toHaveValue(original);
  await early.fill(draft);
  expect(await fileText(page)).toBe(before);

  // What the build printed: from the PDF, where each command stands.
  release();
  await expect(page.locator(ROOT)).toHaveAttribute('data-printed', build, { timeout: 30_000 });
  await expect(page.locator(ROOT)).toHaveAttribute('data-settled', build, { timeout: 30_000 });
  await expect(early).toBeFocused();
  await expect(early).toHaveValue(draft);
  expect(await fileText(page)).toBe(before);
  await early.fill(original);
  await page.keyboard.press('Escape');
  await expect(early).toHaveCount(0);
  await expect(page.locator(CITES)).toHaveText(['[2]', '[1, 2]', '[1]']);
  await expect(page.locator(REFS)).toHaveText(['2', '1', '1']);
  await expect(page.locator(CITES).first()).not.toHaveCSS('color', 'rgb(89, 89, 89)');
  await expect(page.locator(GALLEY)).not.toContainText(COMMANDS);
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
  expect(await wrong(page)).toEqual([]);

  // Set on TeX's lines, each is a line of the PDF word for word: what the breaker measured for
  // each citation and reference is what TeX printed, and no line wrapped.
  const pdf = await pdfLines(page, build);
  // (Polled: the lines are drawn a frame after the page says it has settled, and more slowly on a
  // machine that is busy. What is asked of them is the same.)
  await expect
    .poll(
      async () => {
        const rows = (await paragraphs(page)).filter((p) => p.pinned);
        let at = 0;
        const wrong: string[] = rows.length < 2 ? [`${rows.length} paragraphs are pinned`] : [];
        for (const p of rows) {
          const want = p.lines.map((l) => canon(l.text) + (l.hyphen ? '-' : ''));
          const first = pdf.indexOf(want[0], at);
          if (first < 0 || want.some((l, i) => pdf[first + i] !== l))
            wrong.push(`the paragraph ending "${p.marker}": ${JSON.stringify(want)}`);
          else at = first + want.length;
        }
        return wrong;
      },
      { message: "each pinned paragraph's lines are lines of the PDF", timeout: 15_000 },
    )
    .toEqual([]);

  // Enter on a selected citation opens its command; nothing is written while it is open.
  const method = page.locator(`${GALLEY} p`).filter({ hasText: 'Closing words stay put.' });
  const paperWidth = () => method.evaluate((paragraph) => paragraph.style.width);
  // The paragraph's explicit width comes from its applied PDF anchors.
  const width = await paperWidth();
  expect(width).toMatch(/^\d+(\.\d+)?px$/);
  await page.locator(CITES).nth(2).click();
  await page.keyboard.press('Enter');
  await expect(field(page, 'citation')).toBeFocused();
  await expect(field(page, 'citation')).toHaveValue('\\cite{nicolaescu2016}');
  expect(await paperWidth()).toBe(width);
  expect(await wrong(page)).toEqual([]);
  await field(page, 'citation').fill('\\cite{shapiro2011}');
  expect(await fileText(page)).toBe(before);
  // Enter puts the new command in place of the old: the bytes around it are identical.
  await page.keyboard.press('Enter');
  await expect(field(page, 'citation')).toHaveCount(0);
  const after = before.replace('\\cite{nicolaescu2016}', '\\cite{shapiro2011}');
  expect(after).not.toBe(before);
  await expect.poll(() => fileText(page)).toBe(after);
  // The same command prints the same: the build's word for it is the new one's too.
  await expect(page.locator(CITES)).toHaveText(['[2]', '[1, 2]', '[2]']);
  await expect(page.locator(GALLEY)).toBeFocused();

  // What is not one citation by itself is refused; the field keeps what was typed and the file is
  // as it was. Escape drops it.
  await page.locator(CITES).first().click();
  await page.keyboard.press('Enter');
  await field(page, 'citation').fill('\\cite{nicolaescu2016} and more');
  await page.keyboard.press('Enter');
  await expect(page.locator(`${GALLEY} .pw-c-note`)).toContainText(
    'not one citation or reference by itself',
  );
  await expect(field(page, 'citation')).toHaveValue('\\cite{nicolaescu2016} and more');
  expect(await fileText(page)).toBe(after);
  await page.keyboard.press('Escape');
  await expect(field(page, 'citation')).toHaveCount(0);
  expect(await fileText(page)).toBe(after);
  await expect(page.locator(CITES).first()).toHaveText('[2]');

  // A reference opens the same way, and Escape on it as it was changes nothing.
  await page.locator(REFS).first().click();
  await page.keyboard.press('Enter');
  await expect(field(page, 'reference')).toHaveValue('\\ref{sec:method}');
  await page.keyboard.press('Escape');
  await expect(field(page, 'reference')).toHaveCount(0);
  expect(await fileText(page)).toBe(after);
  await expect(page.locator(REFS).first()).toHaveText('2');
});

test("a co-author's concurrent change to the same citation is not overwritten", async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const a = await person(browser, 'pages-cite-a');
  const b = await person(browser, 'pages-cite-b');
  await signInWithPaper(a.page, a.email, `Cites together ${run}`, FILES);
  await inviteAndJoin(a.page, b.page, b.email, 'editor');
  await settled(b.page);
  await settled(a.page);

  // Both open the first citation. A types first but leaves second.
  await a.page.locator(CITES).first().click();
  await a.page.keyboard.press('Enter');
  await expect(field(a.page, 'citation')).toHaveValue('\\cite{shapiro2011}');
  await b.page.locator(CITES).first().click();
  await b.page.keyboard.press('Enter');
  await expect(field(b.page, 'citation')).toHaveValue('\\cite{shapiro2011}');
  await field(a.page, 'citation').fill('\\cite{shapiro2011,nicolaescu2016}');
  await field(b.page, 'citation').fill('\\cite{nicolaescu2016}');

  // B leaves first: its change is in the paper, and A's open field is told that it changed.
  await b.page.keyboard.press('Enter');
  await expect(field(b.page, 'citation')).toHaveCount(0);
  await expect.poll(() => fileText(a.page)).toContain('work~\\cite{nicolaescu2016}.');
  await expect(a.page.locator(`${GALLEY} .pw-c-note`)).toContainText('changed by someone else');
  await expect(field(a.page, 'citation')).toBeFocused();
  await expect(field(a.page, 'citation')).toHaveValue('\\cite{shapiro2011,nicolaescu2016}');

  // A leaves: refused. B's command stays, what A typed stays in A's field, with the problem named.
  await a.page.keyboard.press('Enter');
  await expect(a.page.locator(`${GALLEY} .pw-c-note`)).toContainText(
    'changed before the edit arrived',
  );
  await expect(field(a.page, 'citation')).toHaveValue('\\cite{shapiro2011,nicolaescu2016}');
  const text = (await fileText(a.page))!;
  expect(text).toContain('work~\\cite{nicolaescu2016}.');
  expect(text).not.toContain('\\cite{shapiro2011,nicolaescu2016}');

  // Escape drops A's version; the file is as B left it.
  await a.page.keyboard.press('Escape');
  await expect(field(a.page, 'citation')).toHaveCount(0);
  expect(await fileText(a.page)).toBe(text);
  await expect.poll(() => fileText(b.page)).toBe(text);
});
