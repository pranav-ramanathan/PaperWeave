// Pages, the pages break where the PDF breaks (G1-F22). The second G1 run found, on plain M1
// `article` papers, that once a build had settled the pages still broke somewhere else:
//
// - the PI reviewer's paper never reached "Matches the PDF": "We train with a learning rate…" was
//   on page 2 where the PDF keeps it at the foot of page 1, and "Show which" said of four blocks
//   only that each "is not where the PDF has it", one of them by a name that dropped its reference
//   ("Table reports…" for "Table 1 reports…");
// - the Overleaf user's paper had "3 Design" at the end of page 1 where the PDF opens page 2 with a
//   table and then the heading, a blank band where the table belongs, and the table drawn after
//   Section 4; neither the heading nor its paragraph was in "Show which";
// - the mathematician's paper had the Proof of Lemma 2.1 on page 2 with about 300 px empty above
//   it, where the PDF has it on page 1.
//
// On those three papers (fixtures/pagebreaks: theirs, as they imported them) and on
// fixtures/article-basic and fixtures/theorems, each settled on its build:
//
// - every page starts with what the PDF's page starts with: its first words, read from the PDF
//   itself, are the first words drawn on that sheet (a heading's, a line's, a picture's);
// - every line the build's line map proves is drawn on the sheet of its PDF page, its baseline
//   inside the row it is drawn in, and every picture on the sheet and at the place of its
//   rectangle (or as much lower as the status says, to the point);
// - every picture is drawn once: one for each block the build has a rectangle for, none twice;
// - "Show which" lists each difference by what the block prints and what differs, never "is not
//   where the PDF has it", and each item puts the selection on its block and brings it into view;
// - the status is "Matches the PDF" on the papers where nothing differs, and on the others every
//   part listed is one the PDF bears out. What the list must have on every machine is held word for
//   word; what depends on the machine's measures (a picture set lower, clear of a paragraph the
//   page broke its own way) may be there or not, and is held to what is drawn either way.
//
// Waits are on what the page says it is doing (`data-settled`, `data-printed`, `atRest`), and on
// the selection changing, never on a clock. Runs only where the web server was started with
// PAGES=1 (README.md, "Test slots").
import { expect, type Page, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { declaredTheorems } from '../../packages/latex/src/envs.ts';
import { THEOREM_LIKE } from '../../packages/latex/src/parse.ts';
import { drawn, GALLEY, norm, settledPaper, STATUS, VIEW } from './pages-drawn';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const MATCHES = 'Matches the PDF';

const HERE = join(import.meta.dirname, 'fixtures', 'pagebreaks');
const FIXTURES = join(import.meta.dirname, '..', '..', 'fixtures');
const file = (dir: string, name: string, as = name) => ({
  path: as,
  text: readFileSync(join(dir, name)),
});

/** How a part of the list may read (one clause of it): each says what differs. */
const CLAUSES = [
  /^.+ is on page \d+ in the PDF, page \d+ here$/,
  /^.+ is drawn \d+ pt (lower|higher) on the page than in the PDF$/,
  /^.+ is drawn \d+ pt lower than in the PDF, clear of the text before it$/,
  /^.+ may break its lines differently: its line ends could not be read from the PDF$/,
  /^a footnote is shown by its key, not as the PDF prints it$/,
];
/** What the list said before (G1 run 2): no part may read so again. */
const VAGUE = /is not where the PDF has it|is not on the PDF’s lines yet/;

type Paper = {
  name: string;
  files: { path: string; text: Buffer }[];
  pages: number;
  /**
   * What the status says: "Matches the PDF" (null), or the parts the list must have on every
   * machine, in order (each a pattern for one item): what the PDF and the page differ in whatever
   * the page's faces measure.
   */
  parts: RegExp[] | null;
  /**
   * Parts the list may have besides, after those: differences that are there on one machine and
   * not on another. Each is held to what is drawn (a picture said to be lower is that much lower,
   * with a row of text in its place; one not said to be is at its place).
   */
  may?: RegExp[];
};

const PAPERS: Paper[] = [
  {
    // The PI reviewer's: TeX breaks the macro's text over two lines in Results ("Cell-" /
    // "Former"), which the page cannot draw (a macro is one box), so that paragraph is listed, on
    // every machine. The page sets it on lines of its own, the same on every machine seen: the
    // first ends after "CellFormer", where TeX's breaker finds no line within its tolerance and
    // keeps one wider than the column at its tightest (as TeX keeps an overfull box). What the
    // browser makes of that line depends on the machine. On one it is drawn on its row. On
    // another it is 3 px too wide and its last letter wraps onto a row of its own, a row more than
    // the layout gave the paragraph, into the table's place; the table is then set lower, clear
    // of it (G1-F16), and the list says by how much. (G1-F18 ends that: no line is kept that is
    // wider than its column.) Either is held to what is drawn, below.
    name: 'reviewer',
    files: [file(HERE, 'reviewer.tex', 'main.tex'), file(HERE, 'reviewer.bib', 'refs.bib')],
    pages: 2,
    parts: [
      /^Page 2: the paragraph “Table 1 reports the…” may break its lines differently: its line ends could not be read from the PDF\.$/,
    ],
    may: [/^Page 2: Table 1 is drawn \d+ pt lower than in the PDF, clear of the text before it\.$/],
  },
  {
    // The Overleaf user's: an `enumerate` is not in the line map, so it is listed; the float, the
    // headings and the theorems are as the PDF's. (Its first paragraph, with a footnote, was listed
    // too until LINEMAP-FOOTNOTE: the line map now proves it, on its own lines.)
    name: 'ward',
    files: [file(HERE, 'ward.tex', 'main.tex'), file(HERE, 'ward.bib', 'refs.bib')],
    pages: 3,
    parts: [
      /^Page 1: the list “a cover-traffic schedule with…” may break its lines differently: its line ends could not be read from the PDF\.$/,
    ],
  },
  // The mathematician's: nothing differs.
  { name: 'kalman', files: [file(HERE, 'kalman.tex', 'main.tex')], pages: 2, parts: null },
  {
    name: 'article-basic',
    files: [
      file(join(FIXTURES, 'article-basic'), 'main.tex'),
      file(join(FIXTURES, 'article-basic'), 'refs.bib'),
    ],
    pages: 2,
    parts: null,
  },
  {
    // The mathematician's, trimmed, with a footnote in its first paragraph: nothing differs. (That
    // paragraph was listed until LINEMAP-FOOTNOTE: the line map now proves it.)
    name: 'theorems',
    files: [file(join(FIXTURES, 'theorems'), 'main.tex')],
    pages: 2,
    parts: null,
  },
];

/** What the status says, with the list "Show which" opens (empty where there is none). */
async function said(page: Page) {
  const status = (await page.locator(STATUS).textContent()) ?? '';
  const which = page.locator(`${VIEW} .pg-which`);
  let parts: string[] = [];
  if (await which.isVisible()) {
    if ((await which.getAttribute('aria-expanded')) !== 'true') await which.click();
    parts = await page.locator(`${VIEW} .pg-unlike li`).allTextContents();
  }
  console.log(`pages-pagebreaks status: ${JSON.stringify({ status, parts })}`);
  return { status, parts };
}

for (const paper of PAPERS)
  test(`${paper.name}: every page starts where the PDF's does, each picture is drawn once, and the status says what differs`, async ({
    browser,
  }, info) => {
    test.setTimeout(480_000);
    const { page, map, tops } = await settledPaper(browser, paper);
    const { status, parts } = await said(page);
    const things = await drawn(page);
    const sheets = [...new Set(things.map((t) => t.sheet))];
    // The rows the page set on lines of its own (said, so that a run's log shows how this machine
    // broke them: they are what may differ from one machine to another).
    console.log(
      `pages-pagebreaks own rows, ${paper.name}: ${JSON.stringify(
        things
          .filter((t) => t.kind === 'row' && t.pinned === false && t.text.length > 30)
          .map((t) => `p${t.sheet} ${t.top.toFixed(1)} (${t.width?.toFixed(2)} px): ${t.text}`),
      )}`,
    );
    await info.attach(`${paper.name}.json`, {
      body: JSON.stringify({ status, parts, tops, things }, null, 1),
      contentType: 'application/json',
    });

    // ---- As many sheets as the PDF has pages, each starting with what the PDF's page starts with.
    expect(map.pages, 'the PDF’s pages').toHaveLength(paper.pages);
    expect(sheets, 'a sheet for each page of the PDF, none empty').toEqual(
      map.pages.map((p) => p.page),
    );
    await expect(page.locator(`${VIEW} .pg-sheet`)).toHaveCount(paper.pages);
    for (const p of sheets) {
      const first = things.find((t) => t.sheet === p)!;
      const pdf = norm(tops[p - 1]!);
      const here = norm(first.text);
      const n = Math.min(16, pdf.length, here.length);
      expect(n, `page ${p}: its first words can be read (“${tops[p - 1]}”)`).toBeGreaterThan(2);
      expect(
        here.slice(0, n),
        `page ${p} starts with “${tops[p - 1]}” in the PDF, “${first.text.slice(0, 60)}” here`,
      ).toBe(pdf.slice(0, n));
    }

    // ---- Every line the build proves is on the sheet of its page, its baseline in its row.
    // (Not the lines inside a float: those are in its picture. A theorem's are, since P32 draws
    // it as text: the build still has its rectangle, which the page does not show.)
    const theorems = new Set([
      ...THEOREM_LIKE,
      ...declaredTheorems(
        Object.fromEntries(paper.files.map((f) => [f.path, f.text.toString('utf8')])),
      ),
    ]);
    const picture = (r: { env: string }) => r.env !== 'footnote' && !theorems.has(r.env);
    const pictured = (b: { from: number }) =>
      map.rects.some((r) => picture(r) && b.from >= r.from && b.from < r.to);
    const proven = map.blocks.filter((b) => !pictured(b)).flatMap((b) => b.lines);
    expect(proven.length, 'the line map proves some lines').toBeGreaterThan(0);
    for (const p of sheets) {
      const lines = proven.filter((l) => l.page === p).sort((a, b) => a.y - b.y);
      const rows = things.filter((t) => t.sheet === p && t.kind === 'row' && t.pinned);
      expect(rows.length, `page ${p}: rows on the build’s lines`).toBe(lines.length);
      lines.forEach((l, i) => {
        const row = rows[i]!;
        expect(
          l.y > row.top - 1 && l.y < row.bottom + 1,
          `page ${p}: the PDF’s line at ${l.y} pt is the row at ${row.top.toFixed(1)}–${row.bottom.toFixed(1)} pt (“${row.text.slice(0, 40)}”)`,
        ).toBe(true);
      });
    }

    // ---- Every picture once, on the sheet and at the place of its rectangle.
    const blocks = [...new Map(map.rects.map((r) => [r.n, r])).values()]
      .filter(picture)
      .sort((a, b) => a.from - b.from);
    const pictures = await page
      .locator(`${GALLEY} > [data-crop]:not(.pg-covered)`)
      .evaluateAll((els) =>
        els.map((e) => ({
          env: (e as HTMLElement).dataset.crop!,
          // A picture is its canvas; the reference list is drawn as the PDF's text instead (P52).
          canvases: e.querySelectorAll('canvas.pg-hard-crop, .pg-bib').length,
          label:
            e.querySelector('canvas.pg-hard-crop')?.getAttribute('aria-label') ??
            e.querySelector<HTMLElement>('.pg-bib')?.dataset.said ??
            '',
        })),
      );
    expect(
      pictures.map((p) => p.env),
      'one picture for each block the build has a rectangle for, in the order of the text',
    ).toEqual(blocks.map((r) => r.env));
    expect(pictures.every((p) => p.canvases === 1)).toBe(true);
    expect(new Set(pictures.map((p) => p.label)).size, 'no picture is drawn twice').toBe(
      pictures.length,
    );
    const lowered = new Map<string, number>();
    for (const part of parts) {
      const m = /^Page \d+: (.+) is drawn (\d+) pt lower than in the PDF, clear of/.exec(part);
      if (m) lowered.set(m[1]!, Number(m[2]));
    }
    for (const r of blocks) {
      const label = pictures[blocks.indexOf(r)]!.label;
      const shown = things.filter((t) => t.kind === 'picture' && t.text === label);
      expect(shown, `${r.env} ${r.n} is drawn once`).toHaveLength(1);
      expect(shown[0]!.sheet, `${r.env} ${r.n} is on the PDF’s page`).toBe(r.page);
      // Where the status says a picture is set lower, clear of the text before it: by that much.
      const name = [...lowered.keys()].find((k) => norm(label).includes(norm(k)));
      const off = name ? lowered.get(name)! : 0;
      expect(
        Math.abs(shown[0]!.top - r.y - off),
        `${r.env} ${r.n} is at ${shown[0]!.top.toFixed(1)} pt, the PDF’s at ${r.y} pt${off ? ` (the status says ${off} pt lower)` : ''}`,
      ).toBeLessThanOrEqual(1.5);
      // And it is lower for the reason the status gives: a row of text is drawn in its PDF place.
      if (off)
        expect(
          things.some(
            (t) =>
              t.kind === 'row' && t.sheet === r.page && t.bottom > r.y + 1 && t.top < r.y + r.h,
          ),
          `${r.env} ${r.n} is set lower: a row of text is drawn where the PDF has it`,
        ).toBe(true);
    }
    expect(lowered.size, 'every picture said to be lower is one of the pictures').toBe(
      blocks.filter((r) =>
        [...lowered.keys()].some((k) => norm(pictures[blocks.indexOf(r)]!.label).includes(norm(k))),
      ).length,
    );
    // No row of text is under a picture, and none in the room of another.
    for (const pic of things.filter((t) => t.kind === 'picture'))
      for (const row of things.filter((t) => t.kind === 'row' && t.sheet === pic.sheet)) {
        const over = Math.min(row.bottom, pic.bottom) - Math.max(row.top, pic.top);
        expect(
          over,
          `page ${pic.sheet}: “${row.text.slice(0, 40)}” and the ${pic.env}`,
        ).toBeLessThan(4);
      }

    // ---- The status: "Matches", or every difference by name and by what differs.
    for (const part of parts) {
      expect(part).not.toMatch(VAGUE);
      const clauses = part
        .replace(/^Page \d+: /, '')
        .replace(/\.$/, '')
        .split('; ');
      for (const clause of clauses)
        expect(
          CLAUSES.some((c) => c.test(clause)),
          `“${clause}” says what differs`,
        ).toBe(true);
    }
    if (!paper.parts) {
      expect(status).toBe(MATCHES);
      expect(parts).toEqual([]);
    } else {
      // The status counts what the list has, whatever that is on this machine.
      expect(status).toBe(
        `Approximate: ${parts.length} part${parts.length === 1 ? '' : 's'} of this page ${parts.length === 1 ? 'isn’t' : 'aren’t'} drawn as in the PDF yet.`,
      );
      // What differs on every machine is listed, first and in order...
      expect(parts.length).toBeGreaterThanOrEqual(paper.parts.length);
      paper.parts.forEach((want, i) => expect(parts[i]).toMatch(want));
      // ...and anything more is a difference this paper can have (and is as drawn: above).
      for (const more of parts.slice(paper.parts.length))
        expect(
          (paper.may ?? []).some((m) => m.test(more)),
          `“${more}” is a difference this paper can have`,
        ).toBe(true);
      // What is listed as not on the PDF's lines is what the line map does not prove, no more.
      const unproven = map.blocks.filter((b) => !b.lines.length && !pictured(b));
      expect(unproven.length, 'blocks the line map does not prove').toBeGreaterThan(0);
      expect(
        parts.filter((part) => /may break its lines differently/.test(part)).length,
        'a part for each paragraph or list with a block the line map does not prove, at most',
      ).toBeLessThanOrEqual(unproven.length);
    }

    // ---- Each item of the list puts the selection on its block and brings it into view.
    const items = page.locator(`${VIEW} .pg-unlike li button`);
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!;
      const quoted = /“([^”…]+)…?”/.exec(part)?.[1];
      await expect(items.nth(i)).toBeEnabled();
      await items.nth(i).click();
      const at = () =>
        page.evaluate((GALLEY) => {
          const galley = document.querySelector(GALLEY)!;
          const picked = galley.querySelector('.ProseMirror-selectednode');
          const anchor = getSelection()?.anchorNode ?? null;
          const inText = anchor instanceof Element ? anchor : (anchor?.parentElement ?? null);
          const block = picked ?? inText?.closest('.pg-b') ?? null;
          if (!block || !galley.contains(block)) return null;
          const words = (el: Node): string =>
            el.nodeType === 3
              ? (el.nodeValue ?? '')
              : el instanceof Element && !el.classList.contains('katex-mathml')
                ? [...el.childNodes].map(words).join('')
                : '';
          const ink = block.querySelector('canvas.pg-hard-crop, [data-line]') ?? block;
          const r = ink.getBoundingClientRect();
          return {
            picture: picked ? ((block as HTMLElement).dataset.crop ?? '') : null,
            label: block.querySelector('canvas.pg-hard-crop')?.getAttribute('aria-label') ?? '',
            text: words(block)
              .replace(/[\u200b\u2060]/g, '')
              .replace(/\s+/g, ' ')
              .trim(),
            inView: r.top >= 0 && r.top < innerHeight && r.bottom > 0,
          };
        }, GALLEY);
      if (quoted) {
        // A paragraph or a list, by its first words as printed: the caret is in it.
        await expect
          .poll(async () => (await at())?.text.slice(0, quoted.length), {
            message: `“${part}” jumps to its block`,
          })
          .toBe(quoted);
        expect((await at())!.picture).toBeNull();
      } else {
        // A picture, by the name the PDF prints: it is selected.
        const name = /^Page \d+: (.+?) is /.exec(part)![1]!;
        await expect
          .poll(async () => norm((await at())?.label ?? '').includes(norm(name)), {
            message: `“${part}” selects its picture`,
          })
          .toBe(true);
        expect((await at())!.picture).not.toBeNull();
      }
      await expect
        .poll(async () => (await at())?.inView, { message: 'and it is in view' })
        .toBe(true);
      await expect(page.locator(GALLEY)).toBeFocused();
    }
    // ---- A float is a block where it is drawn: a click on it selects it, not the text beside it.
    // (A simple table is drawn as a table over its picture, which is then hidden (P30): the click
    // is on what is drawn in the picture's box.)
    const float = page
      .locator(`${GALLEY} > [data-crop="table"]:not(.pg-covered) .pg-hard:has(canvas)`)
      .first();
    if (await float.count()) {
      await float.scrollIntoViewIfNeeded();
      await float.click();
      await expect(
        page.locator(`${GALLEY} > .ProseMirror-selectednode[data-crop="table"]`),
      ).toHaveCount(1);
    }
    await info.attach(`${paper.name}.png`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    });
  });
