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
import { expect, type Page, test } from '@playwright/test';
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

/** The paper, built, mapped and settled on its build in Pages. */
async function opened(browser: Parameters<typeof person>[0], who: string) {
  const { page, email } = await person(browser, who);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInWithPaper(page, email, `References ${run}`, [
    { path: 'main.tex', text: MAIN },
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
  await expect(page.locator(STATUS)).not.toHaveText(/^$|Building…|Built\. Matching|Not built yet/, {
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
