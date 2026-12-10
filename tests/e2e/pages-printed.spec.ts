// Pages, inline commands and citations drawn as the PDF prints them, also while typing
// (PRINTED-INLINE). Runs only where the web server was started with PAGES=1 (README.md, "Test
// slots").
//
// The owner's ICML paper, sheet 3: `\textsuperscript{*}Equal contribution` was drawn as its LaTeX,
// nineteen characters of typewriter where TeX set one small raised star. Pinned on TeX's lines, the
// line ran on past its column into the next one; while the paragraph was typed in, the page broke
// it itself, a row longer than TeX's, and its last row was drawn over the paragraph below it. An
// address set by `\url` ran out of its column the same way, and a citation in a paragraph the line
// map could not prove was its key, muted, before and after typing next to it.
//
// fixtures/pages-printed is a two-column paper in our own words with those shapes: a long
// paragraph with a raised star in its middle and a paragraph right below it, an address, a `\verb`,
// natbib's `\citet` and `\citep`, a style's shorthand for `\citeyearpar`, and a `\cite` (which its
// style makes a `\citep`) on a paragraph whose citation TeX broke across two lines, so that the map
// cannot prove it. FEEL_ICML_KIT names a folder holding the official kit (not in the repo: it has
// no licence); where it is set, the first test reads it too.
//
// The page is read as the feel check reads it (scripts/pages/feel/record.ts): each drawn row, in
// PDF points from its sheet's top left. The columns are the ones the build's look says.
import { expect, type Page, test } from '@playwright/test';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pdfText } from '../../apps/workers/src/linemap';
import type { LineMap } from '../../packages/latex/src/linemap.ts';
import { writeZip } from '../../packages/server/src/archive';
import { installRecorder, type RecorderApi, type Row } from '../../scripts/pages/feel/record.ts';
import { atRest, choosePages, keysArrive, person, run, signIn } from './helpers';
import { importZip } from './start';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');
test.use({ deviceScaleFactor: 2, viewport: { width: 1400, height: 1500 } });

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;
const ROOT = `${VIEW} .pg-root`;
const CITES = `${GALLEY} .pw-cite`;
/** The colour of an atom drawn by its key, muted (pages-cite.spec.ts). */
const MUTED = 'rgb(89, 89, 89)';
/** How far past its column a row may end: TeX's own lines end within this of it. */
const SLACK = 1.5;

type File = { path: string; bytes: Uint8Array };
const folder = (dir: string, only?: string[]): File[] =>
  readdirSync(dir)
    .filter((f) => !only || only.includes(f))
    .map((f) => ({ path: f, bytes: readFileSync(join(dir, f)) }));

type Paper = {
  name: string;
  root: string;
  files: () => File[];
  /** Words of the paragraph with the raised mark, as drawn, and of the source of its mark. */
  raised: { drawn: string; source: string };
  /** Words of the line with the address, as drawn. */
  address: string;
};

const FIXTURE: Paper = {
  name: 'printed',
  root: 'main.tex',
  files: () => folder(join(import.meta.dirname, '..', '..', 'fixtures', 'pages-printed')),
  raised: { drawn: 'Equal share of the work', source: '\\textsuperscript{*}Equal share' },
  address: 'Its notes are kept at',
};
const KIT = process.env.FEEL_ICML_KIT;
const PAPERS: Paper[] = [FIXTURE];
if (KIT)
  PAPERS.push({
    name: 'icml2027-kit',
    root: 'example_paper.tex',
    files: () =>
      folder(KIT, [
        'algorithm.sty',
        'algorithmic.sty',
        'example_paper.bib',
        'example_paper.tex',
        'fancyhdr.sty',
        'icml2027.bst',
        'icml2027.sty',
        'icml_numpapers.pdf',
      ]),
    // (TeX breaks "contribution" over two lines.)
    raised: {
      drawn: 'in superscript, and the term',
      source: '\\textsuperscript{*}Equal contribution',
    },
    address: 'provided on the conference website',
  });

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;
type Build = { id: string; status: string; stale: boolean };

/** The build of the text as it is now, once it has succeeded. */
async function built(page: Page): Promise<string> {
  let id = '';
  await expect
    .poll(
      async () => {
        const res = await page.request.get(`/projects/${projectOf(page)}/builds`);
        const last = ((await res.json()) as { latest: Build | null }).latest;
        if (!last) return 'no build';
        if (last.status === 'queued' || last.status === 'running') return 'building';
        id = last.id;
        return last.stale ? 'stale' : last.status;
      },
      { message: 'a build of the paper as it is now', timeout: 600_000, intervals: [500] },
    )
    .toBe('succeeded');
  return id;
}

type Column = { left: number; right: number };
/** What a build made that this reads: its line map, its columns and the PDF's text. */
async function madeOf(page: Page, build: string) {
  const base = `/projects/${projectOf(page)}/builds/${build}`;
  let map: LineMap | null = null;
  let columns: Column[] | null = null;
  await expect
    .poll(
      async () => {
        const l = await page.request.get(`${base}/lines`);
        if (l.status() === 200) map = (await l.json()) as LineMap;
        const k = await page.request.get(`${base}/look`);
        if (k.status() === 200) columns = ((await k.json()) as { columns: Column[] }).columns;
        return map && columns ? 'made' : 'making';
      },
      { message: "the build's line map and look", timeout: 120_000, intervals: [500] },
    )
    .toBe('made');
  const pdf = await page.request.get(`${base}/pdf`);
  const text = (await pdfText(new Uint8Array(await pdf.body())))
    .flatMap((p) => p.items.map((i) => i.str))
    .join(' ');
  return { map: map! as LineMap, columns: columns! as Column[], text };
}

/** Open a paper's root in Pages, with the recorder in the page. */
async function open(page: Page, email: string, paper: Pick<Paper, 'name' | 'root' | 'files'>) {
  await page.goto('/sign-in');
  await signIn(page, email);
  const zip = join(
    mkdtempSync(join(tmpdir(), 'paperweave-e2e-')),
    `Printed ${paper.name} ${run}.zip`,
  );
  writeFileSync(zip, await writeZip(paper.files()));
  await importZip(page, zip);
  await page.getByRole('link', { name: paper.root }).first().click();
  await choosePages(page);
  await expect(page.locator(GALLEY)).not.toBeEmpty({ timeout: 120_000 });
  await page.evaluate(installRecorder);
}

/** The page once it has taken a build's word, and stopped moving. */
async function landed(page: Page, build: string) {
  await expect(page.locator(ROOT)).toHaveAttribute('data-printed', build, { timeout: 120_000 });
  await expect(page.locator(ROOT)).toHaveAttribute('data-settled', build, { timeout: 120_000 });
  await atRest(page);
  await still(page);
}

async function still(page: Page) {
  const ok = await page.evaluate(() =>
    (window as unknown as { __feel: RecorderApi }).__feel.still(30, 60 * 60),
  );
  expect(ok, 'the page stops moving').toBe(true);
}

/** Every row of text drawn on every sheet. */
const rowsOf = async (page: Page) =>
  (
    await page.evaluate(() =>
      (window as unknown as { __feel: RecorderApi }).__feel.snapshot('printed'),
    )
  ).rows.filter((r) => r.kind === 'line');

const squash = (s: string) => s.replace(/\s+/g, '');
/** The rows of the block whose rows hold `words` (spaces aside). */
function blockOf(rows: Row[], words: string) {
  const at = rows.find((r) => squash(r.text).includes(squash(words)));
  expect(at, `"${words}" is drawn`).toBeTruthy();
  return rows.filter((r) => r.block === at!.block && r.sheet === at!.sheet);
}
/** The block of the line map whose LaTeX holds `source`, and how many lines TeX set it on. */
function texLines(map: LineMap, text: string, source: string) {
  const block = map.blocks.find((b) => text.slice(b.from, b.to).includes(source));
  expect(block, `the map has the block of "${source}"`).toBeTruthy();
  expect(block!.confidence, 'TeX set it on lines the map proves').toBe('exact');
  return block!.lines.length;
}
/** Each row that is not inside a column: as "its text: left–right". */
const outside = (rows: Row[], columns: Column[]) =>
  rows
    .filter(
      (r) =>
        // A block set across the page (a title) is not in a column.
        r.bw <= Math.max(...columns.map((c) => c.right - c.left)) + 2 &&
        !columns.some((c) => r.left >= c.left - SLACK && r.right <= c.right + SLACK),
    )
    .map((r) => `${r.text.slice(0, 40)}: ${r.left}–${r.right}`);
/** The rows of other blocks on the same sheet that `rows` lie over (by more than half a point). */
const under = (rows: Row[], all: Row[]) =>
  all
    .filter((o) => !rows.includes(o) && o.block !== rows[0]!.block)
    .filter((o) =>
      rows.some(
        (r) =>
          r.sheet === o.sheet &&
          Math.min(r.right, o.right) - Math.max(r.left, o.left) > 0.5 &&
          Math.min(r.bottom, o.bottom) - Math.max(r.top, o.top) > 0.5,
      ),
    )
    .map((o) => o.text.slice(0, 40));
/**
 * The LaTeX drawn in rows: every control word (`\name`) of their text that the PDF does not print
 * (a `\verb` of a command prints it, and is drawn so).
 */
const latexIn = (rows: Row[], pdf: string) =>
  rows.flatMap((r) =>
    (r.text.match(/\\[A-Za-z@]+/g) ?? [])
      // (The PDF's text items of a formula, `$\mathtt{\backslash begin}$`, are apart.)
      .filter((w) => !squash(pdf).includes(w))
      .map((w) => `${w} in "${r.text.slice(0, 50)}"`),
  );

/** Where `phrase` is drawn, after its k-th character that is not a space. */
async function pointIn(page: Page, phrase: string, k: number) {
  const at = await page.evaluate(
    ({ GALLEY, phrase, k }) => {
      const gap = /\s/;
      const want = phrase.replace(/\s/g, '');
      const kk = phrase.slice(0, k).replace(/\s/g, '').length;
      for (const block of document.querySelector(GALLEY)!.children) {
        const chars: { node: Text; i: number }[] = [];
        let text = '';
        const walk = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          const t = n as Text;
          for (let i = 0; i < t.data.length; i++) {
            if (gap.test(t.data[i]!)) continue;
            chars.push({ node: t, i });
            text += t.data[i];
          }
        }
        const j = text.indexOf(want);
        if (j < 0) continue;
        const ref = chars[j + kk - 1]!;
        const range = document.createRange();
        range.setStart(ref.node, ref.i);
        range.setEnd(ref.node, ref.i + 1);
        const r = range.getBoundingClientRect();
        return { x: r.right - 0.6, y: r.top + r.height / 2 };
      }
      return null;
    },
    { GALLEY, phrase, k },
  );
  expect(at, `"${phrase}" is drawn`).not.toBeNull();
  return at!;
}

/** Click after `phrase`'s k-th character and type `text`, every key arriving. */
async function typeAt(page: Page, phrase: string, k: number, text: string) {
  const at = await pointIn(page, phrase, k);
  await page.mouse.click(at.x, at.y);
  await expect(page.locator(GALLEY)).toBeFocused();
  await keysArrive(page, text.length, () => page.keyboard.type(text, { delay: 30 }));
}

/**
 * Hold the page's asks for the line maps of every build but `build` until `release()`: the page
 * stays as it is while typed in, whatever the builds of the typing do.
 */
async function holdAfter(page: Page, build: string) {
  let release!: () => void;
  const open = new Promise<void>((r) => (release = r));
  await page.route('**/projects/*/builds/*/lines', async (route) => {
    if (!route.request().url().includes(`/builds/${build}/`)) await open;
    await route.fallback();
  });
  return release;
}

for (const paper of PAPERS)
  test(`no drawn line shows LaTeX the PDF does not print: ${paper.name}`, async ({ browser }) => {
    test.setTimeout(paper === FIXTURE ? 300_000 : 20 * 60_000);
    const { page, email } = await person(browser, 'pages-printed');
    await open(page, email, paper);
    const build = await built(page);
    const made = await madeOf(page, build);
    await landed(page, build);
    const rows = await rowsOf(page);
    expect(rows.length).toBeGreaterThan(20);
    // (On main: `\textsuperscript`, `\url` and the citations' keys, drawn as their LaTeX.)
    expect(latexIn(rows, made.text)).toEqual([]);
    // Neither LaTeX nor a key, muted: every command and citation as the PDF prints it, or set by
    // the page. (A footnote's mark by its key is the number the paper counts: footmark.ts.)
    const otherwise = page.locator(
      `${GALLEY} :is(.pw-c-source, .pw-cite.pw-c-key, .pw-cite.pw-c-unknown, .pw-ref.pw-c-key)`,
    );
    await expect(otherwise).toHaveCount(0);
    // The raised mark's paragraph, on TeX's rows over nothing, and the address in its column.
    const raised = blockOf(rows, paper.raised.drawn);
    const tex = paper.files().find((f) => f.path === paper.root)!;
    const text = Buffer.from(tex.bytes).toString();
    expect(raised).toHaveLength(texLines(made.map, text, paper.raised.source));
    expect(outside(raised, made.columns)).toEqual([]);
    expect(under(raised, rows)).toEqual([]);
    expect(outside(blockOf(rows, paper.address), made.columns)).toEqual([]);
  });

test("the raised mark's paragraph takes TeX's rows and lies over nothing; typed in, it is still drawn as printed", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-printed-raised');
  await open(page, email, FIXTURE);
  const build = await built(page);
  const made = await madeOf(page, build);
  await landed(page, build);
  const text = Buffer.from(FIXTURE.files().find((f) => f.path === 'main.tex')!.bytes).toString();
  const rested = async (when: string, map: LineMap, source: string) => {
    const rows = await rowsOf(page);
    const raised = blockOf(rows, FIXTURE.raised.drawn);
    expect(raised.length, `${when}: its rows`).toBe(texLines(map, source, FIXTURE.raised.source));
    expect(outside(raised, made.columns), `${when}: rows out of the column`).toEqual([]);
    expect(under(raised, rows), `${when}: rows it lies over`).toEqual([]);
  };
  // (On main: TeX's rows, but the one with the mark, drawn as its LaTeX, ran 94 points past its
  // column, over the other column.)
  await rested('at rest', made.map, text);
  const star = page.locator(`${GALLEY} .pw-raw_inline`, { hasText: /^\*$/ });
  await expect(star).toHaveClass(/\bpw-c-sup\b/);

  // Typed in, its builds held back: the mark is drawn raised, as the PDF prints it, and no row
  // runs out of its column. (On main: the mark was its LaTeX while typed in, and once built
  // again.) How many rows the page's own breaker gives the paragraph while it is typed in is the
  // breaker's (it is not TeX's): not asked here.
  const release = await holdAfter(page, build);
  const end = 'spread over the rest of the page';
  await typeAt(page, end, end.length, ' too');
  await atRest(page, { held: true });
  await expect(star).toHaveClass(/\bpw-c-sup\b/);
  const typed = blockOf(await rowsOf(page), FIXTURE.raised.drawn);
  expect(latexIn(typed, '')).toEqual([]);
  expect(outside(typed, made.columns)).toEqual([]);

  // Built again: on TeX's rows, over nothing.
  release();
  const next = await built(page);
  const again = await madeOf(page, next);
  await landed(page, next);
  await rested(
    'built again',
    again.map,
    text.replace('rest of the page.', 'rest of the page too.'),
  );
});

test('a \\url line stays inside its column', async ({ browser }) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-printed-url');
  await open(page, email, FIXTURE);
  const build = await built(page);
  const made = await madeOf(page, build);
  await landed(page, build);
  const rows = await rowsOf(page);
  const line = blockOf(rows, FIXTURE.address);
  // One row, as TeX set it, the address in the typewriter face as wide as the PDF's (its
  // `\verb` showed how wide that sets a character), and inside its column. (On main: its LaTeX,
  // in the galley's face for LaTeX, ran 32 points past the column.)
  expect(line.map((r) => squash(r.text))).toEqual(['Itsnotesarekeptathttp://pages.example/v1.2/.']);
  expect(outside(line, made.columns)).toEqual([]);
  const url = page.locator(`${GALLEY} .pw-raw_inline`, { hasText: 'http://pages.example/v1.2/' });
  await expect(url).toHaveClass(/\bpw-c-mono\b/);
});

const START = 'Typing starts here';
const article = (name: string, preamble: string) => ({
  name,
  root: 'main.tex',
  files: () => [
    {
      path: 'main.tex',
      bytes: Buffer.from(
        `\\documentclass{article}\n${preamble}\n\\begin{document}\n${START} in the text.\n\\end{document}\n`,
      ),
    },
  ],
});

test('an inferred unstarred verb preserves an extra space in both drawing and measurement', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-printed-verb-space');
  await open(page, email, article('verb-space', ''));
  const build = await built(page);
  await landed(page, build);
  await page.evaluate(() => {
    // See what the breaker read before its temporary measurement holder was removed.
    const rect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      const bounds = rect.call(this);
      const probe = this.closest<HTMLElement>('.pw-c-probe');
      if (this.matches('.pw-c') && probe) {
        if (this.textContent === 'p q') probe.dataset.oneSpace = String(bounds.width);
        if (this.textContent === 'p  q') probe.dataset.twoSpaces = String(bounds.width);
      }
      return bounds;
    };
  });
  const release = await holdAfter(page, build);
  try {
    await typeAt(page, START, START.length, ' \\verb|p q| and \\verb|p  q|');
    const atoms = page.locator(`${GALLEY} .pw-c-typeset.pw-c-mono`);
    await expect(atoms).toHaveCount(2);
    expect(await atoms.allTextContents()).toEqual(['p q', 'p  q']);
    const [one, two] = await atoms.evaluateAll((els) =>
      els.map((el) => ({
        box: el.classList.contains('pw-c-box'),
        width: el.getBoundingClientRect().width,
      })),
    );
    expect(one!.box || two!.box).toBe(false);
    expect(two!.width - one!.width, 'one more visible monospace cell').toBeCloseTo(
      one!.width / 3,
      0,
    );
    const probe = page.locator(`${ROOT} .pw-c-probe`);
    const measuredOne = Number(await probe.getAttribute('data-one-space'));
    const measuredTwo = Number(await probe.getAttribute('data-two-spaces'));
    expect(measuredOne).toBeGreaterThan(0);
    expect(measuredTwo - measuredOne, 'one more measured monospace cell').toBeCloseTo(
      measuredOne / 3,
      0,
    );
  } finally {
    release();
  }
});

test('Find matches inferred roman dashes and keeps literal hyphens', async ({ browser }) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-printed-find-dash');
  await open(
    page,
    email,
    article('find-dash', '\\usepackage{hyperref,listings}\n\\newcommand{\\dashword}{A--B}'),
  );
  const build = await built(page);
  await landed(page, build);
  const release = await holdAfter(page, build);
  try {
    await typeAt(
      page,
      START,
      START.length,
      ' Macro \\dashword{} Link \\href{https://example.org}{A--B} Literal \\verb|A--B|' +
        ' Listing \\lstinline|A--B| Address \\url{https://example.org/A--B}' +
        ' Typewriter \\texttt{\\href{https://example.org}{A--B}}',
    );
    await expect(page.locator(`${GALLEY} .pw-c-typeset.pw-raw_inline`)).toHaveCount(6);
    await page.keyboard.press('ControlOrMeta+Home');
    await page.keyboard.press('ControlOrMeta+f');
    const find = page.getByRole('search', { name: 'Find and replace in the text' });
    const box = find.getByRole('searchbox', { name: 'Find' });
    const count = find.locator('span[aria-live="polite"]:not(.note)');
    await box.fill('A–B');
    await expect(count).toHaveText(/^[12] of 2$/);
    await box.fill('A--B');
    await expect(count).toHaveText(/^[1-4] of 4$/);
    await box.fill('Link A–B');
    await expect(count).toHaveText('1 of 1');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await expect(find).toBeHidden();
    await expect.poll(() => page.evaluate(() => getSelection()!.toString())).toBe('Link A--B');
    await expect(page.getByRole('group', { name: /^command A–B: \\href/ })).toHaveCount(1);
  } finally {
    release();
  }
});

test('a late mono font refits an inferred URL and reevaluates its width guard', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-printed-late-mono');
  await open(page, email, FIXTURE);
  const build = await built(page);
  await landed(page, build);
  await page.evaluate(() => document.fonts.ready.then(() => null));
  const release = await holdAfter(page, build);
  const font = readFileSync(
    join(
      import.meta.dirname,
      '../../apps/web/app/fonts/atkinson-hyperlegible-mono-latin-wght-normal.woff2',
    ),
  );
  await page.route('**/pages-regression-mono.woff2*', (route) =>
    route.fulfill({ contentType: 'font/woff2', body: font }),
  );
  try {
    const anchor = 'Its notes are kept at';
    const address = 'https://example.org/fresh';
    await typeAt(page, anchor, anchor.length, ` \\url{${address}} and`);
    const atom = page.locator(`${GALLEY} .pw-c-typeset.pw-c-mono`, { hasText: address });
    await expect(atom).toHaveClass(/\bpw-c-box\b/);
    const before = await atom.evaluate((el) => {
      const fit = el.querySelector<HTMLElement>('.pw-c-fit')!;
      const scale = fit.style.transform ? new DOMMatrix(fit.style.transform).a : 1;
      return {
        natural: fit.getBoundingClientRect().width / scale,
        box: el.getBoundingClientRect().width,
      };
    });
    const loadMono = (family: string, naturalToBox: number) =>
      page.evaluate(
        async ({ root, family, adjust }) => {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync(
            `@font-face { font-family: ${family}; src: url(/pages-regression-mono.woff2?${family});` +
              ` font-display: swap; size-adjust: ${adjust}%; }`,
          );
          document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
          document.querySelector<HTMLElement>(root)!.style.setProperty('--pw-font-mono', family);
          const faces = await document.fonts.load(`16px ${family}`);
          await document.fonts.ready;
          return faces.map((face) => face.status);
        },
        { root: ROOT, family, adjust: (100 * naturalToBox * before.box) / before.natural },
      );
    const paintedGap = () =>
      atom.evaluate((el) =>
        Math.abs(
          el.getBoundingClientRect().width -
            el.querySelector('.pw-c-fit')!.getBoundingClientRect().width,
        ),
      );

    // First fit the new advances to the same learned width. Then cross the limit on a fit,
    // and return to the range where the known width can be used.
    expect(await loadMono('PagesLateMonoFit', 1.25)).toEqual(['loaded']);
    await expect.poll(paintedGap).toBeLessThan(0.5);
    expect(await loadMono('PagesLateMonoWide', 1.75)).toEqual(['loaded']);
    await expect(atom).not.toHaveClass(/\bpw-c-box\b/);
    expect(await loadMono('PagesLateMonoFitAgain', 1.25)).toEqual(['loaded']);
    await expect(atom).toHaveClass(/\bpw-c-box\b/);
    await expect.poll(paintedGap).toBeLessThan(0.5);
  } finally {
    release();
  }
});

test('typing next to a citation keeps it printed', async ({ browser }) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-printed-cite');
  await open(page, email, FIXTURE);
  const build = await built(page);
  await madeOf(page, build);
  await landed(page, build);
  // The paragraph's citation TeX broke over two lines, so the line map does not prove it: drawn
  // from the build's labels, in the form its \citep's (which the style makes it) print. (On main:
  // its key, muted.)
  const cite = page.locator(CITES, { hasText: 'Quist, 2021' }).filter({ hasNotText: 'Marlow' });
  const printed = async (when: string) => {
    await expect(cite, when).toHaveText('(Quist, 2021)');
    await expect(cite, when).toHaveClass(/\bpw-c-build\b/);
    await expect(cite, when).not.toHaveCSS('color', MUTED);
  };
  await printed('at rest');

  // Words typed right before it, its builds held back: it stays printed while typed next to.
  const release = await holdAfter(page, build);
  await typeAt(page, 'after a citation', 'after a citation'.length, ' here');
  await atRest(page, { held: true });
  await printed('typed next to');
  // And a citation typed whole is drawn as the build would print it, not as its key.
  await typeAt(page, 'before the end', 'before'.length, ' a second \\citep{marlow2019} and');
  await expect(page.locator(CITES, { hasText: 'Marlow and Quist, 2019' }).last()).toHaveText(
    '(Marlow and Quist, 2019)',
  );

  release();
  const next = await built(page);
  await madeOf(page, next);
  await landed(page, next);
  await printed('built again');
});

// fixtures/pages-bib/far (BIB-FIT, #574) cites nothing in its text: with citations in it, the page
// said "a line is hidden on page 1" (the row of `okafor2022`, drawn as its key), and the fixture
// was made to list its works with `\nocite{*}` instead. Real papers cite in their text: here it
// does, in the introduction's two paragraphs and the method's first, as `\citep` and `\citet`.
// On main as this test was written (fa9984e) no row is hidden at any of its four steps either: the
// hidden row did not come back there. What main fails here is the placeholder, drawn as its key.
const FAR = join(import.meta.dirname, '..', '..', 'fixtures', 'pages-bib', 'far');
const CITED = {
  name: 'far-cited',
  root: 'main.tex',
  files: (): File[] => {
    const tex = readFileSync(join(FAR, 'main.tex'), 'utf8');
    const cited = [
      [
        'later ones followed the typed words down the columns.',
        'later ones followed the typed words down the columns~\\citep{okafor2022}.',
      ],
      [
        'drawn again with it when the build lands.',
        'drawn again with it when the build lands, as \\citet{marlow2019} drew theirs.',
      ],
      [
        'compared with the line drawn in its place.',
        'compared with the line drawn in its place~\\citep{lindqvist2020,haddad2018}.',
      ],
    ];
    let text = tex;
    for (const [from, to] of cited) {
      expect(text, `the fixture has "${from}"`).toContain(from);
      text = text.replace(from!, to!);
    }
    return [
      { path: 'main.tex', bytes: new TextEncoder().encode(text) },
      ...folder(FAR, ['refs.bib']),
      {
        path: 'confstyle.sty',
        bytes: readFileSync(
          join(
            import.meta.dirname,
            '..',
            '..',
            'fixtures',
            'pages-feel',
            'twocol',
            'confstyle.sty',
          ),
        ),
      },
    ];
  },
};

/** How many rows the page found hidden when it last looked (`data-cover`, features/settle.ts). */
async function coverOf(page: Page) {
  let said: string | null = null;
  await expect
    .poll(async () => (said = await page.locator(ROOT).getAttribute('data-cover')), {
      message: 'the page has looked for hidden lines',
      timeout: 30_000,
    })
    .not.toBeNull();
  return said;
}

test('a paper that cites in its text hides no line: before its build, after it, typed in, built again', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-printed-far');
  // Its build's line map and labels held back: the page as it is before it has the build's word.
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  for (const what of ['lines', 'labels'])
    await page.route(`**/projects/*/builds/*/${what}`, async (route) => {
      await held;
      await route.fallback();
    });
  await open(page, email, CITED);
  await expect(page.locator(GALLEY)).toContainText('down the columns');
  await atRest(page, { held: true });
  expect(await coverOf(page), 'rows hidden before the build').toBe('0');
  // Each citation a placeholder until the build prints it, never its key (on main: its key, muted,
  // LaTeX the PDF never shows). (`\nocite{*}` prints nothing.) Soft, so that the hidden rows after
  // it are looked for too.
  const cites = page.locator(`${CITES}:not(.pw-c-quiet)`);
  await expect.soft(cites).toHaveText(['…', '…', '…']);

  release();
  const build = await built(page);
  const made = await madeOf(page, build);
  await landed(page, build);
  expect(await coverOf(page), 'rows hidden once built').toBe('0');
  // As the PDF prints them: natbib under `plainnat`, in square brackets, keys apart by a comma.
  const printed = [
    '[Okafor et al., 2022]',
    'Marlow and Quist [2019]',
    '[Lindqvist, 2020, Haddad, 2018]',
  ];
  for (const p of printed) expect(squash(made.text), 'the PDF prints it').toContain(squash(p));
  await expect.soft(cites).toHaveText(printed);

  // Typed into, as pages-bib-far.spec.ts types (its builds held back), and built again.
  const hold = await holdAfter(page, build);
  await typeAt(page, 'This paragraph', 'This paragraph'.length, ' long');
  await atRest(page, { held: true });
  expect(await coverOf(page), 'rows hidden while typed in').toBe('0');
  await expect.soft(cites).toHaveText(printed);
  hold();
  const next = await built(page);
  const again = await madeOf(page, next);
  await landed(page, next);
  expect(await coverOf(page), 'rows hidden once built again').toBe('0');
  await expect(cites).toHaveText(printed);
  const rows = await rowsOf(page);
  // Of the rows in the window, none has something drawn over it or is clipped (feel criterion 2).
  expect(
    rows
      .filter((r) => r.covered || r.clipped)
      .map((r) => `${r.text.slice(0, 40)} (${r.coveredBy})`),
  ).toEqual([]);
  expect(latexIn(rows, again.text)).toEqual([]);
  expect(made.text).toContain('Okafor');
});
