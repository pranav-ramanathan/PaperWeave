// Files in the app: start a paper from nothing, add a blank file and an upload, choose the root,
// delete a file someone has open, and bring it back.
// Needs Docker, the TeX image, the services, the sync server and the build worker.
import { expect, type Page, test } from '@playwright/test';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readZip, writeZip } from '../../packages/server/src/archive';
import {
  dropOn,
  person,
  run,
  scriptsHeld,
  selectWord,
  showSource,
  signIn,
  typingSaved,
  importPaper,
  newPaper,
  EDITOR,
  toOverview,
  openReview,
} from './helpers';

const source = (page: Page) => page.locator('.editor .cm-content');
const editorStatus = (page: Page) =>
  page.getByRole('region', { name: /^Editor for/ }).getByRole('status');
const PICTURE = {
  name: 'p.png',
  type: 'image/png',
  base64:
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
};
const buildStatus = (page: Page) => page.locator('.build').getByRole('status');

test("a file dropped before the page's script has started is not opened in its place", async ({
  browser,
}) => {
  const who = await person(browser, 'files-early');
  const { page } = who;
  await page.goto('/sign-in');
  await signIn(page, who.email);
  await expect(page.getByRole('heading', { name: 'Your papers' })).toBeVisible();
  const release = await scriptsHeld(page);
  await page.goto('/projects', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Your papers' })).toBeVisible();
  expect(await dropOn(page.locator('main').first(), { file: PICTURE })).toEqual({
    over: true,
    drop: true,
  });
  release();
});

test('a paper is started from nothing, and a deleted file comes back by restoring', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const owner = await person(browser, 'files-owner');
  const page = owner.page;
  await page.goto('/sign-in');
  await signIn(page, owner.email);
  await newPaper(page, `Scratch ${run}`);
  const paper = page.url();

  // A blank file by name. The first .tex file becomes the root.
  await page.getByLabel('Name, with folders if you like').fill('paper.tex');
  await page.getByRole('button', { name: 'Add file' }).click();
  await expect(page.getByRole('status')).toHaveText('Added paper.tex.');
  await expect(page.getByRole('row', { name: /paper\.tex/ })).toContainText('Root file');

  // An upload, put in a folder by giving it a name.
  const dir = mkdtempSync(join(tmpdir(), 'paperweave-e2e-'));
  writeFileSync(join(dir, 'intro.tex'), 'Uploaded words.\n');
  await page.getByLabel('Name, with folders if you like').fill('sections/intro.tex');
  await page.getByLabel(/^A file to upload/).setInputFiles(join(dir, 'intro.tex'));
  await page.getByRole('button', { name: 'Add file' }).click();
  await expect(page.getByRole('status')).toHaveText('Added sections/intro.tex.');

  // A file dropped on the page is not opened in its place, which would leave the app. The one
  // field for choosing a file takes a dropped file itself, so that is left alone.
  const picture = {
    name: 'p.png',
    type: 'image/png',
    base64:
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  };
  expect(await dropOn(page.locator('main').first(), { file: picture })).toEqual({
    over: true,
    drop: true,
  });
  expect((await dropOn(page.getByLabel(/^A file to upload/), { file: picture })).drop).toBe(false);

  // Names that would escape the paper, and names already taken, are refused with a reason.
  await page.getByLabel('Name, with folders if you like').fill('../outside.tex');
  await page.getByRole('button', { name: 'Add file' }).click();
  await expect(page.locator('p[role=alert]')).toContainText('That name cannot be used');
  // A name LaTeX cannot spell is refused with the reason.
  await page.getByLabel('Name, with folders if you like').fill('50%.png');
  await page.getByLabel(/^A file to upload/).setInputFiles(join(dir, 'intro.tex'));
  await page.getByRole('button', { name: 'Add file' }).click();
  await expect(page.locator('p[role=alert]')).toContainText(
    'LaTeX cannot use a file name with % # " { or } in it. Choose another name.',
  );
  await page.getByLabel('Name, with folders if you like').fill('paper.tex');
  await page.getByRole('button', { name: 'Add file' }).click();
  await expect(page.locator('p[role=alert]')).toHaveText(
    'Another file already has that name. Tick "Replace the file of this name" to put this file in its place.',
  );

  // Write the paper, and it builds with the uploaded file included.
  await page.getByRole('link', { name: 'paper.tex' }).click();
  await showSource(page);
  await expect(editorStatus(page)).toHaveText('All edits saved.');
  await source(page).click();
  await page.keyboard.type(
    '\\documentclass{article}\n\\begin{document}\nHello.\n\\input{sections/intro}\n\\end{document}\n',
  );
  await expect(buildStatus(page)).toHaveText('The PDF is up to date.', { timeout: 60_000 });

  // The root file cannot be deleted. Another .tex file can be made the root, and back.
  await page.goto(paper);
  const main = page.getByRole('row', { name: /^paper\.tex/ });
  const intro = page.getByRole('row', { name: /sections\/intro\.tex/ });
  await expect(main.getByRole('button', { name: /^Delete/ })).toHaveCount(0);
  // Started blank and written since: the page says how large it is now, not "0 B".
  await expect(main.getByRole('cell').first()).toHaveText(/^[1-9]\d* B$/);
  await intro.getByRole('button', { name: 'Make root file sections/intro.tex' }).click();
  await expect(page.getByRole('status')).toHaveText('Root file changed.');
  await expect(intro).toContainText('Root file');
  await main.getByRole('button', { name: 'Make root file paper.tex' }).click();
  await expect(main).toContainText('Root file');

  // Someone has the file open in another tab when it is deleted.
  const other = await page.context().newPage();
  await other.goto(paper);
  await other.getByRole('link', { name: 'sections/intro.tex' }).click();
  await showSource(other);
  await expect(source(other)).toContainText('Uploaded words.');
  await other.locator('.editor .cm-content').click();
  await other.keyboard.press('ControlOrMeta+End');
  await other.keyboard.type('Typed before the delete.');
  await expect(editorStatus(other)).toHaveText('All edits saved.');

  // The paper reads the file, so the first click shows the line instead of deleting.
  await intro.getByRole('button', { name: 'Delete sections/intro.tex' }).click();
  await expect(page).toHaveURL(/\/files\/[^/]+\/delete$/);
  await expect(page.getByRole('heading', { name: 'Delete sections/intro.tex' })).toBeVisible();
  await expect(page.getByText('1 line names this file')).toBeVisible();
  await expect(page.getByText('Nothing has been deleted yet')).toBeVisible();
  await expect(page.locator('section[aria-label="paper.tex"]')).toContainText(
    '4: \\input{sections/intro}',
  );
  await expect(editorStatus(other)).toHaveText('All edits saved.');
  // Back to the paper is back to its editor; the file is still there, and in the overview.
  await page.getByRole('link', { name: 'Back to the paper' }).click();
  await expect(page).toHaveURL(EDITOR);
  await expect(page.getByRole('link', { name: 'sections/intro.tex' })).toHaveCount(1);
  await page.goto(paper);
  await expect(page.getByRole('link', { name: 'sections/intro.tex' })).toHaveCount(1);
  await intro.getByRole('button', { name: 'Delete sections/intro.tex' }).click();
  await page.getByRole('button', { name: 'Delete sections/intro.tex anyway' }).click();
  await expect(page.getByRole('status')).toContainText('Deleted sections/intro.tex.');
  const kept = /Revision (\d+) still has it/.exec(await page.getByRole('status').innerText())![1];
  await expect(page.getByRole('link', { name: 'sections/intro.tex' })).toHaveCount(0);
  await expect(editorStatus(other)).toHaveText(/no longer/);
  await expect(source(other)).toHaveAttribute('contenteditable', 'false');

  // The revision cut by the delete has the file, edit included. Restoring brings it back.
  await page.getByRole('button', { name: `Restore revision ${kept}` }).click();
  await expect(page.getByRole('status')).toContainText('Restored.');
  await page.getByRole('link', { name: 'sections/intro.tex' }).click();
  await showSource(page);
  await expect(source(page)).toContainText('Uploaded words.');
  await expect(source(page)).toContainText('Typed before the delete.');

  // A file nothing names is still deleted at one click.
  await page.goto(paper);
  await page.getByLabel('Name, with folders if you like').fill('notes.tex');
  await page.getByRole('button', { name: 'Add file' }).click();
  await expect(page.getByRole('status')).toHaveText('Added notes.tex.');
  await page.getByRole('button', { name: 'Delete notes.tex' }).click();
  await expect(page.getByRole('status')).toContainText('Deleted notes.tex.');
});

test('a page come back to says what is so now', async ({ browser }) => {
  test.setTimeout(180_000);
  const owner = await person(browser, 'files-back');
  const page = owner.page;
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Back ${run}.zip`);
  const main = [
    '\\documentclass{article}',
    '\\begin{document}',
    'Latency stays below forty milliseconds for most edits.',
    '',
    '\\input{body}',
    '\\end{document}',
    '',
  ].join('\n');
  writeFileSync(
    zip,
    await writeZip([
      { path: 'main.tex', bytes: Buffer.from(main) },
      { path: 'body.tex', bytes: Buffer.from('Nothing else is claimed here.\n') },
    ]),
  );
  await page.goto('/sign-in');
  await signIn(page, owner.email);
  await importPaper(page, zip);
  await expect(page).toHaveURL(EDITOR);
  await toOverview(page);

  // A thread started meanwhile is listed on the paper's page reached with Back.
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await page.waitForURL(/\/files\//);
  await openReview(page);
  const comments = page.getByRole('region', { name: 'Comments' });
  await selectWord(page, '.editor .visual .ProseMirror', 'forty');
  await comments.getByRole('button', { name: 'Comment on the selected text' }).click();
  await comments.getByLabel('Comment', { exact: true }).fill('Is that the median?');
  await comments.getByRole('button', { name: 'Start thread' }).click();
  await expect(page.getByRole('article', { name: 'Thread on “forty”' })).toHaveCount(1);
  await page.goBack();
  await expect(page.getByRole('listitem').filter({ hasText: 'the latest by' })).toContainText(
    'main.tex: forty.',
  );

  // A file deleted meanwhile is gone from the page reached with Back.
  await page.getByRole('button', { name: 'Delete body.tex' }).click();
  await page.getByRole('button', { name: 'Delete body.tex anyway' }).click();
  await expect(page.getByRole('status')).toContainText('Deleted body.tex');
  // Back from the paper reaches the page that showed the lines, and once more the paper's page.
  await page.goBack();
  await page.goBack();
  await expect(page.getByRole('link', { name: 'body.tex', exact: true })).toHaveCount(0);

  // Words typed with no connection, then Back and Forward: the editor is the same one, and the
  // words are saved when the connection returns.
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await page.waitForURL(/\/files\//);
  await showSource(page);
  await expect(editorStatus(page)).toHaveText('All edits saved.');
  await expect(source(page)).toContainText('forty');
  await source(page).click();
  await page.context().setOffline(true);
  await expect(editorStatus(page)).toContainText('Offline.');
  await page.keyboard.press('ControlOrMeta+Home');
  await page.keyboard.type('offlineword ');
  await expect(editorStatus(page)).toContainText('waiting to be saved');
  // Leaving the file's page and coming back starts its editor afresh, refresh or none, so Back
  // here is a step in the page's own history.
  await page.evaluate(() => history.pushState(null, '', '#again'));
  await page.goBack();
  await page.goForward();
  await page.context().setOffline(false);
  await expect(source(page)).toContainText('offlineword');
  await typingSaved(page);
  await expect(source(page)).toContainText('offlineword');
  // Back on its page with the connection returned, the editor has not been asked for again.
  await page.evaluate(() => history.pushState(null, '', '#once-more'));
  await page.goBack();
  await expect(source(page)).toContainText('offlineword');
  await expect(editorStatus(page)).toHaveText('All edits saved.');

  // A document that has never held an editor, taken to another page and brought back with Back:
  // the refresh gives the layout a new number, and the editor opened next must still be allowed.
  const paperPage = `${page.url().replace(/\/files\/.*$/, '')}/overview`;
  const fresh = await page.context().newPage();
  await fresh.goto(paperPage);
  await fresh.getByRole('link', { name: 'All papers' }).click();
  await fresh.waitForURL(/\/projects$/);
  await fresh.goBack();
  await fresh.waitForTimeout(1000);
  await fresh.getByRole('link', { name: 'main.tex' }).first().click();
  await showSource(fresh);
  await expect(editorStatus(fresh)).toHaveText('All edits saved.');
});

test('a file larger than the proxy keeps can be added', async ({ browser }) => {
  test.setTimeout(180_000);
  const owner = await person(browser, 'files-large');
  const page = owner.page;
  await page.goto('/sign-in');
  await signIn(page, owner.email);
  await newPaper(page, `Large ${run}`);
  const id = /\/projects\/([0-9a-f-]{36})/.exec(page.url())![1];

  // Random bytes behind a PNG header: more than the 10 MB the proxy would hand on.
  const bytes = Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    randomBytes(11_000_000 - 8),
  ]);
  await page.getByLabel('Name, with folders if you like').fill('img/big.png');
  await page.getByLabel(/^A file to upload/).setInputFiles({
    name: 'big.png',
    mimeType: 'image/png',
    buffer: bytes,
  });
  await page.getByRole('button', { name: 'Add file' }).click();
  await expect(page.getByRole('status')).toHaveText('Added img/big.png.', { timeout: 60_000 });

  // It comes back from the paper whole.
  const res = await page.request.get(`/projects/${id}/export`, { timeout: 60_000 });
  expect(res.ok()).toBe(true);
  const { entries } = await readZip(await res.body());
  const back = entries.find((e) => e.path === 'img/big.png')!;
  expect(back.bytes.length).toBe(bytes.length);
  const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
  expect(sha(back.bytes)).toBe(sha(bytes));
});

// App bug: renameAction (apps/web/app/projects/actions.ts:219) sends the overview's Rename to
// /projects/[id]/overview/files/[fileId]/rename, which is a 404. Should be /projects/[id]/files/….
test('renaming a file that no line names says so first, and changes nothing until confirmed', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const owner = await person(browser, 'files-rename');
  const page = owner.page;
  await page.goto('/sign-in');
  await signIn(page, owner.email);
  await newPaper(page, `Rename ${run}`);
  await page.getByLabel('Name, with folders if you like').fill('paper.tex');
  await page.getByRole('button', { name: 'Add file' }).click();
  await expect(page.getByRole('status')).toHaveText('Added paper.tex.');
  await page.getByLabel('Name, with folders if you like').fill('mystyle.sty');
  await page.getByRole('button', { name: 'Add file' }).click();
  await expect(page.getByRole('status')).toHaveText('Added mystyle.sty.');

  const row = page.getByRole('row', { name: /mystyle\.sty/ });
  await row.locator('summary').click();
  await row.getByLabel('New name for mystyle.sty').fill('styles/mystyle.sty');
  await row.getByRole('button', { name: 'Rename' }).click();
  await expect(page.getByText(/No line that this page can see names/)).toBeVisible();
  await expect(page.getByText(/change that line yourself/)).toBeVisible();
  // Nothing has changed yet: the file keeps its name.
  await page.getByRole('link', { name: 'Back to the paper' }).click();
  await toOverview(page);
  await expect(page.getByRole('row', { name: /^mystyle\.sty/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /styles\/mystyle\.sty/ })).toHaveCount(0);

  // Confirmed, it is renamed, and the page says no line changed.
  const again = page.getByRole('row', { name: /mystyle\.sty/ });
  await again.locator('summary').click();
  await again.getByLabel('New name for mystyle.sty').fill('styles/mystyle.sty');
  await again.getByRole('button', { name: 'Rename' }).click();
  // Not before the confirming page is there: pressed at once, "Rename" was the paper page's own
  // button again, which only asked a second time, and nothing was renamed.
  await expect(page.getByText(/No line that this page can see names/)).toBeVisible();
  await page.getByRole('button', { name: 'Rename', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText(
    'Renamed to styles/mystyle.sty, and no line needed changing.',
  );
  await expect(page.getByRole('row', { name: /styles\/mystyle\.sty/ })).toBeVisible();
});

// The line that says what was added takes the keyboard when the page's scripts start
// (Result.tsx), and taking it scrolls the line into view. A press begun on a file's Rename further
// down before then was let go over whatever the scroll had brought under the pointer, and opened
// nothing: the test above failed so in CI when its click came as the page's scripts started.
test('a press on Rename begun before the page’s scripts have started opens it, and the keyboard stays there', async ({
  browser,
}) => {
  const owner = await person(browser, 'files-rename-early');
  const page = owner.page;
  await page.goto('/sign-in');
  await signIn(page, owner.email);
  const id = await newPaper(page, `Rename early ${run}`);
  await page.getByLabel('Name, with folders if you like').fill('mystyle.sty');
  await page.getByRole('button', { name: 'Add file' }).click();
  await expect(page.getByRole('status')).toHaveText('Added mystyle.sty.');

  const release = await scriptsHeld(page);
  await page.goto(`/projects/${id}/overview?added=mystyle.sty`, { waitUntil: 'domcontentloaded' });
  const summary = page.getByRole('row', { name: /mystyle\.sty/ }).locator('summary');
  // Scrolled to the file, as a click would scroll to it: the line is above the window.
  await summary.scrollIntoViewIfNeeded();
  await expect(page.getByRole('status')).toHaveText('Added mystyle.sty.');
  await expect(page.getByRole('status')).not.toBeInViewport();
  const box = (await summary.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  release();
  // The page's scripts have started and its components are mounted: the router makes its
  // announcer after them, in the same pass.
  await expect(page.locator('next-route-announcer')).toBeAttached();
  await page.mouse.up();
  await expect(page.getByLabel('New name for mystyle.sty')).toBeVisible();
  await expect(summary).toBeFocused();
});

test('in the editor’s sidebar files are made, renamed, made the root and deleted, without leaving the editor', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const { page, email } = await person(browser, 'files-sidebar');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Sidebar ${run}.zip`);
  writeFileSync(
    zip,
    await writeZip([
      {
        path: 'main.tex',
        bytes: Buffer.from(
          '\\documentclass{article}\n\\begin{document}\nHello.\n\\input{sections/intro}\n\\end{document}\n',
        ),
      },
      { path: 'sections/intro.tex', bytes: Buffer.from('Introduction.\n') },
    ]),
  );
  await page.goto('/sign-in');
  await signIn(page, email);
  await importPaper(page, zip);
  await expect(page).toHaveURL(EDITOR);
  const tree = page.getByRole('navigation', { name: 'Files' });
  const row = (path: string) =>
    tree.getByRole('listitem').filter({ has: page.getByRole('link', { name: path, exact: true }) });
  const actions = async (path: string, item: string) => {
    await tree.getByRole('button', { name: `Actions for ${path}` }).click();
    await page.getByRole('menuitem', { name: item }).click();
  };
  const editorFor = (path: string) => page.getByRole('region', { name: `Editor for ${path}` });
  await expect(editorFor('main.tex')).toBeVisible();

  // New file: named in place, made, and opened.
  await tree.getByRole('button', { name: 'New file' }).click();
  await expect(tree.getByLabel('File name')).toBeFocused();
  // A name that would leave the paper is refused, with the reason, and nothing is made.
  await tree.getByLabel('File name').fill('../outside.tex');
  await tree.getByRole('button', { name: 'Create' }).click();
  await expect(tree).toContainText('That name cannot be used');
  await tree.getByRole('button', { name: 'Dismiss' }).click();
  await tree.getByLabel('File name').fill('notes/ideas.tex');
  await tree.getByRole('button', { name: 'Create' }).click();
  await expect(editorFor('notes/ideas.tex')).toBeVisible();
  await expect(tree.getByRole('link', { name: 'notes/ideas.tex' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(tree.getByLabel('File name')).toHaveCount(0);
  // Escape puts the form away.
  await tree.getByRole('button', { name: 'New file' }).click();
  await tree.getByLabel('File name').press('Escape');
  await expect(tree.getByLabel('File name')).toHaveCount(0);

  // Rename a file nothing names: the page says no line changes, and asks first.
  await actions('notes/ideas.tex', 'Rename');
  let dialog = page.getByRole('dialog', { name: 'Rename file' });
  await expect(dialog.getByLabel('New file path')).toHaveValue('notes/ideas.tex');
  await dialog.getByLabel('New file path').fill('notes/plans.tex');
  await dialog.getByRole('button', { name: 'Preview rename' }).click();
  await expect(dialog).toContainText('No \\input or \\includegraphics references will be updated.');
  await dialog.getByRole('button', { name: 'Confirm rename', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(tree.getByRole('link', { name: 'notes/plans.tex' })).toHaveCount(1);
  await expect(tree.getByRole('link', { name: 'notes/ideas.tex' })).toHaveCount(0);

  // Rename a file the root reads: the line that names it is shown, and changed with it.
  await actions('sections/intro.tex', 'Rename');
  dialog = page.getByRole('dialog', { name: 'Rename file' });
  await dialog.getByLabel('New file path').fill('sections/start.tex');
  await dialog.getByRole('button', { name: 'Preview rename' }).click();
  await expect(dialog).toContainText('1 reference will be updated automatically');
  await expect(dialog).toContainText('- \\input{sections/intro}');
  await expect(dialog).toContainText('+ \\input{sections/start}');
  await dialog.getByRole('button', { name: 'Confirm rename & update references' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(tree.getByRole('link', { name: 'sections/start.tex' })).toHaveCount(1);
  await tree.getByRole('link', { name: 'main.tex', exact: true }).click();
  await expect(editorFor('main.tex')).toBeVisible();
  await showSource(page);
  await expect(source(page)).toContainText('\\input{sections/start}');

  // Make root: offered for a .tex file that is not the root, and kept on the server.
  await expect(row('main.tex')).toContainText('Root');
  await tree.getByRole('button', { name: 'Actions for main.tex' }).click();
  await expect(page.getByRole('menuitem', { name: 'Make root' })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: 'Delete (root file)' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await actions('notes/plans.tex', 'Make root');
  await expect(row('notes/plans.tex')).toContainText('Root');
  await expect(row('main.tex')).not.toContainText('Root');
  await page.reload();
  await expect(row('notes/plans.tex')).toContainText('Root');
  await actions('main.tex', 'Make root');
  await expect(row('main.tex')).toContainText('Root');

  // Delete a file nothing names: at once.
  await actions('notes/plans.tex', 'Delete');
  await expect(tree.getByRole('link', { name: 'notes/plans.tex' })).toHaveCount(0);

  // Delete a file the root reads: the line is shown first; Cancel keeps it.
  await tree.getByRole('link', { name: 'sections/start.tex' }).click();
  await expect(editorFor('sections/start.tex')).toBeVisible();
  await actions('sections/start.tex', 'Delete');
  dialog = page.getByRole('dialog', { name: 'Delete referenced file?' });
  await expect(dialog).toContainText('1 line references this file');
  await expect(dialog).toContainText('main.tex:4:');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(tree.getByRole('link', { name: 'sections/start.tex' })).toHaveCount(1);
  // Deleted anyway while it is open: the editor goes to the root file.
  await actions('sections/start.tex', 'Delete');
  await page
    .getByRole('dialog', { name: 'Delete referenced file?' })
    .getByRole('button', { name: 'Delete anyway' })
    .click();
  await expect(tree.getByRole('link', { name: 'sections/start.tex' })).toHaveCount(0);
  await expect(editorFor('main.tex')).toBeVisible();

  // What the sidebar did is what the paper has.
  await toOverview(page);
  await expect(page.getByRole('link', { name: 'main.tex', exact: true }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'sections/start.tex' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'notes/plans.tex' })).toHaveCount(0);
});
