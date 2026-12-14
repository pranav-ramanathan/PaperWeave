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
import type { PaperLook } from '../../packages/latex/src/look.ts';
import { readZip, writeZip } from '../../packages/server/src/archive';
import { overlaps, OVERLAP_PT, spaces } from '../../scripts/pages/feel/frames.ts';
import {
  installRecorder,
  type Frame,
  type RecorderApi,
  type Row,
} from '../../scripts/pages/feel/record.ts';
import { atRest, choosePages, keysArrive, person, run, savedBytes, signIn } from './helpers';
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

/** The newest build of the saved text, once it has succeeded and differs from `after`. */
async function built(page: Page, after = ''): Promise<string> {
  let id = '';
  await expect
    .poll(
      async () => {
        const res = await page.request.get(`/projects/${projectOf(page)}/builds`);
        const last = ((await res.json()) as { latest: Build | null }).latest;
        if (!last || last.id === after) return 'waiting for a new build';
        if (last.status === 'queued' || last.status === 'running') return 'building';
        id = last.id;
        return last.stale ? 'stale' : last.status;
      },
      { message: 'a build of the paper as it is now', timeout: 600_000, intervals: [500] },
    )
    .toBe('succeeded');
  return id;
}

/** The paper's exact root source, before an edit. */
const sourceOf = (paper: Pick<Paper, 'root' | 'files'>) =>
  Buffer.from(paper.files().find((f) => f.path === paper.root)!.bytes).toString();

function insertAfter(source: string, anchor: string, text: string) {
  const at = source.indexOf(anchor);
  expect(at, `"${anchor}" is in the source`).toBeGreaterThanOrEqual(0);
  expect(source.indexOf(anchor, at + 1), `"${anchor}" is unique in the source`).toBe(-1);
  const end = at + anchor.length;
  return source.slice(0, end) + text + source.slice(end);
}

async function savedSource(page: Page, source: string) {
  await savedBytes(
    page,
    source,
    async () => {
      const res = await page.request.get(`/projects/${projectOf(page)}/export`);
      expect(res.status()).toBe(200);
      const { entries } = await readZip(new Uint8Array(await res.body()));
      return Buffer.from(entries.find((entry) => entry.path === 'main.tex')!.bytes).toString();
    },
    { within: 30_000 },
  );
}

type Column = { left: number; right: number };
type PrintedLook = Pick<PaperLook, 'columns' | 'headings'>;
/** The line map, geometry and text of the build. */
async function madeOf(page: Page, build: string) {
  const base = `/projects/${projectOf(page)}/builds/${build}`;
  let map: LineMap | null = null;
  let look: PrintedLook | null = null;
  await expect
    .poll(
      async () => {
        const l = await page.request.get(`${base}/lines`);
        if (l.status() === 200) map = (await l.json()) as LineMap;
        const k = await page.request.get(`${base}/look`);
        if (k.status() === 200) look = (await k.json()) as PrintedLook;
        return map && look ? 'made' : 'making';
      },
      { message: "the build's line map and look", timeout: 120_000, intervals: [500] },
    )
    .toBe('made');
  const pdf = await page.request.get(`${base}/pdf`);
  const pages = await pdfText(new Uint8Array(await pdf.body()));
  const text = pages.flatMap((p) => p.items.map((i) => i.str)).join(' ');
  return { map: map! as LineMap, ...(look! as PrintedLook), pages, text };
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

const frameOf = (page: Page) =>
  page.evaluate(() => (window as unknown as { __feel: RecorderApi }).__feel.snapshot('printed'));

/** Every row of body text drawn on every sheet. */
const linesOf = (frame: Frame) => frame.rows.filter((r) => r.kind === 'line');
const rowsOf = async (page: Page) => linesOf(await frameOf(page));

const squash = (s: string) => s.replace(/\s+/g, '');
/** The rows of the block whose rows hold `words` (spaces aside). */
function blockOf(rows: Row[], words: string) {
  const at = rows.find((r) => squash(r.text).includes(squash(words)));
  expect(at, `"${words}" is drawn`).toBeTruthy();
  return rows.filter((r) => r.block === at!.block && r.sheet === at!.sheet);
}
function commandRow(rows: Row[], block: Row, command: RegExp) {
  const found = rows.filter((r) => r.block === block.block && command.test(squash(r.text)));
  expect(found, `one row of the block carries ${command}`).toHaveLength(1);
  return found[0]!;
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

/** Score only pairs involving the target, with the same ink bands as the feel check. */
const overlapsWith = (frame: Frame, target: Row[], adjacent: Row[]) =>
  target.flatMap((row) => adjacent.flatMap((other) => overlaps({ ...frame, rows: [row, other] })));
const sharesWidth = (a: Row, b: Row) =>
  Math.min(a.right, b.right) - Math.max(a.left, b.left) > OVERLAP_PT;

/** Check text at the command's height in the opposite column. */
function overprintsColumn(frame: Frame, target: Row, columns: Column[]) {
  expect(columns).toHaveLength(2);
  const inColumn = (row: Row, column: Column) =>
    row.left >= column.left - SLACK && row.left < column.right;
  const own = columns.findIndex((column) => inColumn(target, column));
  expect(own, 'the command row starts in a column').toBeGreaterThanOrEqual(0);
  const adjacent = linesOf(frame).filter(
    (row) =>
      row.sheet === target.sheet &&
      row.block !== target.block &&
      inColumn(row, columns[1 - own]!) &&
      row.text.trim().length > 0 &&
      Math.abs(row.base - target.base) <= Math.max(row.size, target.size),
  );
  expect(adjacent.length, 'body text opposite the command').toBeGreaterThan(0);
  return overlapsWith(frame, [target], adjacent);
}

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

/** Where the k-th character of `phrase` is drawn (ignoring spaces). */
async function pointIn(page: Page, phrase: string, k: number, edge: 'start' | 'end' = 'end') {
  const at = await page.evaluate(
    ({ GALLEY, phrase, k, edge }) => {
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
        return { x: edge === 'start' ? r.left : r.right - 0.6, y: r.top + r.height / 2 };
      }
      return null;
    },
    { GALLEY, phrase, k, edge },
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
    const frame = await frameOf(page);
    const rows = linesOf(frame);
    expect(rows.length).toBeGreaterThan(20);
    const raised = blockOf(rows, paper.raised.drawn);
    const address = blockOf(rows, paper.address);
    for (const block of [raised, address])
      expect(
        block.some((row) => row.space !== undefined),
        'word spacing is measured',
      ).toBe(true);
    expect(
      spaces({ ...frame, rows: [...raised, ...address] }),
      'word spaces stay within TeX’s limits around the raised mark and URL',
    ).toEqual([]);
    if (paper !== FIXTURE) {
      const star = commandRow(rows, raised[0]!, /\*/);
      const url = commandRow(rows, address[0]!, /https?:\/\//);
      expect(
        {
          superscript: overprintsColumn(frame, star, made.columns),
          url: overprintsColumn(frame, url, made.columns),
        },
        'the commands do not overprint the adjacent column',
      ).toEqual({ superscript: [], url: [] });
    }
    // (On main: `\textsuperscript`, `\url` and the citations' keys, drawn as their LaTeX.)
    expect(latexIn(rows, made.text)).toEqual([]);
    // Neither LaTeX nor a key, muted: every command and citation as the PDF prints it, or set by
    // the page. (A footnote's mark by its key is the number the paper counts: footmark.ts.)
    const otherwise = page.locator(
      `${GALLEY} :is(.pw-c-source, .pw-cite.pw-c-key, .pw-cite.pw-c-unknown, .pw-ref.pw-c-key)`,
    );
    await expect(otherwise).toHaveCount(0);
    // The raised mark's paragraph, on TeX's rows over nothing, and the address in its column.
    const tex = paper.files().find((f) => f.path === paper.root)!;
    const text = Buffer.from(tex.bytes).toString();
    expect(raised).toHaveLength(texLines(made.map, text, paper.raised.source));
    expect(outside(raised, made.columns)).toEqual([]);
    expect(under(raised, rows)).toEqual([]);
    expect(outside(address, made.columns)).toEqual([]);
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
  const text = sourceOf(FIXTURE);
  const rested = async (
    when: string,
    build: Awaited<ReturnType<typeof madeOf>>,
    source: string,
  ) => {
    const rows = await rowsOf(page);
    const raised = blockOf(rows, FIXTURE.raised.drawn);
    const heading = blockOf(rows, 'Marks and Addresses')[0]!;
    const pitch = build.headings.section?.each?.find((h) => h.key === 'marksandaddresses')?.below;
    expect(pitch, `${when}: the PDF shows the opening heading’s following pitch`).toEqual(
      expect.any(Number),
    );
    expect(heading.sheet).toBe(raised[0]!.sheet);
    expect(
      Math.abs(raised[0]!.base - heading.base - pitch!),
      `${when}: the opening heading keeps the PDF’s pitch to its first paragraph`,
    ).toBeLessThanOrEqual(0.5);
    expect(raised.length, `${when}: its rows`).toBe(
      texLines(build.map, source, FIXTURE.raised.source),
    );
    expect(outside(raised, build.columns), `${when}: rows out of the column`).toEqual([]);
    expect(under(raised, rows), `${when}: rows it lies over`).toEqual([]);
    return heading;
  };
  // (On main: TeX's rows, but the one with the mark, drawn as its LaTeX, ran 94 points past its
  // column, over the other column.)
  const initialHeading = await rested('at rest', made, text);
  const expectHeadingToStay = (heading: Row, when: string) => {
    expect(heading.sheet, `${when}: the opening heading stays on its sheet`).toBe(
      initialHeading.sheet,
    );
    expect(
      Math.abs(heading.base - initialHeading.base),
      `${when}: the opening heading keeps its baseline`,
    ).toBeLessThanOrEqual(0.5);
  };
  const star = page.locator(`${GALLEY} .pw-raw_inline`, { hasText: /^\*$/ });
  await expect(star).toHaveClass(/\bpw-c-sup\b/);

  // Typed in, its builds held back: the mark is drawn raised, as the PDF prints it, and no row
  // runs out of its column. (On main: the mark was its LaTeX while typed in, and once built
  // again.) How many rows the page's own breaker gives the paragraph while it is typed in is the
  // breaker's (it is not TeX's): not asked here.
  const release = await holdAfter(page, build);
  const end = 'spread over the rest of the page';
  const edited = insertAfter(text, end, ' too');
  try {
    await typeAt(page, end, end.length, ' too');
    await atRest(page, { held: true });
    await still(page);
    const frame = await frameOf(page);
    expect(frame.marks.settled, 'the edit is still drawn before its build lands').toBe(build);
    const rows = linesOf(frame);
    expectHeadingToStay(blockOf(rows, 'Marks and Addresses')[0]!, 'typed in');
    const typed = blockOf(rows, FIXTURE.raised.drawn);
    const paragraph = rows.filter((r) => r.block === typed[0]!.block);
    const successor = blockOf(rows, 'The block of notes is set')[0]!;
    const below = rows.filter((r) => r.block === successor.block);
    expect(squash(paragraph.map((r) => r.text).join(' '))).toContain('restofthepagetoo.');
    expect(successor.block, 'the following block is drawn').toBeGreaterThan(typed[0]!.block);
    expect(
      paragraph.some((r) => r.sheet === successor.sheet && sharesWidth(r, successor)),
      'the successor shares the sheet and column',
    ).toBe(true);
    expect(
      overlapsWith(frame, paragraph, below),
      'the held paragraph does not overprint its successor',
    ).toEqual([]);
    await expect(star).toHaveClass(/\bpw-c-sup\b/);
    expect(latexIn(typed, '')).toEqual([]);
    expect(outside(typed, made.columns)).toEqual([]);
  } finally {
    release();
  }

  // Built again: on TeX's rows, over nothing.
  await savedSource(page, edited);
  const next = await built(page, build);
  const again = await madeOf(page, next);
  await landed(page, next);
  const landedHeading = await rested('built again', again, edited);
  expectHeadingToStay(landedHeading, 'built again');
});

test('a \\url line stays inside its column', async ({ browser }) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-printed-url');
  await open(page, email, FIXTURE);
  const build = await built(page);
  const made = await madeOf(page, build);
  await landed(page, build);
  const frame = await frameOf(page);
  const rows = linesOf(frame);
  const line = blockOf(rows, FIXTURE.address);
  const before = blockOf(rows, 'The block of notes is set').at(-1)!;
  const after = blockOf(rows, 'To build the paper')[0]!;
  const addressLine = line[0]!;
  expect(before.block).toBeLessThan(addressLine.block);
  expect(after.block).toBeGreaterThan(addressLine.block);
  expect(
    [before, after].every((r) => r.sheet === addressLine.sheet && sharesWidth(r, addressLine)),
  ).toBe(true);
  expect(overlapsWith(frame, line, [before, after]), 'the URL and its neighbouring rows').toEqual(
    [],
  );
  // One row, as TeX set it, the address in the typewriter face as wide as the PDF's (its
  // `\verb` showed how wide that sets a character), and inside its column. (On main: its LaTeX,
  // in the galley's face for LaTeX, ran 32 points past the column.)
  expect(line.map((r) => squash(r.text))).toEqual(['Itsnotesarekeptathttp://pages.example/v1.2/.']);
  expect(outside(line, made.columns)).toEqual([]);
  const url = page.locator(`${GALLEY} .pw-raw_inline`, { hasText: 'http://pages.example/v1.2/' });
  await expect(url).toHaveClass(/\bpw-c-mono\b/);
});

test('double-clicking a fitted URL keeps the source field clear of the next word', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-printed-open-url');
  await open(page, email, FIXTURE);
  const build = await built(page);
  await landed(page, build);
  const release = await holdAfter(page, build);
  const address = 'https://example.org';
  const source = `\\url{${address}}`;
  const typed = ` ${source} nearby`;
  try {
    await typeAt(page, FIXTURE.address, 'Its'.length, typed);
    const url = page.locator(`${GALLEY} .pw-c-typeset.pw-c-mono`, { hasText: address });
    await expect(url).toHaveClass(/\bpw-c-box\b/);
    await url.dblclick();
    const field = page.getByRole('textbox', { name: 'LaTeX of command' });
    await expect(field).toBeFocused();
    await expect(field).toHaveValue(source);
    await still(page);
    const { x, y } = await pointIn(page, 'nearby', 1, 'start');
    const bounds = (await field.boundingBox())!;
    expect(y).toBeGreaterThan(bounds.y);
    expect(y).toBeLessThan(bounds.y + bounds.height);
    expect(bounds.x + bounds.width, 'the URL field ends before the next word').toBeLessThan(x);
    await field.press('Escape');
    await expect(url).toHaveClass(/\bpw-c-box\b/);
    await savedSource(page, insertAfter(sourceOf(FIXTURE), '\n\nIts', typed));
  } finally {
    release();
  }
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
    await still(page);
    const faces = await atom.evaluate((el) => {
      const outer = getComputedStyle(el);
      const body = getComputedStyle(el.parentElement!);
      const inner = getComputedStyle(el.querySelector('.pw-c-fit')!);
      const family = (list: string) => list.split(',')[0]!.replace(/["']/g, '').trim();
      return {
        outer: { family: outer.fontFamily, style: outer.fontStyle },
        body: { family: body.fontFamily, style: body.fontStyle },
        inner: family(inner.fontFamily),
        // The paper's typewriter face where the PDF has one (styles.ts `mono`), else the app's.
        mono: family(
          inner.getPropertyValue('--pg-mono') || inner.getPropertyValue('--pw-font-mono'),
        ),
        pitch: (3 * Number.parseFloat(body.getPropertyValue('--pg-line'))) / 4,
      };
    });
    expect(faces.outer, 'the inferred URL box uses the surrounding row face').toEqual(faces.body);
    expect(faces.mono, 'the page declares its mono face').not.toBe('');
    expect(faces.inner, 'the fitted URL letters keep their mono face').toBe(faces.mono);
    const frame = await frameOf(page);
    expect(frame.marks.settled, 'the URL was typed while its build was held').toBe(build);
    const rows = linesOf(frame);
    const paragraph = blockOf(rows, anchor);
    const urlRow = commandRow(rows, paragraph[0]!, /https:\/\/example\.org\/fresh/);
    const adjacent = paragraph.filter((row) => row !== urlRow && sharesWidth(row, urlRow));
    expect(adjacent.length, 'the URL paragraph spans rows in its column').toBeGreaterThan(0);
    const pitch = Math.min(...adjacent.map((row) => Math.abs(row.base - urlRow.base)));
    expect(Math.abs(pitch - faces.pitch), 'the URL row keeps the body pitch').toBeLessThanOrEqual(
      0.5,
    );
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
          // The face the URL is drawn in arrives late, whichever variable names it.
          for (const v of ['--pg-mono', '--pw-font-mono'])
            document.querySelector<HTMLElement>(root)!.style.setProperty(v, family);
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

test('the public two-column paper shows and edits its lone split citation', async ({ browser }) => {
  test.setTimeout(300_000);
  const fixture = {
    name: 'twocol',
    root: 'main.tex',
    files: () => folder(join(import.meta.dirname, '..', '..', 'fixtures', 'pages-feel', 'twocol')),
  };
  const source = sourceOf(fixture);
  const command = '\\citep{marlow2019}';
  const label = '(Marlow and Quist, 2019)';
  const { page, email } = await person(browser, 'pages-printed-twocol-cite');
  await open(page, email, fixture);
  const build = await built(page);
  const pdf = await madeOf(page, build);
  await landed(page, build);
  const first = pdf.pages[0].items.find((item) => item.str.endsWith('(Marlow'));
  const second = pdf.pages[0].items.find((item) => item.str.startsWith('and Quist, 2019)'));
  expect(first, 'the first PDF line ends inside the citation').toBeDefined();
  expect(second, 'the next PDF line starts with the rest of the citation').toBeDefined();
  expect(first!.transform[5]).toBeGreaterThan(second!.transform[5]);

  const cite = page.locator(CITES);
  const head = page.locator(`${GALLEY} .pg-cite-head`);
  await expect(head).toHaveText('(Marlow');
  await expect(cite).toHaveText('and Quist, 2019)');
  await expect(cite).toHaveAttribute('aria-label', 'citation (Marlow and Quist, 2019): marlow2019');
  const checkRows = async (printed: string, columns: Column[]) => {
    const rows = blockOf(await rowsOf(page), 'The measurements in this paper');
    expect(squash(rows.map((row) => row.text).join(''))).toContain(
      squash(
        'The measurements in this paper follow earlier work ' +
          printed +
          ', which compared drawn lines',
      ),
    );
    for (const row of rows) {
      expect(row.left, row.text).toBeGreaterThanOrEqual(columns[0]!.left - SLACK);
      expect(row.right, row.text).toBeLessThanOrEqual(columns[0]!.right + SLACK);
    }
  };
  await checkRows(label, pdf.columns);
  const firstRow = await pointIn(page, 'The measurements in this paper', 'The measurements'.length);
  await page.mouse.click(firstRow.x, firstRow.y);
  await page.keyboard.press('End');
  await expect(page.locator(GALLEY)).toBeFocused();
  // Chromium returns no client rect for the collapsed range between the citation and the comma.
  const beforeCaret = await cite.evaluate((citation) => {
    const selection = getSelection();
    if (!selection?.isCollapsed || !selection.rangeCount) return null;
    const at = selection.getRangeAt(0);
    const block = citation.closest('.pg-galley > *');
    if (!block?.contains(at.startContainer)) return null;
    const before = document.createRange();
    before.selectNodeContents(block);
    before.setEnd(at.startContainer, at.startOffset);
    return before.toString();
  });
  expect(beforeCaret, 'End places the caret after the citation tail').toMatch(/and Quist, 2019\)$/);
  await page.keyboard.press('Shift+ArrowRight');
  expect(await page.evaluate(() => getSelection()?.toString())).toBe(',');

  const field = page.getByRole('textbox', { name: 'LaTeX of citation' });
  await head.click();
  expect(
    await page.locator(GALLEY).evaluate((el) => {
      const data = new DataTransfer();
      el.dispatchEvent(
        new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: data }),
      );
      return [data.getData('text/plain'), data.getData('application/x-paperweave-latex')];
    }),
  ).toEqual([label, command]);
  await page.keyboard.press('Enter');
  await expect(field).toHaveValue(command);
  await page.keyboard.press('Escape');
  await expect(head).toHaveText('(Marlow');

  const listRows = async () => blockOf(await rowsOf(page), 'Lines above the caret stay exactly');
  const before = await listRows();
  expect(before).toHaveLength(6);
  const release = await holdAfter(page, build);
  try {
    const at = await pointIn(page, 'Here is a short summary', 1, 'start');
    await page.mouse.click(at.x + 0.2, at.y);
    await page.keyboard.press('Enter');
    await savedSource(
      page,
      source.replace('\nHere is a short summary', '\n\n\nHere is a short summary'),
    );
    await atRest(page, { held: true });
    await expect(head).toHaveText('(Marlow');
    const after = await listRows();
    expect(after.map((row) => row.text)).toEqual(before.map((row) => row.text));
    const shift = after[0].base - before[0].base;
    for (const [i, row] of after.entries()) {
      expect(row.left).toBeCloseTo(before[i].left, 1);
      expect(row.base - before[i].base).toBeCloseTo(shift, 1);
    }
    await page.keyboard.press('Backspace');
    await savedSource(page, source);
    await expect(head).toHaveText('(Marlow');
  } finally {
    release();
  }

  await cite.click();
  await page.keyboard.press('Enter');
  await expect(field).toHaveValue(command);
  const changed = '\\citep[see][]{marlow2019}';
  await field.fill(changed);
  await savedSource(page, source);
  await expect(field).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator(GALLEY), 'the editor regains focus after saving').toBeFocused();
  await savedSource(page, source.replace(command, changed));

  const next = await built(page, build);
  const rebuilt = await madeOf(page, next);
  await landed(page, next);
  const nextLabel = '(see Marlow and Quist, 2019)';
  expect(squash(rebuilt.text)).toContain(squash(nextLabel));
  await expect(cite).toHaveAttribute(
    'aria-label',
    'citation (see Marlow and Quist, 2019): marlow2019',
  );
  await checkRows(nextLabel, rebuilt.columns);
  await expect(page.locator(GALLEY), 'the editor keeps focus after the build').toBeFocused();
  await page.keyboard.press('ControlOrMeta+z');
  await savedSource(page, source);
  const undone = await built(page, next);
  await landed(page, undone);
  await expect(head).toHaveText('(Marlow');
  await checkRows(label, pdf.columns);

  const releaseAfterUndo = await holdAfter(page, undone);
  try {
    const citingRows = async () => blockOf(await rowsOf(page), 'The measurements in this paper');
    const [beforeTyping] = await citingRows();
    const comma = await pointIn(page, ', which compared drawn lines', 1, 'start');
    await page.mouse.click(comma.x + 0.5, comma.y);
    await expect(page.locator(GALLEY)).toBeFocused();
    const words = ' too';
    await keysArrive(page, words.length, () => page.keyboard.type(words, { delay: 30 }));
    await savedSource(page, source.replace(command, command + words));
    await still(page);
    const [afterTyping, continuation] = await citingRows();
    expect(afterTyping.text).toBe(beforeTyping.text);
    expect(afterTyping.base).toBeCloseTo(beforeTyping.base, 1);
    expect(afterTyping.left).toBeCloseTo(beforeTyping.left, 1);
    expect(afterTyping.right).toBeCloseTo(beforeTyping.right, 1);
    expect(squash(continuation.text)).toMatch(/^andQuist,2019\)too,/);
    for (let i = 0; i < words.length; i++) await page.keyboard.press('Backspace');
    await savedSource(page, source);
    await atRest(page, { held: true });
    await checkRows(label, pdf.columns);
  } finally {
    releaseAfterUndo();
  }
});

test('typing next to a citation keeps it printed', async ({ browser }) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-printed-cite');
  await open(page, email, FIXTURE);
  const build = await built(page);
  await madeOf(page, build);
  await landed(page, build);
  const source = sourceOf(FIXTURE);
  const start = 'A paragraph to type into sits here';
  const quist = '(Quist, 2021)';
  // The citation can appear in two pieces at rest and as a single atom while it reflows.
  const cite = page.locator(`${CITES}[aria-label="citation ${quist}: quist2021"]`);
  const marlow = '(Marlow and Quist, 2019)';
  const addedCitation = page
    .locator(`${GALLEY} > p`, { hasText: start })
    .locator('.pw-cite', { hasText: 'Marlow and Quist, 2019' });
  const printed = async (when: string, editedSource: string) => {
    await expect(cite, when).toHaveCount(1);
    await expect(cite, when).toHaveClass(/\bpw-c-build\b/);
    await expect(cite, when).not.toHaveCSS('color', MUTED);
    const blocks = new Map<number, string>();
    for (const row of await rowsOf(page))
      blocks.set(row.block, (blocks.get(row.block) ?? '') + squash(row.text));
    const drawn = [...blocks.values()].filter((text) => text.startsWith(squash(start)));
    const paragraph = editedSource.split('\n\n').find((text) => text.startsWith(start));
    expect(paragraph, 'the expected source has the citation paragraph').toBeDefined();
    const expected = paragraph!
      .replace('\\cite{quist2021}', quist)
      .replace('\\citep{marlow2019}', marlow);
    expect(drawn, `${when}: the complete citation paragraph is drawn`).toEqual([squash(expected)]);
  };
  await printed('at rest', source);

  // Words typed right before it, its builds held back: it stays printed while typed next to.
  const release = await holdAfter(page, build);
  const anchor = 'after a citation';
  const first = insertAfter(source, anchor, ' here');
  const added = ' a second \\citep{marlow2019} and';
  const last = insertAfter(first, ' and before', added);
  let intermediate: string;
  try {
    await typeAt(page, anchor, anchor.length, ' here');
    await savedSource(page, first);
    intermediate = await built(page, build);
    await atRest(page, { held: true });
    await printed('typed next to', first);
    // And a citation typed whole is drawn as the build would print it, not as its key.
    await typeAt(page, 'before the end', 'before'.length, added);
    await expect(addedCitation).toHaveText(marlow);
    await savedSource(page, last);
  } finally {
    release();
  }
  const next = await built(page, intermediate);
  const rebuilt = await madeOf(page, next);
  await landed(page, next);
  await printed('built again', last);
  await expect(addedCitation).toHaveText(marlow);
  const pdf = squash(rebuilt.text.replace(/(?<=\p{L})-\s+(?=\p{L})/gu, ''));
  expect(pdf, 'the rebuilt PDF prints the inserted citation in its paragraph').toContain(
    squash(`a second ${marlow} and`),
  );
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
  const anchor = 'This paragraph';
  const edited = insertAfter(sourceOf(CITED), anchor, ' long');
  try {
    await typeAt(page, anchor, anchor.length, ' long');
    await atRest(page, { held: true });
    expect(await coverOf(page), 'rows hidden while typed in').toBe('0');
    await expect.soft(cites).toHaveText(printed);
    await savedSource(page, edited);
  } finally {
    hold();
  }
  const next = await built(page, build);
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
  expect(again.text).toContain('Okafor');
  expect(squash(again.text), 'the rebuilt PDF includes the typed words').toContain(
    squash('This paragraph long is the one'),
  );
});
