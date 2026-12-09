// Pages: faces and widths that match the PDF (G1-F18; the second G1 persona run, overleaf-power N1
// and N2, pi-reviewer N1 and N4). Runs only where the web server was started with PAGES=1
// (README.md, "Test slots").
//
// - A paper with `\usepackage[T1]{fontenc}` is set by pdfTeX in CM-Super (`SFRM1095`); the page
//   drew it in the app's serif, a stand-in, and said "some fonts are drawn in stand-ins". It is
//   Latin Modern, as the same paper without T1 is.
// - A paragraph is never given a fixed height shorter than its text: where TeX's lines do not fit
//   the face the page draws in, the paragraph is set on the page's own lines and the status says
//   so. The stand-in's wider lines wrapped inside boxes one line too short, and the endings of
//   the abstract and three paragraphs were hidden.
// - A click on a word puts the caret by that word, also on such a line: "analy\cite{..}.sis" was
//   saved where the person clicked after "mixing".
// - A built macro (`\model{}` printing `\textsc{CellFormer}`) is one box at the width the PDF
//   gave it: it was a box 476 px wide, broken over two lines, and its paragraph grew a line.
//
// The papers are trimmed copies of the personas' own (fixtures/pages-faces).
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pdfText } from '../../apps/workers/src/linemap';
import { canon } from '../../packages/latex/src/linemap.ts';
import { type FontTable, TableMetrics } from '../../packages/layout/src/metrics.ts';
import { writeZip } from '../../packages/server/src/archive';
import { atRest, person, run, signIn } from './helpers';
import { importZip } from './start';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');
/**
 * A font configuration without the machine's own Latin Modern (a TeX installation's), as a CI
 * runner has none: the stand-in for a served face that is not in yet is then another face, as
 * there, and not Latin Modern by another name.
 */
const withoutLocalLatinModern = () => {
  const file = join(mkdtempSync(join(tmpdir(), 'paperweave-fc-')), 'fonts.conf');
  writeFileSync(
    file,
    [
      '<?xml version="1.0"?>',
      '<!DOCTYPE fontconfig SYSTEM "fonts.dtd">',
      '<fontconfig>',
      '  <include ignore_missing="yes">/etc/fonts/fonts.conf</include>',
      '  <selectfont><rejectfont>',
      '    <glob>/usr/share/texmf/*</glob><glob>/usr/share/texlive/*</glob>',
      '    <glob>/usr/share/fonts/*/lmodern/*</glob>',
      '  </rejectfont></selectfont>',
      '</fontconfig>',
      '',
    ].join('\n'),
  );
  return file;
};
test.use({
  viewport: { width: 1280, height: 900 },
  // Glyphs hinted, as CI's browser draws them (a stock headless shell hints fully, and sets each
  // advance of a face it hints to a whole pixel; pages-sizes.spec.ts): checked here as drawn there.
  // And no Latin Modern of the machine's, as CI's runner has none: a served face that is not in
  // yet has the stand-in it has there (BOX-FIT).
  launchOptions: {
    args: ['--font-render-hinting=full'],
    env: { ...process.env, FONTCONFIG_FILE: withoutLocalLatinModern() },
  },
});

const VIEW = '[data-testid="pages-view"]';
const ROOT = `${VIEW} .pg-root`;
const GALLEY = `${VIEW} .pg-galley.ProseMirror`;

type Paper = 'ward-t1' | 'ward-ot1' | 'cellformer' | 'boxfit' | 'times';
const FIXTURES = join(import.meta.dirname, '..', '..', 'fixtures', 'pages-faces');
const mainOf = (paper: Paper) => readFileSync(join(FIXTURES, paper, 'main.tex'), 'utf8');

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;

/** The whole text of the file open on a page, from the source editor bound to it (under Pages too). */
const fileText = (page: Page) =>
  page.locator('.editor .source .cm-content').evaluate((content) => {
    type View = { state: { doc: { toString(): string } } };
    const view = (content as Element & { cmTile?: { root?: { view?: View } } }).cmTile?.root?.view;
    return view ? view.state.doc.toString() : null;
  });

/** The paper's latest build, as the server has it now. */
const latest = async (page: Page) =>
  (
    (await (await page.request.get(`/projects/${projectOf(page)}/builds`)).json()) as {
      latest: { id: string; status: string } | null;
    }
  ).latest;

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

/**
 * Sign in, import one of the papers, open its main.tex in Pages (with a breaker, when one is
 * named) and wait until the page is settled on its build, with what the build printed in.
 */
async function open(
  browser: Parameters<typeof person>[0],
  paper: Paper,
  options: { breaker?: 'tex' | 'first-fit'; before?: (page: Page) => Promise<void> } = {},
) {
  const { page, email } = await person(browser, `faces-${paper}`);
  await options.before?.(page);
  await page.goto('/sign-in');
  await signIn(page, email);
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `${paper} ${run}.zip`);
  writeFileSync(
    zip,
    await writeZip(
      ['main.tex', 'refs.bib'].map((path) => ({
        path,
        bytes: readFileSync(join(FIXTURES, paper, path)),
      })),
    ),
  );
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await page.waitForURL(/\/files\//);
  if (options.breaker) await page.goto(`${page.url()}?breaker=${options.breaker}`);
  await expect(page.locator(`${VIEW} .pg-sheet`).first()).toBeVisible();
  await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 120_000 });
  const build = await built(page);
  await expect(page.locator(ROOT)).toHaveAttribute('data-settled', build, { timeout: 60_000 });
  await expect(page.locator(ROOT)).toHaveAttribute('data-printed', build, { timeout: 60_000 });
  await atRest(page);
  // Every page laid out from the build, the far ones too: the status has caught up with it.
  await expect(page.locator(`${VIEW} .pg-status`)).toHaveAttribute(
    'data-state',
    /^(matches|approximate)$/,
    { timeout: 60_000 },
  );
  return { page, build };
}

/** The PDF's lines, in reading order, each as its text in the line map's spelling. */
async function pdfLines(page: Page, build: string) {
  const bytes = await (
    await page.request.get(`/projects/${projectOf(page)}/builds/${build}/pdf`)
  ).body();
  const out: string[] = [];
  for (const p of await pdfText(new Uint8Array(bytes))) {
    const rows = new Map<number, { x: number; s: string }[]>();
    for (const it of p.items) {
      if (!it.str.trim()) continue;
      const y = Math.round(it.transform[5]);
      rows.set(y, [...(rows.get(y) ?? []), { x: it.transform[4], s: it.str }]);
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

type Drawn = {
  /** The block's first words. */
  words: string;
  pinned: boolean;
  /** Its box (border box), from the galley's top-left, and its height. */
  height: number;
  /** Rows of its text as drawn: their top and bottom from the box's top, right edge from its left. */
  rows: { top: number; bottom: number; right: number; text: string }[];
  width: number;
};

/**
 * Every paragraph and list of the page as drawn: its box, and the rows its characters are drawn
 * on, read glyph by glyph (formulas are KaTeX's boxes and left out: their glyphs are not text).
 */
const drawn = (page: Page): Promise<Drawn[]> =>
  page.evaluate(
    (galley) =>
      [...document.querySelectorAll(`${galley} > p, ${galley} > ol, ${galley} > ul`)].map((el) => {
        const box = el.getBoundingClientRect();
        const rows: Drawn['rows'] = [];
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const range = document.createRange();
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          if (n.parentElement?.closest('.katex, .pg-hy, [aria-hidden="true"]:not(.pg-hy-next)'))
            continue;
          const data = (n as Text).data;
          for (let i = 0; i < data.length; i++) {
            // A space is put on the row of the glyph before it: it is not a glyph of its own.
            if (!data[i].trim()) {
              if (rows.length) rows.at(-1)!.text += ' ';
              continue;
            }
            range.setStart(n, i);
            range.setEnd(n, i + 1);
            const r = range.getBoundingClientRect();
            if (!r.height) continue;
            let row = rows.find((x) => Math.abs(x.top - (r.top - box.top)) < 4);
            if (!row) {
              row = { top: r.top - box.top, bottom: r.bottom - box.top, right: 0, text: '' };
              rows.push(row);
            }
            row.right = Math.max(row.right, r.right - box.left);
            row.text += data[i];
          }
        }
        rows.sort((a, b) => a.top - b.top);
        return {
          words: el.textContent!.trim().slice(0, 40),
          pinned: el.hasAttribute('data-pinned'),
          height: box.height,
          width: box.width,
          rows,
        };
      }),
    GALLEY,
  );

/**
 * What is hidden: a row of text that is not inside its box, or runs past its right edge. Laid out
 * with `contain: size`, a box does not grow to its text, and what is outside it is not seen. A
 * row is inside where the middle of its glyphs is more than a quarter of a line inside the box's
 * top and bottom (a glyph's own box is taller than its line by its face's ascent and descent; a
 * line wrapped below a box made for one line fewer has its middle half a line below it).
 */
function hidden(blocks: Drawn[]): string[] {
  const out: string[] = [];
  for (const b of blocks) {
    if (!b.rows.length) continue;
    const middles = b.rows.map((r) => (r.top + r.bottom) / 2);
    const steps = middles.slice(1).map((m, i) => m - middles[i]);
    const step = steps.length ? Math.min(...steps) : b.rows[0].bottom - b.rows[0].top;
    for (const [i, m] of middles.entries())
      if (m + step / 4 > b.height || m - step / 4 < 0)
        out.push(`“${b.words}”: line ${i + 1} is drawn outside its box`);
    for (const r of b.rows)
      if (r.right > b.width + 2)
        out.push(`“${b.words}”: “${r.text.slice(-12)}” past its right edge`);
  }
  return out;
}

/** What axe says about the pages, as a list of what is wrong. */
async function wrong(page: Page) {
  await atRest(page);
  const { violations } = await new AxeBuilder({ page })
    .include(VIEW)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join('; ')}`);
}

/** What the status lists as not drawn as in the PDF ("Show which"), one part a line. */
async function unlike(page: Page) {
  const which = page.getByRole('button', { name: 'Show which' });
  if (await which.isVisible()) await which.click();
  return page.locator('.pg-unlike').evaluate((ul) => (ul as HTMLElement).innerText);
}

/** The faces the galley's text is drawn in, and whether the page says any is a stand-in. */
const faces = (page: Page) =>
  page.evaluate(
    ([galley, root]) => {
      const families = new Set(
        [...document.querySelectorAll(`${galley} > p`)].map(
          (p) => getComputedStyle(p).fontFamily.split(',')[0]!,
        ),
      );
      const served = [...document.fonts]
        .filter((f) => f.family.replace(/"/g, '') === 'PW Latin Modern' && f.status === 'loaded')
        .map((f) => `${f.weight} ${f.style}`);
      return {
        families: [...families],
        served,
        approximate: document.querySelector(root)!.getAttribute('data-approximate-fonts'),
      };
    },
    [GALLEY, ROOT] as const,
  );

test('a T1 paper is drawn in Latin Modern, every paragraph whole; the page passes axe', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page } = await open(browser, 'ward-t1');
  const f = await faces(page);
  expect.soft(f.families).toEqual(['"PW Latin Modern"']);
  expect.soft(f.served).toContain('400 normal');
  expect.soft(f.approximate).toBe('false');
  const list = await unlike(page);
  expect.soft(list).not.toContain('stand-in');
  // Laid out as main has it since #456: a block is as tall as the layout says, never its text.
  expect(
    await page
      .locator(`${GALLEY} > p`)
      .first()
      .evaluate((p) => getComputedStyle(p).contain),
  ).toContain('size');
  const blocks = await drawn(page);
  expect(hidden(blocks)).toEqual([]);
  // On TeX's lines, as the paper without T1 is: the abstract and the paragraphs after it are not
  // listed as off them (a block far from the screen is drawn without its lines, so the list is
  // what says; the abstract is on the screen, and says so itself). Where a page breaks is G1-F22.
  expect(blocks.find((b) => b.words.startsWith('We present Ward'))?.pinned).toBe(true);
  expect(list).not.toContain('own lines');
  for (const words of ['We present', 'Each client', 'The leakage', 'Cover traffic'])
    expect(list).not.toMatch(new RegExp(`“${words}[^”]*” is not on the PDF’s lines`));
  expect(await wrong(page)).toEqual([]);
});

/**
 * Where to press to be just after a word of the galley: on the right edge of its last glyph, as
 * drawn, half way down it. The word must be drawn once.
 */
const after = (page: Page, word: string) =>
  page.evaluate(
    ([galley, w]) => {
      const root = document.querySelector(galley)!;
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const found: { node: Text; at: number }[] = [];
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        // The reference list is the PDF's text (P52), not text one types in.
        if (n.parentElement?.closest('.pg-bib')) continue;
        const data = (n as Text).data;
        for (let i = data.indexOf(w); i >= 0; i = data.indexOf(w, i + 1))
          if (!/\p{L}/u.test(data[i - 1] ?? '') && !/\p{L}/u.test(data[i + w.length] ?? ''))
            found.push({ node: n as Text, at: i });
      }
      if (found.length !== 1) return `“${w}” is drawn ${found.length} times`;
      const { node, at } = found[0];
      node.parentElement!.scrollIntoView({ block: 'center' });
      const range = document.createRange();
      range.setStart(node, at + w.length - 1);
      range.setEnd(node, at + w.length);
      const r = range.getBoundingClientRect();
      return { x: r.right - 1, y: r.top + r.height / 2 };
    },
    [GALLEY, word] as const,
  );

/**
 * Words to click after: on every row of every paragraph and list as drawn, its last word of four
 * letters or more that is written once in the file and drawn once, and is not drawn by a command's
 * box (an atom: a click there selects the box or goes beside it, as "hybrids" of
 * `\todo{write out the hybrids}` does). Until P32 the theorems, proofs and lemmas were left out,
 * as pictures of the PDF on the page (G1-F16's); they are text now, and their words are clicked as
 * any.
 */
async function wordsOf(page: Page, main: string) {
  const [galley, atoms] = await page
    .locator(GALLEY)
    .evaluate((e) => [
      e.textContent ?? '',
      [...e.querySelectorAll('.pw-c')].map((a) => a.textContent ?? '').join(' '),
    ]);
  const once = (text: string, w: string) => {
    const re = new RegExp(`(?<!\\p{L})${w}(?!\\p{L})`, 'gu');
    return (text.match(re) ?? []).length === 1;
  };
  const free = (w: string) => !new RegExp(`(?<!\\p{L})${w}(?!\\p{L})`, 'u').test(atoms!);
  const out: string[] = [];
  for (const b of await drawn(page))
    for (const r of b.rows) {
      const words = r.text.split(/[^\p{L}]+/u).filter((w) => w.length >= 4);
      const w = words
        .reverse()
        .find((x) => once(main, x) && once(galley!, x) && free(x) && !out.includes(x));
      if (w) out.push(w);
    }
  return out;
}

for (const breaker of ['tex', 'first-fit'] as const) {
  const title = `${breaker}: a click after a word of a T1 paper puts what is typed right after that word`;
  // Every word, on the default breaker, on every pull request; on the fallback, in the full run.
  const tag = breaker === 'first-fit' ? ['@extended'] : [];
  test(title, { tag }, async ({ browser }) => {
    test.setTimeout(600_000);
    const main = mainOf('ward-t1');
    const { page } = await open(browser, 'ward-t1', { breaker });
    expect(await fileText(page)).toBe(main);
    const words = await wordsOf(page, main);
    expect(words.length).toBeGreaterThan(10);
    const wrongly: string[] = [];
    // The build the page was opened on: each word's edit is built after it.
    let built = '';
    for (const word of words) {
      const at = main.search(new RegExp(`(?<!\\p{L})${word}(?!\\p{L})`, 'u'));
      const end = at + word.length;
      const want = main.slice(0, end) + 'Q' + main.slice(end);
      // The page as it stays: the build of the last word's edit has come and been settled on.
      await expect
        .poll(async () => (await latest(page))?.id !== built && (await latest(page))?.status, {
          message: 'the last edit is built',
          timeout: 120_000,
        })
        .toBe('succeeded');
      built = (await latest(page))!.id;
      await atRest(page);
      await expect(page.locator(ROOT)).toHaveAttribute('data-settled', built);
      const point = await after(page, word);
      if (typeof point === 'string') throw new Error(point);
      await page.mouse.click(point.x, point.y);
      await page.keyboard.type('Q');
      // Where the Q went: into the file (then taken out again), or nowhere (a box was selected).
      const typed = await expect
        .poll(() => fileText(page), { message: `Q typed after “${word}”` })
        .not.toBe(main)
        .then(
          () => true,
          () => false,
        );
      if (!typed) {
        wrongly.push(`after “${word}”: the Q is not in the file`);
        await page.keyboard.press('Escape');
        continue;
      }
      const got = (await fileText(page))!;
      if (got !== want) {
        const i = [...got].findIndex((c, k) => c !== main[k]);
        wrongly.push(`after “${word}”: “${got.slice(Math.max(0, i - 15), i + 15)}”`);
      }
      await page.keyboard.press('Backspace');
      await expect.poll(() => fileText(page)).toBe(main);
    }
    expect(wrongly).toEqual([]);
  });
}

/**
 * How many lines of the PDF a paragraph drawn as `rows` is: from the line its first row starts
 * on to the line its last row ends on.
 */
function pdfCount(pdf: string[], rows: Drawn['rows']) {
  const head = canon(rows[0].text).slice(0, 16);
  const tail = canon(rows.at(-1)!.text).slice(-16);
  const first = pdf.findIndex((l) => l.includes(head));
  const last = pdf.findIndex((l, i) => i >= first && l.includes(tail));
  return first < 0 || last < 0 ? null : last - first + 1;
}

for (const breaker of ['tex', 'first-fit'] as const)
  test(`${breaker}: a paragraph with a \\textsc macro has the PDF's lines, the macro one box at the PDF's width; a click after “every” types there`, async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const main = mainOf('cellformer');
    const { page, build } = await open(browser, 'cellformer', { breaker });
    const pdf = await pdfLines(page, build);
    const blocks = (await drawn(page)).filter(
      (b) => b.words.includes('CellFormer') || b.rows.some((r) => r.text.includes('CellForme')),
    );
    // The abstract, the list and Results.
    expect(blocks.map((b) => b.words.slice(0, 12).replace(/\s/g, ' '))).toEqual([
      'Predicting h',
      'a model, Cel',
      'Table 1 repo',
    ]);
    const counts = blocks.map((b) => ({
      words: b.words.slice(0, 20),
      drawn: b.rows.length,
      pdf: pdfCount(pdf, b.rows),
    }));
    // TeX broke CELL-FORMER over Results' first two lines; the page never breaks a command, so
    // that one paragraph's lines are the page's own (the line map cannot prove an end inside a
    // command). TeX's breaker finds three lines for it; first fit, which never shrinks a space,
    // four. The others are on TeX's lines.
    const most = (c: (typeof counts)[number]) =>
      c.pdf! + (breaker === 'first-fit' && c.words.startsWith('Table') ? 1 : 0);
    for (const c of counts) {
      expect(c.pdf, `“${c.words}” is found in the PDF`).not.toBeNull();
      expect(c.drawn, JSON.stringify(counts)).toBeLessThanOrEqual(most(c));
    }
    expect(counts[2].pdf).toBe(3);
    if (breaker === 'tex') expect(counts[2].drawn).toBe(3);
    // Whatever the breaker, every line drawn is a line the layout has: none is hidden below its
    // box (pi-reviewer N1: four were drawn where the layout had three, and a click on the fourth
    // went to the table below it).
    expect(hidden(await drawn(page))).toEqual([]);
    // Each `\model{}` is one box, on one line, as wide as the PDF set CELLFORMER (11 pt small
    // capitals: 6.2 em, 67.9 pt).
    const boxes = await page.locator(`${GALLEY} .pw-c[title="\\\\model{}"]`).evaluateAll((all) =>
      all.map((e) => ({
        rects: e.getClientRects().length,
        em: e.getBoundingClientRect().width / parseFloat(getComputedStyle(e).fontSize),
      })),
    );
    expect(boxes.length).toBeGreaterThanOrEqual(4);
    for (const b of boxes) {
      expect(b.rects).toBe(1);
      expect(b.em).toBeCloseTo(6.2, 1);
    }
    expect(await wrong(page)).toEqual([]);

    // A click after “which is higher than every” puts what is typed right after “every”.
    const point = await after(page, 'every');
    if (typeof point === 'string') throw new Error(point);
    await page.mouse.click(point.x, point.y);
    await page.keyboard.type('Q');
    const end = main.indexOf('than every') + 'than every'.length;
    await expect.poll(() => fileText(page)).toBe(main.slice(0, end) + 'Q' + main.slice(end));
  });

// F27-SMALLCAPS: `\textsc{CellFormer}` was drawn in Latin Modern's roman capitals, its lowercase
// letters as capitals at 0.82 em: its C and F 8% narrower than the PDF's small capitals (cmcsc10),
// and its box squeezed its letters out to the PDF's width (scaleX(1.015)). It is drawn in the
// served small capitals, whose advances are TeX's.
/** The advance of each letter of CELLFORMER in cmcsc10, in ems (`tftopl cmcsc10.tfm`, CHARWD). */
const CMCSC10: Record<string, number> = {
  C: 0.786104,
  e: 0.5577755,
  l: 0.513331,
  F: 0.712494,
  o: 0.635553,
  r: 0.602221,
  m: 0.746664,
};
test('a \\textsc macro is drawn in the PDF\u2019s small capitals: each letter as wide as TeX set it, within 0.01 pt', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page } = await open(browser, 'cellformer');
  // Each `\model{}`: each letter's advance as drawn, in the face, size and case of the part it is
  // drawn in, in ems of the atom's size (a canvas: exact, where the layout rounds to 1/64 px).
  const atoms = await page
    .locator(`${GALLEY} .pw-c[title="\\\\model{}"]`)
    .evaluateAll(async (all) => {
      const ctx = document.createElement('canvas').getContext('2d')!;
      ctx.fontKerning = 'normal';
      // A canvas measures in a face only once it is loaded, and does not load it: load each first.
      const font = (cs: CSSStyleDeclaration) =>
        `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      await Promise.all(
        all.flatMap((e) =>
          [e, ...e.querySelectorAll('*')].map((n) =>
            document.fonts.load(font(getComputedStyle(n))),
          ),
        ),
      );
      // At 1000 px a canvas gives the face's own advances: at the page's size a browser may round
      // each to whole pixels (hinting: CI's does, 82 px for TeX's 83.07).
      const big = (cs: CSSStyleDeclaration) =>
        `${cs.fontStyle} ${cs.fontWeight} 1000px ${cs.fontFamily}`;
      return all.map((e, i) => {
        const size = parseFloat(getComputedStyle(e).fontSize);
        const letters = e.querySelector<HTMLElement>('.pw-c-fit') ?? (e as HTMLElement);
        const advances: [string, number][] = [];
        for (const n of letters.childNodes) {
          const cs = getComputedStyle(n instanceof HTMLElement ? n : letters);
          ctx.font = big(cs);
          // A canvas has no `font-synthesis`: where the page makes no small capitals, none here.
          ctx.fontVariantCaps = (
            cs.fontSynthesisSmallCaps === 'none' ? 'normal' : cs.fontVariantCaps
          ) as CanvasFontVariantCaps;
          const scale = parseFloat(cs.fontSize) / size / 1000;
          for (const c of n.textContent ?? '') {
            const drawn = cs.textTransform === 'uppercase' ? c.toUpperCase() : c;
            advances.push([c, ctx.measureText(drawn).width * scale]);
          }
        }
        // And the whole, with its kerns: as the page lays it out (to 1/64 px), as the face sets it,
        // and as the canvas sets it at the page's size, hinted or not as the page draws it (what
        // the page measures, and fits).
        const ls = getComputedStyle(letters);
        const text = letters.textContent ?? '';
        ctx.fontVariantCaps = 'normal';
        ctx.font = big(ls);
        const exact = (ctx.measureText(text).width * parseFloat(ls.fontSize)) / 1000;
        ctx.font = font(ls);
        ctx.textRendering =
          ls.textRendering === 'geometricprecision' ? 'geometricPrecision' : 'auto';
        return {
          i,
          text: e.textContent,
          family: ls.fontFamily,
          classes: `${(e as HTMLElement).className} > ${letters.className}`,
          advances,
          squeezed: letters.style.transform,
          laid: letters.getBoundingClientRect().width,
          exact,
          set: ctx.measureText(text).width,
        };
      });
    });
  expect(atoms.length).toBeGreaterThanOrEqual(4);
  // The paper is 11 pt: CELLFORMER is set at 10.95 pt (10 pt in the abstract): the larger is taken.
  const PT = 10.95;
  for (const a of atoms) {
    const said = JSON.stringify({ ...a, advances: 0 });
    expect(a.text).toBe('CellFormer');
    expect(a.family).toMatch(/^"PW Latin Modern Caps"/);
    const off = a.advances
      .map(([c, em]) => ({ c, pt: Number(((em - CMCSC10[c]!) * PT).toFixed(4)) }))
      .filter((x) => Math.abs(x.pt) >= 0.01);
    expect(off, `letters not as wide as TeX set them: ${said}`).toEqual([]);
    // Its box is the PDF's width, and that is the face's own width of it (0.01 pt a letter).
    expect(Math.abs(a.laid - a.exact), said).toBeLessThanOrEqual((a.text!.length * 0.01 * 4) / 3);
    // Its letters are fitted to the box by no more than the browser's rounding of them: none where
    // it draws the face's advances, the whole pixels' shortfall where it rounds (at most half a
    // pixel a letter).
    const scale = a.squeezed ? Number(/^scaleX\(([\d.]+)\)$/.exec(a.squeezed)?.[1]) : 1;
    expect(Math.abs(a.set - a.exact), said).toBeLessThanOrEqual(a.text!.length / 2);
    expect(Math.abs(scale - a.laid / a.set), said).toBeLessThanOrEqual(0.001);
  }
});

// ICML-GAPS: in the ICML 2026 paper (Times) the word spaces of many lines were half the PDF's or
// less (0.07 em for its 0.21). The browser hinted the served Termes and rounded each advance to a
// whole pixel, mostly up (0.5 em at 13.28 px is 7 px for 6.64): each word was drawn about 5% wider
// than TeX set it, and a line justified to TeX's end gave that back from its spaces. The galley
// draws, and the page measures, each glyph at the face's own advance.
test('a paper in Times: each justified line\u2019s word spaces are the PDF\u2019s, within 0.01 em', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, build } = await open(browser, 'times');
  // The PDF's full lines in the body's roman (Times at 10 pt): each line's width and its words. A
  // line's word space is what its width leaves after TeX's widths of its words (ptmr7t, with its
  // ligatures and kerns), shared between its spaces: no microtype here, so that is TeX's glue. Only
  // lines justified to the column: a paragraph's last is set at its glue's natural width, wider
  // after a sentence's end, where the page draws one space.
  const PT = 72 / 72.27;
  const ptmr7t = join(
    import.meta.dirname,
    '../../packages/layout/src/fixtures/metrics/ptmr7t.json',
  );
  const tex = new TableMetrics([JSON.parse(readFileSync(ptmr7t, 'utf8')) as FontTable]);
  const key = (text: string) =>
    text
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, '');
  const bytes = await (
    await page.request.get(`/projects/${projectOf(page)}/builds/${build}/pdf`)
  ).body();
  const rows: { text: string; width: number; space: number }[] = [];
  for (const p of await pdfText(new Uint8Array(bytes))) {
    // The items of a row of a column, the spaces between them too.
    const at = new Map<string, typeof p.items>();
    for (const it of p.items) {
      if (!it.str) continue;
      const k = `${it.transform[4] < p.view[2] / 2}:${Math.round(it.transform[5])}`;
      at.set(k, [...(at.get(k) ?? []), it]);
    }
    for (const items of at.values()) {
      if (items.some((it) => Math.abs(it.transform[3] - 10 * PT) > 0.01)) continue;
      items.sort((a, b) => a.transform[4] - b.transform[4]);
      const text = items.map((it) => it.str).join('');
      const words = text.trim().split(/\s+/);
      if (words.length < 4) continue;
      const glyphs = items.filter((it) => it.str.trim());
      const last = glyphs.at(-1)!;
      const width = last.transform[4] + last.width - glyphs[0].transform[4];
      const set = words.reduce((w, word) => w + tex.width(word, { name: 'ptmr7t', size: 10 }), 0);
      rows.push({ text, width, space: (width - set * PT) / (words.length - 1) / (10 * PT) });
    }
  }
  // Most lines are justified: their width is the column's.
  const column = rows.map((r) => r.width).sort((a, b) => a - b)[rows.length >> 1];
  const printed = new Map(
    rows.filter((r) => Math.abs(r.width - column) < 0.1).map((r) => [key(r.text), r.space]),
  );
  // The page's lines in the body's roman: each word's box as laid out, and the mean space between.
  const lines = await page.locator(`${GALLEY} .pg-l`).evaluateAll((all) =>
    all.flatMap((line) => {
      const size = parseFloat(getComputedStyle(line).fontSize);
      const words: { l: number; r: number }[] = [];
      let open: { l: number; r: number } | null = null;
      let roman = true;
      const walk = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
        const cs = getComputedStyle(n.parentElement!);
        if (cs.fontStyle !== 'normal' || cs.fontWeight !== '400' || cs.fontSize !== `${size}px`)
          roman = false;
        for (const m of n.data.matchAll(/\s+|\S+/g)) {
          if (/\s/.test(m[0])) {
            if (open) words.push(open);
            open = null;
            continue;
          }
          const range = document.createRange();
          range.setStart(n, m.index);
          range.setEnd(n, m.index + m[0].length);
          const r = range.getBoundingClientRect();
          if (open) open.r = r.right;
          else open = { l: r.left, r: r.right };
        }
      }
      if (open) words.push(open);
      if (!roman || words.length < 4) return [];
      const spaces = words.slice(1).map((w, i) => w.l - words[i].r);
      return [
        {
          text: line.textContent ?? '',
          space: spaces.reduce((a, b) => a + b, 0) / spaces.length / size,
        },
      ];
    }),
  );
  const pairs = lines
    .filter((l) => printed.has(key(l.text)))
    .map((l) => ({ ...l, pdf: printed.get(key(l.text))! }));
  expect(pairs.length, JSON.stringify(lines.slice(0, 5))).toBeGreaterThan(50);
  const off = pairs
    .filter((l) => Math.abs(l.space - l.pdf) > 0.01)
    .map((l) => `${l.space.toFixed(3)} em drawn, ${l.pdf.toFixed(3)} in the PDF: ${l.text}`);
  expect(off, `${off.length} of ${pairs.length} lines`).toEqual([]);
});

// BOX-FIT: an atom is measured once, in a probe at the body's size. A box's fit (`scaleX`) is that
// width over the box's, and an atom in a block of another size is given that width times the
// sizes' ratio. A browser that hints a face (CI's headless shell, every e2e run since #523) sets
// it at a whole pixel size and rounds each advance to a whole pixel, by a share that is not the
// same at every size: `\term{}` (\emph{stemness}, the served italic) was fitted by scaleX(0.9846)
// at the body's size, and drawn 48.25 px wide in the abstract, in a box of 51.44; the citation
// there was 15 px, where the layout gave it 13.75.
//
// And where a face arrives after the page has drawn in its stand-in (CI: the served italic, which
// nothing loads before the first atom in it is drawn, with `font-display: block`): the probe had
// measured `stemness` in the stand-in (59.66 px), and its box kept that fit, scaleX(0.9408), once
// the italic was in, at both sizes. Here the italic is held back until the atoms are drawn.
/** Hold back the served italic (PW Latin Modern, 400 italic) until `released`. */
async function slowItalic(page: Page, released: Promise<unknown>) {
  await page.route('**/fonts/tex/faces.css', async (route) => {
    const response = await route.fetch();
    const css = await response.text();
    const italic =
      /@font-face\{font-family:"PW Latin Modern";font-weight:400;font-style:italic;[^}]*src:url\(([^)]+)\)/.exec(
        css,
      )?.[1];
    if (!italic) throw new Error(`no served italic in faces.css: ${css.slice(0, 400)}`);
    await page.route(`**${italic}`, async (r) => {
      await released;
      await r.continue();
    });
    await route.fulfill({ response, body: css });
  });
}
for (const late of [false, true]) {
  test(`every built command and citation is drawn as wide as its face sets it at its block\u2019s size, within 0.01 pt a character: in the abstract, a heading and the body${late ? '; the italic arriving after the atoms are drawn' : ''}`, async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    let release = () => {};
    const released = new Promise<void>((r) => (release = r));
    const { page } = await open(browser, 'boxfit', {
      before: (p) => (late ? slowItalic(p, released) : Promise.resolve()),
    });
    if (late) {
      // The page is settled on its build, its atoms drawn and measured in the stand-in: the
      // italic has been asked for and is held.
      expect(
        await page.evaluate(() =>
          [...document.fonts]
            .filter((f) => f.family.replace(/"/g, '') === 'PW Latin Modern')
            .map((f) => `${f.style} ${f.weight} ${f.status}`)
            .sort(),
        ),
      ).toContain('italic 400 loading');
      release();
    }
    const atoms = await page.locator(`${GALLEY} .pw-c.pw-c-build`).evaluateAll(async (all) => {
      const ctx = document.createElement('canvas').getContext('2d')!;
      ctx.fontKerning = 'normal';
      const font = (cs: CSSStyleDeclaration, size = cs.fontSize) =>
        `${cs.fontStyle} ${cs.fontWeight} ${size} ${cs.fontFamily}`;
      // A canvas measures in a face only once it is loaded, and does not load it: load each first
      // (the face drawn, the first of its list: the stand-ins after it are not all served).
      await Promise.all(
        all.map((e) => {
          const cs = getComputedStyle(e);
          return document.fonts.load(
            `${cs.fontStyle} ${cs.fontWeight} 10px ${cs.fontFamily.split(',')[0]}`,
          );
        }),
      );
      // And every face the page asked for is in, and the page has heard so (`loadingdone` is
      // dispatched before `ready` is resolved).
      await document.fonts.ready;
      return all.map((e) => {
        const letters = e.querySelector<HTMLElement>('.pw-c-fit') ?? (e as HTMLElement);
        const cs = getComputedStyle(letters);
        const text = letters.textContent ?? '';
        // At 1000 px a canvas gives the face's own advances, with its kerns: at the page's size a
        // browser may round each to whole pixels.
        ctx.font = font(cs, '1000px');
        const exact = (ctx.measureText(text).width * parseFloat(cs.fontSize)) / 1000;
        const block = e.closest('.pg-b, h1, h2, h3, h4, p')!;
        return {
          text,
          block: `${block.tagName.toLowerCase()}${block.classList.contains('pg-abs') ? '.pg-abs' : ''}`,
          size: parseFloat(cs.fontSize),
          family: cs.fontFamily.split(',')[0],
          style: cs.fontStyle,
          box: e.classList.contains('pw-c-box') ? e.getBoundingClientRect().width : null,
          squeezed: letters.style.transform,
          laid: letters.getBoundingClientRect().width,
          exact,
        };
      });
    });
    console.log(`boxfit atoms: ${JSON.stringify(atoms)}`);
    const where = (b: string) => atoms.filter((a) => a.block === b);
    // In the abstract and in the body: \term{} and \stat{} each a box (italic, bold), \tool{} and a
    // citation as wide as they are drawn. In the heading, \tool{}.
    for (const b of ['p.pg-abs', 'p']) {
      const boxed = where(b).filter((a) => a.box !== null);
      expect(boxed.map((a) => a.text).sort(), b).toEqual(['Velocity', 'stemness']);
      expect(where(b).filter((a) => a.text === 'Cartographer').length, b).toBeGreaterThan(0);
      expect(where(b).filter((a) => /^\[\d\]$/.test(a.text)).length, b).toBeGreaterThan(0);
    }
    expect(where('h2').map((a) => a.text)).toEqual(['Cartographer']);
    for (const a of atoms) expect(a.family).toBe('"PW Latin Modern"');
    const near = (a: (typeof atoms)[number], px: number) =>
      Math.abs(a.laid - px) <= (a.text.length * 0.01 * 4) / 3;
    // Its characters as wide as the face sets them at the size drawn: 0.01 pt a character.
    expect
      .soft(
        atoms
          .filter((a) => !near(a, a.exact))
          .map((a) => `${a.text} in ${a.block} at ${a.size} px: ${a.laid} drawn, ${a.exact} exact`),
      )
      .toEqual([]);
    // What the layout gives an atom without a box: its width at the body's size, times the sizes'
    // ratio. In the abstract it is drawn that wide.
    const body = new Map(where('p').map((a) => [a.text, a]));
    const unlike = where('p.pg-abs')
      .filter((a) => a.box === null && body.has(a.text))
      .map((a) => ({ a, given: (body.get(a.text)!.laid * a.size) / body.get(a.text)!.size }))
      .filter(({ a, given }) => !near(a, given));
    expect
      .soft(unlike.map(({ a, given }) => `${a.text}: ${a.laid} drawn, ${given} given`))
      .toEqual([]);
  });
}

test('where TeX’s lines do not fit the face drawn, the paragraph is set on the page’s own lines, whole, and the status says which', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  // The served faces, drawn 12% larger than TeX's (`size-adjust`): the page loads them and measures
  // in them, but TeX's lines are too long for them, as they were for the stand-in of a T1 paper.
  const { page } = await open(browser, 'ward-ot1', {
    before: async (p) =>
      void (await p.route('**/fonts/tex/faces.css', async (route) => {
        const response = await route.fetch();
        const css = (await response.text()).replace(/}/g, ';size-adjust:112%}');
        await route.fulfill({ response, body: css });
      })),
  });
  const blocks = await drawn(page);
  expect(hidden(blocks)).toEqual([]);
  // Not pinned where they do not fit: the paragraphs are the page's own lines, and the list says so.
  expect(blocks.filter((b) => !b.pinned && b.rows.length > 1).length).toBeGreaterThan(2);
  expect(await unlike(page)).toContain('wider in the face drawn here');
  expect(await wrong(page)).toEqual([]);
});

// A view drawn again while one of the paper's faces is still on its way (Source, then Pages, with
// the italic held back) is drawn, in the stand-in, and final. It waited on `document.fonts.ready`,
// which waits for every face being loaded: with no end, and no page at all.
test('a view drawn again while a face is still loading is drawn, and final', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  let release = () => {};
  const released = new Promise<void>((r) => (release = r));
  const { page } = await open(browser, 'boxfit', { before: (p) => slowItalic(p, released) });
  expect(
    await page.evaluate(() =>
      [...document.fonts].filter((f) => f.status === 'loading').map((f) => f.style),
    ),
  ).toContain('italic');
  await page.getByRole('button', { name: 'Source', exact: true }).click();
  await page.getByRole('button', { name: 'Pages', exact: true }).click();
  await expect(page.locator(`${VIEW} .pg-sheet`).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 30_000 });
  release();
});
