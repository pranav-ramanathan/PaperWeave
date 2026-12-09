// Pages, the reference list as printed (P52; DESIGN 3.2, "Bibliography"). Runs only where the web
// server was started with PAGES=1 (README.md, "Test slots").
//
// The list was one picture cut from the PDF: nothing in it could be read, found or followed. Now it
// is the PDF's own text, where the PDF has it:
//
// - its entries in the printed order (`plain` sorts them by author: not the order of the .bib, nor
//   of the citations), each with its label and its words as printed, every run of text at the
//   PDF's place on the sheet; no picture;
// - each entry a link to its record: on the list selected, Tab goes to its first entry, Down to
//   the next, and Enter opens that entry's record (its .bib file, at its line); a click on an entry
//   of the selected list opens that one's.
//
// Waits are on what the page says it is doing (`data-settled`, `data-look`, `atRest`) and on the
// list being drawn, never on a clock.
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route, test } from '@playwright/test';
import { pdfText } from '../../apps/workers/src/linemap';
import { atRest, person, run } from './helpers';
import { builds, GALLEY, mapBuilds, PX, ROOT, STATUS, VIEW } from './pages-drawn';
import { signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const REFS = `${GALLEY} .pg-hard-wrap[data-crop="bibliography"]`;

const MAIN = [
  '\\documentclass[11pt]{article}',
  '\\begin{document}',
  '\\section{Introduction}',
  'Collaborative editors must merge concurrent changes without losing work~\\cite{shapiro2011}. Later ones use replicated data types~\\cite{nicolaescu2016,knuth1984}, and a long manual is still the reference~\\cite{lamport1994}.',
  '',
  '\\bibliographystyle{plain}',
  '\\bibliography{refs}',
  '\\end{document}',
  '',
].join('\n');
const BIB = [
  '@inproceedings{shapiro2011,',
  '  author    = {Marc Shapiro and Nuno Preguica and Carlos Baquero and Marek Zawirski},',
  '  title     = {Conflict-Free Replicated Data Types},',
  '  booktitle = {Stabilization, Safety, and Security of Distributed Systems},',
  '  year      = {2011},',
  '  pages     = {386--400}',
  '}',
  '',
  '@book{lamport1994,',
  '  author    = {Leslie Lamport},',
  '  title     = {{\\LaTeX}: A Document Preparation System},',
  '  publisher = {Addison-Wesley},',
  '  edition   = {2nd},',
  '  year      = {1994}',
  '}',
  '',
  '@inproceedings{nicolaescu2016,',
  '  author    = {Petru Nicolaescu and Kevin Jahns and Michael Derntl and Ralf Klamma},',
  '  title     = {Near Real-Time Peer-to-Peer Shared Editing on Extensible Data Types},',
  '  booktitle = {Proceedings of GROUP},',
  '  year      = {2016},',
  '  pages     = {39--49}',
  '}',
  '',
  '@book{knuth1984,',
  '  author    = {Donald E. Knuth},',
  '  title     = {The {\\TeX}book},',
  '  publisher = {Addison-Wesley},',
  '  year      = {1984}',
  '}',
  '',
].join('\n');

/** The printed order (`plain`: by author) and the line of each record in refs.bib. */
const PRINTED = ['knuth1984', 'lamport1994', 'nicolaescu2016', 'shapiro2011'];
const lineOf = (key: string) => BIB.split('\n').findIndex((l) => l.includes(`{${key},`)) + 1;

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;

/**
 * The paper, built, mapped and settled on its build in Pages. `before` is done to the page before
 * the paper is opened.
 */
async function opened(
  browser: Parameters<typeof person>[0],
  who: string,
  paper: { main?: string; name?: string; before?: (page: Page) => Promise<void> } = {},
) {
  const { page, email } = await person(browser, who);
  await page.setViewportSize({ width: 1280, height: 900 });
  await paper.before?.(page);
  await signInWithPaper(page, email, paper.name ?? `References ${run}`, [
    { path: 'main.tex', text: paper.main ?? MAIN },
    { path: 'refs.bib', text: BIB },
  ]);
  await expect(page.locator(GALLEY)).toBeVisible({ timeout: 30_000 });
  let build = '';
  await expect
    .poll(
      async () => {
        const b = (await builds(page)).latest;
        if (b?.status === 'succeeded') build = b.id;
        return b?.status ?? 'waiting';
      },
      { message: 'the paper has built', timeout: 180_000, intervals: [500] },
    )
    .toBe('succeeded');
  await expect
    .poll(
      async () => {
        await mapBuilds();
        return (
          await page.request.get(`/projects/${projectOf(page)}/builds/${build}/lines`)
        ).status();
      },
      { message: 'the build has a line map', timeout: 60_000, intervals: [500] },
    )
    .toBe(200);
  await expect(page.locator(ROOT)).toHaveAttribute('data-settled', build, { timeout: 90_000 });
  await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 90_000 });
  await atRest(page);
  await expect(page.locator(STATUS)).not.toHaveText(/^$|Building…|Not built yet/, {
    timeout: 90_000,
  });
  await expect(page.locator(REFS)).toHaveAttribute('data-state', 'fresh', { timeout: 60_000 });
  return { page, build };
}

/** The PDF's lines of the reference list: from the line of "[1]" on, each with its runs. */
async function printedLines(page: Page, build: string) {
  const pdf = await page.request.get(`/projects/${projectOf(page)}/builds/${build}/pdf`);
  expect(pdf.status()).toBe(200);
  const [first] = await pdfText(new Uint8Array(await pdf.body()));
  const top = first!.view[3]!;
  const runs = first!.items
    .filter((it) => it.str.trim())
    .map((it) => ({ s: it.str, x: it.transform[4]!, y: top - it.transform[5]! }));
  const start = runs.find((r) => r.s.startsWith('[1]'))!;
  expect(start, 'the PDF prints the list').toBeTruthy();
  const lines: { y: number; runs: typeof runs }[] = [];
  for (const r of runs.filter((r) => r.y >= start.y - 1))
    (
      lines.find((l) => Math.abs(l.y - r.y) < 4) ??
      (lines.push({ y: r.y, runs: [] }), lines[lines.length - 1]!)
    ).runs.push(r);
  lines.sort((a, b) => a.y - b.y);
  // The list ends where the lines stop following each other: the page number is far below.
  const end = lines.findIndex((l, i) => i > 0 && l.y - lines[i - 1]!.y > 40);
  return end < 0 ? lines : lines.slice(0, end);
}

/** What has the keyboard: the text of the entry focused, or what else it is. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const a = document.activeElement;
    return a?.matches('a.pg-bib-entry')
      ? (a.textContent ?? '').replace(/\s+/g, ' ').trim()
      : `${a?.tagName}`;
  });

/** The source editor's file and the line its caret is on. */
const caretLine = (page: Page) =>
  page.locator('.editor .source .cm-content').evaluate((content) => {
    type View = {
      state: {
        doc: { lineAt(n: number): { number: number; text: string } };
        selection: { main: { head: number } };
      };
    };
    const view = (content as Element & { cmTile?: { root?: { view?: View } } }).cmTile?.root?.view;
    return view ? view.state.doc.lineAt(view.state.selection.main.head) : null;
  });

test('the reference list is the PDF’s text in the printed order, and each entry opens its .bib record', async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const { page, build } = await opened(browser, 'pages-bib');
  const refs = page.locator(REFS);

  // ---- As printed: a list of the entries, in the PDF's order, with their labels; no picture.
  const items = refs.getByRole('listitem');
  await expect(items).toHaveCount(4, { timeout: 60_000 });
  await expect(refs.locator('canvas')).toHaveCount(0);
  const links = refs.getByRole('link');
  await expect(links).toHaveCount(4);
  const said = (await links.allTextContents()).map((t) => t.replace(/\s+/g, ' ').trim());
  expect(said.map((t) => t.slice(0, 3))).toEqual(['[1]', '[2]', '[3]', '[4]']);
  for (const [i, who] of ['Knuth', 'Lamport', 'Nicolaescu', 'Shapiro'].entries())
    expect(said[i], `entry ${i + 1} is ${who}'s`).toContain(who);
  await expect(refs).toContainText('References');

  // Each entry says what the PDF prints for it, character for character (spaces aside), and each
  // run of its text is drawn where the PDF has it on the sheet: its left edge at the run's, and
  // its baseline within a point of the PDF's.
  const lines = await printedLines(page, build);
  const flat = (s: string) => s.replace(/\s+/g, '');
  const starts = lines.flatMap((l, i) => (/^\[\d\]/.test(l.runs[0]!.s) ? [i] : []));
  expect(starts).toHaveLength(4);
  starts.forEach((from, n) => {
    const to = starts[n + 1] ?? lines.length;
    const printed = lines
      .slice(from, to)
      .flatMap((l) => l.runs.sort((a, b) => a.x - b.x).map((r) => r.s))
      .join('');
    expect(flat(said[n]!), `entry ${n + 1} as printed`).toBe(flat(printed));
  });
  const placed = await refs.evaluate((el) => {
    const sheet = [...document.querySelectorAll<HTMLElement>('.pg-sheet')].find(
      (s) => s.dataset.page === '1',
    )!;
    const origin = sheet.getBoundingClientRect();
    return [...el.querySelectorAll<HTMLElement>('.pg-bib-item .pg-bib-run')].map((run) => {
      // A mark of no size on the run's baseline.
      const mark = document.createElement('span');
      mark.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
      run.prepend(mark);
      const at = mark.getBoundingClientRect();
      mark.remove();
      const box = run.getBoundingClientRect();
      return {
        s: run.textContent ?? '',
        left: box.left - origin.left,
        baseline: at.bottom - origin.top,
      };
    });
  });
  expect(placed.length).toBeGreaterThan(8);
  for (const p of placed) {
    const line = lines.find((l) => l.runs.some((r) => r.s === p.s))!;
    expect(line, `"${p.s}" is printed`).toBeTruthy();
    const r = line.runs.find((r) => r.s === p.s)!;
    expect(Math.abs(p.left / PX - r.x), `"${p.s}" starts where the PDF has it`).toBeLessThan(1);
    expect(Math.abs(p.baseline / PX - r.y), `"${p.s}" sits on the PDF's baseline`).toBeLessThan(1);
  }
  const { violations } = await new AxeBuilder({ page })
    .include(VIEW)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join('; ')}`)).toEqual([]);

  // ---- From the keyboard: the list selected whole, Tab to its first entry, Down to the second,
  // Enter: refs.bib opens at Lamport's record.
  await page.locator(GALLEY).focus();
  await page.keyboard.press('ControlOrMeta+End');
  for (
    let presses = 0;
    !(await refs.evaluate((e) => e.matches('.ProseMirror-selectednode')));
    presses++
  ) {
    expect(presses, 'Down reaches the references').toBeLessThan(6);
    await page.keyboard.press('ArrowDown');
  }
  await page.keyboard.press('Tab');
  await expect.poll(() => focused(page)).toMatch(/^\[1\] Donald E\. Knuth/);
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => focused(page)).toMatch(/^\[2\] Leslie Lamport/);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: 'Editor for refs.bib' })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page).toHaveURL(new RegExp(`/files/[^/?]+\\?line=${lineOf(PRINTED[1]!)}$`));
  await expect.poll(async () => (await caretLine(page))?.text).toBe('@book{lamport1994,');

  // ---- With the pointer: back in Pages, a click selects the list, and a click on an entry of
  // the selected list opens that entry's record.
  await page.goBack();
  await expect(page.locator(REFS)).toHaveAttribute('data-state', 'fresh', { timeout: 60_000 });
  await expect(items).toHaveCount(4, { timeout: 60_000 });
  await atRest(page);
  const shapiro = links.nth(3);
  await shapiro.scrollIntoViewIfNeeded();
  await atRest(page);
  const box = (await shapiro.boundingBox())!;
  await page.mouse.click(box.x + 20, box.y + box.height / 2);
  await expect(refs).toHaveClass(/ProseMirror-selectednode/);
  expect(page.url()).toMatch(/\/files\/[^/?]+$/);
  await page.mouse.click(box.x + 20, box.y + box.height / 2);
  await expect(page.getByRole('region', { name: 'Editor for refs.bib' })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page).toHaveURL(new RegExp(`/files/[^/?]+\\?line=${lineOf(PRINTED[3]!)}$`));
  await expect.poll(async () => (await caretLine(page))?.text).toBe('@inproceedings{shapiro2011,');
});

// ---- A list far down the paper (ICML-REFS). The owner's ICML 2027 paper has its references
// whole on page 6, so they are drawn as text. The page opened at the top, and every run of the
// list was drawn some 5800 px below its place, cut off by the list's box: the References section
// was blank, and nothing said so.
//
// Each run is set on its baseline by measuring it on the screen (hard.ts `fitRuns`): a frame
// after the list is drawn, and again once the faces the page is loading are in (pdf.js's, for the
// pictures of the paper's other blocks, were still coming). Out of sight, a block's layout is
// skipped (`content-visibility: auto`). The first measuring lays it out all the same; the second,
// frames later, read the runs where they were before the first moved them, and the mark put on
// each baseline as nowhere (0): each run was moved down by its whole distance from the window's
// top.
//
// Here a face is held on its way from before the PDF is read until the list has been drawn and a
// frame has gone by, so the faces' measuring comes frames after the first, as it did there.

/** Some paragraphs of text: enough that the list starts on the third page, whole on one page. */
const FILLER = Array.from({ length: 12 }, (_, i) =>
  [
    `Paragraph ${i + 1} of the survey.`,
    'Editors that let several people change one document at once have to agree, in the end, on what the document says, whatever order the changes arrive in.',
    'Operational transformation rewrites each change against the ones it crossed on its way, and replicated data types give every character a place that does not move.',
    'Both have been used in practice for many years, in text editors and in drawing tools, and both keep the work of everyone who took part.',
    'What is still hard is the paper itself: its source is text, but what its authors read is the page that the compiler prints from it, with its own breaks.',
    `So the editor shows the printed page, and the change is made in the source~\\citep{${PRINTED[i % 4]}}.`,
  ].join(' '),
);
const FAR = [
  '\\documentclass[11pt]{article}',
  '\\usepackage{natbib}',
  '\\begin{document}',
  '\\section{Introduction}',
  FILLER.join('\n\n'),
  '',
  '\\bibliographystyle{plainnat}',
  '\\bibliography{refs}',
  '\\end{document}',
  '',
].join('\n');

/** Where the face that is held is asked for. */
const HELD = '/pages-bib-held-face.woff2';

test('a reference list far down the paper sits on the PDF’s baselines once it is scrolled to', async ({
  browser,
}) => {
  test.setTimeout(420_000);
  // The face, held: asked for before the first answer with the build's PDF goes to the page.
  let face = null as Route | null;
  let loading = null as Promise<string> | null;
  const hold = async (page: Page) => {
    await page.route(
      (url) => url.pathname === HELD,
      (route) => void (face = route),
    );
    await page.route(
      (url) => /\/builds\/[^/]+\/pdf$/.test(url.pathname),
      async (route) => {
        loading ??= page.evaluate((src) => {
          const held = new FontFace('Held face', `url(${src})`);
          document.fonts.add(held);
          held.load().catch(() => {});
          return document.fonts.status;
        }, HELD);
        await loading;
        await route.continue();
      },
    );
  };
  const { page, build } = await opened(browser, 'pages-bib-far', {
    main: FAR,
    name: `Far references ${run}`,
    before: hold,
  });
  const refs = page.locator(REFS);
  // Drawn as text (author–year: no labels), whole on one page.
  await expect(refs.getByRole('listitem')).toHaveCount(4, { timeout: 60_000 });
  await expect(refs.locator('canvas')).toHaveCount(0);
  await expect(refs.locator('.pg-bib-piece')).toHaveCount(1);

  // The list's first measuring is past (its frame was asked for as it was drawn, before these),
  // and the face was on its way all the while.
  expect(await loading, 'the face was on its way before the PDF was read').toBe('loading');
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  expect(face, 'the face is held').not.toBeNull();
  expect(await page.evaluate(() => document.fonts.status)).toBe('loading');
  // The face comes (as nothing: it is not there), and the faces' measuring is past too. The list
  // was out of sight for both, its layout skipped: the page has not been scrolled.
  await face!.fulfill({ status: 404 });
  const skipped = await refs.evaluate(async (wrap) => {
    await document.fonts.ready;
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    return !wrap.querySelector('.pg-bib')!.checkVisibility({ contentVisibilityAuto: true });
  });
  expect(skipped, 'the list was out of sight when its runs were measured').toBe(true);

  // Scrolled to, every run of the list (its heading and its entries) sits on its baseline in the
  // PDF, within a point, and inside the list's box, which cuts off what is outside it.
  const pdf = await page.request.get(`/projects/${projectOf(page)}/builds/${build}/pdf`);
  expect(pdf.status()).toBe(200);
  const pages = await pdfText(new Uint8Array(await pdf.body()));
  await refs.scrollIntoViewIfNeeded();
  let listPage = 0;
  const misplaced = async () => {
    const seen = await refs.evaluate((wrap) => {
      const piece = wrap.querySelector('.pg-bib-piece')!.getBoundingClientRect();
      const sheet = [...document.querySelectorAll<HTMLElement>('.pg-sheet')].find((s) => {
        const r = s.getBoundingClientRect();
        return r.top <= piece.top && piece.top < r.bottom;
      })!;
      const origin = sheet.getBoundingClientRect();
      const box = wrap.getBoundingClientRect();
      return {
        page: Number(sheet.dataset.page),
        runs: [...wrap.querySelectorAll<HTMLElement>('.pg-bib-run')].map((run) => {
          // A mark of no size on the run's baseline.
          const mark = document.createElement('span');
          mark.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
          run.prepend(mark);
          const at = mark.getBoundingClientRect().bottom;
          mark.remove();
          return {
            s: run.textContent ?? '',
            left: run.getBoundingClientRect().left - origin.left,
            baseline: at - origin.top,
            inside: at > box.top && at < box.bottom,
          };
        }),
      };
    });
    expect(seen.page, 'the list is on the third page or after').toBeGreaterThanOrEqual(3);
    listPage = seen.page;
    expect(seen.runs.length).toBeGreaterThan(8);
    const printed = pages[seen.page - 1]!;
    const top = printed.view[3]!;
    const wrong: string[] = [];
    for (const r of seen.runs) {
      const at = r.baseline / PX;
      const near = printed.items
        .filter((it) => it.str === r.s)
        .map((it) => ({ x: it.transform[4]!, y: top - it.transform[5]! }))
        .sort((a, b) => Math.abs(a.y - at) - Math.abs(b.y - at))[0];
      if (!near) wrong.push(`"${r.s}" is not printed on page ${seen.page}`);
      else if (!r.inside || Math.abs(at - near.y) >= 1 || Math.abs(r.left / PX - near.x) >= 1)
        wrong.push(
          `"${r.s}": baseline ${at.toFixed(1)} pt from the sheet's top, ${r.inside ? 'inside' : 'outside'} the list's box; the PDF's ${near.y.toFixed(1)} pt`,
        );
    }
    return wrong;
  };
  await expect
    .poll(misplaced, { message: 'every run of the list on its baseline', timeout: 10_000 })
    .toEqual([]);
  // And the page says no line is hidden.
  await atRest(page);
  await expect(page.locator(STATUS)).not.toHaveText(/hidden/);

  // ---- What would have said so (covered.ts): a run of the list drawn far below the list's box,
  // as these were, is a line hidden, and the page says so (in red) once it has looked again.
  const moved = await refs.evaluate((wrap) => {
    const run = wrap.querySelector<HTMLElement>('.pg-bib-item .pg-bib-run')!;
    run.style.top = `${wrap.getBoundingClientRect().height + 5000}px`;
    return run.textContent ?? '';
  });
  const at = (await refs.boundingBox())!;
  await page.mouse.move(at.x + 20, at.y + 20);
  await page.mouse.wheel(0, 40);
  await expect(page.locator(ROOT)).toHaveAttribute('data-cover', '1', { timeout: 30_000 });
  await expect(page.locator(STATUS)).toContainText(
    `A line is hidden on page ${listPage}: “${moved.trim().split(/\s+/)[0]}`,
  );
});
