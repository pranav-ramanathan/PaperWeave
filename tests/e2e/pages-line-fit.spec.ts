// Pages, a line of TeX's fitted to its width as TeX fitted it (line-fit; the owner, 9 December: "I
// just want the editing of the pdf to feel like I am editing the actual pdf"). When a build lands,
// every paragraph it saw is drawn on TeX's lines (settle.ts). TeX filled each of them with its own
// glue; the page fills it again in its own face, and was squeezing the difference into the word
// spaces: on the owner's ICML paper the paragraph just typed in landed as "will
// bealmostentirelyelectronic,". Now:
//
// - no word space of a line the build landed is drawn under two thirds of the face's space (TeX's
//   own least for Times and Computer Modern) or over twice it, and each line still reaches its
//   column's right edge;
// - what the spaces cannot take is taken out of the letters, drawn at most 3% smaller (TeX with
//   microtype narrows its glyphs by up to 2%). On such a line a click and the arrow keys put the
//   caret between the letters it is drawn between, and its ligatures are still one glyph.
//
// The paper is in our own words: two columns of 3.25 in (ICML's), in Times, and word spaces that
// may shrink to 44% of themselves (`\spaceskip`), so that TeX sets some lines tighter than the
// page lets a space go: as TeX does with microtype, whose glyphs are narrower than the page's.
// Runs only where the web server was started with PAGES=1.
import { expect, type Locator, type Page, test } from '@playwright/test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LineMap } from '../../packages/latex/src/linemap';
import { readZip, writeZip } from '../../packages/server/src/archive';
import { hidden, overlaps } from '../../scripts/pages/feel/frames';
import { installRecorder, type RecorderApi } from '../../scripts/pages/feel/record';
import {
  atRest,
  choosePages,
  clickAfter,
  person,
  run,
  savedBytes,
  signIn,
  typingSaved,
} from './helpers';
import { importZip } from './start';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');
// At twice the usual pixel density, as the owner's screen draws it (as pages-feel.spec.ts).
test.use({ deviceScaleFactor: 2, viewport: { width: 1400, height: 1200 } });

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;

const PARAGRAPHS = [
  'The first field office filed fifty reports in its first five weeks, and each one ' +
    'flagged a different flaw in the official figures. The staff found that the old forms ' +
    'offered no field for the date a sample was taken, so the files could not be sorted by ' +
    'season, and the finer differences between sites were lost in the final tables.',
  'A fluid model fits these figures far better than a fixed one. It lets the flow through ' +
    'each site differ from week to week, and it fills the gaps left by the missing forms with ' +
    'the figures of the nearest site, weighted by how far apart the two sites are on the map ' +
    'and by how often their reports have agreed before.',
  'We define the efficiency of a site as the fraction of its samples that reach the office ' +
    'within five days. Sites in the flat country to the west are efficient by this measure; ' +
    'the ones in the hills are not, and their late samples are the ones whose figures differ ' +
    'most from the fitted flow, which suggests that delay and error have a common cause.',
  'Our first finding is that the official figures overstate the flow at the efficient sites ' +
    'by about a fifth. The second is that the effect is fixed by the fluid model: once the ' +
    'gaps are filled from the nearest sites, the difference between the two kinds of site ' +
    'falls to a few percent, well within the scatter of the reports themselves.',
  'Two questions are left open. The first is whether the fit holds in the flood season, when ' +
    'the flow at every site is far above its usual level and the offices are short of staff. ' +
    'The second is whether a finer map of the sites, with the roads between them, would explain ' +
    'the delays in the hills better than distance alone.',
  'Further work will gather the field forms for a full year and refit the model on them. We ' +
    'also offer the cleaned files to other groups, so that they can fit their own models and ' +
    'find out for themselves whether the official figures can be trusted where the flow is ' +
    'high, the samples few, and the offices far from the field.',
];

function paper(paragraphs = PARAGRAPHS) {
  return [
    '\\documentclass[10pt,twocolumn]{article}',
    '\\usepackage{times}',
    '\\usepackage[letterpaper,textwidth=6.75in,textheight=9in,columnsep=0.25in,top=1in]{geometry}',
    // Word spaces that may give up more than TeX's own third: TeX then sets lines the page,
    // which lets a space go to two thirds of itself only, fits by narrowing their letters.
    '\\AtBeginDocument{\\spaceskip=2.5pt plus 1.25pt minus 1.4pt}',
    '\\begin{document}',
    '\\section{Field reports}',
    '',
    ...paragraphs.flatMap((p) => [p, '']),
    '\\end{document}',
    '',
  ].join('\n');
}

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;

async function exported(page: Page): Promise<string> {
  const res = await page.request.get(`/projects/${projectOf(page)}/export`);
  expect(res.status()).toBe(200);
  const { entries } = await readZip(new Uint8Array(await res.body()));
  return Buffer.from(entries.find((entry) => entry.path === 'main.tex')!.bytes).toString();
}

/** The newest build has finished and succeeded (a build after `after`, if given). */
async function built(page: Page, after = '') {
  let id = '';
  await expect
    .poll(
      async () => {
        const res = await page.request.get(`/projects/${projectOf(page)}/builds`);
        const b = ((await res.json()) as { latest: { id: string; status: string; stale: boolean } })
          .latest;
        if (!b || b.id === after || b.stale || b.status === 'queued' || b.status === 'running')
          return 'waiting';
        id = b.id;
        return b.status;
      },
      { message: 'the paper has built', timeout: 300_000, intervals: [1000] },
    )
    .toBe('succeeded');
  return id;
}

async function openPaper(p: Page, email: string, source = paper()) {
  await p.goto('/sign-in');
  await signIn(p, email);
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Line fit ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(source) }]));
  await importZip(p, zip);
  await p.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(p.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible({
    timeout: 60_000,
  });
  await choosePages(p);
  await expect(p.locator(GALLEY)).not.toBeEmpty({ timeout: 120_000 });
  const build = await built(p);
  await expect(p.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 180_000 });
  await atRest(p);
  return build;
}

/** A drawn line of a pinned paragraph, as measured in the page. */
type Drawn = {
  /** The paragraph's first words, and the line's. */
  block: string;
  text: string;
  /** Its narrowest and widest word space, as shares of the face's space at the text's size. */
  least: number;
  most: number;
  /** How far its right edge is from its paragraph's (TeX's line width), in px; and whether it is
   * the paragraph's last line. */
  short: number;
  last: boolean;
  /** The size its letters are drawn at, as a share of the paragraph's. */
  fit: number;
};

/**
 * Every line of every paragraph a build pinned (`data-pinned`), as drawn: each word space's
 * drawn advance (a range over the space: the face's space and the spacing added), as a share of
 * the space of the face it is in at that face's own size (measured unhinted, as TeX's metrics
 * are); and the line's right edge against its paragraph box, which is TeX's line width.
 */
const drawnLines = (page: Page) =>
  page.evaluate((G): Drawn[] => {
    const ctx = document.createElement('canvas').getContext('2d')!;
    const spaceOf = (el: Element) => {
      const cs = getComputedStyle(el);
      ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      ctx.fontKerning = 'normal';
      (ctx as CanvasRenderingContext2D & { textRendering: string }).textRendering =
        'geometricPrecision';
      return ctx.measureText(' ').width;
    };
    const out: Drawn[] = [];
    for (const block of document.querySelectorAll(`${G} p[data-pinned]`)) {
      if (block.classList.contains('pg-x')) continue;
      const box = block.getBoundingClientRect();
      const blockSize = parseFloat(getComputedStyle(block).fontSize);
      type Row = {
        top: number;
        text: string;
        right: number;
        least: number;
        most: number;
        fit: number;
      };
      const rows: Row[] = [];
      const rowAt = (top: number) => {
        let r = rows.find((x) => Math.abs(x.top - top) < 2);
        if (!r)
          rows.push((r = { top, text: '', right: -Infinity, least: Infinity, most: 0, fit: 1 }));
        return r;
      };
      for (const piece of block.querySelectorAll<HTMLElement>('.pg-l, .pg-hy')) {
        const rect = piece.getClientRects()[0];
        if (!rect) continue;
        const row = rowAt(rect.top);
        row.right = Math.max(row.right, ...[...piece.getClientRects()].map((r) => r.right));
        if (!piece.classList.contains('pg-l') || piece.closest('[contenteditable="false"]'))
          continue;
        row.fit = Math.min(row.fit, parseFloat(getComputedStyle(piece).fontSize) / blockSize);
        const space = spaceOf(piece.parentElement!);
        const walk = document.createTreeWalker(piece, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          const t = n as Text;
          row.text += t.data;
          for (let i = 0; i < t.data.length; i++) {
            if (t.data[i] !== ' ' && t.data[i] !== ' ') continue;
            const r = document.createRange();
            r.setStart(t, i);
            r.setEnd(t, i + 1);
            const share = r.getBoundingClientRect().width / space;
            row.least = Math.min(row.least, share);
            row.most = Math.max(row.most, share);
          }
        }
      }
      rows.sort((a, b) => a.top - b.top);
      rows.forEach((r, i) =>
        out.push({
          block: (block.textContent ?? '').slice(0, 30),
          text: r.text.slice(0, 50),
          least: +r.least.toFixed(3),
          most: +r.most.toFixed(3),
          short: +(box.right - r.right).toFixed(2),
          last: i === rows.length - 1,
          fit: +r.fit.toFixed(4),
        }),
      );
    }
    return out;
  }, GALLEY);

/** TeX's least and most word space, as shares of the face's own (lines.ts `SHRINK`, `STRETCH`). */
const LEAST = 2 / 3;
const MOST = 2;
/** A share is read from the drawn advance of a space, which the browser keeps to 1/64 px. */
const READ = 0.01;

const badSpaces = (lines: Drawn[]) =>
  lines
    .filter((l) => l.least !== Infinity && (l.least < LEAST - READ || l.most > MOST + READ))
    .map((l) => `${l.least}-${l.most} of a space: “${l.text}”`);

const notFilled = (lines: Drawn[]) =>
  lines
    .filter((l) => !l.last && Math.abs(l.short) > 0.5)
    .map((l) => `${l.short} px short of the column: “${l.text}”`);

/**
 * Lines that end past their column by more than the browser's rounding of a box (1/64 px). Its
 * letters measured at their share of their width, not at the size they are drawn at, a line
 * came out a few tenths of a pixel wider than its column; while the paper was typed in it then
 * wrapped at an atom's edge, onto a row TeX did not make (owner's ICML paper: "to spec-").
 */
const pastColumn = (lines: Drawn[]) =>
  lines.filter((l) => l.short < -1 / 64).map((l) => `${-l.short} px past the column: “${l.text}”`);

test('the lines a build lands keep word spaces between two thirds and twice the face’s, and fill their column', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const { page, email } = await person(browser, 'pages-line-fit');
  const first = await openPaper(page, email);

  // At rest on the first build: every paragraph is on TeX's lines.
  const rest = await drawnLines(page);
  expect(new Set(rest.map((l) => l.block)).size, 'paragraphs on TeX’s lines').toBe(
    PARAGRAPHS.length,
  );
  expect(badSpaces(rest), 'word spaces at rest').toEqual([]);
  expect(notFilled(rest), 'lines at rest').toEqual([]);
  expect(pastColumn(rest), 'lines at rest').toEqual([]);
  // Some of TeX's lines are tighter than a space may go: their letters were narrowed.
  expect(rest.filter((l) => l.fit < 1).length, 'lines drawn with narrowed letters').toBeGreaterThan(
    0,
  );

  // Words typed into the third paragraph, then its build lands: the paragraph is on TeX's lines
  // again, its new ones.
  await clickAfter(page, GALLEY, 'reach');
  await page.keyboard.type(' the main office', { delay: 20 });
  await typingSaved(page);
  await built(page, first);
  await atRest(page);
  const landed = await drawnLines(page);
  const edited = landed.filter((l) => l.block.startsWith('We define the efficiency'));
  expect(edited.length, 'the paragraph typed in is pinned again').toBeGreaterThan(2);
  expect(edited.map((l) => l.text).join(''), 'the words typed are on its lines').toContain(
    'reach the main office',
  );
  expect(badSpaces(landed), 'word spaces after the build landed').toEqual([]);
  expect(notFilled(landed), 'lines after the build landed').toEqual([]);
  expect(pastColumn(landed), 'lines after the build landed').toEqual([]);
});

/** Read actual glyph rectangles and compare their rows with the height the page allocated. */
const drawing = (block: Locator) =>
  block.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const css = getComputedStyle(el);
    const lineHeight = parseFloat(css.lineHeight);
    const spaceBefore = parseFloat(css.paddingTop) - Math.min(0, parseFloat(css.marginTop));
    const range = document.createRange();
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const rows: number[] = [];
    const fragments = [];
    let text = '';
    for (let node = walk.nextNode() as Text | null; node; node = walk.nextNode() as Text | null) {
      for (let i = 0; i < node.length; i++) {
        const char = node.data[i];
        if (/[\s\u200b\u2060\u00ad]/.test(char)) continue;
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        for (const rect of range.getClientRects()) {
          if (rect.width <= 0 || rect.height <= 0) continue;
          text += char;
          if (!rows.some((top) => Math.abs(top - rect.top) < lineHeight / 2)) rows.push(rect.top);
          const hit = document.elementFromPoint(
            (rect.left + rect.right) / 2,
            (rect.top + rect.bottom) / 2,
          );
          fragments.push({
            hit: el.contains(hit),
            past: rect.right - box.right,
          });
        }
      }
    }
    return {
      text,
      fragments,
      drawn: rows.length,
      reserved: (parseFloat(css.height) - spaceBefore) / lineHeight,
    };
  });

test('an unpinned line with a wide raw command keeps its wrapped text clear of the next paragraph', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const { page, email } = await person(browser, 'pages-line-fit-raw');
  const command = '\\foundryarchiveclassificationid';
  const raw = `${command}{}`;
  const target = `Here ${raw} ends.`;
  const sentinel = 'Sentinel remains separate.';
  // TeX prints Q via the optional default. Pages cannot expand that definition from source.
  const source = paper([target, sentinel, ...PARAGRAPHS]).replace(
    '\\begin{document}',
    `\\newcommand{${command}}[1][Q]{#1}\n\\begin{document}`,
  );
  const from = source.indexOf(target);
  // An unproved paragraph has no usable line ends or printed command runs. All the other
  // paragraphs keep their actual map, including the one that must stay visible below this one.
  await page.route('**/projects/*/builds/*/lines', async (route) => {
    const response = await route.fetch();
    if (response.status() !== 200) return route.fulfill({ response });
    const map = (await response.json()) as LineMap;
    const blocks = map.blocks.map((block) =>
      block.file === 'main.tex' && block.from === from
        ? { ...block, lines: [], confidence: 'partial', why: 'a line end is not proven' }
        : block,
    );
    return route.fulfill({ response, json: { ...map, blocks } });
  });
  await openPaper(page, email, source);
  const address = page.url();

  for (const breaker of ['first-fit', 'tex']) {
    const url = new URL(address);
    url.searchParams.set('breaker', breaker);
    await page.goto(url.toString());
    await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 180_000 });
    await atRest(page);
    await expect(page.locator(`${VIEW} .pg-root`)).toHaveAttribute('data-breaker', breaker);
    const first = page.locator(`${GALLEY} > p`).filter({ hasText: target });
    const next = page.locator(`${GALLEY} > p`).filter({ hasText: sentinel });
    await expect(first.locator('.pw-raw_inline.pw-c-source')).toHaveText(raw);
    await expect(first).not.toHaveAttribute('data-pinned', '');
    await expect(first).not.toHaveClass(/\bpg-set\b/);
    await expect(next).toHaveAttribute('data-pinned', '');
    await first.scrollIntoViewIfNeeded();
    await expect(next).toBeInViewport();
    const [body, after] = await Promise.all([drawing(first), drawing(next)]);
    expect(body.text, `${breaker}: full raw paragraph painted`).toBe(target.replace(/\s/g, ''));
    expect(after.text, `${breaker}: full following paragraph painted`).toBe(
      sentinel.replace(/\s/g, ''),
    );
    expect(body.drawn).toBeGreaterThan(1);
    expect(body.reserved, `${breaker}: all painted rows reserved`).toBeCloseTo(body.drawn, 2);
    expect(after.reserved).toBeCloseTo(after.drawn, 2);
    expect([...body.fragments, ...after.fragments].every((r) => r.hit)).toBe(true);
    expect(Math.max(...body.fragments.map((r) => r.past))).toBeLessThanOrEqual(1 / 64);

    // Range rectangles include the face's full ascent and descent. The feel check compares
    // the ink bands of the painted rows, which can be clear even when those rectangles meet.
    await page.evaluate(installRecorder);
    const pair = await first.evaluate((p) => {
      const target = [...p.parentElement!.children].indexOf(p);
      const recorder = (window as unknown as { __feel: RecorderApi }).__feel;
      const frame = recorder.snapshot('raw command and its successor');
      return {
        ...frame,
        rows: frame.rows.filter((row) => row.block === target || row.block === target + 1),
      };
    });
    expect(new Set(pair.rows.map((row) => row.block)).size).toBe(2);
    expect(overlaps(pair), `${breaker}: the two paragraphs’ ink bands do not overlap`).toEqual([]);
    expect(hidden(pair), `${breaker}: no painted rows are hidden`).toEqual([]);
  }
  await savedBytes(page, source, () => exported(page), { within: 30_000 });
});

test('opening and widening an unpinned citation keeps the fitted text above it in place', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const { page, email } = await person(browser, 'pages-line-fit-citation');
  const original = '\\cite{fieldbook}';
  const draft = '\\cite{fieldbook,followup}';
  const paragraphs = PARAGRAPHS.map((p) => `${p.slice(0, -1)}~${original}.`);
  const source = paper(paragraphs);
  await page.route('**/projects/*/builds/*/lines', (route) =>
    route.fulfill({ status: 404, json: { error: 'This build has no line map.' } }),
  );
  await openPaper(page, email, source);
  await expect(page.locator(`${VIEW} .pg-root`)).toHaveAttribute('data-breaker', 'tex');

  const body = page.locator(`${GALLEY} > p:has(.pw-cite)`);
  await expect(body).toHaveCount(paragraphs.length);
  const visiblePieces = '.pg-l:not([aria-hidden])';
  const witness = await body.evaluateAll((blocks, selector) => {
    for (const [block, p] of blocks.entries()) {
      const bodySize = parseFloat(getComputedStyle(p).fontSize);
      const halfRow = parseFloat(getComputedStyle(p).lineHeight) / 2;
      const citeBottom = p.querySelector('.pw-cite')!.getBoundingClientRect().bottom;
      const row = [...p.querySelectorAll(selector)].findIndex((piece) => {
        const style = getComputedStyle(piece);
        const rect = piece.getBoundingClientRect();
        return (
          rect.width > 0 &&
          rect.bottom < citeBottom - halfRow &&
          (parseFloat(style.fontSize) < bodySize || parseFloat(style.wordSpacing) < 0)
        );
      });
      if (row >= 0) return { block, row };
    }
    return null;
  }, visiblePieces);
  expect(witness, 'ink above a citation needs narrowing or negative word spacing').not.toBeNull();
  const { block, row } = witness!;
  const paragraph = body.nth(block);
  await expect(paragraph).not.toHaveAttribute('data-pinned', '');
  const cite = paragraph.locator('.pw-cite');
  const line = paragraph.locator(visiblePieces).nth(row);
  const geometry = () =>
    line.evaluate((piece) => {
      const parent = piece.closest('p')!.getBoundingClientRect();
      const { left, top, width } = piece.getBoundingClientRect();
      return { text: piece.textContent, left: left - parent.left, top: top - parent.top, width };
    });
  const before = await geometry();

  await cite.click();
  await page.keyboard.press('Enter');
  const field = page.getByRole('textbox', { name: 'LaTeX of citation' });
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(original);
  expect(await geometry()).toEqual(before);
  const openWidth = (await field.boundingBox())!.width;

  await field.press('End');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.type(',followup');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(draft);
  await expect.poll(async () => (await field.boundingBox())!.width).toBeGreaterThan(openWidth);
  expect(await geometry()).toEqual(before);
  expect(await exported(page)).toBe(source);

  await page.keyboard.press('Enter');
  await expect(field).toHaveCount(0);
  const previous = paragraphs[block]!;
  const expected = source.replace(previous, previous.replace(original, draft));
  await savedBytes(page, expected, () => exported(page), { within: 30_000 });
});

test('Backspace at a paragraph start keeps the preceding paragraph’s lines above the join', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const { page, email } = await person(browser, 'pages-line-fit-join');
  const [before, right] = [PARAGRAPHS[0], PARAGRAPHS[4]];
  const source = paper([before, right, ...PARAGRAPHS.filter((p) => p !== before && p !== right)]);
  // Give the joined paragraph one stable look and the live breaker before and after the key.
  await page.route('**/projects/*/builds/*/lines', (route) =>
    route.fulfill({ status: 404, json: { error: 'This build has no line map.' } }),
  );
  await openPaper(page, email, source);
  await page.route('**/projects/*/builds', (route) =>
    route.request().method() === 'POST' ? route.abort() : route.fallback(),
  );
  await page.evaluate(installRecorder);
  const next = page.locator(`${GALLEY} > p`).filter({ hasText: right });
  await expect(next).toHaveCount(1);
  await clickAfter(page, GALLEY, 'Two');
  await page.keyboard.press('Home');
  await expect
    .poll(() =>
      next.evaluate((p) => {
        const sel = getSelection();
        if (!sel?.isCollapsed || !p.contains(sel.focusNode)) return null;
        const range = sel.getRangeAt(0).cloneRange();
        range.setStart(p, 0);
        return range.toString();
      }),
    )
    .toBe('');

  const preceding = () =>
    page.evaluate(
      ({ galley, start }) => {
        const paragraphs = [...document.querySelector(galley)!.children];
        const block = paragraphs.findIndex((p) => p.textContent?.startsWith(start));
        const recorder = (window as unknown as { __feel: RecorderApi }).__feel;
        return recorder
          .snapshot('paragraph join')
          .rows.filter((row) => row.block === block)
          .map(({ text, sheet, left, base }) => ({ text, sheet, left, base }));
      },
      { galley: GALLEY, start: 'The first field office' },
    );
  const above = (await preceding()).slice(0, -1);
  expect(above.length).toBeGreaterThan(2);
  await page.keyboard.press('Backspace');
  expect((await preceding()).slice(0, above.length)).toEqual(above);
  const want = source.replace(`${before}\n\n${right}`, `${before}${right}`);
  await savedBytes(page, want, () => exported(page), { within: 30_000 });

  // Leaving the joined paragraph lets TeX choose new breaks for all of it. The fixture only
  // exercises freezing if an unrestricted break changes one of the lines we compared.
  await clickAfter(page, GALLEY, 'Field reports');
  await expect
    .poll(async () => (await preceding()).slice(0, above.length).map((line) => line.text))
    .not.toEqual(above.map((line) => line.text));
});

test('a line drawn with narrowed letters: a click and the arrow keys put the caret between the letters drawn there, and its ligatures are one glyph', async ({
  browser,
}) => {
  test.setTimeout(900_000);
  const { page, email } = await person(browser, 'pages-line-fit-caret');
  await openPaper(page, email);

  // A narrowed line (its letters smaller than its paragraph's) with "fi" in a word of six letters
  // or more, brought into the middle of the window.
  const found = await page.evaluate((G) => {
    for (const piece of document.querySelectorAll<HTMLElement>(`${G} p[data-pinned] .pg-l`)) {
      if (piece.closest('[contenteditable="false"]')) continue;
      const block = piece.closest('p')!;
      const k =
        parseFloat(getComputedStyle(piece).fontSize) / parseFloat(getComputedStyle(block).fontSize);
      if (k >= 0.9999) continue;
      const t = [...piece.childNodes].find((n): n is Text => n instanceof Text);
      const m = t && /\b\w*fi\w*/.exec(t.data);
      if (!t || !m || m[0].length < 6 || m.index + m[0].length + 2 > t.data.length) continue;
      piece.scrollIntoView({ block: 'center' });
      return { k, word: m[0], at: m.index, text: t.data };
    }
    return null;
  }, GALLEY);
  expect(found, 'a narrowed line with a ligature').not.toBeNull();
  const { k, word, at, text } = found!;
  expect(k).toBeGreaterThanOrEqual(0.97);

  /** The text node of the line, a character's box in it, and the caret's place in it. */
  const look = (i: number) =>
    page.evaluate(
      ({ G, i, text }) => {
        // The line's text node, found by its text: the editor redraws the nodes it owns.
        const lineText = (G: string, text: string) => {
          for (const piece of document.querySelectorAll(`${G} p[data-pinned] .pg-l`))
            for (const n of piece.childNodes) if (n instanceof Text && n.data === text) return n;
          throw new Error(`no line “${text}”`);
        };
        const t = lineText(G, text);
        const r = document.createRange();
        r.setStart(t, i);
        r.setEnd(t, i + 1);
        const ch = r.getBoundingClientRect();
        const sel = getSelection()!;
        const caret = sel.rangeCount ? sel.getRangeAt(0).getClientRects()[0] : null;
        // The caret's place as text: what comes before it in the line's text node.
        const offset = sel.anchorNode === t ? sel.anchorOffset : -1;
        return {
          left: ch.left,
          right: ch.right,
          mid: (ch.top + ch.bottom) / 2,
          caret: caret ? caret.left : null,
          offset,
        };
      },
      { G: GALLEY, i, text },
    );

  // A click on the left of the third letter of the word puts the caret before it.
  const j = at + 2;
  const c = await look(j);
  await page.mouse.click(c.left + (c.right - c.left) * 0.25, c.mid);
  await expect.poll(async () => (await look(j)).offset, 'the caret after a click').toBe(j);
  expect(
    Math.abs((await look(j)).caret! - c.left),
    'the caret drawn at the letter’s left',
  ).toBeLessThan(0.5);
  // On the right of the letter: after it.
  await page.mouse.click(c.left + (c.right - c.left) * 0.75, c.mid);
  await expect.poll(async () => (await look(j)).offset, 'the caret after a click').toBe(j + 1);
  // Three letters on, by the arrow keys: the caret is drawn where the fourth one starts.
  for (let n = 0; n < 3; n++) await page.keyboard.press('ArrowRight');
  const on = await look(j + 4);
  expect(on.offset, 'the caret after three arrow keys').toBe(j + 4);
  expect(Math.abs(on.caret! - on.left), 'the caret drawn at that letter’s left').toBeLessThan(0.5);
  await page.keyboard.press('ArrowLeft');
  const back = await look(j + 3);
  expect(back.offset).toBe(j + 3);
  expect(Math.abs(back.caret! - back.left)).toBeLessThan(0.5);

  // Its "fi" is the ligature, drawn at the line's size: as wide as the ligature measured at
  // that size, narrower than an f and an i side by side.
  const lig = await page.evaluate(
    ({ G, i, text }) => {
      // The line's text node, found by its text: the editor redraws the nodes it owns.
      const lineText = (G: string, text: string) => {
        for (const piece of document.querySelectorAll(`${G} p[data-pinned] .pg-l`))
          for (const n of piece.childNodes) if (n instanceof Text && n.data === text) return n;
        throw new Error(`no line “${text}”`);
      };
      const t = lineText(G, text);
      const r = document.createRange();
      r.setStart(t, i);
      r.setEnd(t, i + 2);
      const cs = getComputedStyle(t.parentElement!);
      const ctx = document.createElement('canvas').getContext('2d')!;
      ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      (ctx as CanvasRenderingContext2D & { textRendering: string }).textRendering =
        'geometricPrecision';
      return {
        drawn: r.getBoundingClientRect().width,
        ligature: ctx.measureText('fi').width,
        apart: ctx.measureText('f').width + ctx.measureText('i').width,
        variant: cs.fontVariantLigatures,
        letters: cs.letterSpacing,
      };
    },
    { G: GALLEY, i: at + word.indexOf('fi'), text },
  );
  expect(lig.ligature, 'the face has an fi ligature narrower than f and i').toBeLessThan(
    lig.apart - 0.3,
  );
  expect(
    Math.abs(lig.drawn - lig.ligature),
    `"fi" in “${word}” drawn as the ligature`,
  ).toBeLessThan(0.1);
  expect(lig.letters).toBe('normal');
});
