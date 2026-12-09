// Pages, the foot of a two-column ICML paper (fixtures/pages-accept/icml: article in two columns
// started by \twocolumn[…], ICML's affiliation notice made as icml2026.sty makes it, a footnote in
// each column). Settled on its build:
//
// - each footnote is drawn as text at the foot of the column the PDF prints it in, its rows on the
//   PDF's baselines;
// - the notice (`\printAffiliationsAndNotice`: a `\footnotetext` without a mark) is the build's
//   picture of it, at the foot of the first column where the PDF has it;
// - each column's `\footnoterule` is drawn once, above the first note at its foot, as TeX draws
//   it: in the first column above the notice, 3pt above its top (`\kern-3pt`), and over nothing.
//   Before, the rule was drawn above the first column's footnote, through the notice's last line.
//
// Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { pdfText } from '../../apps/workers/src/linemap';
import { TOLERANCE_PT } from '../../scripts/pages/fidelity';
import { norm, PX, settledPaper, VIEW } from './pages-drawn';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const MAIN = readFileSync(
  join(import.meta.dirname, '..', '..', 'fixtures', 'pages-accept', 'icml', 'main.tex'),
  'utf8',
);
const NOTICE = /^Example University/;

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;

/** A row at the foot, in the PDF or as drawn: its page, its column, its baseline (pt) and words. */
type Row = { sheet: number; col: number; y: number; text: string };

/** The rows the PDF prints in `\footnotesize` (8pt in a 10pt article), by line in each column. */
async function pdfFoot(page: Page, build: string): Promise<Row[]> {
  const res = await page.request.get(`/projects/${projectOf(page)}/builds/${build}/pdf`);
  expect(res.status()).toBe(200);
  const rows: (Row & { parts: { x: number; str: string }[] })[] = [];
  for (const [i, p] of (await pdfText(new Uint8Array(await res.body()))).entries()) {
    const mid = p.view[2]! / 2;
    const items = p.items
      .filter(
        (it) => norm(it.str) && Math.abs(Math.hypot(it.transform[2]!, it.transform[3]!) - 8) < 0.5,
      )
      .map((it) => ({ y: p.view[3]! - it.transform[5]!, x: it.transform[4]!, str: it.str }))
      .sort((a, b) => a.y - b.y || a.x - b.x);
    for (const it of items) {
      const col = it.x < mid ? 0 : 1;
      const row = rows.find((r) => r.sheet === i + 1 && r.col === col && Math.abs(r.y - it.y) < 2);
      if (row) row.parts.push(it);
      else rows.push({ sheet: i + 1, col, y: it.y, text: '', parts: [it] });
    }
  }
  return rows.map(({ parts, ...r }) => ({
    ...r,
    text: parts
      .sort((a, b) => a.x - b.x)
      .map((q) => q.str)
      .join(' '),
  }));
}

/**
 * What the page draws at the foot, in points from its sheet's top: the notes' rows (each row's
 * baseline measured as pages-fidelity measures one), the rules, and the pictures of notes.
 */
async function drawnFoot(page: Page) {
  return page.evaluate(
    ({ VIEW, PX }) => {
      const sheets = [...document.querySelectorAll<HTMLElement>(`${VIEW} .pg-sheet`)].map((s) => ({
        n: Number(s.dataset.page),
        r: s.getBoundingClientRect(),
      }));
      const at = (r: DOMRect) => {
        const s = sheets.find((s) => r.top >= s.r.top && r.top < s.r.bottom)!;
        return {
          sheet: s.n,
          col: r.left < s.r.left + s.r.width / 2 ? 0 : 1,
          top: (r.top - s.r.top) / PX,
          bottom: (r.bottom - s.r.top) / PX,
        };
      };
      const rows = [...document.querySelectorAll<HTMLElement>(`${VIEW} [role="note"] .pg-fnr`)]
        .filter((el) => !el.hidden)
        .map((el) => {
          // Its baseline: where a box of no size set first in the row sits.
          const probe = document.createElement('span');
          probe.style.cssText = 'display:inline-block;width:0;height:0';
          el.prepend(probe);
          const baseline = probe.getBoundingClientRect().bottom;
          probe.remove();
          const box = at(el.getBoundingClientRect());
          const sheet = sheets.find((s) => s.n === box.sheet)!;
          return { ...box, y: (baseline - sheet.r.top) / PX, text: el.textContent ?? '' };
        });
      const rules = [...document.querySelectorAll<HTMLElement>(`${VIEW} .pg-fnrule`)].map((el) =>
        at(el.getBoundingClientRect()),
      );
      const pictures = [...document.querySelectorAll<HTMLElement>(`${VIEW} .pg-feet .pg-foot`)].map(
        (el) => ({
          ...at(el.getBoundingClientRect()),
          crop: el.dataset.crop,
          state: el.dataset.state,
        }),
      );
      return { rows, rules, pictures };
    },
    { VIEW, PX },
  );
}

test('the foot of a two-column ICML paper: notes in their PDF column, the notice its picture, one rule above each column’s notes', async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const { page, build } = await settledPaper(browser, {
    name: 'pages-icml-feet',
    files: [{ path: 'main.tex', text: MAIN }],
  });

  // The PDF: the notice, and a note in each column of the first page.
  const pdf = await pdfFoot(page, build);
  const first = pdf.find((r) => /^We use token/.test(r.text))!;
  const notice = pdf.filter((r) => r.sheet === 1 && r.col === 0 && r.y < first.y);
  expect(notice[0]!.text).toMatch(NOTICE);
  const notes = pdf.filter((r) => !notice.includes(r));
  expect(notes.map((r) => [r.sheet, r.col, norm(r.text)])).toEqual([
    [1, 0, norm('We use token and position interchangeably.')],
    [1, 1, norm('The code and the six models will be released with the final')],
    [1, 1, norm('version.')],
  ]);

  await expect
    .poll(async () => (await drawnFoot(page)).pictures.map((p) => p.state), {
      message: 'the notice is drawn from the build',
    })
    .toEqual(['fresh']);
  const foot = await drawnFoot(page);

  // Each note's rows as text, in the column and on the baselines the PDF has them.
  expect(foot.rows.map((r) => [r.sheet, r.col, norm(r.text)])).toEqual(
    notes.map((r) => [r.sheet, r.col, norm(r.text)]),
  );
  const off = foot.rows
    .map((r, i) => ({ text: r.text, d: Math.abs(r.y - notes[i]!.y) }))
    .filter((r) => r.d > TOLERANCE_PT);
  expect(off.map((r) => `${r.text}: ${r.d.toFixed(2)} pt`)).toEqual([]);

  // The notice: the build's picture, at the foot of the first column, round the rows it prints.
  const [picture] = foot.pictures;
  expect(picture).toMatchObject({ sheet: 1, col: 0, crop: 'footnotetext' });
  expect(picture!.top).toBeLessThan(notice[0]!.y - 5);
  expect(picture!.bottom).toBeGreaterThan(notice.at(-1)!.y);

  // One rule a column, above everything at its foot and over nothing: in the first column 3pt
  // above the notice's top, where `\footnoterule` (`\kern-3pt`) puts it in the PDF.
  expect(foot.rules.map((r) => [r.sheet, r.col])).toEqual([
    [1, 0],
    [1, 1],
  ]);
  for (const rule of foot.rules) {
    const below = [
      ...foot.rows.filter((r) => r.sheet === rule.sheet && r.col === rule.col),
      ...foot.pictures.filter((p) => p.sheet === rule.sheet && p.col === rule.col),
    ];
    const first = Math.min(...below.map((b) => b.top));
    expect(
      rule.bottom,
      `the rule of column ${rule.col + 1} is above its notes`,
    ).toBeLessThanOrEqual(first + 0.01);
  }
  expect(picture!.top - foot.rules[0]!.top).toBeCloseTo(3, 0);
});
