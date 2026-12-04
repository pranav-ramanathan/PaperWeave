// Find and replace in the source editor: finding text the editor has not drawn, replacing it for
// everyone as one undo step, and a reviewer who can look but not change. Needs the services in
// infra/compose.yaml and the sync server.
import { expect, type Page, test } from '@playwright/test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readZip, writeZip } from '../../packages/server/src/archive';
import {
  audit,
  clickAfter,
  emailedLink,
  joinPaper,
  person,
  run,
  showSource,
  showVisual,
  signIn,
  typingSaved,
} from './helpers';
import { importZip, openOverview } from './start';

const LINES = 400;
const COLOUR = [100, 200, 300];
/** A file longer than the editor can draw at once: the far word is line 380, the near one line 3. */
function longFile() {
  const lines = ['\\documentclass{article}', '\\begin{document}', 'needle-near is here.'];
  for (let n = lines.length + 1; n <= LINES; n++) {
    lines.push(
      n === 380
        ? 'needle-far is here.'
        : COLOUR.includes(n)
          ? `The colour of line ${n}.`
          : `Filler sentence number ${n} of the paper.`,
    );
  }
  lines.push('\\end{document}', '');
  return lines.join('\n');
}

const source = (page: Page) => page.locator('.editor .cm-content');
const panel = (page: Page) => page.locator('.editor .cm-search');
const findBox = (page: Page) => page.getByRole('textbox', { name: 'Find' });

async function importLong(page: Page, who: string) {
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Find ${who} ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(longFile()) }]));
  await page.goto('/sign-in');
  await signIn(page, `${who}-${run}@example.org`);
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await showSource(page);
  await expect(source(page)).toContainText('needle-near');
}

async function invite(owner: Page, who: { page: Page; email: string }, role: string) {
  await openOverview(owner);
  await owner.getByLabel('Their email address').fill(who.email);
  await owner.getByLabel('Their role').selectOption(role);
  await owner.getByRole('button', { name: 'Send invitation' }).click();
  await expect(owner.getByRole('status')).toContainText(who.email);
  await who.page.goto(await emailedLink(who.email, '/invitations/'));
  await signIn(who.page, who.email);
  await joinPaper(who.page);
  await who.page.getByRole('link', { name: 'main.tex' }).first().click();
  await showSource(who.page);
  await expect(source(who.page)).toContainText('needle-near');
}

/** The whole text, read by scrolling the editor through the file, since it draws only part. */
async function wholeText(page: Page) {
  return page.locator('.editor .cm-scroller').evaluate(async (scroller) => {
    const seen = new Map<string, string>();
    scroller.scrollTop = 0;
    for (let guard = 0; guard < 400; guard++) {
      await new Promise((r) => setTimeout(r, 60));
      for (const line of scroller.querySelectorAll('.cm-line')) {
        const copy = line.cloneNode(true) as HTMLElement;
        for (const c of copy.querySelectorAll('.cm-ySelectionCaret')) c.remove();
        const text = copy.textContent ?? '';
        const n = /number (\d+)|line (\d+)|needle-(near|far)/.exec(text);
        seen.set(n ? n[0] : text, text);
      }
      const before = scroller.scrollTop;
      scroller.scrollTop += 300;
      if (scroller.scrollTop === before) break;
    }
    scroller.scrollTop = 0;
    return [...seen.values()].join('\n');
  });
}
const count = (text: string, word: string) => text.split(word).length - 1;

test('finds text that is not drawn', async ({ browser }) => {
  test.setTimeout(180_000);
  const owner = await person(browser, 'find-owner');
  await importLong(owner.page, 'find-owner');
  const page = owner.page;

  // The editor draws only the lines near the window, which is why the browser's own find cannot.
  await expect(source(page)).not.toContainText('needle-far');

  await source(page).click();
  await page.keyboard.press('ControlOrMeta+f');
  await expect(findBox(page)).toBeFocused();
  await findBox(page).pressSequentially('needle-far');
  await page.keyboard.press('Enter');
  await expect(source(page)).toContainText('needle-far');
  await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('needle-far');

  // Previous and next keep working from the keyboard.
  await page.keyboard.press('Shift+Enter');
  await expect(source(page)).toContainText('needle-far');
  await page.keyboard.press('F3');
  await expect(source(page)).toContainText('needle-far');
});

/** The panel reads its field on keyup and change, so a value is typed, not filled. */
async function typeFind(page: Page, text: string) {
  await findBox(page).clear();
  await findBox(page).pressSequentially(text);
}

test('source find is literal: a backslash is not an escape', async ({ browser }) => {
  test.setTimeout(180_000);
  const { page, email } = await person(browser, 'find-literal');
  const main = [
    '\\documentclass{article}',
    '\\newcommand{\\x}{y}',
    '\\begin{document}',
    '\\textbf{One} and \\textbf{Two} and \\textbf{Three}.',
    'See Theorem~\\ref{a} and Figure~\\ref{b}.',
    'PLACEHOLDER and PLACEHOLDER.',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Find literal ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await showSource(page);
  await expect(source(page)).toContainText('PLACEHOLDER');

  await source(page).click();
  await page.keyboard.press('ControlOrMeta+f');
  const matches = page.locator('.editor .cm-content .cm-searchMatch');
  // \r, \n and \t in a plain search are the letters themselves, not a return, a line break or a tab.
  for (const [word, n] of [
    ['PLACEHOLDER', 2],
    ['\\ref{', 2],
    ['\\newcommand', 1],
    ['\\textbf', 3],
  ] as const) {
    await typeFind(page, word);
    await expect(matches).toHaveCount(n);
  }

  // The options still work: match case, and a regular expression.
  await typeFind(page, '\\TEXTBF');
  await expect(matches).toHaveCount(3);
  await panel(page).getByRole('checkbox', { name: 'Match case' }).check();
  await expect(matches).toHaveCount(0);
  await panel(page).getByRole('checkbox', { name: 'Match case' }).uncheck();
  await panel(page).getByRole('checkbox', { name: 'Regular expression' }).check();
  await typeFind(page, '\\\\(newcommand|textbf)');
  await expect(matches).toHaveCount(4);
  await typeFind(page, '\\\\ref\\{');
  await expect(matches).toHaveCount(2);
  await panel(page).getByRole('checkbox', { name: 'Regular expression' }).uncheck();

  // Replace all with text that holds \ref, \n and \t: those characters, and no line break.
  const replacement = 'Theorem~\\ref{thm:bound}.\\n\\t';
  await typeFind(page, 'PLACEHOLDER');
  await page.getByRole('textbox', { name: 'Replace' }).pressSequentially(replacement);
  await page.getByRole('button', { name: 'Replace all' }).click();
  await typingSaved(page);

  await openOverview(page);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: 'Download ZIP' }).click(),
  ]);
  const back = await readZip(readFileSync(await download.path()));
  const saved = Buffer.from(back.entries.find((e) => e.path === 'main.tex')!.bytes).toString();
  expect(saved).toBe(
    main.replace('PLACEHOLDER and PLACEHOLDER', `${replacement} and ${replacement}`),
  );
  expect(saved).toContain('Theorem~\\ref{thm:bound}.\\n\\t and ');
});

test('replace all is shared, saved and one undo step', async ({ browser }) => {
  test.setTimeout(240_000);
  const owner = await person(browser, 'find-rep-owner');
  const editor = await person(browser, 'find-rep-editor');
  await importLong(owner.page, 'find-rep-owner');
  await invite(owner.page, editor, 'editor');
  await owner.page.getByRole('link', { name: 'main.tex' }).first().click();
  await showSource(owner.page);
  await expect(source(owner.page)).toContainText('needle-near');
  const page = owner.page;

  await source(page).click();
  await page.keyboard.press('ControlOrMeta+f');
  await findBox(page).pressSequentially('colour');
  await page.getByRole('textbox', { name: 'Replace' }).pressSequentially('color');
  await page.getByRole('button', { name: 'Replace all' }).click();
  await typingSaved(page);

  const here = await wholeText(page);
  expect(count(here, 'color')).toBe(3);
  expect(count(here, 'colour')).toBe(0);
  const there = await wholeText(editor.page);
  expect(count(there, 'color')).toBe(3);
  expect(count(there, 'colour')).toBe(0);

  // Saved: the other person's page, loaded afresh, has the new text.
  await editor.page.reload();
  await showSource(editor.page);
  await expect(source(editor.page)).toContainText('needle-near');
  const saved = await wholeText(editor.page);
  expect(count(saved, 'color')).toBe(3);
  expect(count(saved, 'colour')).toBe(0);

  // One Ctrl+Z takes all three back, here and for the other person.
  await source(page).click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect
    .poll(async () => count(await wholeText(page), 'colour'), { timeout: 20_000 })
    .toBe(3);
  expect(count(await wholeText(page), 'color')).toBe(0);
  await expect
    .poll(async () => count(await wholeText(editor.page), 'colour'), { timeout: 20_000 })
    .toBe(3);
});

test('a reviewer finds but cannot replace', async ({ browser }) => {
  test.setTimeout(240_000);
  const owner = await person(browser, 'find-rev-owner');
  const reviewer = await person(browser, 'find-rev-reviewer');
  await importLong(owner.page, 'find-rev-owner');
  await invite(owner.page, reviewer, 'reviewer');
  const page = reviewer.page;

  await source(page).click();
  await page.keyboard.press('ControlOrMeta+f');
  await expect(findBox(page)).toBeFocused();
  await expect(page.getByRole('textbox', { name: 'Replace' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Replace all' })).toHaveCount(0);
  await findBox(page).pressSequentially('needle-far');
  await page.keyboard.press('Enter');
  await expect(source(page)).toContainText('needle-far');
  // Nothing was replaced.
  const text = await wholeText(page);
  expect(count(text, 'colour')).toBe(3);
  expect(count(text, 'color')).toBe(0);
});

test('the button, Escape and the audit', async ({ browser }) => {
  test.setTimeout(180_000);
  const owner = await person(browser, 'find-keys-owner');
  await importLong(owner.page, 'find-keys-owner');
  const page = owner.page;

  await page.getByRole('button', { name: 'Find and replace' }).click();
  await expect(findBox(page)).toBeFocused();
  await audit(page, 'source view with find open');
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => !!document.activeElement?.closest('.cm-content')))
    .toBe(true);

  // The visual view has its own find bar now, from the same button and key, and no source panel.
  await showVisual(page);
  await expect(page.getByRole('button', { name: 'Find and replace' })).toHaveCount(1);
  await page.locator('.editor .visual .ProseMirror').click();
  await page.keyboard.press('ControlOrMeta+f');
  await expect(page.getByRole('search', { name: 'Find and replace in the text' })).toBeVisible();
  await expect(panel(page)).toHaveCount(0);
});

test('find and replace in the visual view', async ({ browser }) => {
  test.setTimeout(150_000);
  const { page, email } = await person(browser, 'find-visual');
  const main = [
    '\\documentclass{article}',
    '\\begin{document}',
    'The colour of the sky.',
    '',
    'The Colour of the sea, and the colour of sand.',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Find visual ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  const visual = page.locator('.editor .visual .ProseMirror');
  await expect(visual).toContainText('colour of sand.');
  await clickAfter(page, '.editor .visual .ProseMirror', 'sky.');

  // Mod-f opens the bar, on its Find field.
  await page.keyboard.press('ControlOrMeta+f');
  const bar = page.getByRole('search', { name: 'Find and replace in the text' });
  await expect(bar).toBeVisible();
  const field = bar.getByRole('searchbox', { name: 'Find' });
  await expect(field).toBeFocused();
  await page.keyboard.type('colour');
  await expect(bar).toContainText('of 3');
  // Enter goes on to the next, and round; Shift+Enter back.
  await page.keyboard.press('Enter');
  const at = async () => Number(/(\d+) of 3/.exec((await bar.textContent()) ?? '')?.[1]);
  const first = await at();
  await page.keyboard.press('Enter');
  await expect.poll(at).toBe((first % 3) + 1);
  await page.keyboard.press('Shift+Enter');
  await expect.poll(at).toBe(first);
  // Match case leaves out "Colour".
  await bar.getByRole('checkbox', { name: 'Match case' }).check();
  await expect(bar).toContainText('of 2');
  await bar.getByRole('checkbox', { name: 'Match case' }).uncheck();
  await expect(bar).toContainText('of 3');
  await audit(page, 'the find bar of the visual view');

  // LaTeX is not put in from here: said so, and nothing changes.
  const replacement = bar.getByRole('textbox', { name: 'Replace' });
  await replacement.fill('\\emph{hue}');
  await bar.getByRole('button', { name: 'Replace all' }).click();
  await expect(bar).toContainText('Replace with plain words here.');
  await expect(visual).toContainText('The colour of the sky.');

  // Plain words: every match is replaced, for the file.
  await replacement.fill('color');
  await bar.getByRole('button', { name: 'Replace all' }).click();
  await expect(bar).toContainText('Replaced 3.');
  await expect(bar).toContainText('No matches');
  await expect(visual).not.toContainText(/colour/i);

  // Escape puts the bar away and gives the keyboard back to the text. (Replace all is disabled
  // once nothing matches, which drops the keyboard: the field is focused again first.)
  await field.focus();
  await page.keyboard.press('Escape');
  await expect(bar).toBeHidden();
  await expect(visual).toBeFocused();
  await expect(page.getByRole('region', { name: /^Editor for/ }).getByRole('status')).toHaveText(
    'All edits saved.',
  );
  await showSource(page);
  await expect(source(page)).toContainText('The color of the sky.');
  await expect(source(page)).toContainText('The color of the sea, and the color of sand.');
});
