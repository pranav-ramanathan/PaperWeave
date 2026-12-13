// Pages, footnotes as editable content (P27): a double click on a footnote's mark opens its note
// under the mark's line, where it is typed in like the paragraph's words. Each key is saved as only
// the note's bytes; Escape goes back to the text beside the mark; deleting the mark takes exactly
// its `\footnote{…}`, said, and one undo brings it back. The bytes checked are the paper's own, as
// its export gives them once the editor says they are saved. Runs only where the web server was
// started with PAGES=1 (README.md, "Test slots").
import { expect, type Page, test } from '@playwright/test';
import { readZip } from '../../packages/server/src/archive';
import { atRest, PAGES_SAID, person, run } from './helpers';
import { lookHeldPaper } from './pages-drawn';
import { signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');
test.use({ viewport: { width: 1280, height: 900 } });

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;
const SAID = PAGES_SAID;

const NOTE = '\\footnote{Counts are from the morning walk.}';
const MAIN = [
  '\\documentclass[11pt]{article}',
  '\\begin{document}',
  '',
  `Birds were counted at the site.${NOTE} Every visit was logged in the same book.`,
  '',
  'Later visits are in the second book.',
  '',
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

test("a footnote's note is typed in as text, and its mark deleted takes exactly its \\footnote{…}", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-footnotes');
  await signInWithPaper(page, email, `Pages footnotes ${run}`, [{ path: 'main.tex', text: MAIN }]);
  await expect(page.locator(GALLEY)).toContainText('Later visits');
  await atRest(page);
  expect(await exported(page)).toBe(MAIN);

  // The mark in the paragraph: a double click opens its note, in words, with the keyboard in it.
  const mark = page.locator(`${GALLEY} .pw-c.pw-c-sup`);
  await expect(mark).toHaveCount(1);
  await mark.dblclick();
  const note = page.getByRole('textbox', { name: /^Footnote / });
  await expect(note).toBeVisible();
  await expect(note).toBeFocused();
  await expect(note).toHaveText('Counts are from the morning walk.');
  // Under the mark's line, not over it.
  const markBox = (await mark.boundingBox())!;
  expect((await note.boundingBox())!.y).toBeGreaterThan(markBox.y);

  // Typed at its end: saved as only the note's bytes, key by key.
  await page.keyboard.type(' Typed 100% here.');
  const typed = MAIN.replace(
    NOTE,
    '\\footnote{Counts are from the morning walk. Typed 100\\% here.}',
  );
  await savedAs(page, typed);
  await expect(note).toHaveText('Counts are from the morning walk. Typed 100% here.');
  // A word deleted in the middle of the note: only its bytes go.
  for (let i = 0; i < ' here.'.length; i++) await page.keyboard.press('ArrowLeft');
  for (let i = 0; i < ' 100%'.length; i++) await page.keyboard.press('Backspace');
  const shorter = typed.replace(' 100\\%', '');
  await savedAs(page, shorter);
  await expect(note).toHaveText('Counts are from the morning walk. Typed here.');
  // Escape goes back to the text, beside the mark.
  await page.keyboard.press('Escape');
  await expect(note).toHaveCount(0);
  await expect(page.locator(GALLEY)).toBeFocused();
  expect(await exported(page)).toBe(shorter);

  // The caret is just after the mark: Backspace selects it and says so.
  const selected = /^Footnote .+ selected; Backspace again to delete it\.$/;
  await page.keyboard.press('Backspace');
  await expect(page.locator(SAID)).toHaveText(selected);
  expect(await exported(page)).toBe(shorter);
  // Enter on the selected mark opens its note too; Enter in it would end the footnote's
  // paragraph, so it goes back to the text after the mark instead, and nothing is written.
  await page.keyboard.press('Enter');
  await expect(note).toBeFocused();
  await expect(note).toHaveText('Counts are from the morning walk. Typed here.');
  await page.keyboard.press('Enter');
  await expect(note).toHaveCount(0);
  await expect(page.locator(GALLEY)).toBeFocused();
  expect(await exported(page)).toBe(shorter);

  // Deleting the mark: exactly its \footnote{…} goes, said, and one undo brings it back.
  await page.keyboard.press('Backspace');
  await expect(page.locator(SAID)).toHaveText(selected);
  await page.keyboard.press('Backspace');
  const gone = shorter.replace('\\footnote{Counts are from the morning walk. Typed here.}', '');
  expect(gone).toBe(MAIN.replace(NOTE, ''));
  await savedAs(page, gone);
  await expect(page.locator(SAID)).toHaveText(/^Footnote .+ deleted\. Undo brings it back\.$/);
  await expect(mark).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await savedAs(page, shorter);
  await expect(mark).toHaveCount(1);
});

test("a footnote's note being typed in is not drawn again under the keys as the paper’s look arrives", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  // The paper's own look is held back until the note is being typed in: it arrives then, and the
  // page is drawn again in it, a new view. Drawn again under the note, the note was taken down
  // mid-word and the keys after it went nowhere (FIELDOPEN-PARTS, as P20 for a title).
  const { page, release } = await lookHeldPaper(
    browser,
    { name: 'footnote look', files: [{ path: 'main.tex', text: MAIN }] },
    'pages-footnotes-look',
  );
  const mark = page.locator(`${GALLEY} .pw-c.pw-c-sup`);
  await expect(mark).toHaveCount(1);
  await mark.dblclick();
  const note = page.getByRole('textbox', { name: /^Footnote / });
  await expect(note).toBeFocused();
  await expect(note).toHaveText('Counts are from the morning walk.');
  await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'pending');
  await page.locator(GALLEY).evaluate((el) => el.setAttribute('data-was', ''));
  // A build of the typed text is not settled on while the test reads the page.
  const buildLines = '**/builds/*/lines';
  await page.route(buildLines, (route) => route.fulfill({ status: 202, json: { pending: true } }));
  await page.keyboard.type(' Typed');
  const arrived = page.waitForResponse('**/builds/*/look');
  release();
  await arrived;
  await page.keyboard.type(' in place.');
  // Not drawn again while the note has the keyboard: the note is the one typed in.
  const typed = 'Counts are from the morning walk. Typed in place.';
  await expect(note).toBeFocused();
  await expect(note).toHaveText(typed);
  await expect(page.locator(`${GALLEY}[data-was]`)).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(note).toHaveCount(0);
  // Left, the page is drawn again in the paper's look.
  await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 60_000 });
  await expect(page.locator(`${GALLEY}[data-was]`), 'the page was drawn again').toHaveCount(0);
  await savedAs(page, MAIN.replace(NOTE, `\\footnote{${typed}}`));
  await page.unroute(buildLines);
});
