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
// - the page's own check has run each time (`data-cover`: how many lines it found hidden, 0),
//   and the status is not in the state that names a hidden line (`data-state="covered"`, red).
//   That state is shown too: with the paragraph's box made a row too short from outside, the
//   status names the row cut off, in red, until the box is the layout's again (the words and
//   the cases are unit-tested: apps/web/lib/pages/covered.test.ts).
//
// Waits are on what the page says it is doing (`data-settled`, `data-pending`, `data-cover`,
// `atRest`), never on a clock. Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import { expect, type Page, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { atRest, person, showSource } from './helpers';
import {
  builds,
  covered,
  drawn,
  type Drawn,
  GALLEY,
  overlapping,
  ROOT,
  settledOn,
  settledPaper,
  STATUS,
  unseen,
  VIEW,
} from './pages-drawn';
import { inviteAndJoin } from './review-kit';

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
  await expect(page.locator(STATUS), `${when}: no line is said to be hidden`).not.toHaveAttribute(
    'data-state',
    'covered',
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
  // afresh does not help), so its last row is cut off. The status names that row, in red, and
  // not as a part of "Approximate"; once the box is the layout's again, it says so no more.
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
  await expect(a.locator(STATUS)).toHaveAttribute('data-state', 'covered', { timeout: 30_000 });
  // (By its first five words, as the page prints them: the paragraph's last row on this build.)
  const words = built.last.text.trim().split(/\s+/);
  await expect(a.locator(STATUS)).toHaveText(
    `A line is hidden on page ${built.last.sheet}: “${words.slice(0, 5).join(' ')}${words.length > 5 ? '…' : ''}”. Reload the page to see it.`,
  );
  await expect(a.locator(ROOT)).toHaveAttribute('data-cover', '1');
  await expect(a.locator(STATUS)).toHaveCSS('color', 'rgb(138, 28, 28)');
  await expect(a.locator(`${VIEW} .pg-which`)).toBeHidden();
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

  // A bare % in a cell of the table, typed in its LaTeX on the page: the build fails.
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
  await field.fill(src.replace('& 82 \\\\', '& 82% \\\\'));
  await page.keyboard.press('Escape');
  await expect(field).toHaveCount(0);
  await expect.poll(() => fileText(page)).toContain('& 82% ');
  await expect
    .poll(
      async () => {
        const b = (await builds(page)).latest;
        return b && b.id !== build ? b.status : 'waiting';
      },
      { message: 'the build of the bare % fails', timeout: 180_000, intervals: [500] },
    )
    .toBe('failed');

  /** The failed-build state: nothing overlaps, and everything is where the good build had it. */
  // The status names the build's first error, and where (G1-F31): the bare % comments out the
  // row's end, and the next row's cells run on past the table's columns.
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
