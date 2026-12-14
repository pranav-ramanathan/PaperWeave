// Pages, inline commands as the build printed them (G1; DESIGN 2.3). Runs only where the web server
// was started with PAGES=1 (README.md, "Test slots").
//
// `article-basic` has a paper's own `\newcommand{\method}{...}` used as `\method{}`. Before a build
// has printed it, the page sets it through its definition (PRINTED-INLINE: it drew its LaTeX,
// which the PDF never shows); once the build has, the page draws the characters the PDF has where
// it stands, the paragraph is set on TeX's own lines word for
// word, and no pinned line is wider than its column. No drawn line then shows a backslash command
// that the PDF printed as text. Enter on the command opens it in a field, as a citation's opens.
//
// What a build printed is read by the page from the PDF and the line map, which the worker makes.
// The page is held at "not yet" (its asks for the map and for the labels wait) until the spec lets
// them through, so that it can look at the page before the build's word and after it; the spec
// runs the worker's line-map job itself, as pages-cite.spec.ts does.
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { lineMapNext, pdfText } from '../../apps/workers/src/linemap';
import { canon } from '../../packages/latex/src/linemap.ts';
import { blobStore } from '../../packages/server/src/blobs';
import { connect } from '../../packages/server/src/db';
import { atRest, person, run } from './helpers';
import { signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;
const ROOT = `${VIEW} .pg-root`;
const RAW = `${GALLEY} .pw-raw_inline`;

const FIXTURE = join(import.meta.dirname, '..', '..', 'fixtures', 'article-basic');
const MAIN = readFileSync(join(FIXTURE, 'main.tex'), 'utf8');
const FILES = [
  { path: 'main.tex', text: MAIN },
  { path: 'refs.bib', text: readFileSync(join(FIXTURE, 'refs.bib'), 'utf8') },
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
 * one line of the screen, read character by character (a command is a node of its own in the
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
async function settled(page: Page, last = 'Latency grows') {
  await expect(page.locator(GALLEY)).toContainText(last, { timeout: 30_000 });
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

const field = (page: Page) => page.getByRole('textbox', { name: 'LaTeX of command' });

test('a command is set by its definition until the build prints it; then what it printed, on TeX lines; Enter opens it', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-macros');
  const release = await hold(page);
  await signInWithPaper(page, email, `Macros ${run}`, FILES);
  await settled(page);

  // Not yet printed: the page sets the command through its definition, `\textsc{Weave}`, in small
  // capitals (PRINTED-INLINE: its LaTeX stood in, as the page had always drawn it).
  const set = page.locator(RAW).filter({ hasText: 'Weave' });
  await expect(set).toHaveCount(1);
  await expect(set).toHaveClass(/\bpw-c-typeset\b/);
  await expect(set).toHaveClass(/\bpw-c-sc\b/);
  await expect(page.locator(RAW).filter({ hasText: '\\method' })).toHaveCount(0);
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
  await expect(set).toHaveClass(/\bpw-c-typeset\b/);
  const before = (await fileText(page))!;
  expect(before).toBe(MAIN);

  // The build's word: the command is the characters the PDF has where it stands.
  release();
  await expect(page.locator(ROOT)).toHaveAttribute('data-printed', build, { timeout: 30_000 });
  await expect(page.locator(ROOT)).toHaveAttribute('data-settled', build, { timeout: 30_000 });
  await expect(page.locator(RAW).filter({ hasText: '\\method' })).toHaveCount(0);
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
  expect(await wrong(page)).toEqual([]);

  // No drawn line of any paragraph shows a backslash command the PDF printed as text; and the
  // paragraph that has `\method{}` is lines of the PDF word for word, none of them wrapped.
  const pdf = await pdfLines(page, build);
  await expect
    .poll(
      async () => {
        const rows = await paragraphs(page);
        const problems: string[] = [];
        for (const p of rows)
          for (const l of p.lines)
            if (l.text.includes('\\')) problems.push(`a line shows LaTeX: ${l.text.slice(0, 20)}`);
        const mine = rows.filter((p) => p.lines.some((l) => l.text.includes('prototype')));
        if (mine.length !== 1) return [...problems, `${mine.length} paragraphs have the command`];
        const p = mine[0];
        if (!p.pinned) problems.push('the paragraph is not pinned');
        const want = p.lines.map((l) => canon(l.text) + (l.hyphen ? '-' : ''));
        const first = pdf.indexOf(want[0]);
        if (first < 0 || want.some((l, i) => pdf[first + i] !== l))
          problems.push(`not the PDF's lines: ${JSON.stringify(want)}`);
        return problems;
      },
      { message: 'the paragraph with the command is the PDF’s, word for word', timeout: 15_000 },
    )
    .toEqual([]);

  // Enter on the selected command opens its LaTeX in a field where it sits; nothing is written
  // while it is open.
  const printed = page.locator(RAW).filter({ hasText: 'Weave' });
  await expect(printed).toHaveCount(1);
  const { margin, gap } = await page.locator(GALLEY).evaluate((galley) => {
    const title = galley.querySelector('.pg-hard-wrap[data-crop="maketitle"]')!;
    const css = getComputedStyle(title);
    return {
      margin: parseFloat(css.marginTop),
      gap:
        title.getBoundingClientRect().top -
        galley.getBoundingClientRect().top -
        parseFloat(css.top),
    };
  });
  expect(margin, 'the title has a gap before it').toBeGreaterThan(0);
  expect(gap, 'the title gap is inside the galley used for click coordinates').toBeCloseTo(
    margin,
    1,
  );
  await printed.click();
  await expect(printed).toHaveClass(/\bProseMirror-selectednode\b/);
  await page.keyboard.press('Enter');
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue('\\method{}');
  expect(await wrong(page)).toEqual([]);
  expect(await fileText(page)).toBe(before);

  // What is not one command by itself is refused; the field keeps what was typed, the file is as
  // it was. Escape drops it.
  await field(page).fill('\\method{} and more');
  await page.keyboard.press('Enter');
  await expect(page.locator(`${GALLEY} .pw-c-note`)).toContainText('not one command by itself');
  await expect(field(page)).toHaveValue('\\method{} and more');
  expect(await fileText(page)).toBe(before);
  await page.keyboard.press('Escape');
  await expect(field(page)).toHaveCount(0);
  expect(await fileText(page)).toBe(before);
  await expect(page.locator(RAW).filter({ hasText: 'Weave' })).toHaveCount(1);

  // A double click opens it too, and Enter puts the new command in place of the old: the bytes
  // around it are identical.
  await page.locator(RAW).filter({ hasText: 'Weave' }).dblclick();
  await expect(field(page)).toHaveValue('\\method{}');
  await field(page).fill('\\textsc{Weave}');
  expect(await fileText(page)).toBe(before);
  await page.keyboard.press('Enter');
  await expect(field(page)).toHaveCount(0);
  const after = before.replace('\\method{}', '\\textsc{Weave}');
  expect(after).not.toBe(before);
  await expect.poll(() => fileText(page)).toBe(after);
  await expect(page.locator(GALLEY)).toBeFocused();
});

const CODE = [
  '\\documentclass[11pt]{article}',
  '\\usepackage{listings}',
  '\\newcommand{\\code}[1]{\\texttt{#1}}',
  '\\begin{document}',
  '\\section{Code}',
  'Alpha beta gamma delta epsilon zeta eta theta iota kappa lambda omicron pi rho sigma, and in the code \\lstinline|push(q, x)| keeps the index in range, while \\code{q.len} is the length of the queue; the rest of this sentence goes on for a while so that the paragraph needs a second line. Closing words stay put.',
  '\\end{document}',
  '',
].join('\n');

test('a command the PDF set in a typewriter face is drawn in the monospaced one, the others in the body face', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-macros-code');
  const release = await hold(page);
  await signInWithPaper(page, email, `Code ${run}`, [{ path: 'main.tex', text: CODE }]);
  await settled(page, 'Closing words');

  // Before the build, set by the page as LaTeX sets them (PRINTED-INLINE: they were their LaTeX,
  // in the galley's monospaced face): `\code` through its definition, `\texttt`, in the
  // monospaced face; `\lstinline` in the body's, as the package's default style sets it.
  const atom = (text: string) => page.locator(RAW).filter({ hasText: text });
  await expect(atom('\\')).toHaveCount(0);
  await expect(atom('push(q, x)')).toHaveCount(1);
  await expect(atom('q.len')).toHaveCount(1);
  const mono = await atom('q.len').evaluate((e) => getComputedStyle(e).fontFamily);
  const body = await page
    .locator(`${GALLEY} p`)
    .first()
    .evaluate((e) => getComputedStyle(e).fontFamily);
  expect(mono).not.toBe(body);
  await expect(atom('push(q, x)')).toHaveCSS('font-family', body);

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
  release();
  await expect(page.locator(ROOT)).toHaveAttribute('data-printed', build, { timeout: 30_000 });
  await expect(page.locator(ROOT)).toHaveAttribute('data-settled', build, { timeout: 30_000 });

  // What the PDF printed, in the face it set it in: `\code` is typewriter (cmtt here) and is
  // drawn in the paper's own typewriter face, Latin Modern Mono, not the app's monospace it was
  // drawn in before the build; `\lstinline` is set in the body's face by the package's default
  // style, and is drawn in the body's. No backslash is drawn, and the paragraph is the PDF's lines word for
  // word.
  await expect(atom('push(q, x)')).toHaveCount(1);
  const command = atom('q.len');
  await expect(command).toHaveCount(1);
  // The fitted span paints the command. The enclosing box follows the row's metrics.
  const letters = command.locator(':scope > .pw-c-fit');
  await expect(letters).toHaveText('q.len');
  await expect(letters).toHaveCSS('font-family', /^"PW Latin Modern Mono", /);
  expect(await letters.evaluate((e) => getComputedStyle(e).fontFamily)).not.toBe(mono);
  await expect(atom('push(q, x)')).toHaveCSS('font-family', body);
  await expect(page.locator(RAW).filter({ hasText: '\\' })).toHaveCount(0);
  const pdf = await pdfLines(page, build);
  await expect
    .poll(
      async () => {
        const rows = (await paragraphs(page)).filter((p) =>
          p.lines.some((l) => l.text.includes('Alpha')),
        );
        if (rows.length !== 1) return [`${rows.length} paragraphs`];
        const p = rows[0];
        const want = p.lines.map((l) => canon(l.text) + (l.hyphen ? '-' : ''));
        const first = pdf.indexOf(want[0]);
        const out: string[] = p.pinned ? [] : ['not pinned'];
        if (first < 0 || want.some((l, i) => pdf[first + i] !== l))
          out.push(`not the PDF's lines: ${JSON.stringify(want)}`);
        return out;
      },
      { message: "the paragraph's lines are lines of the PDF", timeout: 15_000 },
    )
    .toEqual([]);

  await command.scrollIntoViewIfNeeded();
  const geometry = await letters.evaluate((span) => {
    const box = span.parentElement!;
    const rect = box.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(span);
    const text = range.getBoundingClientRect();
    return {
      height: rect.height,
      lineHeight: parseFloat(getComputedStyle(box.closest('p')!).lineHeight),
      width: rect.width,
      textWidth: text.width,
      textHeight: text.height,
      visible: span.checkVisibility({ visibilityProperty: true, opacityProperty: true }),
      textHit: box.contains(
        document.elementFromPoint(text.x + text.width / 2, text.y + text.height / 2),
      ),
      center: { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 },
    };
  });
  expect(geometry.height, 'the command box keeps a full row of height').toBeCloseTo(
    geometry.lineHeight,
    1,
  );
  expect(geometry.visible, 'the fitted text is visible').toBe(true);
  expect(geometry.textWidth).toBeGreaterThan(0);
  expect(geometry.textHeight).toBeGreaterThan(0);
  // The renderer skips scaling within 0.2%. Chromium lays text out in 1/64 px units.
  expect(
    Math.abs(geometry.textWidth - geometry.width),
    'the drawn letters fill the command box',
  ).toBeLessThanOrEqual(geometry.textWidth * 0.002 + 2 / 64);
  expect(geometry.textHit, 'the letters are inside the command hit target').toBe(true);
  await page.mouse.click(geometry.center.x, geometry.center.y);
  await expect(command).toHaveClass(/ProseMirror-selectednode/);
});
