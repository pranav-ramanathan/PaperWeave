// Pages, the foot of a two-column ICML paper (fixtures/pages-accept/icml: article in two columns
// started by \twocolumn[…], ICML's affiliation notice made as icml2026.sty makes it, a footnote in
// each column). Settled on its build:
//
// - each footnote is drawn as text at the foot of the column the PDF prints it in, its rows on the
//   PDF's baselines;
// - the notice (`\printAffiliationsAndNotice`: a `\footnotetext` without a mark) is the build's
//   picture of it, at the foot of the first column where the PDF has it;
// - each column's `\footnoterule` is drawn once, above the first note at its foot, as TeX draws
//   it: in the first column above the notice, 3pt above its top (`\kern-3pt`), and below the
//   column's text. Before, the rule was drawn above the first column's footnote, through the
//   notice's last line; and a column whose only note is the notice (ICML's usual first page) had
//   none.
// - a class whose `\footnoterule` is empty (IEEEtran) has no rule at all: before, a lone
//   `\footnotetext` and every footnote got article's.
//
// Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { pdfText } from '../../apps/workers/src/linemap';
import { TOLERANCE_PT } from '../../scripts/pages/fidelity';
import { GALLEY, norm, PX, settledPaper, VIEW } from './pages-drawn';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const MAIN = readFileSync(
  join(import.meta.dirname, '..', '..', 'fixtures', 'pages-accept', 'icml', 'main.tex'),
  'utf8',
);
const NOTICE = /^Example University/;
// The Introduction's footnote, in the notice's column: without it the notice is alone there.
const INTRO_NOTE = '\\footnote{We use\ntoken and position interchangeably.}';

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
 * baseline measured as pages-fidelity measures one), the rules, and the pictures of notes; and
 * the text's own rows (`body`), as pages-drawn.ts's `drawn` finds them, with their column.
 */
async function drawnFoot(page: Page) {
  return page.evaluate(
    ({ VIEW, PX, GALLEY }) => {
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
      const body = [...document.querySelectorAll<HTMLElement>(`${GALLEY} [data-line]`)].flatMap(
        (el) =>
          [...el.getClientRects()]
            .filter((r) => r.height > 1 && r.width > 0)
            .map((r) => ({ ...at(r), text: el.textContent ?? '' })),
      );
      const pictures = [...document.querySelectorAll<HTMLElement>(`${VIEW} .pg-feet .pg-foot`)].map(
        (el) => ({
          ...at(el.getBoundingClientRect()),
          crop: el.dataset.crop,
          state: el.dataset.state,
        }),
      );
      return { rows, rules, pictures, body };
    },
    { VIEW, PX, GALLEY },
  );
}

type Foot = Awaited<ReturnType<typeof drawnFoot>>;

/** Each rule is below its column's text and above everything at the column's foot. */
function ruledBetween(foot: Foot) {
  for (const rule of foot.rules) {
    const same = (t: { sheet: number; col: number }) =>
      t.sheet === rule.sheet && t.col === rule.col;
    const text = foot.body.filter(same);
    expect(text.length, `text above the rule of column ${rule.col + 1}`).toBeGreaterThan(0);
    expect(
      Math.max(...text.map((t) => t.bottom)),
      `the text of column ${rule.col + 1} ends above its rule`,
    ).toBeLessThan(rule.top);
    const below = [...foot.rows.filter(same), ...foot.pictures.filter(same)];
    expect(
      Math.min(...below.map((b) => b.top)),
      `the rule of column ${rule.col + 1} is above its notes`,
    ).toBeGreaterThan(rule.bottom);
  }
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

  // One rule a column, below the column's text and above everything at its foot: in the first
  // column 3pt above the notice's top, where `\footnoterule` (`\kern-3pt`) puts it in the PDF.
  expect(foot.rules.map((r) => [r.sheet, r.col])).toEqual([
    [1, 0],
    [1, 1],
  ]);
  ruledBetween(foot);
  expect(picture!.top - foot.rules[0]!.top).toBeCloseTo(3, 0);
});

test('the notice alone in the first column of an ICML paper has the column’s rule above it', async ({
  browser,
}) => {
  // ICML's usual first page: the notice is the only note in the first column.
  test.setTimeout(420_000);
  expect(MAIN).toContain(INTRO_NOTE);
  const { page, build } = await settledPaper(browser, {
    name: 'pages-icml-notice-alone',
    files: [{ path: 'main.tex', text: MAIN.replace(INTRO_NOTE, '') }],
  });

  // The PDF: the first column's foot is the notice's rows, and nothing else.
  const pdf = await pdfFoot(page, build);
  const column = pdf.filter((r) => r.sheet === 1 && r.col === 0);
  expect(column[0]!.text).toMatch(NOTICE);
  expect(column.map((r) => r.text).join(' ')).not.toMatch(/We use token/);

  await expect
    .poll(async () => (await drawnFoot(page)).pictures.map((p) => p.state), {
      message: 'the notice is drawn from the build',
    })
    .toEqual(['fresh']);
  const foot = await drawnFoot(page);
  const [picture] = foot.pictures;
  expect(picture).toMatchObject({ sheet: 1, col: 0, crop: 'footnotetext' });
  expect(foot.rows.filter((r) => r.sheet === 1 && r.col === 0)).toEqual([]);

  // One rule in that column, 3pt above the notice's top (the PDF's own is 2.99pt above it).
  const rules = foot.rules.filter((r) => r.sheet === 1 && r.col === 0);
  expect(rules).toHaveLength(1);
  expect(picture!.top - rules[0]!.top).toBeCloseTo(3, 0);
  ruledBetween(foot);
});

// IEEEtran.cls: `\def\footnoterule{}`, "The IEEE does not use footnote rules". A `\footnotetext`
// after the title (drawn as the build's picture) on the first page, and a footnote (drawn as text)
// on the second.
const IEEE = [
  '\\documentclass[conference]{IEEEtran}',
  '\\begin{document}',
  '\\title{Notes at the Foot of an IEEE Paper}',
  '\\author{Ada Example}',
  '\\maketitle',
  '\\footnotetext{$^*$Equal contribution. This work was done at Example University.}',
  '\\section{Introduction}',
  'Conference papers in this class print their notes at the foot of a column with no rule above',
  'them. The first page here has a note set by hand after the title and no footnote of its own.',
  '',
  '\\clearpage',
  '\\section{Method}',
  'The second page has a footnote of the usual kind, which the page draws as text at the foot of',
  'its column.\\footnote{The IEEE prints no rule above this note either.} The paragraph goes on',
  'for a few more words after the mark.',
  '\\end{document}',
  '',
].join('\n');

test('an IEEEtran paper has no rule above its notes, picture or text, as its PDF has none', async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const { page } = await settledPaper(browser, {
    name: 'pages-ieee-feet',
    files: [{ path: 'main.tex', text: IEEE }],
  });
  await expect
    .poll(async () => (await drawnFoot(page)).pictures.map((p) => p.state), {
      message: 'the note after the title is drawn from the build',
    })
    .toEqual(['fresh']);
  const foot = await drawnFoot(page);
  expect(foot.pictures).toMatchObject([{ sheet: 1, col: 0, crop: 'footnotetext' }]);
  expect(foot.rows.map((r) => [r.sheet, r.col, norm(r.text)])).toEqual([
    [2, 0, norm('The IEEE prints no rule above this note either.')],
  ]);
  expect(foot.rules).toEqual([]);
});
