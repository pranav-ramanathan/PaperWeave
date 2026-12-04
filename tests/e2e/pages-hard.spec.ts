// Pages, hard blocks in place (P31; DESIGN 3.2 and 4.6), in the real Pages view: a TikZ picture,
// an algorithm and an environment the page does not know are each shown as the rectangle of the
// latest build (never a grey box), open on Enter into their source under the picture, and are
// committed, as one contained command, when left.
//
// - Before any build: each shows its own source and says it appears after the build.
// - After the build: each is a picture (ink on a canvas) of its own size, and no element of the
//   page carries the class of the old grey atom (`pw-atom`).
// - Enter on a selected block opens its source in a field named for it, the picture stays; typing
//   changes nothing in the file; Escape (or an arrow past the end) puts the new text in that
//   place and every byte outside the block is as it was. The picture stays, with a progress line,
//   until the build that includes the edit, then it is redrawn.
// - axe finds nothing wrong with the page, closed or open.
// Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { clickAfter, ORIGIN, person, run } from './helpers';
import { paperId, signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley`;
const HARD = `${GALLEY} .pg-hard-wrap`;

const TIKZ = [
  '\\begin{tikzpicture}',
  '  \\draw[thick] (0,0) circle (1);',
  '  \\fill[red] (0,0) circle (0.3);',
  '\\end{tikzpicture}',
].join('\n');
const ALGORITHM = [
  '\\begin{algorithm}',
  '\\caption{Counting}',
  '\\begin{algorithmic}',
  '\\State $n \\gets 0$',
  '\\State $n \\gets n + 1$',
  '\\end{algorithmic}',
  '\\end{algorithm}',
].join('\n');
const CALLOUT = '\\begin{callout}\nCareful here, this is a callout.\n\\end{callout}';
const MAIN = [
  '\\documentclass{article}',
  '\\usepackage{tikz}',
  '\\usepackage{algorithm}',
  '\\usepackage{algpseudocode}',
  '\\newenvironment{callout}{\\par\\noindent\\rule{\\linewidth}{1pt}\\par}{\\par\\noindent\\rule{\\linewidth}{1pt}\\par}',
  '\\begin{document}',
  '\\section{Intro}',
  'Opening words come first.',
  '',
  TIKZ,
  '',
  'Between the picture and the algorithm.',
  '',
  ALGORITHM,
  '',
  CALLOUT,
  '',
  'Closing words stay put.',
  '\\end{document}',
  '',
].join('\n');

/**
 * The raw blocks that are the paper's setup, not hard blocks: the preamble and the end. TeX prints
 * nothing for them: they are in the document, and take no room and show no text on the page.
 */
const PLAIN = ['\\documentclass', '\\end{document}'];

/** The whole text of the file open on a page, from the source editor bound to it (under Pages too). */
const fileText = (page: Page) =>
  page.locator('.editor .source .cm-content').evaluate((content) => {
    type View = { state: { doc: { toString(): string } } };
    const view = (content as Element & { cmTile?: { root?: { view?: View } } }).cmTile?.root?.view;
    return view ? view.state.doc.toString() : null;
  });

type Builds = { latest: { id: string; status: string } | null; lastGood: { id: string } | null };
const builds = async (page: Page) =>
  (await (await page.request.get(`/projects/${paperId(page)}/builds`)).json()) as Builds;

/** Ask for a build and wait until a new one has succeeded. */
async function built(page: Page) {
  const was = (await builds(page)).latest?.id ?? null;
  await page.request.post(`/projects/${paperId(page)}/builds`, { headers: { origin: ORIGIN } });
  await expect
    .poll(
      async () => {
        const { latest } = await builds(page);
        return latest && latest.id !== was ? latest.status : 'waiting';
      },
      { timeout: 150_000, intervals: [1000] },
    )
    .toBe('succeeded');
}

async function open(page: Page, email: string) {
  await signInWithPaper(page, email, `Hard in place ${run}`, [{ path: 'main.tex', text: MAIN }]);
  await expect(page.locator(GALLEY)).toContainText('Closing words', { timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready.then(() => null));
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
}

const field = (page: Page, env: string) => page.getByRole('textbox', { name: `LaTeX of ${env}` });

/** What axe says about the pages, as a list of what is wrong. */
async function wrong(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .include(VIEW)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join('; ')}`);
}

type Shown = { state: string | undefined; ink: number; w: number; h: number; text: string };
/** Each hard block: its state, and what is drawn in its first canvas. */
const shown = (page: Page) =>
  page.locator(HARD).evaluateAll((blocks) =>
    blocks.map((b): Shown => {
      const c = b.querySelector('canvas');
      let ink = 0;
      if (c && c.width) {
        const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
        for (let i = 0; i < d.length; i += 4) if (d[i] < 200 || d[i + 1] < 200) ink++;
      }
      const r = c?.getBoundingClientRect();
      return {
        state: (b as HTMLElement).dataset.state,
        ink,
        w: r?.width ?? 0,
        h: r?.height ?? 0,
        text: b.textContent ?? '',
      };
    }),
  );

test('TikZ, an algorithm and an unknown environment: picture, Enter opens, edit, leave', async ({
  browser,
}) => {
  test.setTimeout(480_000);
  const { page, email } = await person(browser, 'pages-hard');
  await open(page, email);

  // Never built: the source of each, in place, and the way it is told. Not one grey atom.
  await expect(page.locator(HARD)).toHaveCount(3);
  expect((await shown(page)).map((s) => s.state)).toEqual(['source', 'source', 'source']);
  await expect(page.locator(HARD).first()).toContainText('\\draw[thick]');
  await expect(page.locator(HARD).first()).toContainText('Appears after the next build');
  await expect(page.locator(`${GALLEY} .pw-atom`)).toHaveCount(PLAIN.length);
  // The atoms that are left are the paper's setup, and nothing else: no text, and no room.
  expect(await page.locator(`${GALLEY} .pw-atom`).allTextContents()).toEqual(PLAIN.map(() => ''));
  expect(
    await page
      .locator(`${GALLEY} .pw-atom`)
      .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height)),
  ).toEqual(PLAIN.map(() => 0));
  expect(await wrong(page)).toEqual([]);

  // Built: a picture each, at the size the build gave it.
  await built(page);
  // The paper's own look is made from that build, and the view is drawn again in it when it comes
  // (PagesView): every block is made anew, and the old ones are taken down. Playwright finds the
  // blocks and reads them in two steps; a reading that straddled the redraw read the old blocks,
  // taken down, with no picture: 0 px wide. The pictures are read in the view as it stays.
  await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 90_000 });
  await expect
    .poll(async () => (await shown(page)).map((s) => s.state), { timeout: 60_000 })
    .toEqual(['fresh', 'fresh', 'fresh']);
  await expect
    .poll(async () => (await shown(page)).every((s) => s.ink > 50), { timeout: 30_000 })
    .toBe(true);
  for (const s of await shown(page)) {
    expect(s.w).toBeGreaterThan(20);
    expect(s.h).toBeGreaterThan(5);
    expect(s.text).not.toContain('\\begin');
  }
  await expect(page.locator(`${GALLEY} .pw-atom`)).toHaveCount(PLAIN.length);
  await expect(page.locator(`${GALLEY} .pg-hard-source`)).toHaveCount(0);
  expect(await wrong(page)).toEqual([]);

  // Each opens on Enter, is edited, and is left; the bytes outside the block do not move.
  const cases = [
    { at: 0, env: 'tikzpicture', src: TIKZ, edit: (t: string) => t.replace('0.3', '0.5') },
    { at: 1, env: 'algorithm', src: ALGORITHM, edit: (t: string) => t.replace('n + 1', 'n + 2') },
    {
      at: 2,
      env: 'callout',
      src: CALLOUT,
      edit: (t: string) => t.replace('Careful', 'Quite careful'),
    },
  ];
  for (const c of cases) {
    const before = (await fileText(page))!;
    expect(before).toContain(c.src);
    // The first click selects the block (the caret leaving the one before may already have).
    await clickAfter(page, GALLEY, 'Opening words');
    await page.locator(HARD).nth(c.at).locator('canvas').first().click();
    await expect(field(page, c.env)).toHaveCount(0);
    await page.keyboard.press('Enter');
    await expect(field(page, c.env)).toBeFocused();
    await expect(field(page, c.env)).toHaveValue(c.src);
    // The picture stays under the field's own place.
    await expect(page.locator(HARD).nth(c.at).locator('canvas').first()).toBeVisible();
    expect(await wrong(page)).toEqual([]);
    const next = c.edit(c.src);
    expect(next).not.toBe(c.src);
    await field(page, c.env).fill(next);
    // Nothing is written while it is open.
    expect(await fileText(page)).toBe(before);
    await page.keyboard.press('Escape');
    await expect(field(page, c.env)).toHaveCount(0);
    await expect.poll(() => fileText(page)).toBe(before.replace(c.src, next));
    // The old picture stays while the new one is made.
    expect((await shown(page))[c.at]!.state).not.toBe('source');
    await expect(page.locator(GALLEY)).toBeFocused();
  }

  // The build that includes the edits: every picture is fresh again, and nothing was dropped.
  await built(page);
  await expect
    .poll(async () => (await shown(page)).map((s) => s.state), { timeout: 90_000 })
    .toEqual(['fresh', 'fresh', 'fresh']);
  expect(await wrong(page)).toEqual([]);
  expect(await fileText(page)).toContain('circle (0.5)');
});

test('the paper’s look arriving while a block is open waits until it is closed, and the view is never gone', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const { page, email } = await person(browser, 'pages-hard-look');
  // The look is held back ("still being made") until the block is open.
  const LOOK = /\/projects\/[^/]+\/builds\/[^/]+\/look$/;
  let hold = true;
  await page.route(LOOK, (route) =>
    hold ? route.fulfill({ status: 202, json: { state: 'pending' } }) : route.fallback(),
  );
  await open(page, email);
  await built(page);
  // Asked afresh from here: the view asks for the look every few seconds while it is being made.
  await page.reload();
  await expect(page.locator(GALLEY)).toContainText('Closing words', { timeout: 30_000 });
  await expect
    .poll(async () => (await shown(page)).map((s) => s.state), { timeout: 60_000 })
    .toEqual(['fresh', 'fresh', 'fresh']);
  // The view as drawn now: a new look draws it again, as a new root.
  const ROOT = `${VIEW} .pg-root`;
  await page.locator(ROOT).evaluate((r) => r.setAttribute('data-was', ''));
  const same = () => page.locator(`${ROOT}[data-was]`).count();

  await clickAfter(page, GALLEY, 'Opening words');
  await page.locator(HARD).first().locator('canvas').first().click();
  await page.keyboard.press('Enter');
  const tikz = field(page, 'tikzpicture');
  await expect(tikz).toBeFocused();
  const next = TIKZ.replace('0.3', '0.5');
  await tikz.fill(next);

  // From here, any moment with no view on screen: a click or a key then goes nowhere.
  await page.locator(VIEW).evaluate((view) => {
    const w = window as unknown as { __noView: number };
    w.__noView = 0;
    new MutationObserver(() => {
      if (!view.querySelector('.pg-root')) w.__noView++;
    }).observe(view, { childList: true, subtree: true, attributes: true });
  });

  // The look arrives while the block is open: the view is not drawn again under it.
  hold = false;
  await page.waitForResponse((r) => LOOK.test(r.url()) && r.status() === 200, { timeout: 30_000 });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 500))));
  await expect(tikz).toBeFocused();
  await expect(tikz).toHaveValue(next);
  expect(await same()).toBe(1);

  // Left: the edit is written, and then the page is drawn in the paper's own look.
  await page.keyboard.press('Escape');
  await expect(tikz).toHaveCount(0);
  await expect.poll(() => fileText(page)).toContain('circle (0.5)');
  await expect.poll(same).toBe(0);
  await expect(page.locator(ROOT)).toHaveCount(1);
  // The old view stayed until the new one was drawn, and went in the same moment.
  expect(await page.evaluate(() => (window as unknown as { __noView: number }).__noView)).toBe(0);
  expect((await shown(page))[0]!.state).not.toBe('source');
});
