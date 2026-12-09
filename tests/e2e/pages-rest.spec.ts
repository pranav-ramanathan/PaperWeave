// Pages, a settled paper at rest is where the PDF has it (REST-IN-STEP). The owner's ICML paper,
// settled on its build, was drawn lower than the PDF from its first paragraph on, 6 pt more at every
// paragraph break, down pages 1 to 3: ICML sets 6pt between paragraphs, and the settled walk was
// laying the text out with the page's own glue (none) instead of putting it where the build set it.
// Two things sent it so (packages/layout/src/settled.ts):
//
// - `\printAffiliationsAndNotice{}` is a paragraph that prints nothing where it is written (its text
//   is a footnote), so the build proves no line of it; the walk took it for one typed in since the
//   build and laid out everything after it anew, until a page started where the build's did;
// - `\begin{center}` and `\end{center}` around a link are drawn as nothing, but held two lines of
//   room each, more than TeX leaves there, so the line between them could not be had where the
//   build set it, and the rest of the column was laid out anew.
//
// Here, on a paper of our own set as ICML's template sets its pages (fixtures/pages-rest: article
// in two columns by \twocolumn[...], Times, 6pt between paragraphs, a notice that prints nothing,
// a link set by \begin{center}, a \medskip, a list and a footnote), settled on its build: every
// line the build proves on pages 1 and 2 is drawn with its baseline within 0.5 pt of the PDF's.
//
// With FEEL_ICML_KIT set to a folder holding an ICML paper and its style files (the kit is not in
// the repository: it may not be passed on), the same is held of its pages 1 to 3, and of every
// page the build set in one column after the two (the appendix).
//
// Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { pdfText } from '../../apps/workers/src/linemap';
import { readPdfLine, TOLERANCE_PT } from '../../scripts/pages/fidelity';
import { choosePages, person, run } from './helpers';
import { type Built, GALLEY, norm, ROOT, settledOn, settledPaper } from './pages-drawn';
import { signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;

/** A line of text as drawn: its sheet, its baseline in points from the sheet's top, its text. */
type Line = { sheet: number; y: number; text: string };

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
      const out: { sheet: number; y: number; text: string }[] = [];
      for (const el of document.querySelector(galley)!.children) {
        if (el.classList.contains('pg-covered') || (el as HTMLElement).dataset.crop) continue;
        const lines: { mid: number; y: number; text: string }[] = [];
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
            else lines.push({ mid, y: r.top + baselineBelow(t.parentElement!), text: t.data[i]! });
          }
        };
        visit(el);
        for (const l of lines) {
          const at = sheets.findIndex((s) => l.y >= s.top && l.y <= s.bottom);
          if (at >= 0) out.push({ sheet: at + 1, y: (l.y - sheets[at]!.top) * PT, text: l.text });
        }
      }
      return out;
    },
    { galley: GALLEY, root: ROOT },
  );

/**
 * Each line the build proves on these pages of the PDF (not one inside a picture), and how far
 * from its baseline the line drawn with its text on that sheet is (null: none is).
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
      const same = drawn.filter((d) => d.sheet === l.page && norm(d.text) === norm(text));
      const near = same.sort((a, b) => Math.abs(a.y - y) - Math.abs(b.y - y))[0];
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
  // The pages the build set in one column, after the two: the appendix.
  const sheets = await page.locator(`${ROOT} .pg-sheet`).count();
  const lines = await offsets(
    page,
    built,
    [...Array(sheets).keys()].map((i) => i + 1),
  );
  const proven = built.map.blocks.flatMap((b) => b.lines);
  const onecolumn = [...new Set(proven.map((l) => l.page))].filter((p) =>
    proven.some((l) => l.page === p && l.width > 400),
  );
  expect(onecolumn.length, 'the appendix is set in one column').toBeGreaterThan(0);
  const held = lines.filter((l) => l.page <= 3 || onecolumn.includes(l.page));
  expect(off(held), 'every proven line is within 0.5 pt of the PDF’s baseline').toEqual([]);
});
