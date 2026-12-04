// Every page and window, visited once, and checked there in both colours for each way of reading:
// axe (WCAG 2.1 A and AA), 320 CSS pixels wide (WCAG 1.4.10, reflow: nothing scrolls sideways,
// and axe again), text spaced as WCAG 1.4.12 asks, and all the text twice as big (WCAG 1.4.4).
// This was four sweeps, each with its own paper: a11y.spec.ts's audit and narrow window,
// zoom.spec.ts's three tours (spaced, enlarged, narrow) and theme.spec.ts's pages in dark. Each
// stop still gets every check any of them made, and both colours. A failure names the page, the
// colour and the check. Needs the services, the sync server and the worker.
import { expect, type Page, test } from '@playwright/test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeZip } from '../../packages/server/src/archive';
import {
  axeFound,
  clickAfter,
  confirmSignIn,
  emailedLink,
  person,
  run,
  selectWord,
  showSource,
  signIn,
  sticksOut,
} from './helpers';
import { enlarged, lost, lostOnTour, spaced, unenlarged, unspaced } from './look';
import { importZip, openDrawer, paperId, showReview } from './review-kit';

const MAIN = [
  '\\documentclass{article}',
  '\\usepackage{graphicx}',
  '\\begin{document}',
  '\\section{Results}\\label{sec:r}',
  'Latency stays below forty milliseconds, see Equation~\\ref{eq:mean} and \\cite{knuth1984}.',
  '\\begin{equation}',
  '  \\label{eq:mean}',
  '  \\bar{x} = 1',
  '\\end{equation}',
  '\\begin{table}[t]',
  '  \\caption{What was measured.}',
  '  \\begin{tabular}{ll}',
  '    A & B \\\\',
  '    1 & 2 \\\\',
  '  \\end{tabular}',
  '\\end{table}',
  'The sentense has a mistake.',
  '\\bibliographystyle{plain}',
  '\\bibliography{refs}',
  '\\end{document}',
  '',
].join('\n');
const BIB = '@book{knuth1984, author = {Donald Knuth}, title = {The TeXbook}, year = 1984}\n';
/** A 47-character column heading, which a chart's column choices must not let widen the page. */
const WIDE_CSV =
  'day,latency (ms),median round trip time of the slowest region\n2024-03-01,9,4\n2024-03-02,38,5\n';
// One pixel, so that the figure window has a picture to offer.
const PICTURE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const VISUAL = '.editor .visual .ProseMirror';
/** The colour of <main> on a page of the new look: the desk. */
const DESK = { light: 'rgb(238, 241, 239)', dark: 'rgb(18, 22, 20)' } as const;
const THEMES = ['light', 'dark'] as const;
type Theme = (typeof THEMES)[number];

type Stop = {
  /**
   * Which detector of lost text the page was held to: `tour`, the pages and windows of the old
   * zoom tours; `look`, the pages of the new look that theme.spec.ts swept. Both, where both went.
   */
  held: ('tour' | 'look')[];
  /** More to check at 320 px, in each colour. */
  narrow?: (at: string) => Promise<string[]>;
  /** More to check in each colour. */
  also?: (theme: Theme, at: string) => Promise<string[]>;
};

/**
 * Two frames for the change to be drawn, then until the colours and sizes it set going have
 * finished moving: the page's parts change colour with a transition (--pw-fast), so straight after
 * the colours are switched a badge is still part-way from light to dark. What is checked is the
 * page as it settles, which is what a page opened in those colours shows from the start.
 */
const frame = (page: Page) =>
  page.evaluate(async () => {
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    await Promise.all(
      document
        .getAnimations()
        .filter((a) => a instanceof CSSTransition)
        .map((a) => a.finished.catch(() => undefined)),
    );
  });

/**
 * The page as it stands, in light and then in dark (the colours are the attribute the layout puts
 * on <html> from the person's choice, so the page is drawn in them without being loaded again and
 * an open window stays open), each way of reading put on and taken off again. What is found is
 * added to `found`, each line naming the page, the colour and the check.
 */
async function checks(page: Page, found: string[], what: string, stop: Stop) {
  const size = page.viewportSize()!;
  const detectors = stop.held.map((h) => (h === 'look' ? lost : lostOnTour));
  const lostNow = async () => [
    ...new Set((await Promise.all(detectors.map((d) => d(page)))).flat()),
  ];
  for (const theme of THEMES) {
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
    await frame(page);
    const at = `${what}, ${theme}`;
    // The pages of the new look are drawn on its desk, in the colours chosen.
    if (stop.held.includes('look')) {
      const ui = await page.locator('main').first().getAttribute('data-ui');
      if (ui !== 'next') found.push(`${at}: not a page of the new look (data-ui=${ui})`);
      const desk = await page.evaluate(
        () => getComputedStyle(document.querySelector('main')!).backgroundColor,
      );
      if (desk !== DESK[theme]) found.push(`${at}: the desk is ${desk}, not ${DESK[theme]}`);
    }
    found.push(...(await axeFound(page, at)));
    await spaced(page);
    await frame(page);
    found.push(...(await lostNow()).map((s) => `${at}, spaced text: ${s}`));
    await unspaced(page);
    await enlarged(page);
    await frame(page);
    found.push(...(await lostNow()).map((s) => `${at}, text twice as big: ${s}`));
    await unenlarged(page);
    await page.setViewportSize({ width: 320, height: 800 });
    await frame(page);
    found.push(...(await sticksOut(page)).map((s) => `${at}, 320 px: ${s}`));
    found.push(...(await axeFound(page, `${at}, 320 px`)));
    if (stop.narrow) found.push(...(await stop.narrow(`${at}, 320 px`)));
    await page.setViewportSize(size);
    await frame(page);
    if (stop.also) found.push(...(await stop.also(theme, at)));
  }
  await page.evaluate(() => document.documentElement.removeAttribute('data-theme'));
}

async function paperZip(name: string) {
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `${name} ${run}.zip`);
  writeFileSync(
    zip,
    await writeZip([
      { path: 'main.tex', bytes: Buffer.from(MAIN) },
      { path: 'refs.bib', bytes: Buffer.from(BIB) },
      { path: 'data/latency.csv', bytes: Buffer.from(WIDE_CSV) },
      { path: 'img/pic.png', bytes: PICTURE },
    ]),
  );
  return zip;
}

test('every page outside the editor, in both colours: axe, 320 px, spaced text, text twice as big', async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const { page, email } = await person(browser, 'sweep-pages');
  const found: string[] = [];
  const look = (what: string, stop: Stop) => checks(page, found, what, stop);
  const both: Stop = { held: ['tour', 'look'] };

  await page.goto('/sign-in');
  await expect(page.getByLabel('Email address')).toBeVisible();
  await look('sign-in', both);
  await signIn(page, email);
  await expect(page.getByRole('heading', { name: 'Your papers' })).toBeVisible();
  await look('papers, none yet', both);
  // An address that leads nowhere, which is also what a paper that is not yours looks like.
  await page.goto('/no-such-page');
  await expect(page.getByRole('heading', { name: 'Nothing here' })).toBeVisible();
  await look('nothing here', { held: ['look'] });

  // One paper imported opens in its editor; the paper page is its overview.
  await importZip(page, await paperZip('Sweep'));
  const id = paperId(page);
  const base = `/projects/${id}`;
  const paper = `${base}/overview`;
  await page.goto('/projects');
  await expect(page.getByRole('link', { name: `Sweep ${run}`, exact: true })).toBeVisible();
  await look('papers', { held: ['look'] });
  await page.goto(paper);
  await expect(page.getByRole('heading', { name: 'Language' })).toBeVisible();
  await look('paper', both);
  // Every part of the page that opens, opened.
  await page.evaluate(() => document.querySelectorAll('details').forEach((d) => (d.open = true)));
  await look('paper, every part opened', { held: ['tour'] });
  await page.reload();

  // Renaming a file: the form in its row, and the page of lines it would change (or none).
  for (const [file, to] of [
    ['refs.bib', 'references.bib'],
    ['img/pic.png', 'img/figure.png'],
  ] as const) {
    const row = page.getByRole('row', { name: new RegExp(file.replace('.', '\\.')) });
    await row.locator('summary').click();
    await row.getByLabel(`New name for ${file}`).fill(to);
    await look(`renaming ${file}, the form`, { held: ['tour'] });
    await row.getByRole('button', { name: 'Rename' }).click();
    await expect(page.getByRole('heading', { name: /^Rename .* to / })).toBeVisible();
    await look(`renaming ${file}, the page that shows what it would change`, { held: ['tour'] });
    await page.goto(paper);
    await expect(page.getByRole('heading', { name: 'Language' })).toBeVisible();
  }
  // The forms that stand on a page of their own.
  const fileHref = (await page
    .getByRole('link', { name: 'main.tex' })
    .first()
    .getAttribute('href'))!;
  await page.goto(`${fileHref}/rename`);
  await look('rename a file, its own page', { held: ['look'] });
  await page.goto(`${fileHref}/delete`);
  await look('delete a file, its own page', { held: ['look'] });
  await page.goto(`${base}/labels/rename?from=eq:mean&to=eq:average`);
  await expect(page.getByRole('heading', { name: /Rename/ })).toBeVisible();
  await look('renaming a label, the lines it would change', both);
  await page.goto(`${base}/owner`);
  await look('hand the paper over', { held: ['look'] });
  await page.goto(`${base}/delete`);
  await look('delete a paper', { held: ['look'] });
  await page.goto(paper);
  await page.getByRole('button', { name: 'Delete refs.bib' }).click();
  await expect(page.getByRole('heading', { name: 'Delete refs.bib' })).toBeVisible();
  await look('delete a file the paper reads', { held: ['tour'] });

  // Data, a chart from it.
  await page.goto(paper);
  await page.getByRole('link', { name: 'Describe it' }).click();
  await expect(page.getByRole('button', { name: 'Approve this description' })).toBeVisible();
  await look('data file', both);
  await page.getByRole('button', { name: 'Approve this description' }).click();
  await expect(page.getByRole('status')).toHaveText('Description approved.');
  await page.getByRole('link', { name: /New chart from/ }).click();
  await expect(page.getByRole('heading', { name: 'New chart' })).toBeVisible();
  await look('new chart', both);
  await page.getByLabel('Name', { exact: true }).fill('latency');
  await page.getByRole('combobox', { name: 'Kind', exact: true }).selectOption('line');
  await page.getByRole('combobox', { name: 'Along the bottom', exact: true }).selectOption('day');
  await page.getByRole('button', { name: 'Draw the chart' }).click();
  const picture = page.getByRole('img', { name: /^Line chart of latency/ });
  await expect(picture).toBeVisible({ timeout: 60_000 });
  await look('a drawn chart', {
    ...both,
    // The picture stays white in dark: it is a figure for a paper, not part of the page.
    also: async (theme, at) => {
      const bg = await picture.evaluate((img) => getComputedStyle(img).backgroundColor);
      return bg === 'rgb(255, 255, 255)' ? [] : [`${at}: the chart's background is ${bg}`];
    },
  });

  // Two revisions, the second with a line too long for a narrow window, and what changed.
  await page.goto(paper);
  await page.getByLabel('Name for the paper as it is now').fill('First');
  await page.getByRole('button', { name: 'Save revision' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved as revision 1.');
  await page.getByRole('link', { name: 'refs.bib' }).first().click();
  const saved = page.getByRole('region', { name: /^Editor for/ }).getByRole('status');
  await expect(saved).toHaveText('All edits saved.');
  await page.locator('.editor .cm-content').click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type(
    `% ${'a line long enough that it would not fit across a narrow window without scrolling, '.repeat(6)}\n`,
  );
  await expect(saved).toHaveText('All edits saved.');
  await page.goto(paper);
  await page.getByLabel('Name for the paper as it is now').fill('Second');
  await page.getByRole('button', { name: 'Save revision' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved as revision 2.');
  await page.getByRole('link', { name: 'Changes since 1' }).click();
  await expect(page.getByRole('heading', { name: 'Revision 1 to revision 2' })).toBeVisible();
  await look('differences between revisions', {
    ...both,
    // A long line wraps, so the difference does not scroll sideways; the region keeps its name
    // and its tab stop, for a long unbroken word.
    narrow: async (at) => {
      const out: string[] = [];
      if (await page.locator('.diff').evaluate((e) => e.scrollWidth > e.clientWidth))
        out.push(`${at}: the difference scrolls sideways`);
      const changes = page.getByRole('region', { name: 'Changes to refs.bib' });
      await changes.focus();
      if (!(await changes.evaluate((e) => e === document.activeElement)))
        out.push(`${at}: the changes cannot be reached with Tab`);
      return out;
    },
  });
  await page.goto(`${base}/history`);
  await expect(page.getByRole('heading', { level: 1, name: 'History' })).toBeVisible();
  await look('history', { held: ['look'] });
  await page.getByRole('button', { name: 'Compare revision 2' }).click();
  await page.getByRole('button', { name: 'Compare revision 1' }).click();
  await page.getByRole('button', { name: 'Show the changes' }).click();
  await expect(page).toHaveURL(/history\?from=.+&to=.+#comparison/);
  await look('history with a comparison', { held: ['look'] });
  await page.goto(`${base}/submit`);
  await expect(page.getByRole('heading', { name: /before submitting/ })).toBeVisible();
  await look('checks before submitting', both);

  // The page the emailed link leads to, and an invitation, for someone else.
  await page.goto(paper);
  const guest = await person(browser, 'sweep-guest');
  await page.getByLabel('Their email address').fill(guest.email);
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(page.getByRole('status')).toContainText(guest.email);
  await guest.page.goto('/sign-in');
  await guest.page.getByLabel('Email address').fill(guest.email);
  await guest.page.getByRole('button', { name: 'Email me a sign-in link' }).click();
  await expect(guest.page.getByRole('status')).toContainText('Check');
  const link = await emailedLink(guest.email, '/sign-in/confirm');
  await guest.page.goto(link);
  await checks(guest.page, found, 'sign-in confirm', { held: ['look'] });
  await confirmSignIn(guest.page, link);
  await guest.page.goto(await emailedLink(guest.email, '/invitations/'));
  await checks(guest.page, found, 'invitation', { held: ['look'] });

  expect(found).toEqual([]);
});

test('the editor and every window over it, in both colours: axe, 320 px, spaced text, text twice as big', async ({
  browser,
}) => {
  test.setTimeout(600_000);
  const { page, email } = await person(browser, 'sweep-editor');
  const found: string[] = [];
  const look = (what: string, stop: Stop = { held: ['tour'] }) => checks(page, found, what, stop);
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, await paperZip('Sweep editor'));
  await page.goto(`/projects/${paperId(page)}/overview`);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.locator('.build').getByRole('status')).toHaveText('The PDF is up to date.', {
    timeout: 90_000,
  });
  await look('editor, visual view');

  // The Review drawer on its Language list, with a finding in it; then a thread and a proposal.
  await showReview(page, 'Language');
  await expect(
    page.getByRole('region', { name: 'Spelling and grammar' }).getByRole('article').first(),
  ).toBeVisible({ timeout: 30_000 });
  await look('editor, Review drawer, language');
  await showReview(page, 'All');
  await selectWord(page, VISUAL, 'forty');
  await page.getByRole('button', { name: 'Comment on the selected text' }).click();
  await page.getByLabel('Comment', { exact: true }).fill('Which percentile?');
  await page.getByRole('button', { name: 'Start thread' }).click();
  await expect(page.getByRole('article', { name: 'Thread on “forty”' })).toBeVisible();
  await selectWord(page, VISUAL, 'milliseconds');
  await page.getByRole('button', { name: 'Propose a change here' }).click();
  await page.getByLabel('Replace it with').fill('ms');
  await page.getByRole('button', { name: 'Propose', exact: true }).click();
  await expect(page.getByRole('article', { name: /Proposal to change/ })).toBeVisible();
  await look('editor, visual view, Review drawer with a thread and a proposal');
  // The Assistant's side of the drawer (AI is off: its privacy note).
  await openDrawer(page, 'assistant');
  await look('editor, Assistant drawer');
  await page.locator('[data-drawer-toggle="assistant"]').click();

  // Every window for inserting something.
  const edit = page.getByRole('group', { name: 'Edit' });
  for (const [button, window] of [
    ['Reference', 'Insert a reference'],
    ['Citation', 'Insert a citation'],
    ['Equation', 'Insert an equation'],
    ['Footnote', 'Insert a footnote'],
    ['Figure', 'Insert a figure'],
    ['Table', 'Insert a table'],
    ['Heading', 'Insert a heading'],
  ] as const) {
    await clickAfter(page, VISUAL, 'forty');
    const tool = edit.getByRole('button', { name: button, exact: true });
    if (await tool.isVisible()) await tool.click();
    else {
      await edit.getByRole('button', { name: 'More tools' }).click();
      await page.getByRole('menuitem', { name: new RegExp(`^${button}`) }).click();
    }
    const box = page.getByRole('dialog', { name: window });
    await expect(box).toBeVisible();
    const stop: Stop = { held: ['tour'] };
    if (window === 'Insert an equation') {
      // A long formula makes the preview wider than the window, so it scrolls: that needs a tab
      // stop, which axe at 320 px checks.
      await box
        .getByLabel('LaTeX')
        .fill(`\\sqrt{${Array.from({ length: 40 }, (_, i) => `a_{${i}}`).join('')}}`);
      const preview = box.getByRole('group', { name: 'As it will look' });
      await expect(preview.locator('.katex')).toBeVisible();
      stop.narrow = async (at) =>
        (await preview.evaluate((e) => e.scrollWidth > e.clientWidth))
          ? []
          : [`${at}: the long formula's preview does not scroll, so it is not what is checked`];
    }
    if (window === 'Insert a figure')
      await expect(box.getByRole('option', { name: 'img/pic.png' })).toBeAttached();
    if (window === 'Insert a reference' || window === 'Insert a citation')
      await expect(box.getByRole('option').first()).toBeVisible();
    await look(window, stop);
    // A refusal shows in the window, which makes it taller.
    if (window === 'Insert a table') {
      await box.getByRole('button', { name: 'Insert' }).click();
      await look(`${window}, with a field not filled in`);
    }
    await page.keyboard.press('Escape');
    await expect(box).toBeHidden();
  }
  // The menu at a place, and the window for a formula already there.
  await clickAfter(page, VISUAL, 'forty');
  await page.keyboard.press('Shift+F10');
  const menu = page.getByRole('menu', { name: 'At this place' });
  await expect(menu).toBeVisible();
  await look('the menu at a place');
  await page.keyboard.press('Escape');
  await page.locator(`${VISUAL} .pw-math`).first().click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Edit formula…' }).click();
  await expect(page.getByRole('dialog', { name: 'Edit formula' })).toBeVisible();
  await look('Edit formula');
  await page.keyboard.press('Escape');
  await showSource(page);
  await look('editor, source view');

  expect(found).toEqual([]);
});
