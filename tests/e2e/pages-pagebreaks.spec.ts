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
import { lineMapNext, pdfText } from '../../apps/workers/src/linemap';
import type { BlockRect } from '../../packages/latex/src/blockrects.ts';
import type { LineMap } from '../../packages/latex/src/linemap.ts';
import { blobStore } from '../../packages/server/src/blobs';
import { connect } from '../../packages/server/src/db';
import { atRest, person, run } from './helpers';
import { signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;
const ROOT = `${VIEW} .pg-root`;
const STATUS = `${VIEW} .pg-status`;
const MATCHES = 'Matches the PDF';
/** CSS pixels to the PDF point, as the sheets are drawn (apps/web/lib/pages/sheets.ts). */
const PX = 96 / 72;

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
    // The Overleaf user's: a footnote in the first paragraph and an `enumerate` are not in the
    // line map, so those two are listed; the float, the headings and the theorems are as the PDF's.
    name: 'ward',
    files: [file(HERE, 'ward.tex', 'main.tex'), file(HERE, 'ward.bib', 'refs.bib')],
    pages: 3,
    parts: [
      /^Page 1: the paragraph “Metadata reveals more than…” may break its lines differently: its line ends could not be read from the PDF\.$/,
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
    // The mathematician's, trimmed, with a footnote in its first paragraph: that one is listed.
    name: 'theorems',
    files: [file(join(FIXTURES, 'theorems'), 'main.tex')],
    pages: 2,
    parts: [
      /^Page 1: the paragraph “Let the signal .+” may break its lines differently: its line ends could not be read from the PDF(; a footnote is shown by its key, not as the PDF prints it)?\.$/,
    ],
  },
];

type B = { id: string; status: string; stale: boolean };
const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;
const builds = async (page: Page) =>
  (await (await page.request.get(`/projects/${projectOf(page)}/builds`)).json()) as {
    latest: B | null;
  };

/** Run the worker's line-map job until it has nothing left to map (as the worker would). */
async function mapBuilds() {
  const pool = connect(
    process.env.DATABASE_URL ?? 'postgres://paperweave:paperweave@localhost:5432/paperweave',
  );
  try {
    const store = blobStore({
      S3_ENDPOINT: process.env.S3_ENDPOINT ?? 'http://localhost:8333',
      S3_BUCKET: process.env.S3_BUCKET ?? 'paperweave',
      S3_ACCESS_KEY: process.env.S3_ACCESS_KEY ?? 'dev',
      S3_SECRET_KEY: process.env.S3_SECRET_KEY ?? 'dev',
    });
    while (await lineMapNext(pool, store));
  } finally {
    await pool.end();
  }
}

/** The letters and digits of a text, in one spelling: what the PDF and the page both print. */
const norm = (s: string) =>
  s
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}]/gu, '')
    .toLowerCase();

/** What the build made: its line map with the rectangles, and the first words of each PDF page. */
type Built = { build: string; map: LineMap & { rects: BlockRect[] }; tops: string[] };

/**
 * A paper imported and open in Pages, settled on its build: the build has succeeded, its line map
 * is made, the page is settled on it with the text the build printed, and nothing is still to move.
 */
async function settledPaper(
  browser: Parameters<typeof person>[0],
  paper: Paper,
): Promise<{ page: Page } & Built> {
  const { page, email } = await person(browser, `pagebreaks-${paper.name}`);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInWithPaper(page, email, `pagebreaks ${paper.name} ${run}`, paper.files);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false', { timeout: 60_000 });
  let build = '';
  await expect
    .poll(
      async () => {
        const b = (await builds(page)).latest;
        if (b?.status === 'succeeded' && !b.stale) build = b.id;
        return b?.status ?? 'waiting';
      },
      { message: 'the paper has built', timeout: 180_000, intervals: [500] },
    )
    .toBe('succeeded');
  const base = `/projects/${projectOf(page)}/builds/${build}`;
  let map: Built['map'] | null = null;
  await expect
    .poll(
      async () => {
        await mapBuilds();
        const res = await page.request.get(`${base}/lines`);
        if (res.status() === 200) map = (await res.json()) as Built['map'];
        return res.status();
      },
      { message: 'the build has a line map', timeout: 60_000, intervals: [500] },
    )
    .toBe(200);
  await expect(page.locator(ROOT)).toHaveAttribute('data-settled', build, { timeout: 90_000 });
  await expect(page.locator(ROOT)).toHaveAttribute('data-printed', build, { timeout: 60_000 });
  await atRest(page);
  await expect(page.locator(STATUS)).toHaveText(/^(Matches the PDF|Approximate: )/, {
    timeout: 90_000,
  });
  // Every picture is the build's: drawn, and named by what the PDF prints there.
  const crops = page.locator(`${GALLEY} > [data-crop]:not(.pg-covered)`);
  await expect
    .poll(
      () =>
        crops.evaluateAll((els) =>
          els.every(
            (e) =>
              (e as HTMLElement).dataset.state === 'fresh' &&
              !!e.querySelector('canvas[data-named="pdf"]'),
          ),
        ),
      { message: 'the pictures are drawn from the build', timeout: 60_000 },
    )
    .toBe(true);
  await atRest(page);

  // The PDF itself: the first words of each page (its topmost line of text).
  const pdf = await page.request.get(`${base}/pdf`);
  expect(pdf.status()).toBe(200);
  const tops = (await pdfText(new Uint8Array(await pdf.body()))).map((p) => {
    const rows = new Map<number, { x: number; str: string }[]>();
    for (const item of p.items) {
      if (!norm(item.str)) continue;
      const y = Math.round(p.view[3]! - item.transform[5]!);
      rows.set(y, [...(rows.get(y) ?? []), { x: item.transform[4]!, str: item.str }]);
    }
    const top = Math.min(...rows.keys());
    return rows
      .get(top)!
      .sort((a, b) => a.x - b.x)
      .map((i) => i.str)
      .join(' ');
  });
  return { page, build, map: map!, tops };
}

/** A thing drawn on a sheet: a row of text, or a picture; places in points from the sheet's top. */
type Drawn = {
  kind: 'row' | 'picture' | 'display';
  sheet: number;
  top: number;
  bottom: number;
  /** What it prints (a picture: what the PDF prints there, as the page names it). */
  text: string;
  /** A picture's environment. */
  env?: string;
  /** A row of a block on the build's lines. */
  pinned?: boolean;
  /** A row's width as drawn, in CSS pixels. */
  width?: number;
};

/** Everything drawn on the sheets, as the reader sees it: by sheet, top to bottom. */
async function drawn(page: Page): Promise<Drawn[]> {
  const things = await page.evaluate(
    ({ VIEW, GALLEY }) => {
      const sheets = [...document.querySelectorAll<HTMLElement>(`${VIEW} .pg-sheet`)].map((s) => ({
        n: Number(s.dataset.page),
        r: s.getBoundingClientRect(),
      }));
      const words = (el: Node): string => {
        if (el.nodeType === 3) return el.nodeValue ?? '';
        if (!(el instanceof Element) || el.classList.contains('katex-mathml')) return '';
        return (
          [...el.childNodes].map(words).join('') + (el.classList.contains('pg-hnum') ? ' ' : '')
        );
      };
      const out: Omit<Drawn, 'top' | 'bottom'>[] & { top: number; bottom: number }[] = [];
      const add = (
        kind: Drawn['kind'],
        r: { top: number; bottom: number },
        text: string,
        more: Partial<Drawn> = {},
      ) => {
        const mid = (r.top + r.bottom) / 2;
        const sheet = sheets.find((s) => mid >= s.r.top && mid < s.r.bottom);
        if (!sheet) return;
        out.push({
          kind,
          sheet: sheet.n,
          top: r.top - sheet.r.top,
          bottom: r.bottom - sheet.r.top,
          text: text.replace(/[\u200b\u2060]/g, '').replace(/\s+/g, ' '),
          ...more,
        } as never);
      };
      for (const el of document.querySelector(GALLEY)!.children) {
        if (!(el instanceof HTMLElement) || el.classList.contains('pg-covered')) continue;
        if (el.dataset.crop) {
          const canvas = el.querySelector('canvas.pg-hard-crop');
          if (canvas)
            add(
              'picture',
              canvas.getBoundingClientRect(),
              canvas.getAttribute('aria-label') ?? '',
              {
                env: el.dataset.crop,
              },
            );
          continue;
        }
        if (el.classList.contains('pw-m-d')) {
          const ink = el.querySelector('.katex-html') ?? el;
          add('display', ink.getBoundingClientRect(), '');
          continue;
        }
        const pieces = [...el.querySelectorAll<HTMLElement>('[data-line]')];
        if (!pieces.length) {
          const r = el.getBoundingClientRect();
          // The abstract's heading: a box that prints its word. Not what prints nothing.
          if (r.height > 1 && words(el).trim()) add('row', r, words(el));
          continue;
        }
        const pinned = el.hasAttribute('data-pinned');
        // The pieces of a line (its text, and each formula, reference or macro in it) are side by
        // side: a piece whose middle is below the row so far starts the next row.
        let row: { top: number; bottom: number; left: number; right: number; text: string } | null =
          null;
        const number = el.querySelector('.pg-hnum');
        for (const piece of pieces) {
          for (const r of piece.getClientRects()) {
            if (r.height <= 1 || r.width <= 0) continue;
            const mid = (r.top + r.bottom) / 2;
            if (row && mid < row.bottom && mid > row.top) {
              row.text += words(piece);
              row.right = Math.max(row.right, r.right);
              continue;
            }
            if (row) add('row', row, row.text, { pinned, width: row.right - row.left });
            row = {
              top: r.top,
              bottom: r.bottom,
              left: r.left,
              right: r.right,
              text: (row || !number ? '' : words(number)) + words(piece),
            };
            break;
          }
        }
        if (row) add('row', row, row.text, { pinned, width: row.right - row.left });
      }
      return out as unknown as Drawn[];
    },
    { VIEW, GALLEY },
  );
  return things
    .map((t) => ({ ...t, top: t.top / PX, bottom: t.bottom / PX }))
    .sort((a, b) => a.sheet - b.sheet || a.top - b.top);
}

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
    // (Not the lines inside a theorem or a float: those are in its picture.)
    const pictured = (b: { from: number }) =>
      map.rects.some((r) => r.env !== 'footnote' && b.from >= r.from && b.from < r.to);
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
      .filter((r) => r.env !== 'footnote')
      .sort((a, b) => a.from - b.from);
    const pictures = await page
      .locator(`${GALLEY} > [data-crop]:not(.pg-covered)`)
      .evaluateAll((els) =>
        els.map((e) => ({
          env: (e as HTMLElement).dataset.crop!,
          canvases: e.querySelectorAll('canvas.pg-hard-crop').length,
          label: e.querySelector('canvas.pg-hard-crop')?.getAttribute('aria-label') ?? '',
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
    const float = page.locator(`${GALLEY} > [data-crop="table"]:not(.pg-covered) canvas`).first();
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
