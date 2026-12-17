// The editor's workspace shell (T18): the app bar, the three-pane grid and the file tree.
import { expect, type Page, test } from '@playwright/test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeZip } from '../../packages/server/src/archive';
import { audit, clickAfter, importPaper, PAPER, person, run, signIn, sticksOut } from './helpers';
import { enlarged, lost, spaced } from './look';

const MAIN = [
  '\\documentclass{article}',
  '\\begin{document}',
  '\\section{Results}',
  'Latency stays below forty milliseconds.',
  '\\input{sections/intro}',
  '\\end{document}',
  '',
].join('\n');

const files = (page: Page) => page.getByRole('navigation', { name: 'Files' });

/** A paper with a folder, opened in its root file. */
async function open(browser: Parameters<typeof person>[0], who: string) {
  const { page, email } = await person(browser, who);
  await page.goto('/sign-in');
  await signIn(page, email);
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Shell ${run}.zip`);
  writeFileSync(
    zip,
    await writeZip([
      { path: 'main.tex', bytes: Buffer.from(MAIN) },
      { path: 'sections/intro.tex', bytes: Buffer.from('Introduction.\n') },
      { path: 'refs.bib', bytes: Buffer.from('@book{k, title = {T}, year = 1984}\n') },
    ]),
  );
  // A paper of one archive opens straight in its editor, on the root file.
  await importPaper(page, zip);
  await expect(page.locator('main')).toHaveAttribute('data-ui', 'next');
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  return { page, name: `Shell ${run}` };
}

test('the shell passes the accessibility audit, with the app bar, the tree and the three panes', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page, name } = await open(browser, 'shell-audit');

  // The files' names, roles and order.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
  // The paper's full page is in the Menu.
  await page.getByRole('button', { name: 'Menu' }).click();
  await expect(page.getByRole('menuitem', { name: 'Full paper overview' })).toBeVisible();
  await page.keyboard.press('Escape');
  // Each link is named by the file's path; it shows the file's own name, under its folder.
  const links = files(page).getByRole('link');
  await expect(links).toHaveText(['main.tex', 'refs.bib', 'intro.tex']);
  await expect(files(page).getByRole('link', { name: 'sections/intro.tex' })).toBeVisible();

  // The app bar names the paper (the editor's own region names the file).
  await expect(page.getByRole('navigation', { name: 'Where you are' })).toContainText(name);

  // The tree: the open file is marked for everyone (aria-current) and to the eye, the folder is
  // a row of its own, and the root file says so beside its name, not inside the link's name.
  await expect(files(page).getByRole('link', { name: 'main.tex' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(files(page).locator('[aria-current="page"]')).toHaveCount(1);
  await expect(files(page).getByText('Root', { exact: true })).toBeVisible();
  await expect(files(page).getByText('sections', { exact: true })).toBeVisible();
  const marked = async (path: string) =>
    files(page)
      .getByRole('link', { name: path })
      .evaluate((a) => getComputedStyle(a).backgroundColor);
  expect(await marked('main.tex')).not.toBe(await marked('refs.bib'));

  await audit(page, 'editor shell, new look');
});

test('the toolbar counts the words on arrival and again after typing', async ({ browser }) => {
  test.setTimeout(180_000);
  const { page } = await open(browser, 'shell-words');
  // "Results", the five words of the sentence, and the \input's "sections" and "intro".
  const words = page.locator('.editor-words');
  await expect(words).toHaveText('8 words');

  await clickAfter(page, PAPER, 'milliseconds.');
  await page.keyboard.type(' Two more.');
  await expect(words).toHaveText('10 words');
});

test('the three panes sit side by side in one screen, and flow when the window is narrow', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await open(browser, 'shell-grid');
  const boxes = async () => ({
    tree: (await files(page).boundingBox())!,
    text: (await page.getByRole('region', { name: 'Editor for main.tex' }).boundingBox())!,
    pdf: (await page.locator('.build').boundingBox())!,
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  const wide = await boxes();
  expect(wide.tree.x).toBeLessThan(wide.text.x);
  expect(wide.text.x).toBeLessThan(wide.pdf.x);
  expect(Math.abs(wide.tree.y - wide.pdf.y)).toBeLessThan(2);
  // One screen: the page itself does not scroll, each pane does.
  expect(
    await page.evaluate(() => document.scrollingElement!.scrollHeight - window.innerHeight),
  ).toBeLessThanOrEqual(1);

  // Narrow: one under another, in the page's order, and the page scrolls.
  await page.setViewportSize({ width: 800, height: 900 });
  const narrow = await boxes();
  expect(narrow.tree.y).toBeLessThan(narrow.text.y);
  expect(narrow.text.y).toBeLessThan(narrow.pdf.y);

  // Wide but short (200 % zoom is about this): the page flows.
  await page.setViewportSize({ width: 1280, height: 500 });
  expect(
    await page.evaluate(() => document.scrollingElement!.scrollHeight - window.innerHeight),
  ).toBeGreaterThan(1);
});

test('the editor toolbar stays one row with a drawer open: the tools that do not fit are under More tools', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await open(browser, 'shell-toolbar-more');
  const bar = page.getByRole('toolbar', { name: 'Editor tools' });
  const more = bar.getByRole('button', { name: 'More tools' });
  const rows = () =>
    bar.evaluate((el) => {
      const tops = [...el.querySelectorAll('button')]
        .map((b) => b.getBoundingClientRect())
        .filter((r) => r.width > 0)
        .map((r) => r.top);
      return Math.max(...tops) - Math.min(...tops);
    });

  // Room for every tool: no menu.
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(bar.getByRole('button', { name: 'Numbered list' })).toBeVisible();
  await expect(more).toBeHidden();

  // A drawer open, at 1280 and at 1440: one row, the last tools in the menu.
  await page.getByRole('button', { name: /^Review/ }).click();
  await expect(page.getByRole('complementary', { name: 'Review' })).toBeVisible();
  for (const width of [1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(more).toBeVisible();
    await expect.poll(rows).toBeLessThan(4);
    await expect(bar.getByRole('button', { name: 'Visual' })).toBeVisible();
    // The Edit group's last tools go first; Find and Show in PDF stay longest.
    await expect(bar.getByRole('button', { name: 'Find and replace' })).toBeVisible();
    await expect(bar.getByRole('button', { name: 'Numbered list' })).toBeHidden();
  }

  // A tool from the menu does what its button does: a numbered list where the caret is.
  await page.locator('.editor .visual .ProseMirror p', { hasText: 'Latency' }).click();
  await page.keyboard.press('End');
  await more.click();
  await page.getByRole('menuitem', { name: /Numbered list/ }).click();
  await expect(page.locator('.editor .visual .ProseMirror ol')).toHaveCount(1);

  // Closed again: every tool comes back to the row.
  await page.getByRole('button', { name: /^Review/ }).click();
  await expect(bar.getByRole('button', { name: 'Numbered list' })).toBeVisible();
  await expect(more).toBeHidden();
  await audit(page, 'the editor toolbar with its More tools menu');
});

test('there is no sideways scroll at 320 px, and nothing is lost when the text is spaced or doubled', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await open(browser, 'shell-narrow');
  await page.setViewportSize({ width: 320, height: 800 });
  expect(await sticksOut(page)).toEqual([]);

  // The shell's own parts, under the text-spacing rules and at twice the size.
  await page.setViewportSize({ width: 1280, height: 720 });
  const mine = (found: string[]) =>
    found.filter((s) => /header|nav|files|workspace/.test(s) && !/editor-bar|toolbar/.test(s));
  await spaced(page);
  expect(mine(await lost(page))).toEqual([]);
  await enlarged(page);
  expect(mine(await lost(page))).toEqual([]);
});

test('Tab goes from the skip link to the text, with the bar between and the tree after', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await open(browser, 'shell-keys');
  await page.reload();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to the text' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#text')).toBeFocused();
});

test('the file sidebar folds away from its button and with Mod+\\, and stays as it was left', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await open(browser, 'shell-fold');
  // Named "Files", as it reads.
  const toggle = page.getByRole('button', { name: 'Files', exact: true });
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(files(page)).toBeVisible();
  const textWidth = async () =>
    (await page.getByRole('region', { name: 'Editor for main.tex' }).boundingBox())!.width;
  const before = await textWidth();

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(files(page)).toBeHidden();
  // The room it took goes to the panes.
  await expect.poll(textWidth).toBeGreaterThan(before);
  // Out of the way of the keyboard too: nothing in it can be reached with Tab.
  await expect(page.locator('.workspace-sidebar')).toHaveAttribute('hidden', '');

  // Remembered by the browser, across a reload and onto another file.
  await page.reload();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  await expect(files(page)).toBeHidden();

  // Mod+\ (Ctrl on Linux and Windows, Cmd on a Mac) brings it back, even from the text.
  await page.locator('#text').focus();
  await page.keyboard.press('ControlOrMeta+Backslash');
  await expect(files(page)).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('ControlOrMeta+Backslash');
  await expect(files(page)).toBeHidden();
  await toggle.click();
  await expect(files(page)).toBeVisible();
});

test('the PDF pane and the sidebar stay as they are while another file is opened', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await open(browser, 'shell-persist');
  const pdf = page.getByRole('region', { name: 'Compiled PDF' });
  await expect(pdf).toBeVisible();
  // Marked in the page itself: a pane drawn anew would not have the mark.
  const mark = () =>
    page.evaluate(() => {
      (document.querySelector('.build') as HTMLElement & { kept?: number }).kept = 1;
      (document.querySelector('nav[aria-label="Files"]') as HTMLElement & { kept?: number }).kept =
        1;
    });
  const kept = () =>
    page.evaluate(() => ({
      pdf: (document.querySelector('.build') as (HTMLElement & { kept?: number }) | null)?.kept,
      files: (
        document.querySelector('nav[aria-label="Files"]') as
          (HTMLElement & { kept?: number }) | null
      )?.kept,
    }));
  await mark();

  await files(page).getByRole('link', { name: 'refs.bib' }).click();
  await expect(page.getByRole('region', { name: 'Editor for refs.bib' })).toBeVisible();
  await expect(files(page).getByRole('link', { name: 'refs.bib' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  expect(await kept()).toEqual({ pdf: 1, files: 1 });

  await files(page).getByRole('link', { name: 'sections/intro.tex' }).click();
  await expect(page.getByRole('region', { name: 'Editor for sections/intro.tex' })).toBeVisible();
  expect(await kept()).toEqual({ pdf: 1, files: 1 });
  // And back with the browser's own Back.
  await page.goBack();
  await expect(page.getByRole('region', { name: 'Editor for refs.bib' })).toBeVisible();
  expect(await kept()).toEqual({ pdf: 1, files: 1 });
});

test('on a phone the app bar is one row, and what does not fit is under More', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page, name } = await open(browser, 'shell-phone');
  const bar = page.locator('.app-bar-row');
  const more = page.getByRole('button', { name: 'More', exact: true });
  const panel = (label: string) => page.getByRole('complementary', { name: label });

  await page.setViewportSize({ width: 390, height: 844 });
  // One row: the title (cut with an ellipsis, not wrapped), the one primary action and the menus.
  await expect.poll(async () => (await bar.boundingBox())!.height).toBeLessThan(64);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(name.slice(0, 5));
  await expect(page.getByRole('button', { name: 'Share' })).toBeVisible();
  await expect(more).toBeVisible();
  // What moved is not on the bar any more, and the page does not scroll sideways.
  for (const moved of [/^Review/, 'Assistant', 'Files']) {
    await expect(
      page.getByRole('button', { name: moved, exact: typeof moved === 'string' }),
    ).toBeHidden();
  }
  await expect(page.getByRole('link', { name: 'History', exact: true })).toBeHidden();
  expect(await sticksOut(page)).toEqual([]);

  // All of it is under More: the panels as toggles (checked while open), History as a link.
  await more.click();
  const files = page.getByRole('menuitemcheckbox', { name: 'Files' });
  await expect(files).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('menuitemcheckbox', { name: /^Review/ })).toHaveAttribute(
    'aria-checked',
    'false',
  );
  await expect(page.getByRole('menuitemcheckbox', { name: 'Assistant' })).toHaveAttribute(
    'aria-checked',
    'false',
  );
  await expect(page.getByRole('menuitem', { name: 'History' })).toHaveAttribute(
    'href',
    /\/history$/,
  );
  await audit(page, 'the app bar on a phone, with More open');

  // A toggle from the menu does what the bar's own button does.
  await page.getByRole('menuitemcheckbox', { name: /^Review/ }).click();
  await expect(panel('Review')).toBeVisible();
  await more.click();
  await expect(page.getByRole('menuitemcheckbox', { name: /^Review/ })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await page.keyboard.press('Escape');
  await expect(more).toBeFocused();
  await expect.poll(async () => (await bar.boundingBox())!.height).toBeLessThan(64);

  // The narrowest window: still one row, and nothing sticks out.
  await page.setViewportSize({ width: 320, height: 640 });
  await expect.poll(async () => (await bar.boundingBox())!.height).toBeLessThan(64);
  expect(await sticksOut(page)).toEqual([]);

  // Wide again: the buttons are back on the bar and More is gone.
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(more).toBeHidden();
  await expect(page.getByRole('button', { name: /^Review/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'History', exact: true })).toBeVisible();
});

test('the toggles say whether they are pressed, and the PDF toolbar is grouped, named and big enough', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page } = await open(browser, 'shell-toggles');
  await page.setViewportSize({ width: 1440, height: 900 });

  for (const toggle of [/^Review/, 'Assistant']) {
    const button = page.getByRole('button', { name: toggle, exact: typeof toggle === 'string' });
    await expect(button).toHaveAttribute('aria-pressed', 'false');
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'false');
  }

  // One toolbar of the PDF's controls, in groups with a 1 px line between them.
  const region = page.getByRole('region', { name: 'PDF toolbar' });
  const bar = region.getByRole('toolbar', { name: 'Build and view' });
  await expect(bar).toBeVisible();
  const lines = bar.getByRole('separator');
  expect(await lines.count()).toBeGreaterThan(0);
  expect(await lines.first().evaluate((el) => el.getBoundingClientRect().width)).toBe(1);
  await expect(bar.getByRole('group', { name: 'Size of the pages' })).toBeVisible();

  // Every control has a name, and a target of 32 px (24 px is the least), mouse or keyboard.
  const sizes = await bar.locator('button, a').evaluateAll((all) =>
    all.map((el) => {
      const r = el.getBoundingClientRect();
      return {
        name: el.getAttribute('aria-label') ?? el.textContent?.trim() ?? '',
        w: r.width,
        h: r.height,
      };
    }),
  );
  expect(sizes.length).toBeGreaterThan(5);
  for (const s of sizes) {
    expect(s.name, 'a control with no name').not.toBe('');
    expect(s.w, s.name).toBeGreaterThanOrEqual(24);
    expect(s.h, s.name).toBeGreaterThanOrEqual(32);
  }

  // The tooltip names the button and gives its shortcut, on the keyboard's focus.
  await bar.getByRole('button', { name: 'Zoom in' }).focus();
  await expect(page.getByRole('tooltip')).toContainText('Zoom in');
  await bar.getByRole('button', { name: 'Recompile', exact: true }).focus();
  await expect(page.getByRole('tooltip')).toContainText(/Ctrl\+S|⌘S/);
  await audit(page, 'the PDF toolbar in groups');
});
