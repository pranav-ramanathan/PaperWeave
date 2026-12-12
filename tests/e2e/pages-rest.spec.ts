// Pages, a settled paper at rest is where the PDF has it (REST-IN-STEP). The owner's ICML paper,
// settled on its build, was drawn off the PDF's lines from its first paragraph on, 6 pt further
// at every paragraph break, down pages 1 to 3: ICML sets 6pt between paragraphs, and the settled
// walk laid the text out with the page's own glue (none) instead of where the build set it. Two
// things sent it so (packages/layout/src/settled.ts):
//
// - `\printAffiliationsAndNotice{}`, with the template's comment lines above it, is a paragraph
//   that prints nothing where it is written (its text is a footnote), so the build proves no line
//   of it; the walk took it for one typed in since the build and laid out everything after it
//   anew, until a page started where the build's did;
// - `\begin{center}` and `\end{center}` around a link are drawn as nothing, but held a line or two
//   of room each, more than TeX leaves there, so the line between them could not be had where the
//   build set it, and the rest of the column was laid out anew.
//
// Here, on a paper of our own set as ICML's template sets its pages (fixtures/pages-rest: article
// in two columns by \twocolumn[...], Times, 6pt between paragraphs, that notice, a link set by
// \begin{center}, a \medskip, a list and a footnote), settled on its build: every line the build
// proves on pages 1 and 2 is drawn with its baseline within 0.5 pt of the PDF's.
//
// With FEEL_ICML_KIT set to a folder holding an ICML paper and its style files (the kit is not in
// the repository: it may not be passed on), the same is held of every page of it: those in two
// columns, the one of floats, and the appendix the build set in one column after them.
//
// Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { pdfText } from '../../apps/workers/src/linemap';
import { readZip } from '../../packages/server/src/archive';
import { readPdfLine, TOLERANCE_PT } from '../../scripts/pages/fidelity';
import { choosePages, person, run, savedBytes } from './helpers';
import { type Built, GALLEY, norm, ROOT, settledOn, settledPaper } from './pages-drawn';
import { signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;

/** A line of the paper's text, baseline to baseline, in points (12pt for 10pt type). */
const LINE_PT = 12;

/**
 * A line of text as drawn: its sheet, its left edge and its baseline (points from the sheet's
 * top-left), its text.
 */
type Line = { sheet: number; x: number; y: number; text: string };

/**
 * Every line of text the galley draws (paragraphs, list items, headings, notes; not pictures),
 * each with its baseline: the top of a character's box and how far below that the font's
 * baseline is, measured on a probe in the same font (as pages-fidelity.spec.ts measures it).
 */
const drawnLines = (page: Page): Promise<Line[]> =>
  page.evaluate(
    ({ galley, root }) => {
      const PT = 72 / 96;
      const sheets = [...document.querySelectorAll(`${root} .pg-sheet`)].map((s) =>
        s.getBoundingClientRect(),
      );
      const below = new Map<string, number>();
      const baselineBelow = (el: Element) => {
        const cs = getComputedStyle(el);
        const key = `${cs.fontStyle}|${cs.fontWeight}|${cs.fontSize}|${cs.fontFamily}|${cs.textRendering}`;
        const known = below.get(key);
        if (known !== undefined) return known;
        const box = document.createElement('div');
        box.style.cssText = 'position:absolute;left:0;top:0;white-space:nowrap;visibility:hidden';
        const span = document.createElement('span');
        Object.assign(span.style, {
          fontStyle: cs.fontStyle,
          fontWeight: cs.fontWeight,
          fontSize: cs.fontSize,
          fontFamily: cs.fontFamily,
          textRendering: cs.textRendering,
        });
        span.textContent = 'H';
        const mark = document.createElement('span');
        mark.style.cssText = 'display:inline-block;width:0;height:0';
        span.append(mark);
        box.append(span);
        document.body.append(box);
        const r = document.createRange();
        r.selectNodeContents(span.firstChild!);
        const v = mark.getBoundingClientRect().bottom - r.getClientRects()[0]!.top;
        box.remove();
        below.set(key, v);
        return v;
      };
      const lineH = parseFloat(
        getComputedStyle(document.querySelector(root)!).getPropertyValue('--pg-line'),
      );
      const range = document.createRange();
      const out: { sheet: number; x: number; y: number; text: string }[] = [];
      for (const el of document.querySelector(galley)!.children) {
        if (el.classList.contains('pg-covered') || (el as HTMLElement).dataset.crop) continue;
        const lines: { mid: number; x: number; y: number; text: string }[] = [];
        const visit = (n: Node) => {
          if (n.nodeType === 1) {
            const e = n as Element;
            if (e.classList.contains('katex-mathml') || e.classList.contains('pg-hy')) return;
            if (e.getAttribute('aria-hidden') === 'true' && !e.classList.contains('pg-hy-next'))
              return;
            for (const c of e.childNodes) visit(c);
            return;
          }
          if (n.nodeType !== 3) return;
          const t = n as Text;
          for (let i = 0; i < t.data.length; i++) {
            if (/[\s\u200b\u2060]/.test(t.data[i]!)) {
              if (lines.length) lines.at(-1)!.text += ' ';
              continue;
            }
            range.setStart(t, i);
            range.setEnd(t, i + 1);
            const r = range.getClientRects()[0];
            if (!r || (!r.width && !r.height)) continue;
            const mid = (r.top + r.bottom) / 2;
            const last = lines.at(-1);
            if (last && Math.abs(mid - last.mid) < lineH / 2) last.text += t.data[i];
            else
              lines.push({
                mid,
                x: r.left,
                y: r.top + baselineBelow(t.parentElement!),
                text: t.data[i]!,
              });
          }
        };
        visit(el);
        for (const l of lines) {
          const at = sheets.findIndex((s) => l.y >= s.top && l.y <= s.bottom);
          const s = sheets[at];
          if (s)
            out.push({
              sheet: at + 1,
              x: (l.x - s.left) * PT,
              y: (l.y - s.top) * PT,
              text: l.text,
            });
        }
      }
      return out;
    },
    { galley: GALLEY, root: ROOT },
  );

/**
 * How much of the PDF's text `b` is drawn in `a`, in order (their letters and digits): the longest
 * sequence of them common to both, over `b`'s. A line drawn with a command the page does not
 * print as TeX does (`\verb`, a number in math) has most of the PDF line's text, not all of it;
 * one whose words in bold the PDF's text is read without has more.
 */
function alike(a: string, b: string) {
  const [x, y] = [norm(a), norm(b)];
  let row = new Array<number>(y.length + 1).fill(0);
  for (const c of x) {
    const next = [0];
    for (let j = 1; j <= y.length; j++)
      next[j] = c === y[j - 1] ? row[j - 1]! + 1 : Math.max(row[j]!, next[j - 1]!);
    row = next;
  }
  return row[y.length]! / Math.max(y.length, 1);
}

/**
 * Each line the build proves on these pages of the PDF (not one inside a picture), and how far
 * from its baseline the line drawn with its text on that sheet is (null: none is). Its text: the
 * same as the PDF's; or else the most alike, if most of it is (`alike`), in the same column and
 * within half a line of the PDF's: further off, another line can have most of a short one's words.
 */
async function offsets(page: Page, built: Built, sheets: number[]) {
  const res = await page.request.get(`/projects/${projectOf(page)}/builds/${built.build}/pdf`);
  expect(res.status()).toBe(200);
  const pdf = await pdfText(new Uint8Array(await res.body()));
  const pictured = (b: { from: number }) =>
    built.map.rects.some((r) => r.env !== 'footnote' && b.from >= r.from && b.from < r.to);
  const drawn = await drawnLines(page);
  return built.map.blocks
    .filter((b) => !pictured(b))
    .flatMap((b) => b.lines)
    .filter((l) => sheets.includes(l.page))
    .map((l) => {
      const { text, y } = readPdfLine(pdf[l.page - 1]!, l);
      const here = drawn.filter((d) => d.sheet === l.page);
      const same = here.filter((d) => norm(d.text) === norm(text));
      const near = same.length
        ? same.sort((a, b) => Math.abs(a.y - y) - Math.abs(b.y - y))[0]
        : here
            .filter((d) => Math.abs(d.y - y) < LINE_PT / 2 && Math.abs(d.x - l.x) < 3 * LINE_PT)
            .map((d) => ({ d, like: alike(d.text, text) }))
            .filter((c) => c.like >= 0.6)
            .sort((a, b) => b.like - a.like)[0]?.d;
      return { page: l.page, y, text, dy: near ? near.y - y : null };
    })
    .filter((l) => norm(l.text));
}

/** The lines not within 0.5 pt of the PDF's, each as the reader would name it. */
const off = (lines: Awaited<ReturnType<typeof offsets>>) =>
  lines
    .filter((l) => l.dy === null || Math.abs(l.dy) > TOLERANCE_PT)
    .map(
      (l) =>
        `page ${l.page}, ${l.y.toFixed(1)} pt: ${l.dy === null ? 'not drawn on its page' : `${l.dy > 0 ? '+' : ''}${l.dy.toFixed(1)} pt`} “${l.text.slice(0, 40)}”`,
    );

/** The files of a folder, as a paper's files. */
function folder(dir: string) {
  const files: { path: string; text: Buffer }[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else files.push({ path: relative(dir, p), text: readFileSync(p) });
    }
  };
  walk(dir);
  return files;
}

test('a settled two-column paper with 6pt between paragraphs is drawn on the PDF’s baselines', async ({
  browser,
}) => {
  test.setTimeout(8 * 60_000);
  const dir = join(import.meta.dirname, '..', '..', 'fixtures', 'pages-rest');
  const built = await settledPaper(
    browser,
    { name: 'pages-rest', files: folder(dir) },
    'rest-in-step',
  );
  const lines = await offsets(built.page, built, [1, 2]);
  // The paper is the one described: lines proven on both pages, both columns of the first.
  expect(lines.filter((l) => l.page === 1).length).toBeGreaterThan(50);
  expect(lines.filter((l) => l.page === 2).length).toBeGreaterThan(20);
  expect(lines.some((l) => norm(l.text) === norm('https://example.org/dough-timer'))).toBe(true);
  expect(off(lines), 'every proven line is within 0.5 pt of the PDF’s baseline').toEqual([]);
});

const INLINE_PITCH = String.raw`\documentclass[10pt,letterpaper]{article}
\usepackage{times}
\setlength{\textwidth}{218pt}
\setlength{\parindent}{0pt}

\begin{document}

The weather station records each observation when a new sample arrives.
The reader calls \texttt{capture} when the green light comes on and
\texttt{flush} when the buffer is full. A field log carries short notes
about the wind and rain, plus the time taken to service the meter.
Every morning the next observer checks the log against the chart.

The \emph{evening observer} compares this chart with the
\textbf{morning record} before they enter the new figures. Dates are set
in local time so that power failures can be matched to the meter log.

A station tag puts \textsuperscript{b} beside a reading taken on the
lower deck. The storm blew the paint off two tags, so the new records
include a separate column for the deck. This change makes the note
easier to read when the chart is spread out beside the instrument.

The terminal prints \verb|ledger| before it lists the afternoon readings.
The observer transcribes the numbers to a clean sheet, then returns the
original chart to its drawer. A copy stays beside the instrument for the
next shift and the desk receives a duplicate each morning.

\end{document}
`;

test('inline code and commands keep the PDF’s baseline pitch', async ({ browser }) => {
  test.setTimeout(8 * 60_000);
  const built = await settledPaper(browser, {
    name: 'inline-pitch',
    files: [{ path: 'main.tex', text: INLINE_PITCH }],
  });
  const { page } = built;
  const para = page.locator(`${GALLEY} p`, { hasText: 'The weather station records' });
  await expect(para).toHaveAttribute('data-pinned', '');
  await expect(para.locator('code')).toHaveText(['capture', 'flush']);
  const lines = await offsets(page, built, [1]);
  const captureRow = lines.findIndex((l) => /\bcapture\b/.test(l.text));
  const flushRow = lines.findIndex((l) => /\bflush\b/.test(l.text));
  expect(captureRow).toBeGreaterThanOrEqual(0);
  expect(flushRow).toBe(captureRow + 1);
  expect(lines[flushRow + 1]?.text).toContain('A field log');
  expect(lines.some((l) => l.text.startsWith('A station tag puts'))).toBe(true);
  expect(lines.some((l) => l.text.startsWith('The terminal prints ledger'))).toBe(true);
  expect(off(lines), 'every proven line is within 0.5 pt of the PDF’s baseline').toEqual([]);

  // Edit inside the second code mark while the old build is still shown. The code on the
  // preceding row also has to stay on the same pitch when the paragraph is no longer pinned.
  await page.route('**/projects/*/builds', (route) =>
    route.request().method() === 'POST' ? route.abort() : route.fallback(),
  );
  const code = para.locator('code', { hasText: 'flush' });
  await code.scrollIntoViewIfNeeded();
  const pitch = async (token: string) => {
    const rows = (await drawnLines(page)).filter(
      (l) => /\bcapture\b/.test(l.text) || l.text.includes(token),
    );
    expect(rows).toHaveLength(2);
    expect(rows[1]!.sheet).toBe(rows[0]!.sheet);
    return rows[1]!.y - rows[0]!.y;
  };
  const before = await pitch('flush');
  const point = await code.evaluate((el) => {
    const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()!;
    const range = document.createRange();
    range.setStart(text, 2);
    range.collapse(true);
    const caret = range.getBoundingClientRect();
    return { x: caret.x, y: caret.y + caret.height / 2 };
  });
  await page.mouse.click(point.x, point.y);
  await page.keyboard.type('X');
  await expect(para.locator('code')).toHaveText(['capture', 'flXush']);
  await expect(para).not.toHaveAttribute('data-pinned', '');
  expect(Math.abs((await pitch('flXush')) - before)).toBeLessThanOrEqual(TOLERANCE_PT);
  await savedBytes(
    page,
    INLINE_PITCH.replace('flush', 'flXush'),
    async () => {
      const res = await page.request.get(`/projects/${projectOf(page)}/export`);
      expect(res.status()).toBe(200);
      const { entries } = await readZip(new Uint8Array(await res.body()));
      return Buffer.from(entries.find(({ path }) => path === 'main.tex')!.bytes).toString();
    },
    { within: 15_000 },
  );
});

const KIT = process.env.FEEL_ICML_KIT;
test('the ICML template, settled, is drawn on the PDF’s baselines (FEEL_ICML_KIT)', async ({
  browser,
}) => {
  test.skip(!KIT, 'FEEL_ICML_KIT names no folder with the ICML template');
  test.setTimeout(15 * 60_000);
  const files = folder(KIT!);
  const root = files.find(
    (f) => f.path.endsWith('.tex') && /^\\documentclass/m.test(f.text.toString('utf8')),
  )!.path;
  const { page, email } = await person(browser, 'rest-in-step-kit');
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInWithPaper(page, email, `rest-in-step-kit ${run}`, files);
  await page.getByRole('link', { name: root }).first().click();
  await expect(page.getByRole('region', { name: `Editor for ${root}` })).toBeVisible();
  await choosePages(page);
  const built = await settledOn(page, '', '[data-crop]', /\S/);
  const sheets = await page.locator(`${ROOT} .pg-sheet`).count();
  const lines = await offsets(
    page,
    built,
    [...Array(sheets).keys()].map((i) => i + 1),
  );
  // The appendix, set in one column after the two, is among them.
  expect(built.map.blocks.some((b) => b.lines.some((l) => l.width > 400))).toBe(true);
  // A line the page draws with little of the PDF's text (a `\verb` it does not print as TeX
  // does) cannot be found by its text: a few of those, and no other.
  const found = lines.filter((l) => l.dy !== null);
  expect(lines.length - found.length, off(lines).join('\n')).toBeLessThanOrEqual(
    lines.length / 100,
  );
  expect(off(found), 'every proven line is within 0.5 pt of the PDF’s baseline').toEqual([]);
});
