// A paper is restored while someone is offline with edits of their own. When they come back the
// edits are neither lost nor merged behind their back: they choose.
import { expect, type Page, test } from '@playwright/test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeZip } from '../../packages/server/src/archive';
import {
  audit,
  clickAfter,
  emailedLink,
  ORIGIN,
  person,
  run,
  showSource,
  showVisual,
  signIn,
  signInByEmail,
  slowPaper,
  sticksOut,
  SYNC_SOCKET,
  importPaper,
  toOverview,
  joinPaper,
} from './helpers';

const MAIN = '\\documentclass{article}\n\\begin{document}\nHello.\n\\end{document}\n';
const source = (page: Page) => page.locator('.editor .cm-content');
const status = (page: Page) =>
  page.getByRole('region', { name: /^Editor for/ }).getByRole('status');
async function typeAtStart(page: Page, text: string) {
  await source(page).click();
  await page.keyboard.press('ControlOrMeta+Home');
  await page.keyboard.type(text);
}

test('edits made offline across a restore are held until their author decides', async ({
  browser,
}) => {
  const owner = await person(browser, 'rec-owner');
  const editor = await person(browser, 'rec-editor');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Recover ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(MAIN) }]));

  await owner.page.goto('/sign-in');
  await signIn(owner.page, owner.email);
  await importPaper(owner.page, zip);
  // A paper of one archive opens in its editor; this test starts on its overview.
  await toOverview(owner.page);
  await owner.page.getByLabel('Their email address').fill(editor.email);
  await owner.page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(owner.page.getByRole('status')).toContainText(editor.email);
  await owner.page.getByLabel('Name for the paper as it is now').fill('Good');
  await owner.page.getByRole('button', { name: 'Save revision' }).click();
  await expect(owner.page.getByRole('status')).toHaveText('Saved as revision 1.');
  const paper = owner.page.url().split('?')[0];
  // The owner watches the file in a second tab.
  const watch = await owner.page.context().newPage();
  await watch.goto(paper);
  await watch.getByRole('link', { name: 'main.tex' }).click();
  await showSource(watch);

  await editor.page.goto(await emailedLink(editor.email, '/invitations/'));
  await signIn(editor.page, editor.email);
  await joinPaper(editor.page);
  await editor.page.getByRole('link', { name: 'main.tex' }).click();
  await showSource(editor.page);
  // Shut until it has the file: keys typed before then are not taken, "All edits saved." is
  // true of nothing, and the other tab waits for text that was never typed.
  await expect(source(editor.page)).toHaveAttribute('contenteditable', 'true');
  await typeAtStart(editor.page, '% regretted\n');
  await expect(source(editor.page)).toContainText('% regretted');
  await expect(status(editor.page)).toHaveText('All edits saved.');
  await expect(source(watch)).toContainText('% regretted');

  const restore = async () => {
    await owner.page.goto(paper);
    await owner.page.getByRole('button', { name: 'Restore revision 1' }).click();
    await expect(owner.page.getByRole('status')).toContainText('Restored.');
    await expect(source(watch)).not.toContainText('% regretted');
  };
  const choice = (name: RegExp) => editor.page.getByRole('button', { name });

  // Offline with nothing unsent: coming back simply shows the restored text.
  await editor.page.context().setOffline(true);
  await expect(status(editor.page)).toContainText('Offline.');
  await restore();
  await editor.page.context().setOffline(false);
  await expect(status(editor.page)).toHaveText('All edits saved.', { timeout: 30_000 });
  await expect(source(editor.page)).not.toContainText('% regretted');
  await expect(choice(/Apply my edits/)).toHaveCount(0);

  // Offline with an unsent edit: on return it is held, and nobody else has it.
  await typeAtStart(editor.page, '% regretted\n');
  await expect(status(editor.page)).toHaveText('All edits saved.');
  await editor.page.context().setOffline(true);
  await expect(status(editor.page)).toContainText('Offline.');
  await typeAtStart(editor.page, '% typed offline\n');
  await restore();
  await editor.page.context().setOffline(false);
  await expect(status(editor.page)).toContainText('was restored to an earlier revision', {
    timeout: 30_000,
  });
  await expect(status(editor.page)).toContainText('not saved');
  await expect(source(editor.page)).toHaveAttribute('contenteditable', 'false');
  await expect(source(watch)).not.toContainText('% typed offline');
  await audit(editor.page, 'an editor holding edits made before a restore');
  // Applying them merges them into the restored text.
  await choice(/Apply my edits/).click();
  await expect(status(editor.page)).toHaveText('All edits saved.', { timeout: 30_000 });
  await expect(source(watch)).toContainText('% typed offline');
  await expect(source(watch)).not.toContainText('% regretted');
  await expect(source(editor.page)).toHaveAttribute('contenteditable', 'true');

  // The same again, but this time the edits are discarded.
  await editor.page.context().setOffline(true);
  await expect(status(editor.page)).toContainText('Offline.');
  await typeAtStart(editor.page, '% to be discarded\n');
  await restore();
  await editor.page.context().setOffline(false);
  await expect(choice(/Discard my edits/)).toBeVisible({ timeout: 30_000 });
  await choice(/Discard my edits/).click();
  await showSource(editor.page);
  await expect(status(editor.page)).toHaveText('All edits saved.', { timeout: 30_000 });
  await expect(source(editor.page)).toContainText('Hello.');
  await expect(source(editor.page)).not.toContainText('% to be discarded');
  await expect(source(watch)).not.toContainText('% to be discarded');

  // Coming back online, the first tries to get a ticket fail: the network, not a refusal. The
  // editor does not lock itself; it tries again and carries on.
  let failed = 0;
  await editor.page.route('**/api/sync-ticket**', (route) =>
    failed++ < 2 ? route.abort() : route.continue(),
  );
  await editor.page.context().setOffline(true);
  await expect(status(editor.page)).toContainText('Offline.');
  await typeAtStart(editor.page, '% typed while away\n');
  await editor.page.context().setOffline(false);
  await expect(status(editor.page)).toHaveText('All edits saved.', { timeout: 30_000 });
  expect(failed).toBeGreaterThanOrEqual(3);
  await expect(source(watch)).toContainText('% typed while away');
});

test('a sync ticket that never comes is said to be offline, and the editor carries on once it does', async ({
  browser,
}) => {
  const { page, email } = await person(browser, 'rec-quiet');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Quiet ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(MAIN) }]));
  await page.goto('/sign-in');
  await signIn(page, email);
  await importPaper(page, zip);
  // A paper of one archive opens in its editor; this test starts on its overview.
  await toOverview(page);
  await page.getByRole('link', { name: 'main.tex' }).click();
  await showSource(page);
  await expect(status(page)).toHaveText('All edits saved.');

  // The server takes the connection but never answers the request for a ticket.
  const asked = page.waitForRequest('**/api/sync-ticket**');
  await page.route('**/api/sync-ticket**', () => {});
  await page.context().setOffline(true);
  await expect(status(page)).toContainText('Offline.');
  await page.context().setOffline(false);
  await asked;
  await page.waitForTimeout(1000);
  // The socket is open, but nothing is saved without a ticket: not "saved", not "saving".
  await expect(status(page)).toContainText('Offline.');
  await expect(status(page)).toHaveAttribute('data-state', 'offline');

  // The request is given up on after ten seconds and asked again, now answered.
  await page.unroute('**/api/sync-ticket**');
  await expect(status(page)).toHaveText('All edits saved.', { timeout: 30_000 });
  await expect(status(page)).toHaveAttribute('data-state', 'online');
});

test('an edit too large to save stops the editor, which says so and lets it be discarded', async ({
  browser,
}) => {
  const { page, email } = await person(browser, 'rec-large');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Large ${run}.zip`);
  writeFileSync(
    zip,
    await writeZip([
      { path: 'main.tex', bytes: Buffer.from(MAIN) },
      { path: 'notes.txt', bytes: Buffer.from('Notes.\n') },
    ]),
  );
  await page.goto('/sign-in');
  await signIn(page, email);
  await importPaper(page, zip);
  // A paper of one archive opens in its editor; this test starts on its overview.
  await toOverview(page);
  await page.getByRole('link', { name: 'notes.txt' }).first().click();
  await expect(status(page)).toHaveText('All edits saved.');
  // The same file in a second tab, to see what the server holds.
  const watch = await page.context().newPage();
  await watch.goto(page.url());
  await expect(status(watch)).toHaveText('All edits saved.');

  /** Paste lines of 71 characters into the file, all at once. */
  const paste = async (lines: number) => {
    await source(page).click();
    await source(page).evaluate((el, n) => {
      const data = new DataTransfer();
      data.setData('text/plain', `${'x'.repeat(70)}\n`.repeat(n));
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }));
    }, lines);
  };
  // More than two megabytes: the server reads the edit and refuses it.
  await paste(30_000);
  await expect(status(page)).toContainText('too large to save', { timeout: 30_000 });
  await audit(page, 'an editor holding an edit too large to save');
  await expect(source(page)).toHaveAttribute('contenteditable', 'false');
  // Nobody else got it, and it is not sent again.
  await typeAtStart(watch, 'Still fine. ');
  await expect(status(watch)).toHaveText('All edits saved.');
  await expect(source(watch)).not.toContainText('xxxx');
  await expect(status(page)).toContainText('too large to save');

  // Discarded, the editor starts again from what the server holds.
  await page.getByRole('button', { name: 'Discard my edits' }).click();
  await expect(status(page)).toHaveText('All edits saved.', { timeout: 30_000 });
  // (The other tab's caret is shown in the text, between the two.)
  await expect(source(page)).toContainText(/Still fine\. .*Notes\./);
  await expect(source(page)).not.toContainText('xxxx');
  await typeAtStart(page, 'And on. ');
  await expect(source(watch)).toContainText(/And on\. .*Still fine\. .*Notes\./);

  // More than the server reads off the wire at all: it closes the connection instead. The editor
  // takes that the same way, and does not connect again to send it again.
  await paste(60_000);
  await expect(status(page)).toContainText('too large to save', { timeout: 30_000 });
  await typeAtStart(watch, 'Even so. ');
  await expect(status(watch)).toHaveText('All edits saved.');
  await expect(source(watch)).not.toContainText('xxxx');
  await expect(status(page)).toContainText('too large to save');
});

test('a file takes no typing until it has arrived', async ({ browser }) => {
  const { page, email } = await person(browser, 'rec-early');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Early ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(MAIN) }]));
  // The connection to the sync server is kept waiting, as a slow network would keep it. What
  // the page sends meanwhile is passed on once it is let through. (Set up before any page is
  // loaded: it takes hold of the connections of pages loaded after it.)
  let letIn!: () => void;
  const waiting = new Promise<void>((done) => (letIn = done));
  await page.routeWebSocket(SYNC_SOCKET, async (socket) => {
    const held: (string | Buffer)[] = [];
    socket.onMessage((message) => void held.push(message));
    await waiting;
    const server = socket.connectToServer();
    for (const message of held) server.send(message);
    socket.onMessage((message) => server.send(message));
  });
  await page.goto('/sign-in');
  await signIn(page, email);
  await importPaper(page, zip);
  // A paper of one archive opens in its editor; this test starts on its overview.
  await toOverview(page);

  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await showSource(page);
  await expect(status(page)).toHaveText('Opening…');
  // The editor is empty and shut. Typed into, the words would land at the top of the file
  // once it arrived, wherever they were meant to go.
  await expect(source(page)).toHaveAttribute('contenteditable', 'false');
  await source(page).click();
  await page.keyboard.type('% typed too early\n');

  letIn();
  await expect(status(page)).toHaveText('All edits saved.');
  await expect(source(page)).toContainText('Hello.');
  await expect(source(page)).not.toContainText('too early');
  await expect(source(page)).toHaveAttribute('contenteditable', 'true');
  await typeAtStart(page, '% typed in time\n');
  await expect(status(page)).toHaveText('All edits saved.');
  await expect(source(page)).toContainText('% typed in time');
});

test('a file is opened over one connection, which is kept', async ({ browser }) => {
  const { page, email } = await person(browser, 'rec-once');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Once ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(MAIN) }]));
  await page.goto('/sign-in');
  await signIn(page, email);
  await importPaper(page, zip);
  // A paper of one archive opens in its editor; this test starts on its overview.
  await toOverview(page);

  // Every connection the page makes from here on, and whether it has closed.
  const connections: { closed: boolean }[] = [];
  page.on('websocket', (socket) => {
    const made = { closed: false };
    connections.push(made);
    socket.on('close', () => void (made.closed = true));
  });
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await showSource(page);
  await expect(status(page)).toHaveText('All edits saved.');
  // The editor once dropped its first connection a second after making it and made another:
  // what the server answered in that moment was lost. Typed across that second, an edit's
  // "saved" could fail to arrive.
  await typeAtStart(page, '% typed in the first second\n');
  await page.waitForTimeout(2000);
  expect(connections).toEqual([{ closed: false }]);
  await expect(status(page)).toHaveText('All edits saved.');
});

test('a structural edit whose answer is lost is made once, and not said to have failed', async ({
  browser,
}) => {
  const { page, email } = await person(browser, 'rec-lost');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Lost ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(MAIN) }]));
  // The server's first answer to a structural edit never reaches the page, as when a
  // connection drops between the edit and its answer. (Set up before any page is loaded:
  // it takes hold of the connections of pages loaded after it.)
  let lost = 0;
  await page.routeWebSocket(SYNC_SOCKET, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => server.send(message));
    server.onMessage((message) => {
      if (!lost && Buffer.from(message as Buffer).includes('"result":"applied"'))
        return void lost++;
      socket.send(message);
    });
  });
  await page.goto('/sign-in');
  await signIn(page, email);
  await importPaper(page, zip);
  // A paper of one archive opens in its editor; this test starts on its overview.
  await toOverview(page);

  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(status(page)).toHaveText('All edits saved.');
  await clickAfter(page, '.editor .visual .ProseMirror', 'Hello');
  await page.getByRole('group', { name: 'Edit' }).getByRole('button', { name: 'Table' }).click();
  const box = page.getByRole('dialog', { name: 'Insert a table' });
  await box.getByLabel('Caption').fill('Lost and found');
  await box.getByRole('button', { name: 'Insert' }).click();

  // The editor asks again under the same key. The server has made the edit and says so, and
  // the window closes without a word of failure.
  await expect(box).toBeHidden({ timeout: 7000 });
  expect(lost).toBe(1);
  await expect(page.locator('main [role=alert]')).toHaveCount(0);
  // Made once, not once for each time it was asked.
  await showSource(page);
  await expect(source(page)).toContainText('\\caption{Lost and found}');
  expect((await source(page).innerText()).split('\\begin{table}').length - 1).toBe(1);
});

test('an editor whose sign-in has ended says so, keeps what is typed, and carries on after signing in', async ({
  browser,
}) => {
  const { page, email } = await person(browser, 'rec-signed-out');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Signed out ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(MAIN) }]));
  await page.goto('/sign-in');
  await signInByEmail(page, email);
  await importPaper(page, zip);
  // A paper of one archive opens in its editor; this test starts on its overview.
  await toOverview(page);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await showSource(page);
  await expect(status(page)).toHaveText('All edits saved.');

  // Signed out, as from another tab. The editor opened under that sign-in is told at once, with
  // no need for its connection to drop first. Not "you no longer have access": more can be
  // typed, it is kept, and there is a way back in.
  const out = await page.request.post('/api/auth/sign-out', {
    headers: { origin: ORIGIN },
    data: {},
  });
  expect(out.ok()).toBe(true);
  await expect(status(page)).toHaveText(
    'You are signed out. Sign in again in another tab and this page will carry on.',
    { timeout: 20_000 },
  );
  await typeAtStart(page, '% typed while signed out\n');
  await expect(status(page)).toHaveText(
    'You are signed out. Sign in again in another tab and this page will carry on. Your edits are kept here until then.',
  );
  await expect(source(page)).toHaveAttribute('contenteditable', 'true');
  await expect(source(page)).toContainText('% typed while signed out');
  await audit(page, 'an editor whose person is signed out');
  const link = page
    .getByRole('region', { name: /^Editor for/ })
    .getByRole('link', { name: 'Sign in (opens a new tab)' });
  const [tab] = await Promise.all([page.context().waitForEvent('page'), link.click()]);
  await signInByEmail(tab, email);

  // The page left open carries on by itself, and what was typed is saved.
  await expect(status(page)).toHaveText('All edits saved.', { timeout: 20_000 });
  await tab.goto(page.url());
  await showSource(tab);
  await expect(source(tab)).toContainText('% typed while signed out');
});

test('a page left open by one person does not carry on as the next person to sign in', async ({
  browser,
}) => {
  const first = await person(browser, 'rec-first');
  const second = await person(browser, 'rec-second');
  const { page } = first;
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Shared ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(MAIN) }]));
  await page.goto('/sign-in');
  await signInByEmail(page, first.email);
  await importPaper(page, zip);
  // A paper of one archive opens in its editor; this test starts on its overview.
  await toOverview(page);
  // The second person may edit the paper too: nothing but the page being someone else's
  // stands between them and it.
  await page.getByLabel('Their email address').fill(second.email);
  await page.getByLabel('Their role').selectOption('editor');
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(page.getByRole('status')).toContainText(second.email);
  await second.page.goto(await emailedLink(second.email, '/invitations/'));
  await signInByEmail(second.page, second.email);
  await joinPaper(second.page);

  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await showSource(page);
  await expect(status(page)).toHaveText('All edits saved.');
  const out = await page.request.post('/api/auth/sign-out', {
    headers: { origin: ORIGIN },
    data: {},
  });
  expect(out.ok()).toBe(true);
  await expect(status(page)).toContainText('You are signed out.', { timeout: 20_000 });
  await typeAtStart(page, '% typed by the first person\n');
  await expect(status(page)).toContainText('Your edits are kept here until then.');

  // The second person signs in on the same browser.
  const tab = await page.context().newPage();
  await tab.goto('/sign-in');
  await signInByEmail(tab, second.email);
  // The first person's page stops. What they typed is not saved under the second's name.
  // (It also says what was typed was not saved, as for any locked editor with edits unsent.)
  await expect(status(page)).toHaveText(
    'You no longer have access to this file, or it has been deleted. What you typed here was not saved. Copy what you need from it.',
    { timeout: 20_000 },
  );
  await tab.goto(page.url());
  await showSource(tab);
  await expect(status(tab)).toHaveText('All edits saved.');
  await expect(source(tab)).toContainText('Hello.');
  await expect(source(tab)).not.toContainText('typed by the first person');
});

test('what the browser kept of a paper is not handed to whoever uses it after a sign-out', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { page, email } = await person(browser, 'rec-kept');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Kept ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(MAIN) }]));
  await page.goto('/sign-in');
  await signInByEmail(page, email);
  await importPaper(page, zip);
  // A paper of one archive opens in its editor; this test starts on its overview.
  await toOverview(page);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.locator('.build').getByRole('status')).toHaveText('The PDF is up to date.', {
    timeout: 60_000,
  });
  // The PDF, which the browser keeps so as not to fetch it twice.
  const fetched = () =>
    page.evaluate(
      () =>
        performance
          .getEntriesByType('resource')
          .map((r) => r.name)
          .find((name) => /\/builds\/[0-9a-f-]{36}\/pdf$/.test(name)) ?? '',
    );
  await expect.poll(fetched).not.toBe('');
  const pdf = await fetched();
  /** Ask for it as any page would: the answer's number, how much came over the wire, and how much it is. */
  const asked = () =>
    page.evaluate(async (url) => {
      const answer = await fetch(url);
      // Read to the end, as a page showing it would: a copy is only kept of what was read.
      await answer.arrayBuffer();
      const status = answer.status;
      const last = performance.getEntriesByName(url).pop() as PerformanceResourceTiming;
      return { status, sent: last.transferSize, size: last.decodedBodySize };
    }, pdf);
  expect((await asked()).status).toBe(200);
  // Asked for again, the server is asked, sees who it is, and says "as you have it": the PDF
  // is not sent a second time.
  const again = await asked();
  expect(again.status).toBe(200);
  expect(again.size).toBeGreaterThan(5000);
  expect(again.sent).toBeGreaterThan(0);
  expect(again.sent).toBeLessThan(again.size / 2);

  // The sign-in goes without "Sign out" being pressed, as when it runs out or is ended from
  // somewhere else. The browser still has its copy, and must not hand it over: before, it did,
  // for an hour, to whoever asked at this address.
  const context = page.context();
  const signedIn = await context.cookies();
  await context.clearCookies();
  expect((await asked()).status).toBe(401);
  await context.addCookies(signedIn);
  expect((await asked()).status).toBe(200);

  // "Sign out" also tells the browser to throw its copies away.
  await page.goto('/projects');
  const [answer] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/auth/sign-out')),
    page.getByRole('button', { name: 'Sign out' }).click(),
  ]);
  expect(await answer.headerValue('clear-site-data')).toBe('"cache"');
  await page.waitForURL(/\/sign-in/);
  expect((await asked()).status).toBe(401);
});

test('after "Sign out" the same browser is sent to sign in at once, though the session was kept in a cookie', async ({
  browser,
}) => {
  const { page, email } = await person(browser, 'rec-cache-out');
  await page.goto('/sign-in');
  await signInByEmail(page, email);
  await page.goto('/projects');
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  // The session is kept in the browser for a minute, so that the database need not be asked.
  const names = async () => (await page.context().cookies()).map((c) => c.name);
  expect((await names()).some((n) => n.endsWith('session_data'))).toBe(true);
  // Not left to run out: pressing "Sign out" ends it for pages now, and gets rid of the copy.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL(/\/sign-in/);
  expect((await names()).some((n) => /session_(token|data)$/.test(n))).toBe(false);
  await page.goto('/projects');
  await expect(page).toHaveURL(/\/sign-in/);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0);
});

test('someone taken off the paper while a file is open is told, and the page stops asking', async ({
  browser,
}) => {
  const owner = await person(browser, 'rec-removed-owner');
  const editor = await person(browser, 'rec-removed-editor');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Removed ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(MAIN) }]));
  await owner.page.goto('/sign-in');
  await signIn(owner.page, owner.email);
  await importPaper(owner.page, zip);
  // A paper of one archive opens in its editor; this test starts on its overview.
  await toOverview(owner.page);
  await owner.page.getByLabel('Their email address').fill(editor.email);
  await owner.page.getByLabel('Their role').selectOption('editor');
  await owner.page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(owner.page.getByRole('status')).toContainText(editor.email);
  const { page } = editor;
  await page.goto(await emailedLink(editor.email, '/invitations/'));
  await signIn(page, editor.email);
  await joinPaper(page);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await showSource(page);
  await expect(status(page)).toHaveText('All edits saved.');
  await typeAtStart(page, '% typed before being taken off\n');
  await expect(status(page)).toHaveText('All edits saved.');

  // The build pane asks the server again, and is told "not found". (The panels for comments and
  // proposals ask only when it says there is something new to read.)
  const panels = /\/(threads|proposals|builds)(\?|$)/;
  // Twice: one "not found" may be the server recompiling, so it is the second, in a row, that
  // stops the pane.
  let notFound = 0;
  page.on('response', (r) => {
    if (r.url().includes('/builds') && panels.test(r.url()) && r.status() === 404) notFound++;
  });
  await owner.page.reload();
  await owner.page.getByRole('button', { name: `Remove ${editor.email}` }).click();
  await expect(status(page)).toHaveText(
    'You no longer have access to this file, or it has been deleted.',
    { timeout: 20_000 },
  );
  // Which of the two it is, is said above the text.
  await expect(page.locator('.editor-notice')).toHaveText(
    /^You are no longer a member of this paper, or its owner has deleted it\./,
  );
  await expect(source(page)).toHaveAttribute('contenteditable', 'false');
  await expect.poll(() => notFound, { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
  // Then it stops. Before, a page left open went on asking every few seconds, for as long as it
  // stayed open, and was told "not found" each time.
  let asked = 0;
  page.on('request', (r) => panels.test(r.url()) && r.method() === 'GET' && asked++);
  await page.waitForTimeout(6_000);
  expect(asked).toBe(0);

  // What was typed before is the owner's to see; the page itself is not the editor's now.
  await owner.page.getByRole('link', { name: 'main.tex' }).first().click();
  await showSource(owner.page);
  await expect(source(owner.page)).toContainText('typed before being taken off');
  expect((await page.reload())?.status()).toBe(404);
});

test('a sync ticket is given only to someone on the paper, and names their role', async ({
  browser,
}) => {
  const owner = await person(browser, 'rec-ticket-owner');
  const outsider = await person(browser, 'rec-ticket-outsider');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Ticket ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(MAIN) }]));
  await owner.page.goto('/sign-in');
  await signIn(owner.page, owner.email);
  await importPaper(owner.page, zip);
  const file = /\/files\/([^/?]+)/.exec(owner.page.url())![1];
  const ask = (page: Page) => page.request.get(`/api/sync-ticket?file=${file}`);

  const mine = await ask(owner.page);
  expect(mine.status()).toBe(200);
  const { ticket } = await mine.json();
  const body = JSON.parse(Buffer.from(ticket.split('.')[0], 'base64url').toString());
  expect(body).toMatchObject({ f: file, r: 'owner' });

  // Someone signed in but not on the paper is refused, as for a file that does not exist.
  await outsider.page.goto('/sign-in');
  await signIn(outsider.page, outsider.email);
  const theirs = await ask(outsider.page);
  expect(theirs.status()).toBe(404);
  expect(await theirs.json()).toEqual({ error: 'No such file.' });
});

test('someone whose role changes while a file is open is told, and does not type into nothing', async ({
  browser,
}) => {
  const owner = await person(browser, 'rec-role-owner');
  const editor = await person(browser, 'rec-role-editor');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Roles ${run}.zip`);
  // Long enough to need scrolling, so that the checks below see whether someone who cannot
  // edit can still get about in it.
  const long = MAIN.replace(
    'Hello.',
    Array.from({ length: 120 }, (_, i) => `Paragraph ${i} of a long paper.\n`).join('\n'),
  );
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(long) }]));
  await owner.page.goto('/sign-in');
  await signIn(owner.page, owner.email);
  await importPaper(owner.page, zip);
  // A paper of one archive opens in its editor; this test starts on its overview.
  await toOverview(owner.page);
  await owner.page.getByLabel('Their email address').fill(editor.email);
  await owner.page.getByLabel('Their role').selectOption('editor');
  await owner.page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(owner.page.getByRole('status')).toContainText(editor.email);
  const { page } = editor;
  await page.goto(await emailedLink(editor.email, '/invitations/'));
  await signIn(page, editor.email);
  await joinPaper(page);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await showSource(page);
  await expect(status(page)).toHaveText('All edits saved.');
  await audit(page, 'the source view of a long file');
  const make = async (role: string) => {
    await owner.page.reload();
    await owner.page.getByLabel(`Role of ${editor.email}`).selectOption(role);
    await owner.page
      .getByRole('row', { name: editor.email })
      .getByRole('button', { name: 'Change' })
      .click();
    await expect(owner.page.getByRole('status')).toContainText('Role changed');
  };

  // Lowered while the file is open. The page was made for an editor: without being told, it
  // would take typing and say "saving" for ever.
  await make('viewer');
  await expect(status(page)).toHaveText(
    'You are now a viewer on this paper and can no longer edit. Reload the page to carry on.',
  );
  await expect(source(page)).toHaveAttribute('contenteditable', 'false');
  await audit(page, 'an editor whose person can no longer edit');
  // Given back what they had: the page carries on as it was.
  await make('editor');
  await expect(status(page)).toHaveText('All edits saved.');
  await typeAtStart(page, '% typed as an editor again\n');
  await expect(status(page)).toHaveText('All edits saved.');

  // Lowered while offline, with something typed meanwhile: told on coming back, and told that
  // it was not saved.
  await page.context().setOffline(true);
  await expect(status(page)).toContainText('Offline.');
  await typeAtStart(page, '% typed offline\n');
  await make('reviewer');
  await page.context().setOffline(false);
  await expect(status(page)).toHaveText(
    'You are now a reviewer on this paper and can no longer edit. What you typed last was not saved. Reload the page to carry on.',
    { timeout: 20_000 },
  );
  // What was typed offline reached the server as a reviewer's edit, and the server closed the
  // socket for it (4401). Sent again it would be refused again: the page does not connect again,
  // nor ask for a ticket to.
  let tickets = 0;
  page.on('request', (r) => void (r.url().includes('/api/sync-ticket') && tickets++));
  await page.waitForTimeout(6_000);
  expect(tickets).toBe(0);
  // The longest thing the editor's bar ever says, with a button beside it: in a narrow window
  // it wraps, and the page still does not have to be scrolled sideways.
  await page.setViewportSize({ width: 320, height: 800 });
  expect(await sticksOut(page)).toEqual([]);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page
    .getByRole('region', { name: /^Editor for/ })
    .getByRole('button', { name: 'Reload the page' })
    .click();
  // Someone who can only read: in the view they arrive in, and in the source.
  await expect(status(page)).toHaveText('Read only. You can read along but not edit.');
  // The view last used is remembered, so say which one this is.
  await showVisual(page);
  await expect(page.locator('.editor .visual')).toBeVisible();
  await expect(page.locator('.editor .source')).toBeHidden();
  await audit(page, 'the visual view for someone who cannot edit');
  // It can be reached and scrolled with the keyboard alone, though nothing in it can be typed.
  const paper = page.locator('.editor .visual .ProseMirror');
  await expect(paper).toHaveAttribute('tabindex', '0');
  await expect(paper).toHaveAttribute('aria-readonly', 'true');
  await expect(paper).toHaveAttribute('contenteditable', 'true');
  await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Visual' }).focus();
  for (let i = 0; i < 30 && !(await paper.evaluate((el) => el === document.activeElement)); i++) {
    await page.keyboard.press('Tab');
  }
  await expect(paper).toBeFocused();
  const visual = page.locator('.editor .visual');
  const seen = await visual.evaluate((el) => el.scrollTop);
  await page.keyboard.press('PageDown');
  await expect.poll(() => visual.evaluate((el) => el.scrollTop)).toBeGreaterThan(seen);
  await page.keyboard.type('zzz');
  await expect(paper).not.toContainText('zzz');
  await showSource(page);
  await expect(source(page)).not.toContainText('zzz');
  await audit(page, 'the source view for someone who cannot edit');
  // The source can be reached and moved through with the keyboard alone.
  await source(page).focus();
  await expect(source(page)).toBeFocused();
  const scroller = page.locator('.editor .cm-scroller');
  const before = await scroller.evaluate((el) => el.scrollTop);
  await page.keyboard.press('ControlOrMeta+End');
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(before);
  await page.keyboard.press('ControlOrMeta+Home');
  // And selected from, to copy: here the first two lines.
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowDown');
  await expect
    .poll(() => page.evaluate(() => getSelection()?.toString() ?? ''))
    .toContain('% typed as an editor again');
  await expect(source(page)).toContainText('% typed as an editor again');
  await expect(source(page)).not.toContainText('% typed offline');

  // Raised: the page cannot offer editing without being loaded again, and says so.
  await make('editor');
  await expect(status(page)).toHaveText(
    'You are now an editor on this paper. Reload the page to carry on.',
  );
});

test('a change whose answer is late is made once', async ({ browser }) => {
  test.setTimeout(150_000);
  const { page, line } = await slowPaper(browser, 'rec-late');
  const note = page.locator('.editor .toolbar .note');
  await clickAfter(page, '.editor .visual .ProseMirror', 'alphaend');
  // Five seconds each way: the server has the edit at five, the answer is back at ten. Asked
  // again meanwhile, under the same key.
  line.each = 5000;
  await page.keyboard.press('Alt+=');
  const box = page.getByRole('dialog', { name: 'Insert an equation' });
  await box.getByLabel('LaTeX').fill('\\mathrm{EQK}');
  await box.getByRole('button', { name: 'Insert' }).click();
  // Waiting is not failing: the window stays, cannot be asked again, and nothing says it failed.
  await expect(box.getByRole('button', { name: 'Insert' })).toBeDisabled();
  await expect(note).toContainText('Still trying', { timeout: 15_000 });
  await expect(page.getByText('could not be made')).toHaveCount(0);
  await expect(note).toHaveText('That change has now been made.', { timeout: 30_000 });
  await expect(page.getByText('could not be made')).toHaveCount(0);
  await expect(box).toBeHidden();
  line.each = 0;
  await showSource(page);
  const text = await source(page).innerText();
  expect(text.split('EQK').length - 1).toBe(1);
});

/** An owner and an editor on a paper of these files, with revision 1 saved as it is. */
async function sharedPaper(
  browser: Parameters<typeof person>[0],
  tag: string,
  files: { path: string; text: string }[],
) {
  const owner = await person(browser, `${tag}-owner`);
  const editor = await person(browser, `${tag}-editor`);
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Recover ${tag} ${run}.zip`);
  writeFileSync(
    zip,
    await writeZip(files.map((f) => ({ path: f.path, bytes: Buffer.from(f.text) }))),
  );
  await owner.page.goto('/sign-in');
  await signIn(owner.page, owner.email);
  await importPaper(owner.page, zip);
  // A paper of one archive opens in its editor; this test starts on its overview.
  await toOverview(owner.page);
  await owner.page.getByLabel('Their email address').fill(editor.email);
  await owner.page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(owner.page.getByRole('status')).toContainText(editor.email);
  await owner.page.getByLabel('Name for the paper as it is now').fill('Good');
  await owner.page.getByRole('button', { name: 'Save revision' }).click();
  await expect(owner.page.getByRole('status')).toHaveText('Saved as revision 1.');
  const paper = owner.page.url().split('?')[0];
  await editor.page.goto(await emailedLink(editor.email, '/invitations/'));
  await signIn(editor.page, editor.email);
  await joinPaper(editor.page);
  // Wait for the join to land: a test that goes to the paper next would otherwise cut the
  // request off, and the editor would arrive as someone not on the paper.
  await expect(editor.page.getByText('You are an editor')).toBeVisible();
  const restore = async () => {
    await owner.page.goto(paper);
    await owner.page.getByRole('button', { name: 'Restore revision 1' }).click();
    await expect(owner.page.getByRole('status')).toContainText('Restored.');
  };
  return { owner, editor, paper, restore };
}

/**
 * Count the "restored" announcements the editor's page has received. Read off the socket, so a
 * test can wait until the page has been told, which nothing on the page shows.
 */
function countAnnouncements(page: Page) {
  const seen = { n: 0 };
  page.on('websocket', (ws) =>
    ws.on('framereceived', (frame) => {
      if (String(frame.payload).includes('"restored"')) seen.n++;
    }),
  );
  return seen;
}

test('a restore made while the editor is connected is not taken for one made while it was away', async ({
  browser,
}) => {
  const { editor, restore } = await sharedPaper(browser, 'rec-live', [
    { path: 'main.tex', text: MAIN },
  ]);
  const told = countAnnouncements(editor.page);
  await editor.page.getByRole('link', { name: 'main.tex' }).click();
  await showSource(editor.page);
  await expect(source(editor.page)).toHaveAttribute('contenteditable', 'true');
  await typeAtStart(editor.page, '% regretted\n');
  await expect(status(editor.page)).toHaveText('All edits saved.');

  await restore();
  await expect(source(editor.page)).not.toContainText('% regretted');
  await expect.poll(() => told.n).toBeGreaterThan(0);

  // Later the editor has an ordinary offline spell with an edit unsent. Nothing was restored
  // during it: the edit is saved, and nothing is offered for discarding.
  await editor.page.context().setOffline(true);
  await expect(status(editor.page)).toContainText('Offline.');
  await typeAtStart(editor.page, '% typed offline\n');
  await editor.page.context().setOffline(false);
  await expect(status(editor.page)).toHaveText('All edits saved.', { timeout: 30_000 });
  await expect(editor.page.getByRole('button', { name: /Apply my edits/ })).toHaveCount(0);
  await expect(source(editor.page)).toContainText('% typed offline');
  await expect(source(editor.page)).toHaveAttribute('contenteditable', 'true');
});

test('a restore that leaves the open file alone is still known to its editor', async ({
  browser,
}) => {
  const NOTES = 'Some notes.\n';
  const { owner, editor, paper, restore } = await sharedPaper(browser, 'rec-other', [
    { path: 'main.tex', text: MAIN },
    { path: 'notes.tex', text: NOTES },
  ]);
  const told = countAnnouncements(editor.page);
  await editor.page.getByRole('link', { name: 'notes.tex' }).click();
  await showSource(editor.page);
  await expect(source(editor.page)).toContainText('Some notes.');

  // The owner changes main.tex, which the editor does not have open, and puts it back.
  await owner.page.goto(paper);
  await owner.page.getByRole('link', { name: 'main.tex' }).click();
  await showSource(owner.page);
  await expect(source(owner.page)).toHaveAttribute('contenteditable', 'true');
  await typeAtStart(owner.page, '% regretted\n');
  await expect(status(owner.page)).toHaveText('All edits saved.');
  await restore();
  // Nothing in the editor's file changed: only the announcement shows it was told.
  await expect.poll(() => told.n).toBeGreaterThan(0);

  await editor.page.context().setOffline(true);
  await expect(status(editor.page)).toContainText('Offline.');
  await typeAtStart(editor.page, '% typed offline\n');
  await editor.page.context().setOffline(false);
  await expect(status(editor.page)).toHaveText('All edits saved.', { timeout: 30_000 });
  await expect(editor.page.getByRole('button', { name: /Apply my edits/ })).toHaveCount(0);
  await expect(source(editor.page)).toContainText('% typed offline');
});

test('a restore is not taken as seen because a ticket was fetched: edits typed before the connection syncs are held', async ({
  browser,
}) => {
  const { editor, paper, restore } = await sharedPaper(browser, 'rec-died', [
    { path: 'main.tex', text: MAIN },
  ]);
  // Every socket this page opens from now on passes through here, so that one can be cut and
  // another answered by nothing.
  let online = true;
  let tickets = 0;
  let aborted = false;
  let served!: () => void;
  const ticketServed = new Promise<void>((r) => (served = r));
  let typed!: () => void;
  const hasTyped = new Promise<void>((r) => (typed = r));
  let live = null as { close: () => unknown } | null;
  let mocked = false;
  await editor.page.routeWebSocket(SYNC_SOCKET, (ws) => {
    if (!online) return ws.close();
    // The first socket opened after coming back is answered by nothing, and closed once its
    // ticket is out.
    if (tickets === 0 && started && !mocked) {
      mocked = true;
      void ticketServed.then(() => {
        aborted = true;
        return ws.close();
      });
      return;
    }
    live = ws;
    ws.connectToServer();
  });
  await editor.page.route('**/api/sync-ticket**', async (route) => {
    if (!online) return route.abort();
    // Counted only when the server answered: a request made while still offline is not a ticket.
    const answer = await route.fetch().catch(() => null);
    if (!answer) return route.abort();
    if (started && ++tickets > 1) await hasTyped;
    await route.fulfill({ response: answer });
    if (started && tickets === 1) served();
  });
  let started = false;
  // Loaded again, so that the page's sockets are the ones routed above.
  await editor.page.goto(paper);
  await editor.page.getByRole('link', { name: 'main.tex' }).click();
  await showSource(editor.page);
  await expect(source(editor.page)).toHaveAttribute('contenteditable', 'true');
  await typeAtStart(editor.page, '% regretted\n');
  await expect(status(editor.page)).toHaveText('All edits saved.');

  // Offline with nothing unsent, the paper is restored.
  online = false;
  await editor.page.context().setOffline(true);
  await live?.close();
  await expect(status(editor.page)).toContainText('Offline.');
  await restore();

  // Back online: the first attempt gets its ticket, which names the restore, and then its
  // socket dies. The second attempt waits for the person to have typed before it asks for a ticket.
  started = true;
  await editor.page.context().setOffline(false);
  online = true;
  await expect.poll(() => aborted, { timeout: 30_000 }).toBe(true);
  await typeAtStart(editor.page, '% typed between\n');
  typed();

  await expect(status(editor.page)).toContainText('was restored to an earlier revision', {
    timeout: 30_000,
  });
  await expect(status(editor.page)).toContainText('not saved');
  await expect(source(editor.page)).toHaveAttribute('contenteditable', 'false');
});

// Typed offline in two files; then the owner deletes one, or removes the editor, and the editor
// comes back. No restore happened, so it must not be said to have been one.
async function offlineThenGone(
  browser: Parameters<typeof person>[0],
  tag: string,
  how: 'delete' | 'remove',
) {
  const { owner, editor, paper } = await sharedPaper(browser, tag, [
    { path: 'main.tex', text: MAIN },
    { path: 'body.tex', text: 'Body text.\n' },
  ]);
  const mainTab = editor.page;
  const bodyTab = await mainTab.context().newPage();
  await mainTab.goto(paper);
  await mainTab.getByRole('link', { name: 'main.tex' }).first().click();
  await showSource(mainTab);
  await expect(status(mainTab)).toHaveText('All edits saved.');
  await bodyTab.goto(paper);
  await bodyTab.getByRole('link', { name: 'body.tex' }).first().click();
  await showSource(bodyTab);
  await expect(status(bodyTab)).toHaveText('All edits saved.');

  await mainTab.context().setOffline(true);
  await expect(status(mainTab)).toContainText('Offline.');
  await expect(status(bodyTab)).toContainText('Offline.');
  await typeAtStart(mainTab, '% main typed offline\n');
  await typeAtStart(bodyTab, '% body typed offline\n');
  await owner.page.goto(paper);
  if (how === 'delete') {
    await owner.page.getByRole('button', { name: 'Delete body.tex' }).click();
    await expect(owner.page.getByRole('status')).toContainText('Deleted body.tex.');
  } else {
    await owner.page.getByRole('button', { name: `Remove ${editor.email}` }).click();
    await expect(owner.page.getByRole('button', { name: `Remove ${editor.email}` })).toHaveCount(0);
  }
  await mainTab.context().setOffline(false);
  return { owner, mainTab, bodyTab, paper };
}

for (const how of ['delete', 'remove'] as const) {
  test(`edits typed offline in a file that is then ${how === 'delete' ? 'deleted' : 'taken from the editor'} are said to be unsaved, not held for a restore`, async ({
    browser,
  }) => {
    const { bodyTab } = await offlineThenGone(browser, `rec-gone-${how}`, how);
    await expect(status(bodyTab)).toContainText(
      'You no longer have access to this file, or it has been deleted.',
      { timeout: 30_000 },
    );
    await expect(bodyTab.getByRole('button', { name: /Apply my edits/ })).toHaveCount(0);
    await expect(status(bodyTab)).toContainText('not saved');
    await expect(status(bodyTab)).not.toContainText('restored to an earlier revision');
    // Locked, but what was typed can still be read and selected.
    await expect(source(bodyTab)).toHaveAttribute('contenteditable', 'false');
    await expect(source(bodyTab)).toContainText('% body typed offline');
  });
}

test('deleting one file does not stop another that was typed in offline from being saved', async ({
  browser,
}) => {
  const { owner, mainTab, paper } = await offlineThenGone(browser, 'rec-gone-guard', 'delete');
  await expect(status(mainTab)).toHaveText('All edits saved.', { timeout: 30_000 });
  await owner.page.goto(paper);
  await owner.page.getByRole('link', { name: 'main.tex' }).first().click();
  await showSource(owner.page);
  await expect(source(owner.page)).toContainText('% main typed offline');
});

// The sync service is away (not the browser's network, so a link still opens the next page in
// the app) and a person has typed. Opening another page would drop it without a word.
async function typedWhileSyncIsAway(
  browser: Parameters<typeof person>[0],
  tag: string,
  first: (page: Page) => Promise<void> = async () => {},
) {
  const { editor, paper } = await sharedPaper(browser, tag, [
    { path: 'main.tex', text: MAIN },
    { path: 'body.tex', text: 'Body text.\n' },
  ]);
  const page = editor.page;
  let up = true;
  const open = new Set<{ close: () => unknown }>();
  await page.routeWebSocket(SYNC_SOCKET, (ws) => {
    if (!up) return ws.close();
    open.add(ws);
    ws.connectToServer();
  });
  await page.goto(paper);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await showSource(page);
  await expect(status(page)).toHaveText('All edits saved.');
  await first(page);
  up = false;
  for (const ws of open) await ws.close();
  await expect(status(page)).toContainText('Offline.');
  await typeAtStart(page, '% typed with sync away\n');
  await expect(status(page)).toContainText('Your edits are waiting to be saved.');
  const bodyLink = page.getByRole('navigation', { name: 'Files' }).getByRole('link', {
    name: 'body.tex',
  });
  return { page, paper, bodyLink, back: () => (up = true) };
}

test('words typed while the sync service is away are not dropped by opening another file', async ({
  browser,
}) => {
  const { page, bodyLink, back } = await typedWhileSyncIsAway(browser, 'rec-leave-stay');
  const url = page.url();
  let asked = 0;
  page.once('dialog', (d) => {
    asked++;
    expect(d.message()).toContain('has not been saved yet');
    void d.dismiss();
  });
  await bodyLink.click();
  await expect.poll(() => asked).toBe(1);
  expect(page.url()).toBe(url);
  await expect(source(page)).toContainText('% typed with sync away');

  // Once the service is back and has the edit, the same click asks nothing.
  back();
  await expect(status(page)).toHaveText('All edits saved.', { timeout: 20_000 });
  page.on('dialog', (d) => {
    void d.dismiss();
    throw new Error(`unexpected dialog: ${d.message()}`);
  });
  await bodyLink.click();
  await page.waitForURL((u) => u.href !== url);
  await page
    .getByRole('navigation', { name: 'Files' })
    .getByRole('link', { name: 'main.tex' })
    .click();
  await showSource(page);
  await expect(source(page)).toContainText('% typed with sync away');
});

test('agreeing to leave with edits the sync service has not confirmed leaves once, asking once', async ({
  browser,
}) => {
  const { page } = await typedWhileSyncIsAway(browser, 'rec-leave-go');
  let asked = 0;
  page.on('dialog', (d) => {
    asked++;
    void d.accept();
  });
  // The paper's full page is in the editor's Menu.
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('menuitem', { name: 'Full paper overview' }).click();
  await expect(page).toHaveURL(/\/projects\/[^/]+\/overview\/?(\?.*)?$/);
  expect(asked).toBe(1);
});

test('words typed while the sync service is away are not dropped by Back, which asks as a link does', async ({
  browser,
}) => {
  const { page, back } = await typedWhileSyncIsAway(browser, 'rec-back-stay');
  const url = page.url();
  const asked: string[] = [];
  page.on('dialog', (d) => {
    asked.push(d.message());
    void d.dismiss();
  });
  await page.goBack();
  await expect.poll(() => asked.length).toBe(1);
  expect(asked[0]).toContain('main.tex has not been saved yet');
  await expect(page).toHaveURL(url);
  await expect(source(page)).toContainText('% typed with sync away');
  // Asked again each time, and the page still takes typing.
  await page.goBack();
  await expect.poll(() => asked.length).toBe(2);
  await expect(page).toHaveURL(url);
  await typeAtStart(page, '% and more\n');
  await expect(source(page)).toContainText('% and more');

  // The editor is the one that was there: the service comes back and the words are saved.
  back();
  await expect(status(page)).toHaveText('All edits saved.', { timeout: 20_000 });
  // With nothing unsaved, Back asks nothing and goes to the paper's page; Forward comes back
  // to the file, which has the words.
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'People', exact: true })).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(url);
  await showSource(page);
  await expect(source(page)).toContainText('% typed with sync away');
  await expect(source(page)).toContainText('% and more');
  expect(asked.length).toBe(2);
});

test('agreeing to go back with edits the sync service has not confirmed goes back once, asking once', async ({
  browser,
}) => {
  const { page, paper } = await typedWhileSyncIsAway(browser, 'rec-back-go');
  let asked = 0;
  page.on('dialog', (d) => {
    asked++;
    void d.accept();
  });
  await page.goBack();
  await expect(page).toHaveURL(paper);
  await expect(page.getByRole('heading', { name: 'People', exact: true })).toBeVisible();
  expect(asked).toBe(1);
});

test('Forward asks too, and staying leaves the page that was ahead where it was', async ({
  browser,
}) => {
  // The paper's page is ahead of the file in the tab's history: opened from the file, then Back.
  const { page, back } = await typedWhileSyncIsAway(browser, 'rec-forward', async (page) => {
    // The paper's full page is in the editor's Menu.
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('menuitem', { name: 'Full paper overview' }).click();
    await expect(page.getByRole('heading', { name: 'People', exact: true })).toBeVisible();
    await page.goBack();
    await showSource(page);
    await expect(status(page)).toHaveText('All edits saved.');
  });
  const url = page.url();
  let asked = 0;
  page.on('dialog', (d) => {
    asked++;
    void d.dismiss();
  });
  await page.goForward();
  await expect.poll(() => asked).toBe(1);
  await expect(page).toHaveURL(url);
  await expect(source(page)).toContainText('% typed with sync away');
  back();
  await expect(status(page)).toHaveText('All edits saved.', { timeout: 20_000 });
  await page.goForward();
  await expect(page.getByRole('heading', { name: 'People', exact: true })).toBeVisible();
  expect(asked).toBe(1);
});

test('Back asks in a browser that does not say where in its history it is', async ({ browser }) => {
  const { page, back } = await typedWhileSyncIsAway(browser, 'rec-back-old');
  const url = page.url();
  let asked = 0;
  page.on('dialog', (d) => {
    asked++;
    void d.dismiss();
  });
  // A browser without the Navigation API (some Firefox and Safari versions) takes the other branch.
  await page.evaluate(() =>
    Object.defineProperty(window, 'navigation', { value: undefined, configurable: true }),
  );
  await page.goBack();
  await expect.poll(() => asked).toBe(1);
  await expect(page).toHaveURL(url);
  await expect(source(page)).toContainText('% typed with sync away');
  back();
  await expect(status(page)).toHaveText('All edits saved.', { timeout: 20_000 });
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'People', exact: true })).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(url);
  await showSource(page);
  await expect(source(page)).toContainText('% typed with sync away');
  expect(asked).toBe(1);
});

// What the editor says of a restore: beside the status line, which goes on saying whether this
// person's own edits are saved.
const notice = (page: Page) => page.locator('.editor-notice');

test('a restore made while a file is open is said in its editor: who, to what, and where the paper as it was is kept', async ({
  browser,
}) => {
  const { owner, editor, paper, restore } = await sharedPaper(browser, 'rec-told', [
    { path: 'main.tex', text: MAIN },
  ]);
  const told = countAnnouncements(editor.page);
  // The owner has the file open too, in a second tab.
  const watch = await owner.page.context().newPage();
  await watch.goto(paper);
  await watch.getByRole('link', { name: 'main.tex' }).click();
  await showSource(watch);
  await editor.page.getByRole('link', { name: 'main.tex' }).click();
  await showSource(editor.page);
  // Shut until connected: a space typed before then would scroll the window past the notice.
  await expect(source(editor.page)).toHaveAttribute('contenteditable', 'true');
  await typeAtStart(editor.page, '% regretted\n');
  await expect(status(editor.page)).toHaveText('All edits saved.');
  await expect(source(watch)).toContainText('% regretted');
  await expect(notice(editor.page)).toHaveCount(0);

  await restore();
  await expect(source(editor.page)).not.toContainText('% regretted');
  await expect(notice(editor.page)).toContainText(
    `${owner.email} restored this paper to revision 1 (Good) at `,
  );
  const words = (await notice(editor.page).locator('[aria-live]').textContent()) ?? '';
  const now = Number(/It is now revision (\d+)\./.exec(words)?.[1]);
  expect(now).toBeGreaterThan(1);
  expect(words).toContain(
    `The paper as it was just before, with everything saved until then, is kept as revision ${now - 1}.`,
  );
  // It is directly above the text, on the screen of someone whose caret is in the text.
  await expect(notice(editor.page)).toBeInViewport();
  // The status is still the one status of the editor, and still about this person's edits.
  await expect(status(editor.page)).toHaveText('All edits saved.');
  await expect(notice(editor.page).locator('[aria-live]')).toHaveAttribute('aria-live', 'polite');
  // The person who restored it is told in their own words.
  await expect(notice(watch)).toContainText('You restored this paper to revision 1 (Good) at ');
  await audit(editor.page, 'an editor told of a restore');
  // And so is the paper's history, opened on that comparison.
  await expect(
    notice(editor.page).getByRole('link', { name: /^History of this paper/ }),
  ).toHaveAttribute('href', /\/history\?from=[0-9a-f-]{36}&to=[0-9a-f-]{36}$/);

  // What went is one press away: the comparison of the paper as it was with the restore.
  const [changes] = await Promise.all([
    editor.page.context().waitForEvent('page'),
    notice(editor.page)
      .getByRole('link', { name: /^Show what the restore changed/ })
      .click(),
  ]);
  await expect(
    changes.getByRole('heading', { level: 1, name: `Revision ${now - 1} to revision ${now}` }),
  ).toBeVisible();
  await expect(changes.getByText('% regretted')).toBeVisible();
  await changes.close();

  // The same words in the visual view, and in a narrow window they stay inside it.
  await showVisual(editor.page);
  await expect(notice(editor.page)).toContainText('restored this paper to revision 1');
  await editor.page.setViewportSize({ width: 320, height: 640 });
  expect(await sticksOut(editor.page)).toEqual([]);
  await editor.page.setViewportSize({ width: 1280, height: 720 });
  await showSource(editor.page);

  // Dismissed, it is gone, and the keyboard is back in the text.
  await notice(editor.page).getByRole('button', { name: 'Dismiss' }).click();
  await expect(notice(editor.page)).toHaveCount(0);
  await expect(source(editor.page)).toBeFocused();
  // "Restore" pressed again with nothing changed makes no second restore, and is not said again.
  const before = told.n;
  await restore();
  await expect.poll(() => told.n).toBeGreaterThan(before);
  await expect(notice(editor.page)).toHaveCount(0);
});

test('coming back online to a paper that was restored meanwhile, the editor says who restored it', async ({
  browser,
}) => {
  const { owner, editor, restore } = await sharedPaper(browser, 'rec-back', [
    { path: 'main.tex', text: MAIN },
  ]);
  await editor.page.getByRole('link', { name: 'main.tex' }).click();
  await showSource(editor.page);
  await expect(source(editor.page)).toHaveAttribute('contenteditable', 'true');
  await typeAtStart(editor.page, '% regretted\n');
  await expect(status(editor.page)).toHaveText('All edits saved.');

  // Away with nothing unsent: on return the text has changed, and the editor says why.
  await editor.page.context().setOffline(true);
  await expect(status(editor.page)).toContainText('Offline.');
  await restore();
  await expect(notice(editor.page)).toHaveCount(0);
  await editor.page.context().setOffline(false);
  await expect(status(editor.page)).toHaveText('All edits saved.', { timeout: 30_000 });
  await expect(source(editor.page)).not.toContainText('% regretted');
  await expect(notice(editor.page)).toContainText(
    `${owner.email} restored this paper to revision 1 (Good) at `,
  );
  await expect(notice(editor.page)).toContainText('Anything typed after that moment is still');
  await notice(editor.page).getByRole('button', { name: 'Dismiss' }).click();
  await expect(notice(editor.page)).toHaveCount(0);

  // Away with an edit unsent: it is held as before, and beside the choice the editor says who
  // restored the paper and to what.
  await typeAtStart(editor.page, '% regretted\n');
  await expect(status(editor.page)).toHaveText('All edits saved.');
  await editor.page.context().setOffline(true);
  await expect(status(editor.page)).toContainText('Offline.');
  await typeAtStart(editor.page, '% typed offline\n');
  await restore();
  await editor.page.context().setOffline(false);
  await expect(status(editor.page)).toContainText('was restored to an earlier revision', {
    timeout: 30_000,
  });
  await expect(notice(editor.page)).toContainText(
    `${owner.email} restored this paper to revision 1 (Good) at `,
  );
  await expect(notice(editor.page)).not.toContainText('still in the text');
  await expect(editor.page.getByRole('button', { name: /Apply my edits/ })).toBeVisible();
});

const BODY = 'The body.\n';
const READS = '\\documentclass{article}\n\\begin{document}\n\\input{body}\n\\end{document}\n';
// The tree's links, as they read: root first, then the rest; a file in a folder shows its own name.
const fileLinks = (page: Page) => page.getByRole('navigation', { name: 'Files' }).getByRole('link');

test('a file a co-author adds, renames or deletes shows in an open editor at once, and the editor goes on', async ({
  browser,
}) => {
  const { owner, editor } = await sharedPaper(browser, 'rec-files', [
    { path: 'main.tex', text: READS },
    { path: 'body.tex', text: BODY },
  ]);
  const { page } = editor;
  await page.getByRole('link', { name: 'body.tex' }).first().click();
  await showSource(page);
  await expect(source(page)).toHaveAttribute('contenteditable', 'true');
  await typeAtStart(page, '% before the rename\n');
  await expect(status(page)).toHaveText('All edits saved.');
  await expect(fileLinks(page)).toHaveText(['main.tex', 'body.tex']);

  // Added by the owner: it is in the editor's list, to open, with no reload.
  await owner.page.getByLabel('Name, with folders if you like').fill('notes.tex');
  await owner.page.getByRole('button', { name: 'Add file' }).click();
  await expect(owner.page.getByRole('status')).toHaveText('Added notes.tex.');
  await expect(fileLinks(page)).toHaveText(['main.tex', 'body.tex', 'notes.tex']);

  // Renamed by the owner while the editor has it open: the name follows everywhere it is said.
  const row = owner.page.getByRole('row', { name: /body\.tex/ });
  await row.locator('summary').click();
  await row.getByLabel('New name for body.tex').fill('sections/body.tex');
  await row.getByRole('button', { name: 'Rename' }).click();
  await owner.page.getByRole('button', { name: 'Rename and update that line' }).click();
  await expect(owner.page.getByRole('status')).toContainText('Renamed to sections/body.tex');
  await expect(fileLinks(page)).toHaveText(['main.tex', 'notes.tex', 'body.tex']);
  await expect(page.getByRole('link', { name: 'sections/body.tex' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(page.getByRole('region', { name: 'Editor for sections/body.tex' })).toBeVisible();
  // The open file is the current row of the file sidebar (the editor bar no longer repeats its
  // path): only the new name is current, and nothing still says the old one.
  await expect(
    page.getByRole('navigation', { name: 'Files' }).locator('a[aria-current="page"]'),
  ).toHaveAccessibleName('sections/body.tex');
  await expect(page.getByRole('region', { name: 'Editor for body.tex' })).toHaveCount(0);
  await expect(source(page)).toHaveAttribute('aria-label', 'LaTeX source of sections/body.tex');
  await expect(page).toHaveTitle(/^sections\/body\.tex · /);
  // It is the same editor: the words are there, Undo still takes back what this person typed,
  // and typing is saved.
  await expect(status(page)).toHaveText('All edits saved.');
  await source(page).click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(source(page)).not.toContainText('% before the rename');
  await typeAtStart(page, '% after the rename\n');
  await expect(status(page)).toHaveText('All edits saved.');
  await showVisual(page);
  await expect(
    page.getByRole('textbox', { name: 'sections/body.tex, visual editor' }),
  ).toBeVisible();
  await showSource(page);
  await audit(page, 'an editor whose file was renamed');

  // Deleted by the owner: a file that is not open goes from the list...
  await owner.page.getByRole('button', { name: 'Delete notes.tex' }).click();
  await expect(owner.page.getByRole('status')).toContainText('Deleted notes.tex.');
  await expect(fileLinks(page)).toHaveText(['main.tex', 'body.tex']);
  // ...and the one that is open says that it was deleted, not that access may have been lost.
  await owner.page.getByRole('button', { name: 'Delete sections/body.tex' }).click();
  await owner.page.getByRole('button', { name: 'Delete sections/body.tex anyway' }).click();
  await expect(owner.page.getByRole('status')).toContainText('Deleted sections/body.tex.');
  await expect(status(page)).toHaveText(
    'You no longer have access to this file, or it has been deleted.',
    { timeout: 20_000 },
  );
  await expect(notice(page)).toContainText(
    'This file has been deleted from the paper. The revision saved just before still has it.',
  );
  await expect(notice(page).getByRole('link')).toHaveCount(0);
  await expect(fileLinks(page)).toHaveText(['main.tex']);
  // What was typed is still there to copy.
  await expect(source(page)).toContainText('% after the rename');
});

test('a file the restore takes out says so in its editor, and the list of files follows the restore', async ({
  browser,
}) => {
  const { owner, editor, paper, restore } = await sharedPaper(browser, 'rec-out', [
    { path: 'main.tex', text: MAIN },
  ]);
  await owner.page.getByLabel('Name, with folders if you like').fill('notes.tex');
  await owner.page.getByRole('button', { name: 'Add file' }).click();
  await expect(owner.page.getByRole('status')).toHaveText('Added notes.tex.');
  // The owner has main.tex open in a second tab; the editor has the new file open.
  const watch = await owner.page.context().newPage();
  await watch.goto(paper);
  await watch.getByRole('link', { name: 'main.tex' }).click();
  await expect(fileLinks(watch)).toHaveText(['main.tex', 'notes.tex']);
  const { page } = editor;
  await page.goto(paper);
  await page.getByRole('link', { name: 'notes.tex' }).click();
  await showSource(page);
  // The editor is shut until it has connected. A space typed into it before then is not text
  // but the browser's "page down": it scrolls the window past the notice that comes later.
  await expect(source(page)).toHaveAttribute('contenteditable', 'true');
  await typeAtStart(page, '% written in the new file\n');
  await expect(status(page)).toHaveText('All edits saved.');

  // Revision 1 has no notes.tex.
  await restore();
  await expect(status(page)).toHaveText(
    'You no longer have access to this file, or it has been deleted.',
    { timeout: 20_000 },
  );
  await expect(notice(page)).toContainText(
    `${owner.email} restored this paper to revision 1 (Good) at `,
  );
  await expect(notice(page)).toContainText(
    'This file is not in that revision, so it is no longer in the paper. The paper as it was just before, with this file, is kept as revision ',
  );
  await expect(notice(page)).not.toContainText('still in the text');
  await expect(notice(page)).toBeInViewport();
  await expect(fileLinks(page)).toHaveText(['main.tex']);
  await audit(page, 'an editor whose file a restore took out');
  // The words stay in the locked editor, to copy; what the restore did to the paper is one press
  // away, in the comparison with the paper as it was.
  await expect(source(page)).toContainText('% written in the new file');
  const [changes] = await Promise.all([
    page.context().waitForEvent('page'),
    notice(page)
      .getByRole('link', { name: /^Show what the restore changed/ })
      .click(),
  ]);
  await expect(
    changes.getByRole('heading', { level: 1, name: /^Revision \d+ to revision \d+$/ }),
  ).toBeVisible();
  await expect(changes.getByRole('region', { name: 'notes.tex', exact: true })).toContainText(
    'Removed',
  );
  await changes.close();
  // An editor of a file the restore kept is told of the restore as before, and loses the file
  // from its list.
  await expect(notice(watch)).toContainText('You restored this paper to revision 1 (Good) at ');
  await expect(fileLinks(watch)).toHaveText(['main.tex']);
});
