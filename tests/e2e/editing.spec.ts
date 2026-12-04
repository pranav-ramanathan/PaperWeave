// Live editing in the app: two people in one file, a reviewer reading along, and edits made
// while offline. Needs the services in infra/compose.yaml and the sync server.
import { expect, type Page, test } from '@playwright/test';
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { readZip, writeZip } from '../../packages/server/src/archive';
import {
  audit,
  emailedLink,
  joinPaper,
  person,
  run,
  showSource,
  showVisual,
  signIn,
} from './helpers';
import { importZip, openOverview } from './start';

const FIXTURE = join(import.meta.dirname, '../../fixtures/ieee-multifile');

function fixtureZip() {
  const files: { path: string; bytes: Buffer }[] = [];
  const walk = (dir: string) => {
    for (const f of readdirSync(dir).sort()) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) walk(p);
      else files.push({ path: relative(FIXTURE, p), bytes: readFileSync(p) });
    }
  };
  walk(FIXTURE);
  return files;
}

const status = (page: Page) =>
  page.getByRole('region', { name: /^Editor for/ }).getByRole('status');
const source = (page: Page) => page.locator('.editor .cm-content');
/** Type at the very start of the file, as a person would. */
async function typeAtStart(page: Page, text: string) {
  await source(page).click();
  await page.keyboard.press('ControlOrMeta+Home');
  await page.keyboard.type(text);
}

test('two people edit a file together, a reviewer reads along, and offline edits are kept', async ({
  browser,
}) => {
  const owner = await person(browser, 'ed-owner');
  const editor = await person(browser, 'ed-editor');
  const reviewer = await person(browser, 'ed-reviewer');
  const files = fixtureZip();
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Live ${run}.zip`);
  writeFileSync(zip, await writeZip(files));

  await owner.page.goto('/sign-in');
  await signIn(owner.page, owner.email);
  await importZip(owner.page, zip);
  await expect(owner.page.getByRole('heading', { name: `Live ${run}` })).toBeVisible();
  for (const [who, role] of [
    [editor, 'editor'],
    [reviewer, 'reviewer'],
  ] as const) {
    await owner.page.getByLabel('Their email address').fill(who.email);
    await owner.page.getByLabel('Their role').selectOption(role);
    await owner.page.getByRole('button', { name: 'Send invitation' }).click();
    await expect(owner.page.getByRole('status')).toContainText(who.email);
    await who.page.goto(await emailedLink(who.email, '/invitations/'));
    await signIn(who.page, who.email);
    await joinPaper(who.page);
    await expect(
      who.page.getByText(`You are ${role === 'editor' ? 'an' : 'a'} ${role}`),
    ).toBeVisible();
  }

  // Both open the same file. Each sees its text, a saved state, and the other person.
  await owner.page.getByRole('link', { name: 'sections/intro.tex' }).click();
  await showSource(owner.page);
  await expect(source(owner.page)).toContainText('\\section{Introduction}');
  await expect(status(owner.page)).toHaveText('All edits saved.');
  await editor.page.goto(owner.page.url());
  await showSource(editor.page);
  await expect(status(editor.page)).toHaveText('All edits saved.');
  await expect(owner.page.getByText(`Also here: ${editor.email}`)).toBeVisible();
  await expect(editor.page.getByText(`Also here: ${owner.email}`)).toBeVisible();

  await typeAtStart(owner.page, '% owner was here\n');
  await expect(source(editor.page)).toContainText('% owner was here');
  await typeAtStart(editor.page, '% editor too\n');
  await expect(source(owner.page)).toContainText('% editor too');
  await expect(status(owner.page)).toHaveText('All edits saved.');
  await expect(status(editor.page)).toHaveText('All edits saved.');

  // The reviewer sees the edits arrive but cannot make any.
  await reviewer.page.goto(owner.page.url());
  await showSource(reviewer.page);
  await expect(status(reviewer.page)).toHaveText('Read only. You can read along but not edit.');
  await expect(source(reviewer.page)).toContainText('% editor too');
  await source(reviewer.page).click();
  await reviewer.page.keyboard.type('REVIEWER WROTE THIS');
  await expect(source(reviewer.page)).not.toContainText('REVIEWER WROTE THIS');

  // The owner loses the connection, keeps typing, and is told the edits are waiting.
  await owner.page.context().setOffline(true);
  await expect(status(owner.page)).toContainText('Offline.');
  await typeAtStart(owner.page, '% written offline\n');
  await expect(status(owner.page)).toContainText('waiting to be saved');
  await expect(source(editor.page)).not.toContainText('% written offline');
  await owner.page.context().setOffline(false);
  await expect(status(owner.page)).toHaveText('All edits saved.', { timeout: 30_000 });
  await expect(source(editor.page)).toContainText('% written offline');

  // The download holds the edited file, and every other file exactly as uploaded.
  await openOverview(owner.page);
  const [download] = await Promise.all([
    owner.page.waitForEvent('download'),
    owner.page.getByRole('link', { name: 'Download ZIP' }).click(),
  ]);
  const back = await readZip(readFileSync(await download.path()));
  const bytes = (path: string) => Buffer.from(back.entries.find((e) => e.path === path)!.bytes);
  const original = files.find((f) => f.path === 'sections/intro.tex')!.bytes.toString();
  expect(bytes('sections/intro.tex').toString()).toBe(
    '% written offline\n% editor too\n% owner was here\n' + original,
  );
  for (const f of files)
    if (f.path !== 'sections/intro.tex') expect(bytes(f.path).equals(f.bytes), f.path).toBe(true);
});

test('the source view shows invisible characters and Backspace removes one', async ({
  browser,
}) => {
  const owner = await person(browser, 'invisible-owner');
  const page = owner.page;
  const main = '\\documentclass{article}\n\\begin{document}\nHello world.\n\\end{document}\n';
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Invisible ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await page.goto('/sign-in');
  await signIn(page, owner.email);
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(status(page)).toHaveText('All edits saved.');
  await showSource(page);
  await expect(source(page)).toContainText('Hello world.');

  await typeAtStart(page, 'Q');
  await page.keyboard.press('Backspace');
  await page.keyboard.insertText('x\u200by\u202fz');
  const marks = source(page).locator('.cm-specialChar');
  await expect(marks).toHaveCount(2);
  await expect(marks.nth(0)).toHaveAttribute('title', 'Invisible character U+200B');
  await expect(marks.nth(1)).toHaveAttribute('title', 'Invisible character U+202F');
  // The caret is after z: move back to just after the first character and delete it.
  await page.keyboard.press('ArrowLeft'); // before z
  await page.keyboard.press('ArrowLeft'); // before U+202F
  await page.keyboard.press('ArrowLeft'); // before y
  await page.keyboard.press('Backspace'); // removes U+200B
  await expect(marks).toHaveCount(1);
  await expect(marks.first()).toHaveAttribute('title', 'Invisible character U+202F');
});

test('the save status is never a moment behind: "Saving" with the edit, "All edits saved." with the server\'s yes', async ({
  browser,
}) => {
  const owner = await person(browser, 'save-status');
  const page = owner.page;
  // The status as it reads at two moments: when this tab sends an edit to the server, and when
  // the server says it holds them all. Read once the tab has done what it does at that moment
  // (its own handlers, and the drawing they ask for at once), before anything else can run: a
  // person looking at the page then would see these words.
  await page.addInitScript(() => {
    const seen: string[] = [];
    Object.assign(window, { saveStatus: seen });
    const read = (moment: string) =>
      seen.push(
        `${moment}: ${document.querySelector('[aria-label^="Editor for"] [role="status"]')?.textContent}`,
      );
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) {
      const b = data instanceof Uint8Array ? data : null;
      // The file's name (its length, then it), then 0 for sync and 2 for an update.
      if (b && b[b[0] + 1] === 0 && b[b[0] + 2] === 2) queueMicrotask(() => read('edit sent'));
      return send.call(this, data);
    };
    const Native = WebSocket;
    window.WebSocket = class extends Native {
      constructor(...args: ConstructorParameters<typeof WebSocket>) {
        super(...args);
        // After the sync library's own listener, which it adds as soon as it has made the socket.
        queueMicrotask(() =>
          this.addEventListener('message', (e) => {
            if (!(e.data instanceof ArrayBuffer)) return;
            if (new TextDecoder().decode(e.data).includes('"saved":true')) read('saved');
          }),
        );
      }
    };
  });
  const main = '\\documentclass{article}\n\\begin{document}\nHello world.\n\\end{document}\n';
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Save status ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await page.goto('/sign-in');
  await signIn(page, owner.email);
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await showSource(page);
  await expect(status(page)).toHaveText('All edits saved.');
  await source(page).click();
  await page.keyboard.press('ControlOrMeta+Home');
  const seen = () =>
    page.evaluate(() => (window as unknown as { saveStatus: string[] }).saveStatus);
  await page.evaluate(() => {
    (window as unknown as { saveStatus: string[] }).saveStatus.length = 0;
  });

  await page.keyboard.press('%');
  await expect.poll(async () => (await seen()).some((s) => s.startsWith('saved: '))).toBe(true);
  const said = await seen();
  // Before, the status was set as a transition, drawn when React got round to it: on a busy page
  // it still said "All edits saved." a second after the key (and CI's tests, typing and then
  // waiting for "All edits saved.", went on with the edit unsaved).
  expect(said.find((s) => s.startsWith('edit sent: '))).toBe('edit sent: Saving your edits…');
  expect(said.find((s) => s.startsWith('saved: '))).toBe('saved: All edits saved.');
  await expect(status(page)).toHaveText('All edits saved.');
});

test('a file opens in the view its person last chose', async ({ browser }) => {
  test.setTimeout(180_000);
  const owner = await person(browser, 'view-owner');
  const page = owner.page;
  const view = (name: string) =>
    page.getByRole('group', { name: 'View' }).getByRole('button', { name });
  const visual = page.locator('.editor .visual .ProseMirror');
  const main = [
    '\\documentclass{article}',
    '\\begin{document}',
    'Latency stays below forty milliseconds.',
    '',
    '\\begin{tikzpicture}',
    '\\draw (0,0) -- (1,1);',
    '\\end{tikzpicture}',
    '',
    '\\input{body}',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `View ${run}.zip`);
  writeFileSync(
    zip,
    await writeZip([
      { path: 'main.tex', bytes: Buffer.from(main) },
      { path: 'body.tex', bytes: Buffer.from('Nothing else is claimed here.\n') },
      { path: 'refs.bib', bytes: Buffer.from('@book{k, title={A Title}}\n') },
    ]),
  );
  await page.goto('/sign-in');
  await signIn(page, owner.email);
  await importZip(page, zip);
  await page.waitForURL(/\/projects\/[0-9a-f-]{36}/);
  const paper = page.url();
  const open = async (name: string) => {
    await page.getByRole('link', { name, exact: true }).first().click();
    await page.waitForURL(/\/files\//);
    await expect(page.getByRole('region', { name: `Editor for ${name}` })).toBeVisible();
  };

  // Nothing chosen yet: the visual view.
  await open('main.tex');
  await expect(view('Visual')).toHaveAttribute('aria-pressed', 'true');
  await expect(visual).toBeVisible();

  // Source chosen, then the page reloaded: still the source.
  await showSource(page);
  await page.reload();
  await expect(view('Source')).toHaveAttribute('aria-pressed', 'true');
  await expect(source(page)).toBeVisible();
  await expect(source(page)).toContainText('Latency stays below forty');
  await audit(page, 'a file opened in the source view');

  // Another file of the paper opens in the source too.
  await page.goto(paper);
  await open('body.tex');
  await expect(view('Source')).toHaveAttribute('aria-pressed', 'true');
  await expect(source(page)).toContainText('Nothing else is claimed here.');

  // Visual chosen, then reloaded: visual. A switch the page makes itself is not remembered.
  await showVisual(page);
  await page.reload();
  await expect(view('Visual')).toHaveAttribute('aria-pressed', 'true');
  await page.goto(paper);
  await open('main.tex');
  await expect(view('Visual')).toHaveAttribute('aria-pressed', 'true');
  await visual.getByRole('button', { name: 'Edit in source' }).first().click();
  await expect(view('Source')).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(view('Visual')).toHaveAttribute('aria-pressed', 'true');
  await expect(visual).toBeVisible();

  // A file with no visual view shows its source, and leaves the choice as it was.
  await page.goto(paper);
  await open('refs.bib');
  await expect(source(page)).toContainText('A Title');
  await page.goto(paper);
  await open('main.tex');
  await expect(view('Visual')).toHaveAttribute('aria-pressed', 'true');

  // The choice belongs to a browser: someone else on their own paper still starts in visual.
  await showSource(page);
  const other = await person(browser, 'view-other');
  await other.page.goto('/sign-in');
  await signIn(other.page, other.email);
  await importZip(other.page, zip);
  await other.page.waitForURL(/\/projects\/[0-9a-f-]{36}/);
  await other.page.getByRole('link', { name: 'main.tex', exact: true }).first().click();
  await expect(
    other.page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Visual' }),
  ).toHaveAttribute('aria-pressed', 'true');
});

test('the source view completes citation keys, labels and environments', async ({ browser }) => {
  const owner = await person(browser, 'complete-owner');
  const page = owner.page;
  const main = [
    '\\documentclass{article}',
    '\\begin{document}',
    '\\section{Intro}\\label{sec:intro}',
    'Words.',
    '',
    '\\bibliographystyle{plain}',
    '\\bibliography{refs}',
    '\\end{document}',
    '',
  ].join('\n');
  const bib =
    '@book{knuth1984,\n  author = {Donald E. Knuth},\n  title = {The TeXbook},\n  year = {1984}\n}\n';
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Complete ${run}.zip`);
  writeFileSync(
    zip,
    await writeZip([
      { path: 'main.tex', bytes: Buffer.from(main) },
      { path: 'refs.bib', bytes: Buffer.from(bib) },
    ]),
  );
  await page.goto('/sign-in');
  await signIn(page, owner.email);
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(status(page)).toHaveText('All edits saved.');
  await showSource(page);
  await expect(source(page)).toContainText('Words.');
  /** The file as the editor holds it, line by line (it is short: every line is drawn). */
  const lines = () =>
    page
      .locator('.editor .cm-line')
      .evaluateAll((ls) => ls.map((l) => l.textContent ?? '').join('\n'));
  const list = page.locator('.cm-tooltip-autocomplete');
  /**
   * Take the option chosen in the list with Enter. CodeMirror ignores Enter for its first 75 ms
   * on screen (its interactionDelay, so that a key already on its way is not taken as a choice):
   * no person is that quick, and the test waits as long.
   */
  const choose = async (option: RegExp) => {
    await expect(list.getByRole('option', { name: option, selected: true })).toBeVisible();
    await page.waitForTimeout(150);
    await page.keyboard.press('Enter');
  };

  // After `\cite{`, the keys of the bibliography; Enter takes the one chosen.
  await source(page).click();
  await page.keyboard.press('ControlOrMeta+Home');
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  await page.keyboard.type(' See \\cite{');
  await choose(/knuth1984/);
  await expect.poll(lines).toContain('Words. See \\cite{knuth1984}');
  await page.keyboard.press('End');

  // After `\ref{`, the labels of the paper.
  await page.keyboard.type(' and \\ref{');
  await choose(/sec:intro/);
  await expect.poll(lines).toContain('Words. See \\cite{knuth1984} and \\ref{sec:intro}');
  await page.keyboard.press('End');

  // After `\begin{`, the environments; the one chosen is closed with its `\end`, and the caret
  // waits inside it.
  await page.keyboard.press('Enter');
  await page.keyboard.type('\\begin{itemiz');
  await choose(/^itemize/);
  await page.keyboard.type('First');
  await expect
    .poll(lines)
    .toContain('and \\ref{sec:intro}\n\\begin{itemize}\n\tFirst\n\\end{itemize}\n');
  await expect(list).toHaveCount(0);
  await expect(status(page)).toHaveText('All edits saved.');
});
