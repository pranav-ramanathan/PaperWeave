// Pages, a picture never covers text, in every state (G1-F26). The third G1 run found two:
//
// - The PI reviewer had her paper open in Pages. Her student, in Source, typed " (n = 214)" after
//   "reaches 0.87" in the Results paragraph. Within a second her page drew that paragraph without
//   its word spaces ("reportstheareaundertheROCcurveonheld-outpatients.CellFormer") and its last
//   line, "largest for lung tumours, where the AUROC rises from 0.74 to 0.85.", under the table's
//   picture. It was still there 20 s later, after the build; the status said only "Approximate:
//   1 part"; only a reload brought the line back. Her own edit to the same paragraph did not do it.
// - The PhD student typed a bare `82%` in a table cell, which fails the build. The figure's
//   picture was then drawn over "3 Results" and the paragraphs after it, and equation (1) over
//   the table: a click aimed at the table hit the equation.
//
// Here, on the reviewer's paper (fixtures/pagebreaks/reviewer.tex, as she imported it) with two
// people on it, and on a paper with a figure, a table and two equations whose build is made to
// fail the same way:
//
// - after the co-author's change, once the page has checked itself and again once the build of
//   the change is settled, no row of text is under a picture, every row of the paragraph is seen
//   (nothing over it, and not cut off by its own box), its lines keep their word spaces (none
//   drawn with less than half a space), and the table is below its last line;
// - after the failed build, as it lands and again after a reload, nothing drawn overlaps anything
//   else (rows, pictures, displays), everything is where it was before the edit (nothing but the
//   table's LaTeX changed), the table's picture and its "This did not compile" link are the
//   reader's to click, and the status says the build failed and names no hidden line;
// - the page's own check has run each time (`data-cover`: how many lines it found hidden, 0), and
//   it names no hidden line (`data-hidden`). That it finds one is shown too: with the paragraph's
//   box made a row too short from outside, the page names the row cut off, on its root, for
//   tests, until the box is the layout's again (the words and the cases are unit-tested:
//   apps/web/lib/pages/covered.test.ts). It is not said to the person: the status keeps its
//   words, and nothing says to reload (the owner's decision of 9 December: notes leave the
//   sheet). Before, the status named it in red and said to reload the page.
//
// And the invariant suite's first finding (INV-1, tests/e2e/pages-invariants.spec.ts): on its `top`
// paper, "1 Introduction" and three paragraphs come before a `[t]` table, which TeX sets at the
// top of page 1, above the heading. The page drew the heading at the head of the sheet all the
// same, under the table's picture, on a clean load. Here, on that paper and on the same text
// with a title and an abstract (where LaTeX keeps floats off the top of the title's page: the
// table is at the top of page 2, the figure under it):
//
// - on the settled paper, with every part of every sheet brought into the window, no row of text
//   is under a picture and everything drawn is seen; the table and the figure are where the
//   build's rectangles have them (1.5 pt); each section heading is on the PDF's page with the
//   PDF's baseline in its row, as a line the build proves is held; and the page's own check has
//   found nothing hidden;
// - the same while typing (after the table in the file, and before it), before any build of the
//   new text, and again once the page is settled on that build.
//
// And when the page's own check reads the screen: once what is drawn is laid out, not after each
// step that lays out the pages out of sight (far.ts). On a 28-page paper typed into before its
// first build has come, the build is settled on in the pause after the keys, and the 27 pages
// after the one typed in are laid out again, a step at a time; read after each step, the check
// took 1.6 to 1.8 of the 3 seconds that took. Here it says what it found (`data-cover`) only while
// no page is behind (`data-pending` false), and it has said so once the page is at rest.
//
// Waits are on what the page says it is doing (`data-settled`, `data-pending`, `data-cover`,
// `atRest`), never on a clock. Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import { expect, type Page, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pdfText } from '../../apps/workers/src/linemap';
import { atRest, choosePages, clickAfter, PAGES_BAR, person, showSource, signIn } from './helpers';
import {
  type Built,
  builds,
  covered,
  drawn,
  type Drawn,
  GALLEY,
  norm,
  overlapping,
  ROOT,
  settledOn,
  settledPaper,
  STATUS,
  unseen,
  VIEW,
} from './pages-drawn';
import { fixtureZip } from './pages-fixture';
import { inviteAndJoin } from './review-kit';
import { importZip } from './start';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const HERE = join(import.meta.dirname, 'fixtures', 'pagebreaks');
const SOURCE = '.editor .source .cm-content';

type CM = {
  state: { doc: { toString(): string } };
  dispatch(tr: { selection: { anchor: number } }): void;
  focus(): void;
};
/** The whole text of the file open on a page, from the source editor bound to it. */
const fileText = (page: Page) =>
  page.locator(SOURCE).evaluate((content) => {
    const view = (content as Element & { cmTile?: { root?: { view?: CM } } }).cmTile?.root?.view;
    return view ? view.state.doc.toString() : null;
  });

/** The caret in the source editor just after the first `text` (put by the editor; then keys). */
const caretAfter = (page: Page, text: string) =>
  page.locator(SOURCE).evaluate((content, t) => {
    const view = (content as Element & { cmTile?: { root?: { view?: CM } } }).cmTile!.root!.view!;
    const at = view.state.doc.toString().indexOf(t);
    if (at < 0) throw new Error(`${t} is not in the source`);
    view.focus();
    view.dispatch({ selection: { anchor: at + t.length } });
  }, text);

/**
 * The paragraph that has `words`, as drawn: its text, the least word spacing any of its lines is
 * drawn with over the width of a space of its face (0: a full space; -1: none), and how far its
 * lowest row of text reaches below its own box, in pixels (a box cuts off what is outside it).
 */
const paragraph = (page: Page, words: string) =>
  page.evaluate(
    ({ GALLEY, words }) => {
      const flat = (s: string) => s.replace(/[\u200b\u2060]/g, '').replace(/\s+/g, ' ');
      const el = [...document.querySelectorAll<HTMLElement>(`${GALLEY} > p`)].find((p) =>
        flat(p.textContent ?? '').includes(words),
      );
      if (!el) return null;
      const cs = getComputedStyle(el);
      const ctx = document.createElement('canvas').getContext('2d')!;
      ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const space = ctx.measureText(' ').width;
      const spacing = [...el.querySelectorAll<HTMLElement>('[data-line]')].map(
        (l) => parseFloat(getComputedStyle(l).wordSpacing) || 0,
      );
      const box = el.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(el);
      let lowest = box.top;
      for (const r of range.getClientRects())
        if (r.width > 1 && r.height > 1) lowest = Math.max(lowest, r.bottom);
      return {
        text: flat(el.textContent ?? ''),
        tightest: Math.min(0, ...spacing) / space,
        below: lowest - box.bottom,
      };
    },
    { GALLEY, words },
  );

/** The page has checked what it draws since it last changed, and found no line hidden. */
async function checked(page: Page, when: string) {
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
  // (A scroll is heard before the next frame is drawn: the page then says it has not looked.)
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(0)))),
  );
  await expect(page.locator(ROOT), `${when}: the page’s own check has run`).toHaveAttribute(
    'data-cover',
    '0',
  );
  await expect(page.locator(ROOT), `${when}: no line is named hidden`).not.toHaveAttribute(
    'data-hidden',
    /./,
  );
}

/** Nothing the reader sees is under anything else: what is drawn, read from the screen. */
async function clear(page: Page, when: string): Promise<Drawn[]> {
  const things = await drawn(page);
  expect(covered(things), `${when}: rows of text under a picture`).toEqual([]);
  expect(unseen(things), `${when}: drawn, and not seen`).toEqual([]);
  return things;
}

test('a co-author’s change re-lays the paragraph with its word spaces, and the table moves down', async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const paper = {
    name: 'clear-remote',
    files: [
      { path: 'main.tex', text: readFileSync(join(HERE, 'reviewer.tex')) },
      { path: 'refs.bib', text: readFileSync(join(HERE, 'reviewer.bib')) },
    ],
  };
  const { page: a, build } = await settledPaper(browser, paper, 'pages-clear-a');
  const b = await person(browser, 'pages-clear-b');
  await b.page.setViewportSize({ width: 1280, height: 900 });
  await inviteAndJoin(a, b.page, b.email, 'editor');
  await settledOn(a);
  await showSource(b.page);
  await expect(b.page.locator(SOURCE)).toContainText('reaches 0.87');

  const LAST = 'largest for lung tumours, where the AUROC rises from 0.74 to 0.85.';
  const WORDS = 'reports the area under the ROC curve on held-out patients.';
  const results = a.locator(`${GALLEY} > p`).filter({ hasText: 'reaches 0.87' });
  /** The Results paragraph and the table after it, in the window, as the reader sees them. */
  const check = async (when: string) => {
    await results.evaluate((p) => p.scrollIntoView({ block: 'center' }));
    await checked(a, when);
    const things = await clear(a, when);
    const now = (await paragraph(a, 'reaches 0.87'))!;
    // (Said, so that a run's log shows how this machine set the paragraph.)
    console.log(
      `pages-clear ${when}: ${JSON.stringify({
        tightest: +now.tightest.toFixed(3),
        below: +now.below.toFixed(1),
        rows: things
          .filter((t) => t.kind === 'row' && now.text.includes(t.text.trim()) && t.text.trim())
          .map((t) => `${t.top.toFixed(1)} ${t.seen ? 'seen' : 'NOT SEEN'}: ${t.text.trim()}`),
      })}`,
    );
    expect(now.text, `${when}: the paragraph’s words`).toContain(WORDS);
    expect(now.text).toContain(LAST);
    expect(
      now.tightest,
      `${when}: no line is drawn with less than half a word space`,
    ).toBeGreaterThan(-0.5);
    expect(now.below, `${when}: no row of the paragraph is below its box`).toBeLessThan(4);
    // Its rows read with their spaces, and its last is seen, above the table's picture.
    const rows = things.filter((t) => t.kind === 'row');
    const said = rows.map((t) => t.text.trim()).join(' ');
    for (const words of ['the area under the ROC curve', 'the AUROC rises from 0.74 to 0.85.'])
      expect(said, `${when}: the rows read with their spaces`).toContain(words);
    const line = rows.find((t) => t.text.includes('0.74'))!;
    expect(line, `${when}: the line with 0.74 is a row of the page`).toBeTruthy();
    expect(line.seen, `${when}: the line with 0.74 is seen`).toBe(true);
    const last = rows.find((t) => t.text.includes('0.85.'))!;
    expect(last.seen, `${when}: the paragraph’s last line is seen`).toBe(true);
    const table = things.find((t) => t.kind === 'picture' && t.env === 'table')!;
    expect(table.seen, `${when}: the table is seen`).toBe(true);
    expect(table.sheet).toBe(last.sheet);
    expect(table.top, `${when}: the table is below the paragraph’s last line`).toBeGreaterThan(
      last.bottom - 4,
    );
    return { last, table, rows: rows.filter((t) => t.sheet === last.sheet && t.top < table.top) };
  };
  const before = await check('before the change');

  // The co-author, in Source, types after "reaches 0.87", key by key.
  await caretAfter(b.page, 'reaches 0.87');
  await b.page.keyboard.type(' (n = 214)', { delay: 40 });
  await expect.poll(() => fileText(b.page)).toContain('reaches 0.87 (n = 214), which');

  // On the reviewer's page, before any build of the new text: the paragraph is laid again.
  await expect(a.locator(GALLEY)).toContainText('reaches 0.87 (n = 214), which');
  const after = await check('after the co-author’s change');
  // (The same number of rows above the table, or more: the table is where they end.)
  expect(after.rows.length).toBeGreaterThanOrEqual(before.rows.length);

  // And once the build of the change has landed and the page is settled on it.
  const next = await settledOn(a, build);
  expect(next.build).not.toBe(build);
  const built = await check('after the build of the change');
  await expect(a.locator(STATUS)).toHaveText(/^(Matches the PDF|Approximate: )/);
  const calm = await a.locator(STATUS).evaluate((e) => getComputedStyle(e).color);
  expect((await builds(a)).latest?.status).toBe('succeeded');

  // The page's own check, shown to work: the paragraph's box is held a row shorter than its
  // text by a style rule of the test's (what the layout did before; laying the block out
  // afresh does not help), so its last row is cut off. The page names that row on its root, for
  // tests, and not as a part of "Approximate"; once the box is the layout's again, it names it
  // no more. The status says what it said, and nobody is told to reload.
  // (A rule, not the element's own style: the editor puts back what is changed in its DOM.)
  await results.evaluate((p) => {
    const nth = [...p.parentElement!.children].indexOf(p) + 1;
    const short = parseFloat(p.style.height) - parseFloat(getComputedStyle(p).lineHeight);
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(
      `.pg-galley:not(.pg-probe) > :nth-child(${nth}) { height: ${short}px !important }`,
    );
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    (window as unknown as { __short: CSSStyleSheet }).__short = sheet;
  });
  await a.mouse.wheel(0, 1);
  await expect(a.locator(ROOT)).toHaveAttribute('data-cover', '1', { timeout: 30_000 });
  // (By its first five words, as the page prints them: the paragraph's last row on this build.)
  const words = built.last.text.trim().split(/\s+/);
  await expect(a.locator(ROOT)).toHaveAttribute(
    'data-hidden',
    `A line is hidden on page ${built.last.sheet}: “${words.slice(0, 5).join(' ')}${words.length > 5 ? '…' : ''}”.`,
  );
  await expect(a.locator(STATUS)).toHaveText(/^(Matches the PDF|Approximate: )/);
  await expect(a.locator(STATUS)).toHaveCSS('color', calm);
  await expect(a.locator(PAGES_BAR)).not.toContainText(/hidden|Reload/);
  await a.evaluate(() => {
    const { __short } = window as unknown as { __short: CSSStyleSheet };
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sh) => sh !== __short);
  });
  await a.mouse.wheel(0, -1);
  // Seen again: it is unsaid. (How many parts are approximate may differ now: the table was set
  // clear of the row while it ran into it, and stays so until the layout is next made.)
  await expect(a.locator(ROOT)).toHaveAttribute('data-cover', '0', { timeout: 30_000 });
  await expect(a.locator(STATUS)).toHaveText(/^(Matches the PDF|Approximate: )/);
  await expect(a.locator(STATUS)).toHaveCSS('color', calm);
});

test('after a failed build nothing overlaps, and everything is where it was', async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const paper = {
    name: 'clear-failed',
    files: [{ path: 'main.tex', text: readFileSync(join(HERE, 'uptake.tex')) }],
  };
  const { page, build } = await settledPaper(browser, paper, 'pages-clear-failed');
  const table = page.locator(`${GALLEY} > [data-crop="table"] canvas`).first();
  /** Page 2 in the window, with its table and figure: what is drawn there. */
  const look = async (when: string) => {
    await atRest(page);
    // Both pictures are drawn (a page opened again draws them once it has read the build).
    for (const env of ['table', 'figure'])
      await expect(
        page.locator(`${GALLEY} > [data-crop="${env}"] canvas.pg-hard-crop`).first(),
      ).toBeAttached({ timeout: 60_000 });
    await table.evaluate((c) => c.scrollIntoView({ block: 'start' }));
    await page.mouse.wheel(0, -120);
    await expect(table).toBeInViewport({ ratio: 1 });
    await checked(page, when);
    const things = await clear(page, when);
    expect(overlapping(things), `${when}: drawn over each other`).toEqual([]);
    for (const env of ['table', 'figure'])
      expect(
        things.find((t) => t.kind === 'picture' && t.env === env)?.seen,
        `${when}: the ${env} is seen`,
      ).toBe(true);
    return things;
  };
  const before = await look('on the good build');
  expect(before.filter((t) => t.kind === 'display')).toHaveLength(2);
  // The paper as the tester's: the table and the figure are at the head of page 2.
  expect(before.filter((t) => t.kind === 'picture' && t.sheet === 2).map((t) => t.env)).toEqual([
    'table',
    'figure',
  ]);

  // The row's end taken out of a cell of the table, in its LaTeX on the page: the next row runs
  // into it and the build fails. (What the PhD student's bare `82%` did, hiding the `\\`; the box
  // now writes a bare % left in it as `\%`, F29-PERCENT.)
  const press = async () => {
    const box = (await table.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  };
  await press();
  await expect(
    page.locator(`${GALLEY} > .ProseMirror-selectednode[data-crop="table"]`),
  ).toHaveCount(1);
  await page.keyboard.press('Enter');
  const field = page.getByRole('textbox', { name: /^LaTeX of / });
  await expect(field).toBeFocused();
  const src = await field.inputValue();
  expect(src).toContain('& 82 \\\\');
  await field.fill(src.replace('& 82 \\\\', '& 82'));
  await page.keyboard.press('Escape');
  await expect(field).toHaveCount(0);
  await expect.poll(() => fileText(page)).toContain('& 82\n');
  await expect
    .poll(
      async () => {
        const b = (await builds(page)).latest;
        return b && b.id !== build ? b.status : 'waiting';
      },
      { message: "the build without the row's end fails", timeout: 180_000, intervals: [500] },
    )
    .toBe('failed');

  /** The failed-build state: nothing overlaps, and everything is where the good build had it. */
  // The status names the build's first error, and where (G1-F31): without the row's end, the next
  // row's cells run on past the table's columns.
  const FAILED_HERE =
    'The last build failed: Extra alignment tab has been changed to \\cr (main.tex, line 39).';
  const failed = async (when: string) => {
    await expect(page.locator(STATUS)).toHaveText(FAILED_HERE, { timeout: 60_000 });
    const link = page.locator(`${GALLEY} > [data-crop="table"]`).getByText('This did not compile');
    await expect(link).toBeVisible({ timeout: 60_000 });
    const things = await look(when);
    await expect(page.locator(STATUS)).toHaveText(FAILED_HERE);
    // (By its first letters: a footnote's mark and a picture's name from the PDF come later.)
    const place = (t: Drawn) =>
      `${t.kind} p${t.sheet} ${t.env ?? t.text.replace(/[^\p{L} ]/gu, '').slice(0, 24)}`;
    expect(things.map(place), `${when}: what is drawn, in order`).toEqual(before.map(place));
    things.forEach((t, i) =>
      expect(
        Math.abs(t.top - before[i]!.top),
        `${when}: ${place(t)} is at ${t.top.toFixed(1)} pt, was at ${before[i]!.top.toFixed(1)} pt`,
      ).toBeLessThanOrEqual(1.5),
    );
    // The link under the old picture is the reader's to click: nothing is over it.
    expect(
      await link.evaluate((e) => {
        const r = e.getBoundingClientRect();
        return e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      }),
      `${when}: “This did not compile” is on top where it is drawn`,
    ).toBe(true);
    // And a press on the table's picture selects the table.
    await page.locator(GALLEY).getByText('In short, distance matters most.').click();
    await expect(page.locator(`${GALLEY} > .ProseMirror-selectednode`)).toHaveCount(0);
    await press();
    await expect(
      page.locator(`${GALLEY} > .ProseMirror-selectednode[data-crop="table"]`),
      `${when}: a press on the table selects the table`,
    ).toHaveCount(1);
  };
  await failed('after the failed build');
  await page.reload();
  await expect(page.locator(GALLEY)).toContainText('In short, distance matters most.', {
    timeout: 60_000,
  });
  await failed('after the failed build, the page opened again');
});

// ---- INV-1: a float the build set at the top of a page, above text written before it.

const INV = join(import.meta.dirname, 'fixtures', 'invariants');
const TOP = readFileSync(join(INV, 'main.tex'), 'utf8');
const TITLE = `\\title{Distance and the second dose}
\\author{A. Field \\and B. Ward}
\\date{}

\\begin{document}

\\maketitle

\\begin{abstract}
We asked the parents at every clinic of one district why a child did or did not come back for
the second dose. Distance to the clinic explains most of the difference in uptake, and outreach
days in the villages close most of the gap.
\\end{abstract}
`;
const FLOATED = [
  {
    name: 'top',
    what: 'above “1 Introduction” on page 1, and a [t] figure at the top of page 2',
    text: TOP,
    // What each page of the PDF starts with: the table's caption, and the figure's.
    tops: [/^Table 1/, /^Figure 1/],
    table: 1,
  },
  {
    name: 'titled',
    what: 'kept off the title’s page: at the top of page 2, the figure under it',
    text: TOP.replace('\\begin{document}\n', TITLE),
    tops: [/^Distance and the second dose/, /^Table 1/],
    table: 2,
  },
];
const HEADINGS = ['Introduction', 'Method', 'Results'];

/** Where the PDF of a build prints each word of `words` that is a line item of its own: its page and baseline, in points. */
async function pdfBaselines(page: Page, build: string, words: string[]) {
  const project = /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;
  const pdf = await page.request.get(`/projects/${project}/builds/${build}/pdf`);
  expect(pdf.status()).toBe(200);
  const out = new Map<string, { page: number; y: number }>();
  (await pdfText(new Uint8Array(await pdf.body()))).forEach((p, i) => {
    for (const item of p.items) {
      const word = words.find((w) => item.str.trim() === w);
      if (word && !out.has(word))
        out.set(word, { page: i + 1, y: p.view[3]! - item.transform[5]! });
    }
  });
  return out;
}

/**
 * Every part of every sheet brought into the window in turn: nothing there is under a picture,
 * everything is seen, and the page's own check agrees. Returns what is drawn (all of it).
 */
async function everySheetClear(page: Page, when: string): Promise<Drawn[]> {
  const sheets = page.locator(`${VIEW} .pg-sheet`);
  let things: Drawn[] = [];
  for (let i = 0; i < (await sheets.count()); i++)
    for (const block of ['start', 'end'] as const) {
      await sheets.nth(i).evaluate((s, block) => s.scrollIntoView({ block }), block);
      await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
      await page.evaluate(
        () =>
          new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(0)))),
      );
      const at = `${when}, page ${i + 1} (its ${block})`;
      things = await clear(page, at);
      await checked(page, at);
    }
  return things;
}

for (const paper of FLOATED)
  test(`a [t] table the PDF floats to the top of a page covers nothing (${paper.name}: ${paper.what})`, async ({
    browser,
  }) => {
    test.setTimeout(900_000);
    const files = [
      { path: 'main.tex', text: paper.text },
      { path: 'refs.bib', text: readFileSync(join(INV, 'refs.bib')) },
    ];
    const first = await settledPaper(
      browser,
      { name: `clear-${paper.name}`, files },
      `pages-clear-${paper.name}`,
    );
    const { page } = first;

    /** The settled page against its build: nothing covered, and floats and headings as the PDF has them. */
    const asThePdf = async (built: Built, when: string) => {
      await atRest(page);
      // The paper is the one meant: what each page of the PDF starts with.
      paper.tops.forEach((top, i) =>
        expect(built.tops[i], `page ${i + 1} of the PDF`).toMatch(top),
      );
      const rects = [...new Map(built.map.rects.map((r) => [r.n, r])).values()];
      const table = rects.find((r) => r.env === 'table')!;
      const figure = rects.find((r) => r.env === 'figure')!;
      expect(table.page, 'the page the PDF has the table on').toBe(paper.table);
      expect(figure.page, 'the page the PDF has the figure on').toBe(2);
      const pdf = await pdfBaselines(page, built.build, HEADINGS);

      const things = await everySheetClear(page, when);
      const said: string[] = [];
      for (const r of [table, figure]) {
        const shown = things.filter((t) => t.kind === 'picture' && t.env === r.env);
        expect(shown, `${when}: the ${r.env} is drawn once`).toHaveLength(1);
        said.push(
          `${r.env} p${shown[0]!.sheet} ${shown[0]!.top.toFixed(1)} (PDF p${r.page} ${r.y})`,
        );
        expect(shown[0]!.sheet, `${when}: the ${r.env} is on the PDF’s page`).toBe(r.page);
        expect(
          Math.abs(shown[0]!.top - r.y),
          `${when}: the ${r.env} is at ${shown[0]!.top.toFixed(1)} pt, the PDF’s at ${r.y} pt`,
        ).toBeLessThanOrEqual(1.5);
      }
      for (const name of HEADINGS) {
        const there = pdf.get(name)!;
        expect(there, `the PDF prints “${name}”`).toBeTruthy();
        const rows = things.filter(
          (t) => t.kind === 'row' && new RegExp(`^\\d${name.toLowerCase()}$`).test(norm(t.text)),
        );
        expect(rows, `${when}: the heading “${name}” is one row`).toHaveLength(1);
        const row = rows[0]!;
        said.push(
          `“${name}” p${row.sheet} ${row.top.toFixed(1)}–${row.bottom.toFixed(1)} (PDF p${there.page} baseline ${there.y.toFixed(1)})`,
        );
        expect(row.sheet, `${when}: “${name}” is on the PDF’s page`).toBe(there.page);
        expect(
          there.y > row.top - 1 && there.y < row.bottom + 1,
          `${when}: the PDF’s baseline of “${name}” at ${there.y.toFixed(1)} pt is in its row at ${row.top.toFixed(1)}–${row.bottom.toFixed(1)} pt`,
        ).toBe(true);
        // And below every picture the PDF has above it on that page (by more than its ink).
        for (const r of [table, figure])
          if (r.page === there.page && r.y < there.y)
            expect(
              row.top,
              `${when}: “${name}” is below the ${r.env} (the PDF’s ends at ${(r.y + r.h).toFixed(1)} pt)`,
            ).toBeGreaterThan(r.y + r.h - 4);
      }
      // (Said, so that a run's log shows the numbers.)
      console.log(`pages-clear ${paper.name}, ${when}: ${said.join('; ')}`);
    };
    await asThePdf(first, 'on a clean load');

    // While typing, before any build of the new text: after the table in the file (the blocks
    // before it stay where the build set them), then before it (they are laid out afresh).
    for (const word of ['Wren', 'Kestrel']) {
      await page
        .locator(`${GALLEY} > p`)
        .filter({ hasText: word })
        .evaluate((p) => p.scrollIntoView({ block: 'center' }));
      await clickAfter(page, GALLEY, word);
      await page.keyboard.type(' again', { delay: 40 });
      await expect(page.locator(GALLEY)).toContainText(`${word} again`);
      await everySheetClear(page, `typed after “${word}”`);
    }

    // And settled on the build of what was typed.
    const next = await settledOn(page, first.build);
    expect(next.build).not.toBe(first.build);
    await asThePdf(next, 'on the build of what was typed');
  });

test('the page’s own check reads the screen once the pages out of sight are laid out, not after each step', async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const { page, email } = await person(browser, 'pages-clear-behind');
  // The build's line map is held until the key that adds a line: the page has heard of the build
  // (as it does while the first build runs), and settles on it in the pause after the keys.
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route('**/projects/*/builds/*/lines', async (route) => {
    await held;
    await route.fallback();
  });
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, await fixtureZip());
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  // IEEEtran, in two columns, opens in Source (lib/pages/opens.ts).
  await choosePages(page);
  await page.locator(`${VIEW} [data-line]`).first().waitFor();
  await expect(page.locator('.build').getByRole('status', { includeHidden: true })).toHaveText(
    'The PDF is up to date.',
    { timeout: 200_000 },
  );
  await expect(page.locator(ROOT)).toHaveAttribute('data-newest', /./, { timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready.then(() => null));
  // The paper's look, and every page laid out (the pages out of sight are broken between frames).
  await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 30_000 });
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false', { timeout: 30_000 });
  await checked(page, 'laid out, before the build');
  await expect(page.locator(ROOT)).not.toHaveAttribute('data-settled', /./);

  // From here on: each time the page says what it found, whether a page was behind then. (In the
  // task that says it: an observer's records are taken before anything else can run. Heard on the
  // view, which stays: its root is made again when the view is drawn again, in the build's look.)
  await page.evaluate((VIEW) => {
    const w = window as unknown as {
      said: { all: number; behind: number };
      sayer: MutationObserver;
    };
    const view = document.querySelector(VIEW)!;
    w.said = { all: 0, behind: 0 };
    // (Kept: an observer no one holds may be collected, and then hears nothing.)
    w.sayer = new MutationObserver((records) => {
      for (const r of records) {
        if (!(r.target as Element).hasAttribute('data-cover')) continue;
        w.said.all++;
        if (view.getAttribute('data-pending') === 'true') w.said.behind++;
      }
    });
    w.sayer.observe(view, { attributes: true, attributeFilter: ['data-cover'], subtree: true });
  }, VIEW);

  // Typed into on page 3 until a key adds a line to the paragraph. (Its last line's text is
  // clicked: before a build the paragraph is split over two slices, and the middle of its box is
  // blank paper.)
  const para = page.locator(`${VIEW} p`).nth(20);
  await para.locator('[data-line]').last().click();
  await page.keyboard.press('End');
  const lines = () => para.locator('[data-line]').count();
  const n = await lines();
  let added = false;
  for (let i = 0; i < 400 && !added; i++) {
    await page.keyboard.press(i % 6 === 5 ? 'Space' : 'x');
    added = (await lines()) > n;
  }
  expect(added, 'a key added a line').toBe(true);
  await expect(page.locator(ROOT), 'typed before the build came').not.toHaveAttribute(
    'data-settled',
    /./,
  );
  release();

  // Settled on the build (and on the build of what was typed), every page laid out.
  await atRest(page);
  await checked(page, 'settled on the build');
  const said = await page.evaluate(
    () => (window as unknown as { said: { all: number; behind: number } }).said,
  );
  expect(said.all, 'the page’s own check has said what it found').toBeGreaterThan(0);
  expect(said.behind, 'read while a page was behind (far.ts `data-pending`)').toBe(0);
});
