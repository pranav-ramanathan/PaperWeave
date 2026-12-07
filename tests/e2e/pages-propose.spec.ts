// Proposals and comments made from Pages anchor at the selection on the page (G1-F30, pi-reviewer
// F2 of the third G1 run). Before, the review lists asked the visual editor hidden behind the page
// where the person was; its caret stood where the file's text arrived, the start of the abstract.
// Words selected on the page were proposed as text "to add at the caret" there, "Show in the text"
// selected nothing, and accepting put the words before "Predicting", under the proposer's name.
//
// Each test does what the tester did: select words on the page with the pointer, propose from
// the Review drawer, read the card, show it in the text, accept it, and diff the file downloaded.
// Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import { expect, type Page, test } from '@playwright/test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readZip, writeZip } from '../../packages/server/src/archive';
import { atRest, clickAfter, person, run, signIn } from './helpers';
import { GALLEY, settledOn } from './pages-drawn';
import { importZip, showReview } from './review-kit';
import { openOverview } from './start';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const MAIN = [
  '\\documentclass[11pt]{article}',
  '\\usepackage{amsmath}',
  '\\title{Predicting Drug Response from Single-Cell Profiles}',
  '\\author{S. Student}',
  '\\date{}',
  '',
  '\\begin{document}',
  '\\maketitle',
  '',
  '\\begin{abstract}',
  'Predicting how tumour cells respond to a drug remains difficult because bulk',
  'measurements average away rare resistant populations. Our results suggest that',
  'resistance is associated with a small',
  'population of stem-like cells in mice.',
  '\\end{abstract}',
  '',
  '\\section{Method}',
  '',
  'Each patient $i$ contributes cells $x_{i1}, \\dots, x_{in_i}$. The model assigns a',
  'score to every cell and pools them over the cells of one patient.',
  '',
  'We train with a learning rate of $3 \\times 10^{-4}$ for 40 epochs.',
  '',
  '\\end{document}',
  '',
].join('\n');

const changes = (page: Page) => page.getByRole('region', { name: 'Proposed changes' });
const card = (page: Page, was: string) =>
  changes(page).getByRole('article', { name: `Proposal to change “${was}”` });
const insertion = (page: Page) =>
  changes(page).getByRole('article', { name: 'Proposal to change nothing' });

/** Sign in, import the paper, and open the Review drawer on its proposals, as the tester did. */
async function open(page: Page, email: string, name: string) {
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `${name} ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(MAIN) }]));
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, zip);
  // Built and settled on the build: nothing on the page moves after this.
  await settledOn(page);
  await showReview(page, 'Changes');
  await expect(changes(page).getByText('No open proposals on this file.')).toBeVisible();
  // The drawer narrows the page, which lays its lines out again.
  await atRest(page);
}

/**
 * Where on the screen the first character of `from` and the last character of `to` stand: the
 * words are found in the page's text (the lines of a paragraph are runs of their own, so words may
 * run across several), brought into view together, and measured once neither moves. Each point is
 * the outer quarter of its character: a caret before the first and after the last.
 */
async function ends(page: Page, from: string, to: string) {
  let at: { a: { x: number; y: number }; b: { x: number; y: number } } | null = null;
  await expect
    .poll(
      async () => {
        at = await page.evaluate(
          async ([sel, from, to]) => {
            const box = (words: string, last: boolean) => {
              const root = document.querySelector(sel);
              if (!root) return null;
              const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
              const runs: { node: Text; start: number }[] = [];
              let all = '';
              for (let n = walk.nextNode(); n; n = walk.nextNode()) {
                runs.push({ node: n as Text, start: all.length });
                all += n.textContent;
              }
              const i = all.indexOf(words);
              if (i < 0) return null;
              const k = last ? i + words.length - 1 : i;
              const run = runs.findLast((r) => r.start <= k)!;
              const r = document.createRange();
              r.setStart(run.node, k - run.start);
              r.setEnd(run.node, k - run.start + 1);
              const b = r.getBoundingClientRect();
              return {
                x: last ? b.right - b.width / 4 : b.left + b.width / 4,
                y: b.top + b.height / 2,
                el: run.node.parentElement!,
              };
            };
            const measure = () => {
              const a = box(from, false);
              const b = box(to, true);
              return a && b ? { a, b } : null;
            };
            const m = measure();
            if (!m) return null;
            if (m.a.y < 100 || m.b.y > innerHeight - 60) {
              m.a.el.scrollIntoView({ block: 'center' });
              return null;
            }
            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
            const n = measure();
            const same = (p: { x: number; y: number }, q: { x: number; y: number }) =>
              p.x === q.x && p.y === q.y;
            return n && same(m.a, n.a) && same(m.b, n.b)
              ? { a: { x: n.a.x, y: n.a.y }, b: { x: n.b.x, y: n.b.y } }
              : null;
          },
          [GALLEY, from, to] as const,
        );
        return !!at;
      },
      { message: `"${from}" to "${to}" on the page, in view and still` },
    )
    .toBe(true);
  return at!;
}

/** Select words on the page with the pointer, from the first character of `words` to the last of `end`. */
async function selectOnPage(page: Page, words: string, end = words) {
  const { a, b } = await ends(page, words, end);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
}

/** The text selected on the screen (a paragraph's lines are drawn apart: a break is a space). */
const selected = (page: Page) =>
  page.evaluate(() => getSelection()!.toString().replace(/\s+/g, ' '));

/** The source view's selection, as the text it covers. */
const sourceSelected = (page: Page) =>
  page.evaluate(() => {
    type View = {
      state: {
        selection: { main: { from: number; to: number } };
        sliceDoc(from: number, to: number): string;
      };
    };
    const content = document.querySelector('.editor .cm-content');
    const v = (content as (Element & { cmTile?: { root?: { view?: View } } }) | null)?.cmTile?.root
      ?.view;
    if (!v) return null;
    const { from, to } = v.state.selection.main;
    return v.state.sliceDoc(from, to);
  });

/** The main.tex of the paper on screen, as its ZIP gives it. */
async function downloaded(page: Page) {
  await openOverview(page);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: 'Download ZIP' }).click(),
  ]);
  const back = await readZip(readFileSync(await download.path()));
  return Buffer.from(back.entries.find((e) => e.path === 'main.tex')!.bytes);
}

/** Propose, from the drawer, the form already open on the words selected. */
async function propose(page: Page, field: string, replacement: string, why: string) {
  await changes(page).getByLabel(field).fill(replacement);
  await changes(page).getByLabel('Why (optional)').fill(why);
  await changes(page).getByRole('button', { name: 'Propose', exact: true }).click();
}

test('words selected in the small abstract are proposed, shown and accepted in their place', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page, email } = await person(browser, 'pages-propose');
  await open(page, email, 'Pages propose abstract');

  await selectOnPage(page, 'stem-like cells in mice');
  await expect.poll(() => selected(page)).toBe('stem-like cells in mice');
  await changes(page).getByRole('button', { name: 'Propose a change here' }).click();
  // The form is about the selected words, not text to add at a caret.
  await expect(changes(page).getByLabel('Replace it with')).toHaveValue('stem-like cells in mice');
  await expect(changes(page).getByLabel('Text to add at the caret')).toHaveCount(0);
  await propose(page, 'Replace it with', 'stem-like cells in patients', 'The cohort is patients.');

  const proposal = card(page, 'stem-like cells in mice');
  await expect(proposal).toContainText('Now: stem-like cells in mice');
  await expect(proposal).toContainText('Proposed: stem-like cells in patients');
  // What it changes is read from these words, not from the start of the abstract: before, the
  // card flagged "The names in it differ: Predicting → none".
  await expect(proposal).not.toContainText('Predicting');
  await expect(proposal).not.toContainText('→ none');

  // "Show in the text" selects the words on the page, in view, with the keyboard there.
  await page.evaluate(() => getSelection()!.removeAllRanges());
  await proposal.getByRole('button', { name: 'Show in the text' }).click();
  await expect.poll(() => selected(page)).toBe('stem-like cells in mice');
  await expect(page.locator(GALLEY)).toBeFocused();
  // And in Source.
  await page.getByRole('button', { name: 'Source', exact: true }).click();
  await expect(page.locator('.editor .cm-content')).toBeVisible();
  await proposal.getByRole('button', { name: 'Show in the text' }).click();
  await expect.poll(() => sourceSelected(page)).toBe('stem-like cells in mice');
  await page.getByRole('button', { name: 'Pages', exact: true }).click();
  await expect(page.locator(GALLEY)).toBeVisible();

  // Accepted, exactly those bytes are replaced.
  await proposal.getByRole('button', { name: 'Accept' }).click();
  await expect(page.locator(GALLEY)).toContainText('stem-like cells in patients');
  await expect(changes(page).getByText('No open proposals on this file.')).toBeVisible();
  const saved = await downloaded(page);
  expect(saved.toString()).toBe(
    MAIN.replace('stem-like cells in mice.', 'stem-like cells in patients.'),
  );
});

test('words after inline maths in a paragraph are proposed and accepted in their place', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page, email } = await person(browser, 'pages-propose-maths');
  await open(page, email, 'Pages propose maths');

  await selectOnPage(page, 'score to every cell');
  await expect.poll(() => selected(page)).toBe('score to every cell');
  await changes(page).getByRole('button', { name: 'Propose a change here' }).click();
  await expect(changes(page).getByLabel('Replace it with')).toHaveValue('score to every cell');
  await propose(page, 'Replace it with', 'weight to each cell', 'Clearer.');
  const proposal = card(page, 'score to every cell');
  await expect(proposal).toContainText('Now: score to every cell');

  await page.evaluate(() => getSelection()!.removeAllRanges());
  await proposal.getByRole('button', { name: 'Show in the text' }).click();
  await expect.poll(() => selected(page)).toBe('score to every cell');

  await proposal.getByRole('button', { name: 'Accept' }).click();
  await expect(page.locator(GALLEY)).toContainText('weight to each cell');
  const saved = await downloaded(page);
  expect(saved.toString()).toBe(MAIN.replace('score to every cell', 'weight to each cell'));
});

test('with only a caret on the page, the text is added at the caret', async ({ browser }) => {
  test.setTimeout(180_000);
  const { page, email } = await person(browser, 'pages-propose-caret');
  await open(page, email, 'Pages propose caret');

  // A click just after "40": a caret, nothing selected.
  const after = (await ends(page, 'for 40', 'for 40')).b;
  await page.mouse.click(after.x, after.y);
  await expect.poll(() => selected(page)).toBe('');
  await changes(page).getByRole('button', { name: 'Propose a change here' }).click();
  await propose(page, 'Text to add at the caret', ' training', 'Say what the epochs are.');
  const proposal = insertion(page);
  await expect(proposal).toContainText('Proposed: training');

  await proposal.getByRole('button', { name: 'Accept' }).click();
  await expect(page.locator(GALLEY)).toContainText('for 40 training epochs');
  const saved = await downloaded(page);
  expect(saved.toString()).toBe(MAIN.replace('for 40 epochs', 'for 40 training epochs'));
});

test('a selection over a formula is refused in words, with Source offered, and nothing is anchored', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page, email } = await person(browser, 'pages-propose-refused');
  await open(page, email, 'Pages propose refused');

  await selectOnPage(page, 'rate of ', ' for 40');
  await expect.poll(() => selected(page)).toMatch(/^rate of .+ for 40$/s);
  await changes(page).getByRole('button', { name: 'Propose a change here' }).click();
  const why = changes(page).getByRole('status').filter({ hasText: 'takes in a formula' });
  await expect(why).toContainText(
    'This selection takes in a formula, which the page draws from LaTeX you cannot see here.',
  );
  // No form, so nothing can be proposed at another place.
  await expect(changes(page).getByLabel('Replace it with')).toHaveCount(0);
  await expect(changes(page).getByLabel('Text to add at the caret')).toHaveCount(0);

  // A comment on it is refused the same way.
  await showReview(page, 'All');
  const comments = page.getByRole('region', { name: 'Comments' });
  // Start the next selection outside the old range so Chromium cannot drag it.
  await clickAfter(page, GALLEY, 'Each patient');
  await selectOnPage(page, 'rate of ', ' for 40');
  await expect.poll(() => selected(page)).toMatch(/^rate of .+ for 40$/s);
  await comments.getByRole('button', { name: 'Comment on the selected text' }).click();
  await expect(
    comments.getByRole('status').filter({ hasText: 'takes in a formula' }),
  ).toBeVisible();
  await expect(comments.getByLabel('Comment')).toHaveCount(0);

  // "Edit in Source" goes to the same words in the source.
  await why.getByRole('button', { name: 'Edit in Source' }).click();
  await expect(page.locator('.editor .cm-content')).toBeVisible();
  await expect.poll(() => sourceSelected(page)).toBe('rate of $3 \\times 10^{-4}$ for 40');
  await expect(changes(page).getByText('No open proposals on this file.')).toBeVisible();
});
