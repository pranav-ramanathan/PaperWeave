// Pages, figures (P29; DESIGN 3.2, "Figures and captions"). A figure is drawn as its picture from
// the build, at the size TeX gave it, and its caption as prose over the caption the PDF printed,
// in the caption's type: a click in it puts the caret there, and each key is saved as only the
// caption's bytes, inside its braces (the bridge's `floatPart`). Selected, the figure shows its
// bar (Tab from the figure goes into it): its LaTeX, the caption, where it is placed (`[t]`,
// `[h]`, `[b]`, `[p]`), the description of its picture for people who cannot see it (`alt=`),
// and Remove, which takes the whole environment out as one undo step.
//
// The bytes checked are the paper's own, as its export gives them once the editor says they are
// saved. Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { pdfText } from '../../apps/workers/src/linemap';
import { readZip } from '../../packages/server/src/archive';
import { atRest, PAGES_SAID } from './helpers';
import { GALLEY, lookHeldPaper, norm, PX, settledPaper, VIEW } from './pages-drawn';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const SAID = PAGES_SAID;

// A small valid PNG: a black square on white.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAAAAADhZOFXAAAAFklEQVR4nGP4DwUMSAwGBgYGQgw0XQC54i/RD0GiIwAAAABJRU5ErkJggg==',
  'base64',
);

const FIGURE = [
  '\\begin{figure}[t]',
  '  \\centering',
  '  \\includegraphics[width=0.3\\linewidth]{dot.png}',
  '  \\caption{Counts at the site by morning.}',
  '  \\label{fig:counts}',
  '\\end{figure}',
].join('\n');
const MAIN = [
  '\\documentclass{article}',
  '\\usepackage{graphicx}',
  '\\begin{document}',
  '\\section{Counts}',
  'Birds were counted at the site every morning, as Figure~\\ref{fig:counts} shows.',
  '',
  FIGURE,
  '',
  'Later visits are in the second book.',
  '\\end{document}',
  '',
].join('\n');

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;

/** The saved text of main.tex, as the paper's export gives it. */
async function exported(page: Page): Promise<string> {
  const res = await page.request.get(`/projects/${projectOf(page)}/export`);
  expect(res.status()).toBe(200);
  const { entries } = await readZip(new Uint8Array(await res.body()));
  return Buffer.from(entries.find((e) => e.path === 'main.tex')!.bytes).toString();
}

/** The file is saved as `want`: the paper's export gives it, and the editor says it is saved. */
async function savedAs(page: Page, want: string) {
  await expect.poll(() => exported(page), { timeout: 15_000 }).toBe(want);
  await expect(page.locator('.editor-bar > [role="status"][data-state]')).toHaveText(
    'All edits saved.',
    { timeout: 15_000 },
  );
}

/** What axe says about the page, as a list of what is wrong. */
async function wrong(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .include(VIEW)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join('; ')}`);
}

test('a figure: its caption typed in place, its description, its placement, and Remove from the keyboard', async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const { page } = await settledPaper(
    browser,
    {
      name: 'figure',
      files: [
        { path: 'main.tex', text: MAIN },
        { path: 'dot.png', text: PNG },
      ],
    },
    'pages-figure',
  );
  expect(await exported(page)).toBe(MAIN);

  // ---- Drawn: the picture from the build, a figure named by its caption, the caption as text.
  const figure = page.getByRole('figure', { name: 'Figure 1: Counts at the site by morning.' });
  await expect(figure).toBeVisible();
  // Its picture has no description yet, and that is said.
  await expect(figure).toHaveAccessibleDescription('No description of the picture yet.');
  const caption = figure.getByRole('textbox', { name: 'Caption of Figure 1' });
  await expect(caption).toHaveText('Counts at the site by morning.');
  // The caption is set where the PDF printed it, in the lower part of the picture's room, and the
  // figure takes the room the build gave it: no more.
  const picture = figure.locator('canvas.pg-hard-crop');
  const [pic, cap, box] = await Promise.all([
    picture.boundingBox(),
    caption.boundingBox(),
    figure.boundingBox(),
  ]);
  expect(cap!.y).toBeGreaterThan(pic!.y + pic!.height / 2);
  expect(cap!.y).toBeLessThan(box!.y + box!.height);
  expect(box!.height).toBeCloseTo(pic!.height, 0);

  // ---- The caption, typed in as prose: only its bytes are saved, the rest of the figure as it was.
  await caption.click();
  await expect(caption).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.type(' Early ones 50% higher.');
  let want = MAIN.replace(
    '\\caption{Counts at the site by morning.}',
    '\\caption{Counts at the site by morning. Early ones 50\\% higher.}',
  );
  await savedAs(page, want);
  await expect(caption).toHaveText('Counts at the site by morning. Early ones 50% higher.');
  // A word deleted in the middle: only its bytes go.
  for (let i = 0; i < ' higher.'.length; i++) await page.keyboard.press('ArrowLeft');
  for (let i = 0; i < ' 50%'.length; i++) await page.keyboard.press('Backspace');
  want = want.replace(' 50\\%', '');
  await savedAs(page, want);
  await expect(caption).toHaveText('Counts at the site by morning. Early ones higher.');
  await expect(figure).toHaveAccessibleName(
    'Figure 1: Counts at the site by morning. Early ones higher.',
  );
  // Escape leaves the caption with the figure selected, and the keyboard on the page.
  await page.keyboard.press('Escape');
  await expect(caption).not.toBeFocused();
  await expect(
    page.locator(`${GALLEY} > .ProseMirror-selectednode[data-crop="figure"]`),
  ).toHaveCount(1);
  await expect(page.locator(GALLEY)).toBeFocused();

  // ---- The bar: Tab from the selected figure goes into it. Nothing is wrong with it to axe.
  const bar = page.getByRole('toolbar', { name: 'Figure 1' });
  await page.keyboard.press('Tab');
  await expect(bar.getByRole('button', { name: 'LaTeX' })).toBeFocused();
  expect(await wrong(page)).toEqual([]);

  // ---- The description of the picture: saved into the \includegraphics options, then read.
  await page.keyboard.press('Tab');
  await expect(bar.getByRole('button', { name: 'Caption' })).toBeFocused();
  await page.keyboard.press('Tab');
  const placement = bar.getByRole('combobox', { name: 'Placement' });
  await expect(placement).toBeFocused();
  await expect(placement).toHaveValue('t');
  await page.keyboard.press('Tab');
  const describe = bar.getByRole('button', { name: 'Description: none yet' });
  await expect(describe).toBeFocused();
  await page.keyboard.press('Enter');
  const description = bar.getByRole('textbox', { name: 'Description of dot.png' });
  await expect(description).toBeFocused();
  await page.keyboard.type('A black square on white.');
  await page.keyboard.press('Enter');
  want = want.replace(
    '[width=0.3\\linewidth]{dot.png}',
    '[width=0.3\\linewidth,alt={A black square on white.}]{dot.png}',
  );
  await savedAs(page, want);
  await expect(figure).toHaveAccessibleDescription('A black square on white.');
  await expect(
    bar.getByRole('button', { name: 'Description: A black square on white.' }),
  ).toBeFocused();

  // ---- Placement, through the bar: `[t]` becomes `[h]`, and nothing else of the figure changes.
  await page.keyboard.press('Shift+Tab');
  await expect(placement).toBeFocused();
  await placement.selectOption('h');
  want = want.replace('\\begin{figure}[t]', '\\begin{figure}[h]');
  await savedAs(page, want);
  await expect(page.locator(SAID)).toHaveText('Figure 1 is placed here, where it is in the text.');
  await expect(placement).toHaveValue('h');
  await expect(placement).toBeFocused();
  expect(await wrong(page)).toEqual([]);

  // ---- Remove, from the keyboard: the whole figure goes, said, and one undo brings it back.
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  const remove = bar.getByRole('button', { name: 'Remove figure' });
  await expect(remove).toBeFocused();
  await page.keyboard.press('Enter');
  const removed = want.replace(
    `${want.slice(want.indexOf('\\begin{figure}'), want.indexOf('\\end{figure}') + 12)}\n\n`,
    '',
  );
  expect(removed).toBe(MAIN.replace(`${FIGURE}\n\n`, ''));
  await savedAs(page, removed);
  await expect(page.locator(SAID)).toHaveText('Figure 1 deleted. Undo brings it back.');
  await expect(page.locator(`${GALLEY} > [data-crop="figure"]`)).toHaveCount(0);
  await expect(page.locator(GALLEY)).toBeFocused();
  await page.keyboard.press('ControlOrMeta+z');
  await savedAs(page, want);
  await expect(page.locator(`${GALLEY} > [data-crop="figure"]`)).toHaveCount(1);
  await atRest(page);
});

test('a caption being typed in is not drawn again under the keys as the paper’s look arrives', async ({
  browser,
}) => {
  test.setTimeout(420_000);
  // The paper's own look is held back until the caption is being typed in: it arrives then, and
  // the page is drawn again in it, a new view. Drawn again under the caption, the caption was taken
  // down mid-word and the keys after it went nowhere (FIELDOPEN-PARTS, as P20 for a title).
  const { page, release } = await lookHeldPaper(
    browser,
    {
      name: 'figure look',
      files: [
        { path: 'main.tex', text: MAIN },
        { path: 'dot.png', text: PNG },
      ],
    },
    'pages-figure-look',
  );
  const caption = page.getByRole('textbox', { name: 'Caption of Figure 1' });
  await expect(caption).toHaveText('Counts at the site by morning.', { timeout: 60_000 });
  await caption.click();
  await expect(caption).toBeFocused();
  await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'pending');
  await page.locator(GALLEY).evaluate((el) => el.setAttribute('data-was', ''));
  // A build of the typed text is not settled on while the test reads the page.
  const buildLines = '**/builds/*/lines';
  await page.route(buildLines, (route) => route.fulfill({ status: 202, json: { pending: true } }));
  await page.keyboard.press('End');
  await page.keyboard.type(' Early');
  const arrived = page.waitForResponse('**/builds/*/look');
  release();
  await arrived;
  await page.keyboard.type(' ones were higher.');
  // Not drawn again while the caption has the keyboard: the caption is the one typed in.
  const typed = 'Counts at the site by morning. Early ones were higher.';
  await expect(caption).toBeFocused();
  await expect(caption).toHaveText(typed);
  await expect(page.locator(`${GALLEY}[data-was]`)).toHaveCount(1);
  await page.keyboard.press('Escape');
  // Left, the page is drawn again in the paper's look, with the caption as typed.
  await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 60_000 });
  await expect(page.locator(`${GALLEY}[data-was]`), 'the page was drawn again').toHaveCount(0);
  await expect(caption).toHaveText(typed);
  await savedAs(
    page,
    MAIN.replace('\\caption{Counts at the site by morning.}', `\\caption{${typed}}`),
  );
  await page.unroute(buildLines);
});

// ICML's caption: in two columns, `\small`, its head in italic and a full stop's space after it
// (`labelsep=period`), set by microtype, whose letters give a little on each line. Its words start
// on the line after `\caption{`, as ICML's template writes them.
const COLUMNS = [
  '\\documentclass[10pt,twocolumn]{article}',
  '\\usepackage[margin=0.75in]{geometry}',
  '\\usepackage{times}',
  '\\usepackage{microtype}',
  '\\usepackage{graphicx}',
  '\\usepackage[labelsep=period,labelfont=it,font=small]{caption}',
  '\\begin{document}',
  '\\section{Visits}',
  'Birds were counted at the site every morning of the survey, as Figure~\\ref{fig:visits} shows.',
  '',
  '\\begin{figure}[ht]',
  '  \\begin{center}',
  '    \\centerline{\\includegraphics[width=0.5\\columnwidth]{dot.png}}',
  '    \\caption{',
  '      Historical counts of birds and number of accepted visits for International',
  '      Survey Conferences (ISC 1993 -- ISC 2008) and International Workshops on',
  '      Bird Counting (BC 1988 -- BC 1992). At the time this figure was produced, the',
  '      number of accepted visits for ISC 2008 was unknown and instead estimated.',
  '    }',
  '    \\label{fig:visits}',
  '  \\end{center}',
  '\\end{figure}',
  '',
  'Later visits are in the second book.',
  '\\end{document}',
  '',
].join('\n');

test('a caption is set on the lines the PDF printed it on, its words after its head where the PDF has them, and nothing of the PDF’s beside it', async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const { page, build } = await settledPaper(
    browser,
    {
      name: 'caption lines',
      files: [
        { path: 'main.tex', text: COLUMNS },
        { path: 'dot.png', text: PNG },
      ],
    },
    'pages-figure-lines',
  );
  const caption = page.getByRole('textbox', { name: 'Caption of Figure 1' });
  await expect(caption).toHaveText(/^\s*Historical counts of birds/);

  // The PDF's caption: the line its head starts, and the lines under it in its column.
  const pdf = await page.request.get(
    `${new URL(page.url()).pathname.replace(/\/files\/.*/, '')}/builds/${build}/pdf`,
  );
  expect(pdf.status()).toBe(200);
  const [first] = await pdfText(new Uint8Array(await pdf.body()));
  const items = first!.items.filter((i) => norm(i.str));
  const col = (x: number) => (x < first!.view[2]! / 2 ? 0 : 1);
  const baseline = (i: (typeof items)[number]) =>
    Math.round((first!.view[3]! - i.transform[5]!) * 10) / 10;
  // Its words' first run, and its head: the first run on that line.
  const words = items.find((i) => /^Historical/.test(i.str))!;
  const head = items
    .filter((i) => baseline(i) === baseline(words))
    .sort((a, b) => a.transform[4]! - b.transform[4]!)[0]!;
  expect(head.str).toMatch(/^Figure/);
  const rows = new Map<number, (typeof items)[number][]>();
  for (const i of items) {
    if (col(i.transform[4]!) !== col(head.transform[4]!) || baseline(i) < baseline(head)) continue;
    rows.set(baseline(i), [...(rows.get(baseline(i)) ?? []), i]);
  }
  const printed: string[] = [];
  const baselines: number[] = [];
  let last = baseline(head);
  for (const y of [...rows.keys()].sort((a, b) => a - b)) {
    if (y - last > 14) break;
    last = y;
    baselines.push(y);
    printed.push(
      rows
        .get(y)!
        .sort((a, b) => a.transform[4]! - b.transform[4]!)
        .map((i) => i.str)
        .join(' '),
    );
  }
  expect(printed.length, printed.join(' / ')).toBeGreaterThan(2);
  // Where its words start, from where its head does.
  const lead = (words.transform[4]! - head.transform[4]!) * PX;

  // The caption as drawn: its rows of text, left to right, and the box they are set in.
  const drawn = await caption.evaluate((box) => {
    const out: { top: number; left: number; right: number; text: string }[] = [];
    const range = document.createRange();
    const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const s = n.textContent ?? '';
      for (let i = 0; i < s.length; i++) {
        range.setStart(n, i);
        range.setEnd(n, i + 1);
        const r = range.getClientRects()[0];
        // Spaces are left out: one a line ends in hangs past it.
        if (!r || r.width === 0 || !s[i]!.trim()) continue;
        const row = out.find((o) => Math.abs(o.top - r.top) < 3);
        if (!row) out.push({ top: r.top, left: r.left, right: r.right, text: s[i]! });
        else {
          row.text += s[i];
          row.left = Math.min(row.left, r.left);
          row.right = Math.max(row.right, r.right);
        }
      }
    }
    const b = box.getBoundingClientRect();
    // The column: the figure's box, which its crop fills.
    const right = box.closest('.pg-hard')!.getBoundingClientRect().right;
    const mid = (out[0]!.top + out[1]!.top) / 2 + 4;
    const beside = document.elementsFromPoint(right + 2, mid)[0];
    return {
      rows: out.sort((a, b) => a.top - b.top),
      left: b.left,
      right,
      beside: !!beside?.closest('.pg-fig-cap'),
    };
  });
  // Each row has the words of the PDF's line, the head left out of the first.
  expect(drawn.rows.map((r) => norm(r.text))).toEqual(
    printed.map((t, i) => (i === 0 ? norm(t).replace(/^figure1/, '') : norm(t))),
  );
  // Its lines are as far apart as the PDF's, the first as the rest: nothing on the first line
  // (the head, the space before the words drawn as nothing) makes it taller.
  drawn.rows.forEach((r, i) => {
    if (i === 0) return;
    const pitch = (baselines[i]! - baselines[i - 1]!) * PX;
    expect(Math.abs(r.top - drawn.rows[i - 1]!.top - pitch), `line ${i + 1}`).toBeLessThan(0.5);
  });
  const n = drawn.rows.length - 1;
  expect(
    Math.abs(drawn.rows[n]!.top - drawn.rows[0]!.top - (baselines[n]! - baselines[0]!) * PX),
    'its last line, from its first',
  ).toBeLessThan(0.5);
  // Its words start where the PDF's do, after the head and the full stop's space.
  expect(Math.abs(drawn.rows[0]!.left - drawn.left - lead)).toBeLessThan(1);
  // No row runs past the column, and what the crop draws past it is under the caption.
  for (const r of drawn.rows) expect(r.right).toBeLessThanOrEqual(drawn.right + 0.5);
  expect(drawn.beside, 'the PDF’s own caption shows beside it').toBe(true);

  // End on its second line goes to that line's end, before the space it ends in, as on the page.
  const second = drawn.rows[1]!;
  await page.mouse.click((drawn.left + drawn.right) / 2, second.top + 4);
  await expect(caption).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.type('!');
  await expect(caption).toHaveText(/ISC 2008\) and! International Workshops/);
  await atRest(page);
});

// A formula in a caption (an ICML-style caption that ends in "$E=-9$." was drawn as its LaTeX, in
// the monospace the caption gives what it cannot draw, while the text's formulas on the same page
// were drawn as maths): drawn by KaTeX as the text's are, in the caption's type, with either
// delimiters, a minus sign and all.
const MATHS = COLUMNS.replace(
  '      number of accepted visits for ISC 2008 was unknown and instead estimated.',
  '      number of accepted visits for ISC 2008 was \\(2h+1\\), so the fold has energy $E=-9$.',
);

test('a formula in a caption is drawn as maths, as in the text, not as its LaTeX', async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const { page } = await settledPaper(
    browser,
    {
      name: 'caption maths',
      files: [
        { path: 'main.tex', text: MATHS },
        { path: 'dot.png', text: PNG },
      ],
    },
    'pages-figure-maths',
  );
  const caption = page.getByRole('textbox', { name: 'Caption of Figure 1' });
  await expect(caption).toHaveText(/^\s*Historical counts of birds/);
  // Each formula drawn as maths, as the PDF prints it; none of their LaTeX shown.
  await expect(caption.locator('.katex-html')).toHaveText(['2h+1', 'E=−9']);
  await expect(caption).not.toContainText('$');
  await expect(caption).not.toContainText('\\(');
  // At the caption's size, in KaTeX's faces (not the smaller monospace of LaTeX shown as it is),
  // and each on one line, as TeX set it: a caption's words may wrap, a formula's pieces may not.
  const formulas = await caption.evaluate((box) => {
    const size = (e: Element) => parseFloat(getComputedStyle(e).fontSize);
    const line = parseFloat(getComputedStyle(box).lineHeight);
    return [...box.querySelectorAll('.katex-html')].map((k) => ({
      size: size(k.parentElement!) / size(box),
      lines: Math.round(k.getBoundingClientRect().height / line),
    }));
  });
  expect(formulas).toEqual([
    { size: 1, lines: 1 },
    { size: 1, lines: 1 },
  ]);
  await atRest(page);
});
