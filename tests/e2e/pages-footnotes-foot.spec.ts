// Pages, footnotes at the foot of their page (P15c): on fixtures/article-footnotes (one column,
// twelve notes over three pages, one split across a page break), settled on its build, every note
// is drawn as text at the foot of the page its mark is on, under the footnote rule, in the order the
// PDF prints them, each row on the PDF's baseline within the fidelity suite's tolerance (measured as
// pages-fidelity measures a row's baseline). A press on a note opens it there for typing, and what
// is typed is saved as only the note's bytes. A note that grows past the room its page has left
// takes it from the page: a row of the text, or of the note split at its foot, goes on to the next
// page, and nothing is drawn under anything or below the text block. And axe finds nothing wrong.
// Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { pdfText } from '../../apps/workers/src/linemap';
import { readZip } from '../../packages/server/src/archive';
import { TOLERANCE_PT } from '../../scripts/pages/fidelity';
import { atRest } from './helpers';
import {
  drawn,
  type Drawn,
  GALLEY,
  norm,
  overlapping,
  PX,
  settledOn,
  settledPaper,
  VIEW,
} from './pages-drawn';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const MAIN = readFileSync(
  join(import.meta.dirname, '..', '..', 'fixtures', 'article-footnotes', 'main.tex'),
  'utf8',
);
const NOTE = '\\footnote{Message sizes are counted after compression, as they are sent.}';

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;

/** The saved text of main.tex, as the paper's export gives it. */
async function exported(page: Page): Promise<string> {
  const res = await page.request.get(`/projects/${projectOf(page)}/export`);
  expect(res.status()).toBe(200);
  const { entries } = await readZip(new Uint8Array(await res.body()));
  return Buffer.from(entries.find((e) => e.path === 'main.tex')!.bytes).toString();
}

/** A row of a note as the PDF prints it, or as the page draws it: its page, baseline and words. */
type Row = { sheet: number; y: number; text: string };

/** The notes' rows in the PDF: the runs in `\footnotesize` (8pt in a 10pt article), by line. */
async function pdfNotes(page: Page, build: string): Promise<Row[]> {
  const res = await page.request.get(`/projects/${projectOf(page)}/builds/${build}/pdf`);
  expect(res.status()).toBe(200);
  const rows: (Row & { x: number })[] = [];
  for (const [i, p] of (await pdfText(new Uint8Array(await res.body()))).entries()) {
    const items = p.items
      .filter(
        (it) => norm(it.str) && Math.abs(Math.hypot(it.transform[2]!, it.transform[3]!) - 8) < 0.5,
      )
      .map((it) => ({ y: p.view[3]! - it.transform[5]!, x: it.transform[4]!, str: it.str }))
      .sort((a, b) => a.y - b.y || a.x - b.x);
    const mine: (Row & { x: number; parts: { x: number; str: string }[] })[] = [];
    for (const it of items) {
      const row = mine.find((r) => Math.abs(r.y - it.y) < 2);
      if (row) row.parts.push(it);
      else mine.push({ sheet: i + 1, y: it.y, x: it.x, text: '', parts: [it] });
    }
    for (const r of mine)
      rows.push({
        sheet: r.sheet,
        y: r.y,
        x: r.x,
        text: r.parts
          .sort((a, b) => a.x - b.x)
          .map((q) => q.str)
          .join(' '),
      });
  }
  return rows;
}

/** The notes' rows as the page draws them: each row's baseline, measured as pages-fidelity does. */
async function drawnNotes(page: Page) {
  return page.evaluate(
    ({ VIEW, PX }) => {
      const sheets = [...document.querySelectorAll<HTMLElement>(`${VIEW} .pg-sheet`)].map((s) => ({
        n: Number(s.dataset.page),
        r: s.getBoundingClientRect(),
      }));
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
      const sheetOf = (y: number) => sheets.find((s) => y >= s.r.top && y < s.r.bottom);
      const range = document.createRange();
      const rows = [...document.querySelectorAll<HTMLElement>(`${VIEW} [role="note"] .pg-fnr`)]
        .filter((el) => !el.hidden)
        .map((el) => {
          // The first character's box: its top is the font's ascent above the baseline.
          const text = [...el.childNodes].find((n) => n.nodeType === 3 || n.firstChild)!;
          const t = text.nodeType === 3 ? text : text.firstChild!;
          range.setStart(t, 0);
          range.setEnd(t, 1);
          const r = range.getClientRects()[0]!;
          const y = r.top + baselineBelow(t.parentElement!);
          const s = sheetOf(y)!;
          const box = el.getBoundingClientRect();
          return {
            sheet: s?.n ?? 0,
            y: (y - s.r.top) / PX,
            text: el.textContent ?? '',
            note: el.closest('[role="note"]')!.getAttribute('aria-label')!,
            top: (box.top - s.r.top) / PX,
            bottom: (box.bottom - s.r.top) / PX,
          };
        });
      const rules = [...document.querySelectorAll<HTMLElement>(`${VIEW} .pg-fnrule`)].map((el) => {
        const r = el.getBoundingClientRect();
        const s = sheetOf(r.top)!;
        return { sheet: s.n, top: (r.top - s.r.top) / PX, bottom: (r.bottom - s.r.top) / PX };
      });
      // Each note's mark in the text: its page.
      const marks = [
        ...document.querySelectorAll<HTMLElement>(`${VIEW} .pg-galley .pw-c.pw-c-sup`),
      ].map((el) => ({
        mark: el.textContent ?? '',
        sheet: sheetOf(el.getBoundingClientRect().top)?.n ?? 0,
      }));
      return { rows, rules, marks };
    },
    { VIEW, PX },
  );
}

/** Everything drawn on a sheet, the notes' rows and rules too: by sheet, top to bottom. */
async function everything(page: Page): Promise<Drawn[]> {
  const { rows, rules } = await drawnNotes(page);
  return [
    ...(await drawn(page)),
    ...rows.map((r) => ({
      kind: 'row' as const,
      sheet: r.sheet,
      top: r.top,
      bottom: r.bottom,
      text: r.text,
    })),
    ...rules.map((r) => ({
      kind: 'row' as const,
      sheet: r.sheet,
      top: r.top,
      bottom: r.bottom,
      text: 'rule',
    })),
  ];
}

/** On every sheet, the text above the rule and the notes below it; nothing over anything. */
async function clear(page: Page) {
  const { rows, rules } = await drawnNotes(page);
  const text = await drawn(page);
  for (const rule of rules) {
    const above = text.filter((t) => t.sheet === rule.sheet);
    const notes = rows.filter((r) => r.sheet === rule.sheet);
    expect(notes.length, `notes under the rule on page ${rule.sheet}`).toBeGreaterThan(0);
    expect(
      Math.max(...above.map((t) => t.bottom)),
      `page ${rule.sheet}: the text above the rule`,
    ).toBeLessThan(rule.top);
    expect(
      Math.min(...notes.map((r) => r.top)),
      `page ${rule.sheet}: the notes below the rule`,
    ).toBeGreaterThan(rule.bottom);
  }
  expect(overlapping(await everything(page))).toEqual([]);
  // Above the page number, on every sheet.
  const folios = await page.locator(`${VIEW} .pg-sheet`).evaluateAll(
    (sheets, PX) =>
      sheets.map((s) => {
        const top = s.getBoundingClientRect().top;
        const folio = s.querySelector('.pg-folio');
        return {
          sheet: Number((s as HTMLElement).dataset.page),
          top: folio ? (folio.getBoundingClientRect().top - top) / PX : Infinity,
        };
      }),
    PX,
  );
  for (const r of rows) {
    const folio = folios.find((f) => f.sheet === r.sheet)!;
    expect(r.bottom, `page ${r.sheet}: “${r.text}” above the page number`).toBeLessThan(folio.top);
  }
}

test('footnotes: drawn at the foot of their page as the PDF prints them, and typed in there', async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const { page, build } = await settledPaper(browser, {
    name: 'article-footnotes',
    files: [{ path: 'main.tex', text: MAIN }],
  });

  // Every note's rows, page by page, in the PDF's order, on the PDF's baselines.
  const pdf = await pdfNotes(page, build);
  expect(pdf.length).toBeGreaterThan(12);
  const seen = await drawnNotes(page);
  expect(seen.rows.map((r) => [r.sheet, norm(r.text)])).toEqual(
    pdf.map((r) => [r.sheet, norm(r.text)]),
  );
  const off = seen.rows
    .map((r, i) => ({ text: r.text, d: Math.abs(r.y - pdf[i]!.y) }))
    .filter((r) => r.d > TOLERANCE_PT);
  expect(off.map((r) => `${r.text}: ${r.d.toFixed(2)} pt`)).toEqual([]);
  // Each note on the page of its mark (a note split by a page break goes on, "continued", after).
  const notes = [...new Set(seen.rows.map((r) => r.note))].filter((n) => !/continued$/.test(n));
  expect(notes).toHaveLength(12);
  for (const note of notes) {
    const mark = /^Footnote (\S+)$/.exec(note)![1]!;
    const at = seen.marks.find((m) => m.mark === mark)!;
    expect(seen.rows.find((r) => r.note === note)!.sheet, `${note} on its mark's page`).toBe(
      at.sheet,
    );
  }
  // Under the rule, the text above it: nothing over anything.
  await clear(page);
  // In the type the look sets them in: \footnotesize, 8pt in a 10pt article.
  const size = await page
    .locator(`${VIEW} [role="note"] .pg-fnr`)
    .first()
    .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(size / PX).toBeCloseTo(8, 1);
  expect(
    (
      await new AxeBuilder({ page })
        .include(VIEW)
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze()
    ).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join('; ')}`),
  ).toEqual([]);

  // A press on note 2 at the foot opens it there, with the keyboard in it.
  const footNote = page.getByRole('note', { name: 'Footnote 2' });
  const row = footNote.locator('.pg-fnr').first();
  const rowBox = (await row.boundingBox())!;
  const before = seen.rows.filter((r) => r.note === 'Footnote 2').length;
  const pageOf2 = seen.rows.find((r) => r.note === 'Footnote 2')!.sheet;
  /** The rows on note 2's page other than note 2's own: the text's, and the other notes'. */
  const others = async () =>
    (await drawn(page)).filter((t) => t.sheet === pageOf2).length +
    (await drawnNotes(page)).rows.filter((r) => r.sheet === pageOf2 && r.note !== 'Footnote 2')
      .length;
  const full = await others();
  await row.click({ position: { x: rowBox.width - 2, y: rowBox.height / 2 } });
  const editor = page.getByRole('textbox', { name: 'Footnote 2' });
  await expect(editor).toBeFocused();
  await expect(editor).toHaveText('Message sizes are counted after compression, as they are sent.');
  // Over the note at the foot, in its type: not under the mark.
  // (Its mark stays drawn: the editor's first row is the mark's, from its column's left edge.)
  const box = (await editor.boundingBox())!;
  const markBox = (await page
    .locator(`${VIEW} .pg-fnl [aria-label="Footnote 2"] .pg-fnm`)
    .boundingBox())!;
  expect(Math.abs(box.y - markBox.y)).toBeLessThan(2);
  expect(Math.abs(box.x - markBox.x)).toBeLessThan(2);

  // Typed at its end: saved as only the note's bytes.
  await page.keyboard.press('End');
  // Three lines more: more than the room left at the foot of its page.
  const more =
    ' Headers are counted with the payload, since they go over the same link, and so are the' +
    ' acknowledgements each copy sends back once it has applied an edit, which are small but as' +
    ' many as the edits; a copy that was offline sends them all at once when it is back.';
  await page.keyboard.type(more);
  const typed = MAIN.replace(NOTE, NOTE.replace(/\}$/, `${more}}`));
  await expect.poll(() => exported(page), { timeout: 15_000 }).toBe(typed);
  await expect(page.locator('.editor-bar > [role="status"][data-state]')).toHaveText(
    'All edits saved.',
    { timeout: 15_000 },
  );
  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
  await expect(page.locator(GALLEY)).toBeFocused();

  // The note is longer at the foot of its page, by more than the room the page had left: a row
  // of the page's text, or of the note split at its foot, goes on to the next page, as the
  // paginator decides. Nothing is under anything, or below the page's text block, as laid out
  // before the build of the new text and once it is in.
  await expect
    .poll(async () => (await drawnNotes(page)).rows.filter((r) => r.note === 'Footnote 2').length)
    .toBeGreaterThan(before + 1);
  await atRest(page);
  expect(await others()).toBeLessThan(full);
  await clear(page);
  await settledOn(page, build);
  expect(
    (await drawnNotes(page)).rows.filter((r) => r.note === 'Footnote 2').length,
  ).toBeGreaterThan(before + 1);
  expect(await others()).toBeLessThan(full);
  await clear(page);
  expect(await exported(page)).toBe(typed);
});
