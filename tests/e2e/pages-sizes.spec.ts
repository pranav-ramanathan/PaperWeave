// Pages: maths and macros at the PDF's size and face, and "Matches" counts them (G1-F27; the third
// G1 persona run: overleaf-power NF2 and NF4, mathematician F4, pi-reviewer F4, phd-student 4).
// Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
//
// What the testers saw:
// - Every inline formula was KaTeX at 1.21em: 17.6 px against the text's 14.55 px, 16.1 against
//   13.3 in the `\small` abstract. In the PDF inline maths is the size of the text. Settled lines
//   kept the oversized maths on the PDF's line ends, and their word spaces collapsed
//   (`word-spacing: -3.162px`, "forthecovarianceofarandomvector").
// - `\sys` = `\textsf{Ward}` was drawn in roman, squeezed (`scaleX(0.93)`); `\textsc{Weave}` in roman.
// - The status said "Matches the PDF" over all of it, and over a paragraph the PDF indents after a
//   display (a blank line in the source) that the page drew flush.
// - Reading layout wrapped every `\sys` box inside itself ("War" / "d"), and lifted maths above
//   the line.
//
// The papers: fixtures/article-basic, the Blank Article template, and overleaf-power's paper
// (fixtures/pages-faces/ward-t1).
import { expect, type Page, test } from '@playwright/test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeZip } from '../../packages/server/src/archive';
import { TEMPLATES } from '../../packages/server/src/templates';
import {
  atRest,
  closeDetails,
  openDetails,
  PAGES_DETAILS,
  PAGES_STATUS,
  person,
  run,
  signIn,
} from './helpers';
import { importZip } from './start';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');
test.use({
  viewport: { width: 1280, height: 900 },
  // Glyphs hinted, as CI's browser draws them: a hinted face (KaTeX's) is set at a whole pixel
  // size with each advance rounded, and `\sys` in KaTeX's sans was 34 px where it is 33.2 px.
  // Drawn so here too, the page is checked as it is drawn there.
  launchOptions: { args: ['--font-render-hinting=full'] },
});

const VIEW = '[data-testid="pages-view"]';
const ROOT = `${VIEW} .pg-root`;
const GALLEY = `${VIEW} .pg-galley.ProseMirror`;
const STATUS = PAGES_STATUS;

/**
 * The least a word space may be drawn at, as a share of the face's space (lines.ts `MIN_SPACE`):
 * TeX itself never shrinks one below two thirds.
 */
const MIN_SPACE = 0.5;
/** How far a formula's size may be from its text's: a hundredth is rounding. */
const SIZE_TOLERANCE = 0.02;

type Files = { path: string; text: string | Buffer }[];
const fixture = (...dir: string[]): Files =>
  ['main.tex', 'refs.bib'].map((path) => ({
    path,
    text: readFileSync(join(import.meta.dirname, '..', '..', 'fixtures', ...dir, path)),
  }));
const blankArticle = (): Files =>
  Object.entries(TEMPLATES.find((t) => t.id === 'article')!.files).map(([path, text]) => ({
    path,
    text,
  }));

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;

/** The latest build, once it has succeeded. */
async function built(page: Page) {
  let id = '';
  await expect
    .poll(
      async () => {
        const b = await (await page.request.get(`/projects/${projectOf(page)}/builds`)).json();
        if (!b.latest) return 'waiting for a build';
        id = b.latest.id;
        return b.latest.status;
      },
      { message: 'the paper is built', timeout: 180_000, intervals: [500] },
    )
    .toBe('succeeded');
  return id;
}

/** Sign in, import the files, open main.tex in Pages and wait until it is settled on its build. */
async function open(
  browser: Parameters<typeof person>[0],
  who: string,
  files: Files,
  before?: (page: Page) => Promise<unknown>,
) {
  const { page, email } = await person(browser, who);
  await before?.(page);
  await page.goto('/sign-in');
  await signIn(page, email);
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `${who} ${run}.zip`);
  writeFileSync(
    zip,
    await writeZip(files.map((f) => ({ path: f.path, bytes: Buffer.from(f.text) }))),
  );
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await page.waitForURL(/\/files\//);
  await expect(page.locator(`${VIEW} .pg-sheet`).first()).toBeVisible();
  await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 120_000 });
  const build = await built(page);
  await expect(page.locator(ROOT)).toHaveAttribute('data-settled', build, { timeout: 90_000 });
  await expect(page.locator(ROOT)).toHaveAttribute('data-printed', build, { timeout: 60_000 });
  await atRest(page);
  await expect(page.locator(STATUS)).toHaveAttribute('data-state', /^(matches|approximate)$/, {
    timeout: 60_000,
  });
  return page;
}

/**
 * What the status says, and what the indicator's details list (what "Show which" listed; empty
 * where there is no list): the details are opened first, then both are read in one look at the
 * page, so that what is read of the one is of the same moment as the other (CI read "Approximate:
 * 1 part" and then no list, a moment on).
 */
async function said(page: Page) {
  await openDetails(page);
  const { status, parts } = await page.evaluate(
    ({ STATUS, DETAILS }) => {
      const items = [...document.querySelectorAll(`${DETAILS} .pg-unlike li`)];
      return {
        status: document.querySelector(STATUS)?.textContent ?? '',
        parts: items.map((li) => (li as HTMLElement).innerText).join('\n'),
      };
    },
    { STATUS: PAGES_STATUS, DETAILS: PAGES_DETAILS },
  );
  await closeDetails(page);
  console.log(`pages status: ${JSON.stringify({ status, parts })}`);
  return { status, parts };
}

type Sizes = {
  /** Each inline formula's size over its text's, with the formula's text and its block's tag. */
  inline: { text: string; ratio: number; block: string; px: number; textPx: number }[];
  /** Each display's size over the body's, and its width as drawn. */
  displays: { text: string; ratio: number; width: number }[];
  /** The narrowest word space of the page's lines, as a share of the face's space, and its line. */
  spaces: { share: number; line: string }[];
  /** Built macros as drawn: their text, face, capitals and squeeze. */
  macros: { text: string; family: string; caps: string; transform: string; width: string }[];
};

/** The sizes and faces drawn on the page, read from the galley. */
const sizes = (page: Page): Promise<Sizes> =>
  page.evaluate((galley) => {
    const root = document.querySelector(galley)!;
    const px = (el: Element) => parseFloat(getComputedStyle(el).fontSize);
    const body = parseFloat(getComputedStyle(root).getPropertyValue('--pg-size'));
    const inline = [...root.querySelectorAll('.pw-m-i:not(.pw-open) .katex')].map((k) => {
      const block = k.closest('.pg-b')!;
      return {
        text: (k.querySelector('.katex-html') as HTMLElement).innerText.replace(/\s+/g, ''),
        ratio: px(k) / px(block),
        block: `${block.tagName.toLowerCase()}${block.classList.contains('pg-abs') ? '.pg-abs' : ''}`,
        px: px(k),
        textPx: px(block),
      };
    });
    const displays = [
      ...root.querySelectorAll('.pw-m-d:not(.pw-open) .katex-display > .katex'),
    ].map((k) => ({
      text: (k.querySelector('.katex-html') as HTMLElement).innerText
        .replace(/\s+/g, '')
        .slice(0, 30),
      ratio: px(k) / body,
      // The formula's own boxes, without its number.
      width: [...k.querySelectorAll('.katex-html .base')].reduce(
        (w, b) => w + b.getBoundingClientRect().width,
        0,
      ),
    }));
    const ctx = document.createElement('canvas').getContext('2d')!;
    const spaces = [...root.querySelectorAll<HTMLElement>('.pg-l')]
      // An atom on a line carries the line's decoration but has no word spaces of its own (one
      // that prints nothing, a % comment, is 0 px): its line's text is measured.
      .filter(
        (l) =>
          l.style.wordSpacing &&
          !l.classList.contains('pw-atom') &&
          l.closest('.pg-b')?.hasAttribute('data-pinned'),
      )
      .map((l) => {
        const cs = getComputedStyle(l);
        ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        const space = ctx.measureText(' ').width;
        return {
          share: (space + parseFloat(l.style.wordSpacing)) / space,
          line: l.innerText.slice(0, 60),
        };
      })
      .sort((a, b) => a.share - b.share);
    const macros = [...root.querySelectorAll<HTMLElement>('.pw-c.pw-raw_inline')].map((m) => {
      const glyphs = (m.querySelector('.pw-c-fit') as HTMLElement | null) ?? m;
      const cs = getComputedStyle(glyphs);
      return {
        text: m.innerText,
        family: cs.fontFamily,
        caps: cs.fontVariantCaps,
        transform: glyphs.style.transform,
        width: m.style.width,
      };
    });
    return { inline, displays, spaces, macros };
  }, GALLEY);

/** Every inline formula and display is drawn at its text's size, within the tolerance. */
function sameSize(s: Sizes) {
  const off = [
    ...s.inline.map((m) => ({ what: `“${m.text}” in ${m.block}`, ratio: m.ratio })),
    ...s.displays.map((d) => ({ what: `display “${d.text}”`, ratio: d.ratio })),
  ].filter((m) => Math.abs(m.ratio - 1) > SIZE_TOLERANCE);
  return off.map((m) => `${m.what} is drawn at ${m.ratio.toFixed(3)} of its text's size`);
}

/** Lines whose word spaces are drawn below the least. */
const squeezed = (s: Sizes) =>
  s.spaces.filter((x) => x.share < MIN_SPACE).map((x) => `${x.share.toFixed(2)}: ${x.line}`);

test('article-basic: maths at the text’s size, \\method in small caps, no squeezed line, and the status matches', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const page = await open(browser, 'sizes-basic', fixture('article-basic'));
  const s = await sizes(page);
  console.log(`article-basic sizes: ${JSON.stringify(s)}`);
  expect(s.inline.length).toBeGreaterThan(3);
  expect(sameSize(s)).toEqual([]);
  expect(squeezed(s)).toEqual([]);
  // `\method` prints `\textsc{Weave}`: small capitals, as the PDF has it.
  const method = s.macros.find((m) => /weave/i.test(m.text))!;
  expect(method.caps).toBe('small-caps');
  expect((await said(page)).status).toBe('Matches the PDF');
});

test('Blank Article: “n = 12” and display (1) at the text’s size; the status matches', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const page = await open(browser, 'sizes-blank', blankArticle());
  const s = await sizes(page);
  console.log(`blank sizes: ${JSON.stringify(s)}`);
  expect(s.inline.map((m) => m.text)).toContain('n=12');
  expect(s.displays.length).toBe(1);
  expect(sameSize(s)).toEqual([]);
  expect(squeezed(s)).toEqual([]);
  expect((await said(page)).status).toBe('Matches the PDF');
});

test('Ward: maths at the abstract’s and the body’s size, \\sys in sans and not squeezed, no line squeezed below the least space', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const page = await open(browser, 'sizes-ward', fixture('pages-faces', 'ward-t1'));
  const s = await sizes(page);
  console.log(`ward sizes: ${JSON.stringify(s)}`);
  expect(s.inline.filter((m) => m.block === 'p.pg-abs').length).toBeGreaterThan(1);
  expect(sameSize(s)).toEqual([]);
  expect(squeezed(s)).toEqual([]);
  const sys = s.macros.filter((m) => m.text === 'Ward');
  expect(sys.length).toBeGreaterThan(3);
  for (const m of sys) {
    expect(m.family).toMatch(/sans/i);
    // Drawn at the PDF's width in the PDF's face: no visible squeeze or stretch.
    const fit = Number(/scaleX\(([\d.]+)\)/.exec(m.transform)?.[1] ?? 1);
    expect(Math.abs(fit - 1)).toBeLessThan(0.03);
  }
  // Nothing about sizes, faces or squeezed lines is left to say.
  expect((await said(page)).parts).not.toMatch(/face|size|squeezed|indent/);
});

test('a macro drawn in another face or size than the PDF’s turns “Matches” into “Approximate”, and says which', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const main = (big: boolean) =>
    [
      '\\documentclass[11pt]{article}',
      '\\newcommand{\\sys}{\\textsf{Ward}}',
      `\\newcommand{\\wardbig}{${big ? '{\\Large Ward}' : 'Ward'}}`,
      '\\begin{document}',
      '\\section{Introduction}',
      'We present \\sys, a messaging system, and \\wardbig{} beside it, in a paragraph long enough to',
      "run over two lines of the page, so that its lines are the PDF's own and set on them.",
      '\\end{document}',
      '',
    ].join('\n');
  // The sans arrives late, as on a slow runner (CI, 1 run in 5): what is measured before it comes
  // is measured in the machine's own sans, and the status said for a moment that `\sys` was in
  // another face. The status waits for the face; the font's answer is held back (past the build,
  // so that the page is settled before it comes), not the test.
  const slowSans = (page: Page) =>
    page.route('**/KaTeX_SansSerif-Regular*', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 20_000));
      await route.continue();
    });
  const same = await open(
    browser,
    'sizes-face-same',
    [{ path: 'main.tex', text: main(false) }],
    slowSans,
  );
  expect((await said(same)).status).toBe('Matches the PDF');
  const other = await open(browser, 'sizes-face-other', [{ path: 'main.tex', text: main(true) }]);
  const { status, parts } = await said(other);
  expect(status).toMatch(/^Approximate: 1 part/);
  expect(parts).toMatch(/another face or size than in the PDF/);
});

test('a paragraph after a display that the PDF indents is drawn indented; one that goes on the sentence is flush', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const main = [
    '\\documentclass[11pt]{article}',
    '\\begin{document}',
    '\\section{Method}',
    'We fitted a logistic model:',
    '\\begin{equation}',
    '  p = \\frac{1}{1 + e^{-d}}',
    '\\end{equation}',
    '',
    'where $d$ is the distance between the two sites, measured in kilometres along the road.',
    '',
    'We fitted it again:',
    '\\begin{equation}',
    '  q = 2',
    '\\end{equation}',
    'where $q$ is a constant, and the rest of this sentence goes on for a while.',
    '\\end{document}',
    '',
  ].join('\n');
  const page = await open(browser, 'sizes-indent', [{ path: 'main.tex', text: main }]);
  // How far in from its block's left edge each “where” paragraph's first glyph is drawn.
  const indents = await page.evaluate((galley) => {
    const out: number[] = [];
    for (const p of document.querySelectorAll(`${galley} > p`)) {
      if (!(p as HTMLElement).innerText.trim().startsWith('where')) continue;
      const range = document.createRange();
      const first = document.createTreeWalker(p, NodeFilter.SHOW_TEXT).nextNode()!;
      range.setStart(first, 0);
      range.setEnd(first, 1);
      out.push(range.getBoundingClientRect().left - p.getBoundingClientRect().left);
    }
    return out;
  }, GALLEY);
  console.log(`indents: ${JSON.stringify(indents)}`);
  expect(indents.length).toBe(2);
  expect(indents[0]).toBeGreaterThan(10);
  expect(indents[1]).toBeLessThan(1);
  expect((await said(page)).status).toBe('Matches the PDF');
});

test('a paragraph the PDF indents and the page draws flush turns “Matches” into “Approximate”, and says which', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  // `\\indent` after a display: TeX goes on with the display's paragraph but puts an indent box
  // first. The page reads it as the sentence going on, and draws it flush.
  //
  // The sentence is short enough that its line, with `\indent` drawn as its LaTeX (about 48 pt,
  // where TeX's indent is 17 pt), still fits the PDF's line. A sentence that fills the PDF's line
  // ("…, and the rest of this sentence goes on for a while.", 358.66 pt of 360) does not: its word
  // spaces would have to go below two thirds of a space, TeX's least (lines.ts `SHRINK`), so the
  // page sets it on its own lines and says that instead.
  const main = [
    '\\documentclass[11pt]{article}',
    '\\begin{document}',
    '\\section{Method}',
    'We fitted it again:',
    '\\begin{equation}',
    '  q = 2',
    '\\end{equation}',
    '\\indent where $q$ is a constant.',
    '\\end{document}',
    '',
  ].join('\n');
  const page = await open(browser, 'sizes-indent-other', [{ path: 'main.tex', text: main }]);
  const { status, parts } = await said(page);
  expect(status).toMatch(/^Approximate: 1 part/);
  expect(parts).toMatch(/is indented in the PDF and drawn flush here/);
});

test('Reading layout: \\sys is one unbroken word with no fixed width, and maths sits on the baseline', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const page = await open(browser, 'sizes-reading', fixture('pages-faces', 'ward-t1'));
  await page.getByRole('button', { name: 'Reading layout' }).click();
  await expect(page.locator(ROOT)).toHaveAttribute('data-reading', '');
  const drawn = await page.evaluate((galley) => {
    const root = document.querySelector(galley)!;
    const macros = [...root.querySelectorAll<HTMLElement>('.pw-c.pw-raw_inline')]
      .filter((m) => m.innerText === 'Ward')
      .map((m) => {
        // The rows its letters are drawn on, and how wide they are against the box they are in.
        const tops = new Set<number>();
        let left = Infinity;
        let right = -Infinity;
        const walk = document.createTreeWalker(m, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          const range = document.createRange();
          range.selectNodeContents(n);
          for (const r of range.getClientRects()) {
            if (!r.width) continue;
            tops.add(Math.round(r.top));
            left = Math.min(left, r.left);
            right = Math.max(right, r.right);
          }
        }
        return { rows: tops.size, letters: right - left, box: m.getBoundingClientRect().width };
      })
      // One in a picture of the PDF (the table) is not drawn as text.
      .filter((m) => m.rows > 0);
    // Each inline formula's baseline against its line's: a mark of no size on the baseline of the
    // text just before the formula, and one on the baseline inside the formula's box.
    const mark = () => {
      const m = document.createElement('span');
      m.style.cssText = 'display:inline-block;width:0;height:0';
      return m;
    };
    const maths = [...root.querySelectorAll<HTMLElement>('.pw-m-i')].slice(0, 6).map((m) => {
      const [outer, inner] = [mark(), mark()];
      m.before(outer);
      m.append(inner);
      const off = inner.getBoundingClientRect().bottom - outer.getBoundingClientRect().bottom;
      outer.remove();
      inner.remove();
      return { text: m.innerText.replace(/\s+/g, ''), off };
    });
    return { macros, maths };
  }, GALLEY);
  console.log(`reading: ${JSON.stringify(drawn)}`);
  expect(drawn.macros.length).toBeGreaterThan(3);
  for (const m of drawn.macros) expect(m.rows).toBe(1);
  // A box of the PDF's width (2.2267em) is not kept: the word is as wide as it is drawn.
  for (const m of drawn.macros) expect(Math.abs(m.box - m.letters)).toBeLessThan(1);
  expect(drawn.maths.length).toBeGreaterThan(2);
  for (const m of drawn.maths) expect(Math.abs(m.off)).toBeLessThan(1);
});
