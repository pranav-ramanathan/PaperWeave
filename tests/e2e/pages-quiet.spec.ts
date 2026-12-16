// Pages, a quiet page (owner, 9 December: "I just want the editing of the pdf to feel like I am
// editing the actual pdf"). A PDF has no banners: the page area shows only the page. What Pages
// says goes in one quiet indicator in the editor's toolbar row, outside the page area, with its
// details a click away (the owner's decision, which replaces D7's notes on the page).
//
// Before, the status ("Building…", "Matches the PDF", "Approximate: N parts…") was a chip in a bar
// that stayed at the top of the window over the pages, so it was drawn over the paper whenever the
// paper was scrolled; the note on a poor look and the "Paper setup" strip sat above page 1; a mark
// was drawn in the margin beside every `\label` and `% comment`, and on two columns over the end
// of the left column's lines; a line the page found hidden was named in a red chip that told the
// person to reload.
//
// On article-basic, its line maps held back and then let through:
//
// - while the build is not settled on, and once it is, and scrolled down a page: nothing in the
//   page area paints but the sheets, their page numbers and the paper's own text (no status, note
//   or strip, at rest or over a sheet), and no mark is drawn in the margin;
// - the indicator, in the toolbar row, says what the status said, in its words and states: the
//   build on its way, "Matches the PDF", and "Your text is ahead of the PDF." after a key;
// - a mark is still there under the pointer (in the margin, clear of the text), and the paper's
//   setup is one click away, in the indicator's details;
// - a line made hidden (its paragraph's box held a row short) is still found by the page's own
//   check, and said to tests on the page (`data-cover`, `data-hidden`), never to the person: the
//   indicator keeps its words, and nothing says to reload.
//
// Waits are on what the page says it is doing (`data-settled`, `data-pending`, `data-cover`), never
// on a clock. Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import { type Browser, expect, type Page, test } from '@playwright/test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lineMapNext } from '../../apps/workers/src/linemap';
import { writeZip } from '../../packages/server/src/archive';
import { blobStore } from '../../packages/server/src/blobs';
import { connect } from '../../packages/server/src/db';
import { foreign } from '../../scripts/pages/feel/frames.ts';
import { installRecorder, type RecorderApi } from '../../scripts/pages/feel/record.ts';
import {
  atRest,
  clickAfter,
  keysArrive,
  openDetails,
  PAGES_BAR,
  PAGES_DETAILS,
  PAGES_STATUS,
  person,
  run,
  signIn,
} from './helpers';
import { expectNoHiddenRows } from './pages-drawn';
import { importZip } from './start';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;
const ROOT = `${VIEW} .pg-root`;
const FIXTURE = join(import.meta.dirname, '..', '..', 'fixtures', 'article-basic');
const MATCHES = 'Matches the PDF';
const AHEAD = 'Your text is ahead of the PDF.';
const BUILT = 'Built. Matching the page to the PDF…';

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;
type B = { id: string; status: string; stale: boolean };
const builds = async (page: Page) =>
  (await (await page.request.get(`/projects/${projectOf(page)}/builds`)).json()) as {
    latest: B | null;
  };

/** Wait for a successful build of the current revision before asking for its line map. */
async function waitForBuild(latest: () => Promise<B | null>, after: string | null = null) {
  let build = '';
  await expect
    .poll(
      async () => {
        const b = await latest();
        if (!b?.id || b.id === after || b.stale) return 'waiting';
        if (b.status === 'succeeded') build = b.id;
        return b.status;
      },
      { message: 'the paper has built', timeout: 180_000, intervals: [500] },
    )
    .toBe('succeeded');
  return build;
}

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

/**
 * A person with article-basic imported and open in Pages, wide and tall enough that the toolbar
 * stays at the top of the pane as the paper scrolls. The line maps are held back until `arrive`.
 */
async function openPaper(browser: Browser, who: string) {
  const { page, email } = await person(browser, who);
  await page.setViewportSize({ width: 1280, height: 900 });
  let open = false;
  await page.route('**/projects/*/builds/*/lines', (route) =>
    open ? route.fallback() : route.fulfill({ status: 202, json: { pending: true } }),
  );
  await page.goto('/sign-in');
  await signIn(page, email);
  const files = ['main.tex', 'refs.bib'].map((path) => ({
    path,
    bytes: readFileSync(join(FIXTURE, path)),
  }));
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Quiet page ${run}.zip`);
  writeFileSync(zip, await writeZip(files));
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false', { timeout: 60_000 });

  /** The latest build (after `after`) has succeeded and its map is let through: settled on it. */
  const arrive = async (after: string | null = null) => {
    const build = await waitForBuild(async () => (await builds(page)).latest, after);
    const url = `/projects/${projectOf(page)}/builds/${build}/lines`;
    open = true;
    await expect
      .poll(
        async () => {
          await mapBuilds();
          return (await page.request.get(url)).status();
        },
        { message: 'the build has a line map', timeout: 60_000, intervals: [500] },
      )
      .toBe(200);
    await expect(page.locator(ROOT)).toHaveAttribute('data-settled', build, { timeout: 90_000 });
    await atRest(page);
    return build;
  };
  return { page, arrive };
}

/**
 * What the page area draws besides the paper: every element of the Pages view, outside the
 * galley, that puts something on the screen (text, a fill, a border, a shadow) and is not a sheet
 * or its page number, at rest or over a sheet; and, in the galley, the marks in the margin that are
 * drawn. Each as "tag.class: its words".
 */
const notThePage = (page: Page) =>
  page.evaluate(
    ({ VIEW }) => {
      const view = document.querySelector<HTMLElement>(VIEW)!;
      const galley = view.querySelector<HTMLElement>('.pg-galley:not(.pg-probe)')!;
      const seen = (c: string) => !/rgba\([^)]*,\s*0\)|transparent/.test(c);
      const paints = (el: HTMLElement) => {
        if (/^(IMG|SVG|CANVAS|VIDEO|INPUT|BUTTON|svg)$/.test(el.tagName)) return true;
        const cs = getComputedStyle(el);
        if (cs.backgroundImage !== 'none' || seen(cs.backgroundColor)) return true;
        if (cs.boxShadow !== 'none') return true;
        for (const side of ['Top', 'Right', 'Bottom', 'Left'] as const)
          if (
            parseFloat(cs[`border${side}Width`]) > 0 &&
            cs[`border${side}Style`] !== 'none' &&
            seen(cs[`border${side}Color`])
          )
            return true;
        return [...el.childNodes].some(
          (n) => n.nodeType === 3 && (n.nodeValue ?? '').trim() !== '',
        );
      };
      const out: string[] = [];
      const name = (el: HTMLElement) =>
        `${el.tagName.toLowerCase()}.${[...el.classList].join('.')}: ${(el.innerText ?? '').trim().slice(0, 60)}`;
      const visit = (el: HTMLElement) => {
        if (el === galley || el.classList.contains('pg-probe')) return;
        if (el.classList.contains('pg-sheet') || el.classList.contains('pg-folio')) return;
        const holds = el.contains(galley) || el.querySelector('.pg-sheet');
        if (!holds) {
          const r = el.getBoundingClientRect();
          if (r.width < 1 || r.height < 1) return;
          if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return;
          if (paints(el)) return void out.push(name(el));
        }
        for (const c of el.children) visit(c as HTMLElement);
      };
      // (The view itself is the desk the sheets lie on.)
      for (const c of view.children) visit(c as HTMLElement);
      for (const mark of galley.querySelectorAll<HTMLElement>('.pg-mark'))
        if (mark.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
          out.push(`a mark in the margin: ${mark.getAttribute('aria-label')}`);
      return out;
    },
    { VIEW },
  );

/** The pane that scrolls the paper. */
const pane = (page: Page) => page.getByRole('region', { name: 'Editor for main.tex' });

test('the page area shows only the page; what Pages says is one indicator in the toolbar row', async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const { page, arrive } = await openPaper(browser, 'pages-quiet');
  const status = page.locator(PAGES_STATUS);

  // Built, the line map held back: the build has finished and the page is still to be matched to
  // it (before EXACT-WAIT the status said "Building…" here, after the build had finished).
  await expect(page.locator(`${GALLEY} .pg-mark`)).toHaveCount(4);
  await expect
    .poll(() => notThePage(page), { message: 'the page area, while the build is on its way' })
    .toEqual([]);
  await expect(status).toHaveText(BUILT, { timeout: 180_000 });
  await expect(status).toHaveAttribute('data-state', 'built');
  await expect(status).toHaveAttribute('role', 'status');
  await expect(status).toBeVisible();
  const openingScroll = () => pane(page).evaluate((el) => el.scrollTop);
  expect(await openingScroll(), 'the paper opens at the top of the pane').toBe(0);

  // Settled on the build: "Matches the PDF", in the toolbar row, and nothing on the page but it.
  const first = await arrive();
  await expect(status).toHaveText(MATCHES);
  await expect(status).toHaveAttribute('data-state', 'matches');
  expect(await openingScroll(), 'the first build leaves the paper at the top').toBe(0);
  expect(await notThePage(page), 'the page area, settled').toEqual([]);
  // The indicator is in the toolbar's row: as high as its tools, left of nothing on the page.
  const toolbar = page.getByRole('toolbar', { name: 'Editor tools' });
  const tools = (await toolbar.boundingBox())!;
  const shown = (await status.boundingBox())!;
  expect(shown.y).toBeGreaterThanOrEqual(tools.y);
  expect(shown.y + shown.height).toBeLessThanOrEqual(tools.y + tools.height);
  const sheet = (await page.locator(`${VIEW} .pg-sheet`).first().boundingBox())!;
  expect(shown.y + shown.height, 'the indicator is above the first sheet').toBeLessThanOrEqual(
    sheet.y,
  );

  // Scrolled down a page: the pages go under the toolbar, and nothing is drawn over them.
  await pane(page).evaluate((p) => p.scrollBy({ top: 900, behavior: 'instant' }));
  await expect.poll(() => pane(page).evaluate((p) => p.scrollTop)).toBeGreaterThan(400);
  expect(await notThePage(page), 'the page area, scrolled').toEqual([]);
  await expect(status).toBeInViewport();
  await test.step('Edit setup brings the preamble into view from the next page', async () => {
    await openDetails(page);
    await page.locator(PAGES_DETAILS).getByRole('button', { name: 'Edit setup' }).click();
    const field = page.getByRole('textbox', { name: 'LaTeX of paper setup' });
    await expect(field).toBeFocused();
    await expect(field).toBeInViewport({ ratio: 1 });
    const row = (await toolbar.boundingBox())!;
    expect((await field.boundingBox())!.y).toBeGreaterThanOrEqual(row.y + row.height);
    await field.press('Escape');
    await expect(field).toHaveCount(0);
  });
  await pane(page).evaluate((p) => p.scrollTo({ top: 0, behavior: 'instant' }));
  await atRest(page);

  // A mark is there under the pointer, in the margin, clear of the text.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const mark = page.locator(`${GALLEY} .pg-mark`).first();
  await expect(mark).toHaveAccessibleName('Label sec:intro. Edit');
  const text = (await page.locator(`${GALLEY} > p.pg-b`).first().boundingBox())!;
  const markBox = (await mark.boundingBox())!;
  expect(markBox.x + markBox.width, 'the mark is left of the text').toBeLessThanOrEqual(text.x);
  await mark.hover();
  await expect(mark).toHaveCSS('opacity', '1');
  await page.mouse.move(1, 1);
  await expect(mark).toHaveCSS('opacity', '0');

  // Use the node view's selection class and read the opacity in the task that removes it.
  await mark.evaluate((button) =>
    button.closest('.pg-nil')!.classList.add('ProseMirror-selectednode'),
  );
  await expect(mark).toHaveCSS('opacity', '1');
  const released = await mark.evaluate((button) => {
    const before = getComputedStyle(button).opacity;
    button.closest('.pg-nil')!.classList.remove('ProseMirror-selectednode');
    return [before, getComputedStyle(button).opacity];
  });
  expect(released, 'opacity before and immediately after deselection').toEqual(['1', '0']);

  await page.keyboard.press('Tab');
  await mark.focus();
  await expect(mark).toBeFocused();
  expect(await mark.evaluate((button) => button.matches(':focus-visible'))).toBe(true);
  await expect(mark).toHaveCSS('opacity', '1');
  const blurred = await mark.evaluate((button) => {
    const before = getComputedStyle(button).opacity;
    button.blur();
    return [before, getComputedStyle(button).opacity];
  });
  expect(blurred, 'opacity before and immediately after keyboard focus leaves').toEqual(['1', '0']);

  // The indicator is the toolbar's return stop when focus enters the paper's setup.
  const indicator = page.locator(`${PAGES_BAR} .pg-indicator`);
  const setup = page.locator(PAGES_DETAILS).getByRole('region', { name: 'Paper setup' });
  const editSetup = setup.getByRole('button', { name: 'Edit setup' });
  await toolbar.getByRole('button', { name: 'Pages', exact: true }).focus();
  await page.keyboard.press('End');
  await expect(indicator).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(setup).toContainText('article, 11pt');
  await page.keyboard.press('Tab');
  await expect(editSetup).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(indicator).toBeFocused();
  await expect(page.locator(PAGES_DETAILS)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator(PAGES_DETAILS)).toBeHidden();
  await expect(indicator).toBeFocused();

  await test.step('Escape closes details when a mouse click leaves focus in the text', async () => {
    const text = page.locator(GALLEY);
    for (const trigger of [status, indicator]) {
      await text.focus();
      // Safari does not move focus to toolbar controls on a click.
      await trigger.evaluate((button) => {
        button.addEventListener('mousedown', (e) => e.preventDefault(), { once: true });
      });
      await trigger.click();
      await expect(setup).toBeVisible();
      await expect(text).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(page.locator(PAGES_DETAILS)).toBeHidden();
      await expect(text).toBeFocused();
    }
  });

  // Where Find and Edit setup overlap, a click reaches the details action.
  await page.locator(GALLEY).focus();
  await page.keyboard.press('ControlOrMeta+f');
  const find = page.getByRole('search', { name: 'Find and replace in the text' });
  await expect(find.getByRole('searchbox', { name: 'Find' })).toBeFocused();
  await openDetails(page);
  const findBox = (await find.boundingBox())!;
  const editBox = (await editSetup.boundingBox())!;
  const left = Math.max(findBox.x, editBox.x);
  const right = Math.min(findBox.x + findBox.width, editBox.x + editBox.width);
  const top = Math.max(findBox.y, editBox.y);
  const bottom = Math.min(findBox.y + findBox.height, editBox.y + editBox.height);
  expect(right, 'Find overlaps the setup button horizontally').toBeGreaterThan(left);
  expect(bottom, 'Find overlaps the setup button vertically').toBeGreaterThan(top);
  await page.mouse.click((left + right) / 2, (top + bottom) / 2);
  const field = page.getByRole('textbox', { name: 'LaTeX of paper setup' });
  await expect(field).toBeFocused();
  await expect(page.locator(PAGES_DETAILS)).toBeHidden();
  await expect(indicator).toHaveAttribute('aria-expanded', 'false');
  await expect(find).toBeVisible();
  await expect(field).toHaveValue(/\\documentclass\[11pt\]\{article\}[\s\S]*\\begin\{document\}$/);
  await field.press('Escape');
  await expect(field).toHaveCount(0);
  await find.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(find).toBeHidden();

  // A key: the indicator says the text is ahead of the PDF (each state it shows is kept).
  await page.evaluate((STATUS) => {
    const el = document.querySelector(STATUS)!;
    const w = window as unknown as { __said: string[] };
    w.__said = [el.textContent ?? ''];
    new MutationObserver(() => w.__said.push(el.textContent ?? '')).observe(el, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  }, PAGES_STATUS);
  const para = page.locator(`${GALLEY} > p.pg-b`).filter({ hasText: 'Collaborative editors' });
  await para.click();
  await page.keyboard.press('End');
  await page.keyboard.type('!');
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __said: string[] }).__said))
    .toContain(AHEAD);
  expect(await notThePage(page), 'the page area, typing').toEqual([]);
  await arrive(first);
  await expect(status).not.toHaveText(/^$|Building…|Built\. Matching|ahead/);
  const words = await status.textContent();

  // A line made hidden: the paragraph's box held a row short of its text by a rule of the test's
  // (a rule: the editor puts back what is changed in its DOM). The page's check finds it and says
  // so on the page, for tests; the indicator does not tell the person, nor to reload.
  await para.evaluate((p) => {
    const nth = [...p.parentElement!.children].indexOf(p) + 1;
    const short = parseFloat(p.style.height) - parseFloat(getComputedStyle(p).lineHeight);
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(
      `.pg-galley:not(.pg-probe) > :nth-child(${nth}) { height: ${short}px !important }`,
    );
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    (window as unknown as { __short: CSSStyleSheet }).__short = sheet;
  });
  await page.mouse.move(640, 500);
  await page.mouse.wheel(0, 1);
  await expect(page.locator(ROOT)).toHaveAttribute('data-cover', '1', { timeout: 30_000 });
  await expect(page.locator(ROOT)).toHaveAttribute('data-hidden', /^A line is hidden on page 1: “/);
  await expect(status).toHaveText(words!);
  await expect(page.locator(PAGES_BAR)).not.toContainText(/hidden|Reload/);
  expect(await notThePage(page), 'the page area, a line hidden').toEqual([]);
  // A scroll invalidates the completed count while the line is still hidden.
  const cleared = await page.locator(ROOT).evaluate((root) => {
    document.dispatchEvent(new Event('scroll'));
    return [root.getAttribute('data-cover'), root.getAttribute('data-hidden')];
  });
  expect(cleared).toEqual([null, null]);
  await expect(page.locator(ROOT)).toHaveAttribute('data-cover', '1', { timeout: 30_000 });
  await page.evaluate(() => {
    const { __short } = window as unknown as { __short: CSSStyleSheet };
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sh) => sh !== __short);
  });
  await page.mouse.wheel(0, -1);
  await expect(page.locator(ROOT)).toHaveAttribute('data-cover', '0', { timeout: 30_000 });
  await expect(page.locator(ROOT)).not.toHaveAttribute('data-hidden', /./);

  await test.step('a held draft and its neighboring Undo leave room for Go to tools', async () => {
    await page.locator(`${GALLEY} .pw-m-i`).first().click();
    const formula = page.getByRole('textbox', { name: 'LaTeX of formula' });
    await expect(formula).toBeFocused();
    await formula.fill('\\frac{1}{');
    await clickAfter(page, GALLEY, 'Collaborative editors');
    const held = toolbar.getByRole('button', { name: '1 edit not saved' });
    await expect(held).toBeVisible();

    await page.setViewportSize({ width: 620, height: 900 });
    await expect(toolbar.getByRole('button', { name: 'More tools' })).toBeVisible();
    await clickAfter(page, GALLEY, 'Collaborative editors');
    const typed = ' with \\foo bar';
    await keysArrive(page, typed.length, () => page.keyboard.type(typed, { delay: 50 }));
    const undo = toolbar.getByRole('button', { name: 'Undo: remove \\foo' });
    await expect(undo).toBeVisible();
    const go = toolbar.getByRole('group', { name: 'Go to' });
    const find = go.getByRole('button', { name: 'Find and replace' });
    const show = go.getByRole('button', { name: 'Show in PDF' });
    for (const button of [find, show, held, undo]) await button.click({ trial: true });
    const goBox = (await go.boundingBox())!;
    expect((await held.boundingBox())!.x).toBeGreaterThanOrEqual(goBox.x + goBox.width);
  });
});

test('a poor look is said in the indicator’s details, in its words, not above the page', async ({
  browser,
}) => {
  test.setTimeout(360_000);
  // A class of the paper's own, which PaperWeave has never seen, and too few lines to confirm what
  // TeX said of its page: the look is approximate (D7), and that is said.
  const { page, email } = await person(browser, 'pages-quiet-look');
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/sign-in');
  await signIn(page, email);
  const files = [
    {
      path: 'quietnote.cls',
      text: '\\NeedsTeXFormat{LaTeX2e}\n\\ProvidesClass{quietnote}\n\\LoadClass[11pt]{article}\n',
    },
    {
      path: 'main.tex',
      text: '\\documentclass{quietnote}\n\\begin{document}\nA short paper, set in a class of its own, of a few lines only.\n\\end{document}\n',
    },
  ];
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Quiet look ${run}.zip`);
  writeFileSync(
    zip,
    await writeZip(files.map((f) => ({ path: f.path, bytes: Buffer.from(f.text) }))),
  );
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  const build = await waitForBuild(async () => (await builds(page)).latest);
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
  await atRest(page);

  const note = 'Approximate layout: this paper has too few lines to measure its page from.';
  // Not on the page area, at all.
  expect(await notThePage(page), 'the page area').toEqual([]);
  await expect(page.locator(VIEW)).not.toContainText(note);
  // The indicator says the page is approximate, in the words the status said on main (the look,
  // and the paragraph it may break otherwise); the dot says its details hold a note, and they say
  // why, in the note's words, and list the look as one of the parts.
  await expect(page.locator(PAGES_STATUS)).toHaveText(
    'Approximate: 2 parts of this page aren’t drawn as in the PDF.',
  );
  await expect(page.locator(PAGES_STATUS)).toHaveAttribute('data-state', 'approximate');
  // The row may have room for only its start; the whole of it is its title.
  await expect(page.locator(PAGES_STATUS)).toHaveAttribute(
    'title',
    'Approximate: 2 parts of this page aren’t drawn as in the PDF.',
  );
  await expect(page.locator(`${PAGES_BAR} .pg-indicator`)).toHaveAccessibleName(
    'Pages details, with a note',
  );
  await openDetails(page);
  await expect(page.locator(`${PAGES_DETAILS} .pages-note`)).toHaveText(note);
  const parts = page.locator(`${PAGES_DETAILS} .pg-unlike li`);
  await expect(parts).toHaveCount(2);
  await expect(parts.filter({ hasText: 'The paper’s look:' })).toHaveText(
    `The paper’s look: ${note}`,
  );
});

test('the line map waits for the next fresh build', async () => {
  const results = [
    { id: 'already-used', status: 'succeeded', stale: false },
    { id: 'stale', status: 'succeeded', stale: true },
    { id: '', status: 'succeeded', stale: false },
    { id: 'fresh', status: 'running', stale: false },
    { id: 'fresh', status: 'succeeded', stale: false },
  ];
  const build = await waitForBuild(async () => results.shift() ?? null, 'already-used');
  expect(build).toBe('fresh');
});

test('the zero-hidden guard waits for a completed clear check', async ({ page }) => {
  await page.setContent('<div data-testid="pages-view"><div class="pg-root"></div></div>');
  const root = page.locator(ROOT);
  await expect(root).toHaveCount(1);
  const rejectsCover = /data-cover="0"[\s\S]*unexpected value/;
  const options = { timeout: 1000 };
  // An invalidated check has no attributes yet.
  await expect(expectNoHiddenRows(page, options)).rejects.toThrow(rejectsCover);

  await root.evaluate((el) => {
    el.setAttribute('data-cover', '1');
    el.setAttribute('data-hidden', 'A line is hidden on page 1: “A short row”.');
  });
  await expect(expectNoHiddenRows(page, options)).rejects.toThrow(rejectsCover);

  await root.evaluate((el) => {
    el.setAttribute('data-cover', '0');
    el.removeAttribute('data-hidden');
  });
  await expectNoHiddenRows(page);
});

test('the feel recorder counts an idle margin mark and exempts the selected mark', async ({
  page,
}) => {
  await page.setContent(`
    <div data-testid="pages-view">
      <div class="pg-root" style="position:relative;width:200px;height:200px">
        <div class="pg-sheet" data-page="1" style="position:absolute;inset:0"></div>
        <div class="pg-galley" style="position:absolute;inset:40px" contenteditable="true">
          <div class="pw-atom pg-nil" contenteditable="false">
            <button class="pg-mark" aria-label="A label" type="button"
              style="position:absolute;left:-20px;width:16px;height:16px">¶</button>
          </div>
        </div>
      </div>
    </div>`);
  await page.mouse.move(0, 0);
  await page.evaluate(installRecorder);
  const read = async () =>
    foreign(
      await page.evaluate(() =>
        (window as unknown as { __feel: RecorderApi }).__feel.snapshot('margin mark'),
      ),
    );
  expect(await read()).toEqual(['p1 a mark in the margin: "A label"']);
  await page
    .locator('.pg-nil')
    .evaluate((block) => block.classList.add('ProseMirror-selectednode'));
  expect(await read()).toEqual([]);
});
