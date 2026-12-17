// Shared by the browser tests that need a signed-in person.
import AxeBuilder from '@axe-core/playwright';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeZip } from '../../packages/server/src/archive';
import { type Auth, createAuth, safePath } from '../../packages/server/src/auth';
import { connect } from '../../packages/server/src/db';
import { bytesOfLog, readLogs } from '../../packages/server/src/sync';
import {
  type Browser,
  type BrowserContext,
  expect,
  type Locator,
  type Page,
  test,
} from '@playwright/test';

// Where the web server and the sync server are: slot A's ports unless E2E_WEB_PORT and
// E2E_SYNC_PORT say otherwise (playwright.config.ts reads the same two; see README.md).
export const ORIGIN = `http://localhost:${process.env.E2E_WEB_PORT || 3100}`;
/** Matches the address of the sync server's socket, for `routeWebSocket`. */
export const SYNC_SOCKET = new RegExp(`:${process.env.E2E_SYNC_PORT || 4100}`);
export const MAIL = process.env.MAILPIT_URL ?? 'http://localhost:8025';
// Each worker process loads this file itself. The worker's number keeps two workers that start
// in the same millisecond from sharing addresses and names.
export const run = `${Date.now().toString(36)}w${process.env.TEST_PARALLEL_INDEX ?? '0'}`;
export const address = (who: string) => `${who}-${run}@example.org`;

/** The first link in the newest email sent to an address that has one, if any has come. */
async function newestLink(to: string, containing: string): Promise<string | null> {
  const found = await (
    await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`)
  ).json();
  for (const m of found.messages ?? []) {
    const { Text } = await (await fetch(`${MAIL}/api/v1/message/${m.ID}`)).json();
    const link = /https?:\/\/\S+/.exec(Text as string)?.[0];
    if (link?.includes(containing)) return link;
  }
  return null;
}

/**
 * The first link in the newest email sent to an address, waited for. `after` is the link that
 * was the newest before the email was asked for: one that is still on its way is waited for,
 * and the one before it is not taken for it.
 */
export async function emailedLink(
  to: string,
  containing: string,
  after?: string | null,
): Promise<string> {
  for (let i = 0; i < 40; i++) {
    const link = await newestLink(to, containing);
    if (link && link !== after) return link;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`no email with a ${containing} link reached ${to}`);
}

/** Ask for a sign-in link on the page that is showing the form, then follow it. */
/**
 * Sign in by the emailed link, as a person does: the form, the email (read from the mail
 * catcher), the confirm page and its button. For the tests of signing in, of the emails that
 * mention people and of invitations; every other test signs in with `signIn`.
 */
export async function signInByEmail(page: Page, email: string) {
  // The email is sent after the form has its answer. Someone who has signed in by email before
  // has an older link in the same inbox, which is used up: read now, so that it is not followed
  // in place of the one this asks for.
  const before = await newestLink(email, '/sign-in/confirm');
  await page.getByLabel('Email address').fill(email);
  const [answer] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/auth/sign-in/magic-link')),
    page.getByRole('button', { name: 'Email me a sign-in link' }).click(),
  ]);
  // Looked at here so that, if the link was not sent, the failure says what the server said.
  // The page itself says only that it could not be sent.
  expect(
    `${answer.status()} ${answer.ok() ? '' : await answer.text().catch(() => '')}`.trim(),
    'the answer to asking for a sign-in link',
  ).toBe('200');
  await expect(page.getByRole('status')).toContainText('Check');
  await confirmSignIn(page, await emailedLink(email, '/sign-in/confirm', before));
}

// The same sign-in as the server's, in this test process: the link is asked for and confirmed
// through the auth of @paperweave/server against the run's database, with the web server's secret,
// as the confirm page's action does (packages/server/src/testing.ts signIn does the same for the
// sandbox tests). Only the email between the two is left out.
let seeding: { auth: Auth; tokens: Map<string, string> } | undefined;
function seeder() {
  if (seeding) return seeding;
  const tokens = new Map<string, string>();
  const pool = connect(
    process.env.DATABASE_URL ?? 'postgres://paperweave:paperweave@localhost:5432/paperweave',
  );
  const auth = createAuth(pool, async ({ email, token }) => void tokens.set(email, token), {
    ...(process.env as Record<string, string>),
    BETTER_AUTH_SECRET:
      process.env.BETTER_AUTH_SECRET ?? 'local-tests-only-3kq9Zr7mVx2Lp8Tn5Wc1Yd4Hb6Jf0Gs',
    BETTER_AUTH_URL: ORIGIN,
    TRUSTED_IP_HEADER: 'x-forwarded-for',
  });
  return (seeding = { auth, tokens });
}

/** Give the browser the session cookies from confirming a sign-in link. */
export async function signInWithCookie(page: Page, email: string) {
  const { auth, tokens } = seeder();
  const asked = await auth.handler(
    new Request(`${ORIGIN}/api/auth/sign-in/magic-link`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': `10.250.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`,
      },
      body: JSON.stringify({ email }),
    }),
  );
  expect(`${asked.status} ${asked.ok ? '' : await asked.text()}`.trim(), 'asking for a link').toBe(
    '200',
  );
  const verified = await auth.api.magicLinkVerify({
    query: { token: tokens.get(email)! },
    headers: new Headers(),
    returnHeaders: true,
  });
  const host = new URL(ORIGIN).hostname;
  await page.context().addCookies(
    verified.headers.getSetCookie().map((c) => {
      const [pair] = c.split(';');
      const at = pair.indexOf('=');
      return {
        name: pair.slice(0, at),
        value: pair.slice(at + 1),
        domain: host,
        path: '/',
        httpOnly: true,
        sameSite: 'Lax' as const,
      };
    }),
  );
}

/**
 * Sign in on the sign-in page the test is on, and land where it would have led (its `next`, or
 * the papers), without the email. The sign-in form and the emailed link have their own tests
 * (signInByEmail).
 */
export async function signIn(page: Page, email: string) {
  await signInWithCookie(page, email);
  const here = new URL(page.url());
  await page.goto(safePath(here.pathname === '/sign-in' ? here.searchParams.get('next') : null));
}

/** Open the emailed page and press its button, as a person does. */
export async function confirmSignIn(page: Page, link: string) {
  await page.goto(link);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  // Until the action has answered: a page opened before then cuts it short.
  await page.waitForURL((url) => url.pathname !== '/sign-in/confirm');
}

/**
 * A page that is refused something by its own content policy is broken or under attack, and
 * neither should pass quietly: thrown from here, it fails the test that was running.
 */
export function refusals(context: BrowserContext) {
  context.on('console', (said) => {
    // Why an edit was not made is said in the console, and belongs in a failing test's output.
    if (said.text().startsWith('edit not made:')) console.log(said.text());
    if (said.type() === 'error' && said.text().includes('Content Security Policy'))
      throw new Error(`${said.page()?.url()}: ${said.text()}`);
  });
  // Nor should a page fetch other pages before anyone asks for them. The framework does that
  // for every link in view unless the link says not to, and each such fetch draws the whole
  // page on the server: a paper's page set off its editor, for several files, and all the
  // checks before submitting.
  context.on('request', (asked) => {
    if (asked.headers()['next-router-prefetch'])
      throw new Error(`${asked.url()} was fetched before anyone asked for it`);
  });
  // Nor should a page throw something nobody catches, or say in its console that something is
  // wrong with it. (A request that fails says so there too, and tests make requests fail on
  // purpose: those are left alone.) This is how a field's pattern that browsers could not
  // read, and so ignored, was found.
  context.on('weberror', (failed) => {
    throw new Error(`${failed.page()?.url()}: ${failed.error().message}`);
  });
  context.on('console', (said) => {
    if (said.type() === 'error' && !said.text().startsWith('Failed to load resource'))
      throw new Error(`${said.page()?.url()}: ${said.text()}`);
    // One warning is refused too: the visual editor's library saying a caret was put where no
    // text can go. Such a caret is not drawn, and typing lands somewhere else.
    if (said.text().startsWith('TextSelection endpoint not pointing into a node'))
      throw new Error(`${said.page()?.url()}: ${said.text()}`);
  });
}

/**
 * Hold back the page's scripts, as a slow line does. Call what it returns to let them through.
 * Go to the page with `waitUntil: 'domcontentloaded'`: the default would wait for the scripts.
 */
export async function scriptsHeld(page: Page) {
  let go!: () => void;
  const gate = new Promise<void>((r) => (go = r));
  await page.route(/\/_next\/static\/.+\.js(\?|$)/, async (route) => {
    await gate;
    await route.continue().catch(() => {}); // the page may have gone by then
  });
  return go;
}

/**
 * A slow machine, on request: E2E_CPU_THROTTLE=4 makes every page of the context four times
 * slower, the first and any the test opens later. `newPage` is wrapped so that it returns only
 * once the page's rate is set (the page is still blank, nothing of the app has run). A page the
 * app opens itself (a popup) has no such call to wait on; the `page` event covers it.
 */
function slowDown(context: BrowserContext) {
  const rate = Number(process.env.E2E_CPU_THROTTLE);
  if (!(rate > 1)) return;
  const slowed = new WeakMap<Page, Promise<unknown>>();
  const slow = (page: Page) => {
    if (!slowed.has(page)) {
      slowed.set(
        page,
        context
          .newCDPSession(page)
          .then((cdp) => cdp.send('Emulation.setCPUThrottlingRate', { rate }))
          .catch(() => {}), // the page was closed before it was set
      );
    }
    return slowed.get(page)!;
  };
  const newPage = context.newPage.bind(context);
  context.newPage = async () => {
    const page = await newPage();
    await slow(page);
    return page;
  };
  context.on('page', (page) => void slow(page));
}

let people = 0;
/** The test now running, and the browser windows it has opened through `person`. */
let running = '';
const opened: BrowserContext[] = [];
export async function person(browser: Browser, who: string) {
  // The runner does not close what a test opens this way. Left open, a test's pages stay
  // connected and keep asking for builds and tickets under every later test. So the first
  // person of a test closes the last test's windows. (The last test's close with the browser.)
  if (running !== test.info().testId) {
    running = test.info().testId;
    // A route the last test set may be handling a request as its window closes; its handler's
    // fetch then fails, and that failure would land on this test. Dropped first, quietly.
    await Promise.all(
      opened.splice(0).map(async (context) => {
        await context.unrouteAll({ behavior: 'ignoreErrors' });
        await Promise.all(
          context.pages().map((page) => page.unrouteAll({ behavior: 'ignoreErrors' })),
        );
        await context.close();
      }),
    );
  }
  // Sign-in is rate-limited per client address (five links a minute) where the server trusts a
  // header for it. The test server does (TRUSTED_IP_HEADER in playwright.config.ts), and each
  // person in a test is a different client with an address of their own, as a proxy in front
  // would report.
  const ip = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${++people}`;
  const context = await browser.newContext({ extraHTTPHeaders: { 'x-forwarded-for': ip } });
  // E2E_THEME=dark (or light): the person has chosen the colours (apps/web/lib/theme.ts), as the
  // control in the app bar sets them.
  if (process.env.E2E_THEME === 'dark' || process.env.E2E_THEME === 'light')
    await context.addCookies([
      {
        name: 'pw_theme',
        value: process.env.E2E_THEME,
        domain: new URL(test.info().project.use.baseURL ?? ORIGIN).hostname,
        path: '/',
      },
    ]);
  refusals(context);
  opened.push(context);
  slowDown(context);
  const page = await context.newPage();
  return { page, email: address(who) };
}

/**
 * The line the caret is on in the source view, as the editor counts it. Not the place of its
 * `.cm-line` among its siblings: CodeMirror draws only the lines near the screen, and lines far
 * above stand as one `.cm-gap`, so a long line scrolled away (a narrow column wraps it tall) would
 * make line 7 the third child. The editor is found from the DOM as `EditorView.findFromDOM` does.
 */
export const caretLine = (page: Page) =>
  page.evaluate(() => {
    const sel = getSelection();
    const node = sel?.anchorNode;
    const content = (node instanceof Element ? node : node?.parentElement)
      ?.closest('.cm-line')
      ?.closest('.cm-content');
    type View = {
      posAtDOM(node: Node, offset: number): number;
      state: { doc: { lineAt(pos: number): { number: number } } };
    };
    const view = (content as (Element & { cmTile?: { root?: { view?: View } } }) | undefined)
      ?.cmTile?.root?.view;
    if (!content || !view) return 0;
    return view.state.doc.lineAt(view.posAtDOM(node!, sel!.anchorOffset)).number;
  });

/** On a file's page, switch to the LaTeX source view. The choice is remembered by the browser. */
/**
 * The text of the source editor without other people's carets: the editor draws each one with
 * the person's name as text, in among the words.
 */
export const sourceText = (page: Page) =>
  page.locator('.editor .cm-content').evaluate((el) => {
    const copy = el.cloneNode(true) as HTMLElement;
    for (const caret of copy.querySelectorAll('.cm-ySelectionCaret')) caret.remove();
    return copy.textContent ?? '';
  });
export const showSource = (page: Page) =>
  page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Source' }).click();

/**
 * The drawn paper on a file's page: Pages where the web server was started with PAGES=1 (the old
 * visual view is hidden behind it then), else the old visual view. The same as pages-drawn's
 * GALLEY with PAGES on.
 */
export const PAPER =
  process.env.PAGES === '1'
    ? '[data-testid="pages-view"] .pg-galley:not(.pg-probe)'
    : '.editor .visual .ProseMirror';

/**
 * On a file's page, Pages chosen by hand where the paper opened in Source, as a person does
 * (several files: lib/pages/opens.ts); a paper open in Pages is left as it is. Once the
 * editor is made, which has chosen the view it opens in, so that the click is heard.
 */
export async function choosePages(page: Page) {
  await expect(page.locator('.editor .source .cm-content')).toBeAttached();
  const pages = page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Pages' });
  if ((await pages.getAttribute('aria-pressed')) !== 'true') await pages.click();
  await expect(page.getByTestId('pages-view')).toBeVisible();
}

/** On a file's page, switch to the visual view. */
export const showVisual = (page: Page) =>
  page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Visual' }).click();

/**
 * The whole text of the file open on a page, as its editor holds it now. The source view's editor
 * is bound to the file's shared text, and stays (hidden) under the visual view and Pages too, so
 * this is the text whichever view was typed in. Found from the DOM as `caretLine` finds it.
 */
const editorText = (page: Page) =>
  page.locator('.editor .source .cm-content').evaluate((content) => {
    type View = { state: { doc: { toString(): string } } };
    const view = (content as Element & { cmTile?: { root?: { view?: View } } }).cmTile?.root?.view;
    return view ? view.state.doc.toString() : null;
  });

/**
 * A file's text as the database holds it: what is saved for good. Null if it has no log of edits
 * (nobody has opened it to edit yet). Read in one statement, so never half of a compaction.
 */
async function savedText(fileId: string) {
  const pool = connect(
    process.env.DATABASE_URL ?? 'postgres://paperweave:paperweave@localhost:5432/paperweave',
  );
  try {
    const log = (await readLogs(pool, [fileId])).get(fileId);
    return log ? new TextDecoder().decode(bytesOfLog({ eol: 'lf', bom: false }, log)) : null;
  } finally {
    await pool.end();
  }
}

/**
 * Wait until what was typed into a file is saved: until the database holds exactly the text the
 * page's editor holds, and the editor's status says so.
 *
 * Asked of the database, not read off the status's changes. The status says "Saving" from the
 * first key until the server has answered, about 300 ms after the last; it was once required to
 * be seen before "All edits saved." (which alone could be the one from before the typing). A test
 * that waited for something else between its typing and this (revisions.spec.ts, for a restore
 * made in another tab) then looked only after "Saving" had come and gone, and failed on a status
 * that was right.
 */
export async function typingSaved(page: Page) {
  await logHoldsEditor(page);
  // The save status in the editor's bar: Pages has statuses of its own under it (its status chip,
  // and a note on the paper's look, "Approximate layout: …", shown or not as the look arrives).
  const status = page
    .getByRole('region', { name: /^Editor for/ })
    .locator('.editor-bar')
    .getByRole('status');
  await expect(status).toHaveText('All edits saved.', { timeout: 15_000 });
}

/** The database holds exactly the text the page's editor holds (see `typingSaved`). */
async function logHoldsEditor(page: Page, timeout = 15_000) {
  const fileId = /\/files\/([0-9a-f-]{36})(?:[/?#]|$)/.exec(page.url())?.[1];
  if (!fileId) throw new Error(`${page.url()} is not a file's page`);
  // A loaded machine (several test slots at once) can take more than the default 5 s to confirm.
  await expect
    .poll(
      async () => {
        const here = await editorText(page);
        return here !== null && here === (await savedText(fileId));
      },
      { message: 'the database holds the text the editor holds', timeout },
    )
    .toBe(true);
}

/**
 * The file is saved as `want`, asked of one layer after another, so that a failure says which
 * one is behind and a slow machine cannot look like a lost key (nor a lost key like a slow
 * machine):
 *
 * 1. the page's editor holds `want`. A difference here is the page's own: a key that did not
 *    arrive, or went somewhere else. Nothing about the server is asked yet.
 * 2. the database's log holds what the editor holds. Until it does the edits are on their way,
 *    and the editor says "Saving your edits…": the sync server takes one edit at a time, and on a
 *    loaded machine it was 2 to 6 s behind the last of forty keys.
 * 3. the paper's export (`exported`) gives `want`: the bytes a person would download.
 *
 * The export alone was asked before, from the last key on, for 15 or 20 s. On a loaded machine
 * its first answer was the text of a moment before the last keys were saved, and one later
 * answer that took longer than the rest of the wait (the file store slow, or not answering)
 * left that as the last word: the test failed showing text that looked as if keys had been
 * lost, while the page and the database had every one (G1-F24, G1-F25).
 *
 * `within` is the time for all three together, the same the export alone had: each layer has
 * what the ones before it left.
 */
export async function savedBytes(
  page: Page,
  want: string,
  exported: () => Promise<string>,
  { within, message = 'the saved file' }: { within: number; message?: string },
) {
  const until = Date.now() + within;
  // Never 0, which would be no limit at all.
  const left = () => Math.max(1, until - Date.now());
  await expect
    .poll(() => editorText(page), {
      message: `${message}: the page's editor holds it (a difference here is in the page: a key lost, or put elsewhere)`,
      timeout: left(),
    })
    .toBe(want);
  await logHoldsEditor(page, left());
  await expect
    .poll(exported, {
      message: `${message}: the export gives it (the page and the database already hold it)`,
      timeout: left(),
    })
    .toBe(want);
}

/**
 * Send keys (`send`), and have the page receive `n` key presses: counted by a listener the page
 * runs before any of its own, so that a key the browser's driver did not deliver (or delivered
 * to another page) fails here, as the driver's, and never further on as text the app lost.
 */
export async function keysArrive(page: Page, n: number, send: () => Promise<void>) {
  const count = () =>
    page.evaluate(() => {
      const w = window as unknown as { __keysDown?: number };
      if (w.__keysDown === undefined) {
        w.__keysDown = 0;
        addEventListener('keydown', (e) => void (e.isTrusted && w.__keysDown!++), true);
      }
      return w.__keysDown;
    });
  const before = await count();
  await send();
  await expect
    .poll(async () => (await count()) - before, {
      message: `the page received the ${n} keys the test sent`,
    })
    .toBe(n);
}

/** Double-click a word in an editor, as a person would to select it. */
export async function selectWord(page: Page, within: string, word: string) {
  // The file's text arrives a moment after its page does.
  await expect(page.locator(within)).toContainText(word);
  const selected = () => page.evaluate(() => getSelection()!.toString());
  // Where the middle of the word is, once it stays there: at the same place in two frames running,
  // and with nothing drawn over it. As the file opens, its text is drawn for a frame below where it
  // stays (the preamble's block 60 px tall, then 32: the text moves up 28 px). A word measured in
  // that frame and pressed in the next was missed: the press fell below the line and selected its
  // last word, whose menu (Comment, Suggest…) is drawn above the line, over this word; pressed
  // again at the word, the press went to the menu's Comment, which opened a comment on the wrong
  // word in place of the button the test went on to press (mail-down:43, on a fast machine).
  const place = () =>
    page.evaluate(
      async ([sel, w]) => {
        const host = document.querySelector(sel);
        const middle = () => {
          if (!host) return null;
          const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            const i = n.textContent!.indexOf(w);
            if (i < 0) continue;
            n.parentElement!.scrollIntoView({ block: 'center' });
            const range = document.createRange();
            range.setStart(n, i);
            range.setEnd(n, i + w.length);
            const r = range.getBoundingClientRect();
            return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
          }
          return null;
        };
        const before = middle();
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const at = middle();
        if (!before || !at) return { at, state: 'not shown' };
        if (before.x !== at.x || before.y !== at.y) return { at, state: 'moving' };
        const top = document.elementFromPoint(at.x, at.y);
        if (!top || !host!.contains(top))
          return {
            at,
            state: `under <${top?.tagName.toLowerCase()}> "${top?.textContent?.trim().slice(0, 30)}"`,
          };
        return { at, state: 'still' };
      },
      [within, word] as const,
    );
  // Measured, then pressed. Something drawn above the text a moment later (a panel that has just
  // changed, a note) can move it between the two, and the press lands beside the word: then it is
  // measured and pressed again.
  for (let attempt = 1; ; attempt++) {
    let at: { x: number; y: number } | null = null;
    await expect
      .poll(
        async () => {
          const got = await place();
          at = got.at;
          return got.state;
        },
        { message: `"${word}" in ${within}, still and with nothing over it` },
      )
      .toBe('still');
    const { x, y } = at!;
    await page.mouse.dblclick(x, y);
    if (attempt === 3) break;
    try {
      await expect.poll(selected, { timeout: 1500 }).toBe(word);
      return;
    } catch {
      // Moved under the pointer: measure again.
    }
  }
  await expect.poll(selected).toBe(word);
}

/** Put the caret just after a word in an editor, with one click at the word's end. */
export async function clickAfter(page: Page, within: string, word: string) {
  const at = await pointAfter(page, within, word);
  await page.mouse.click(at.x, at.y);
}

/**
 * Where to press to be on a word's last letter in an editor (or in its middle, to double-click it),
 * with the pointer moved there. Measured, then pressed, and what is under the point is looked at
 * between the two. In the visual view the lines around a short paragraph are buttons ("Edit in
 * source" on the preamble above, on the end of the document below), a few lines away. Text moved by
 * something drawn above it a moment later put the press on one of them: the editor switched to the
 * source view and the visual view's tools were gone (a chart test waited for "Figure" there until
 * its timeout). So the press is made only where the word's own line still is, else measured again.
 *
 * The look is taken after the page has drawn a frame. A block of the visual view out of sight is
 * not laid out (content-visibility), and stands at a guessed height until the frame after it is
 * scrolled to; the word is measured before that frame. Near the end of a file, with the editor
 * scrolled to its bottom, the blocks taking their true height moved the last word 33px up, and a
 * double-click measured on it landed on the "End of document" block below, selecting nothing
 * (insert.spec.ts, with two tests at a time). So what is under the point must also hold the word.
 */
export async function pointAfter(
  page: Page,
  within: string,
  word: string,
  on: 'end' | 'middle' = 'end',
) {
  await expect(page.locator(within)).toContainText(word);
  for (let attempt = 1; ; attempt++) {
    const measured = await measureAfter(page, within, word);
    if (!measured) throw new Error(`"${word}" is not shown in ${within}`);
    const at = { x: on === 'end' ? measured.x : measured.middle, y: measured.y };
    await page.mouse.move(at.x, at.y);
    const under = await page.evaluate(
      async ([sel, w, x, y]) => {
        await new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)));
        const el = document.elementFromPoint(x as number, y as number);
        const root = el?.closest(sel as string);
        if (el && root && !el.closest('button'))
          for (let e: Element | null = el; e && e !== root; e = e.parentElement)
            if (e.textContent?.includes(w as string)) return null;
        return el ? `<${el.tagName.toLowerCase()} class="${el.className}">` : 'nothing';
      },
      [within, word, at.x, at.y] as const,
    );
    if (under === null) {
      // Justification can move a word within the same line after reload.
      const now = await measureAfter(page, within, word, false);
      if (now && now.x === measured.x && now.middle === measured.middle && now.y === measured.y)
        return { ...at, end: measured.x };
    }
    if (attempt === 5)
      throw new Error(
        `"${word}" in ${within} kept moving from under the pointer: ${under ?? 'the word moved within its line'}`,
      );
    await page.waitForTimeout(200);
  }
}

async function measureAfter(page: Page, within: string, word: string, scroll = true) {
  return page.evaluate(
    ([sel, w, scroll]) => {
      // The word itself, centred in what scrolls it and in the window. Centring only the element
      // that holds it is not enough: a long wrapped line can be taller than the editor, and its
      // middle in view leaves a word at its end below the editor's edge, where the press would
      // land on whatever is under the editor.
      const centred = (range: Range) => {
        let r = range.getBoundingClientRect();
        for (let s = scroll ? range.startContainer.parentElement : null; s; s = s.parentElement) {
          if (s.scrollHeight <= s.clientHeight) continue;
          if (!/(auto|scroll)/.test(getComputedStyle(s).overflowY)) continue;
          const box = s.getBoundingClientRect();
          s.scrollTop += r.top + r.height / 2 - (box.top + box.height / 2);
          r = range.getBoundingClientRect();
        }
        if (scroll && (r.top < 0 || r.bottom > innerHeight)) {
          scrollBy(0, r.top + r.height / 2 - innerHeight / 2);
          r = range.getBoundingClientRect();
        }
        return { x: r.right - 1, y: r.y + r.height / 2, middle: r.x + r.width / 2 };
      };
      const walker = document.createTreeWalker(document.querySelector(sel)!, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const i = n.textContent!.indexOf(w);
        if (i < 0) continue;
        if (scroll) n.parentElement!.scrollIntoView({ block: 'center' });
        const range = document.createRange();
        range.setStart(n, i);
        range.setEnd(n, i + w.length);
        return centred(range);
      }
      // No single text node holds the word: decorations (a spelling mark on a made-up word, say)
      // split a paragraph's text into several. Look in the joined text of one block.
      const host = document.querySelector(sel)!;
      for (const block of host.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li, figcaption, td')) {
        const nodes: Text[] = [];
        const parts = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
        for (let n = parts.nextNode(); n; n = parts.nextNode()) nodes.push(n as Text);
        const joined = nodes.map((n) => n.data).join('');
        const i = joined.indexOf(w);
        if (i < 0) continue;
        const place = (offset: number, atEnd: boolean) => {
          let seen = 0;
          for (const n of nodes) {
            const end = seen + n.data.length;
            if (atEnd ? offset <= end : offset < end) return { node: n, offset: offset - seen };
            seen = end;
          }
          return null;
        };
        const a = place(i, false);
        const b = place(i + w.length, true);
        if (!a || !b) continue;
        if (scroll) block.scrollIntoView({ block: 'center' });
        const range = document.createRange();
        range.setStart(a.node, a.offset);
        range.setEnd(b.node, b.offset);
        return centred(range);
      }
      return null;
    },
    [within, word, scroll] as const,
  );
}

/**
 * What Pages says, outside the page: one indicator in the editor's toolbar row (PagesView, the
 * owner's decision of 9 December: "notes leave the sheet; one indicator stays outside the sheet").
 * In it, the status's words (`.pg-status`, a live region, its state in `data-state`), what the page
 * said last (`.pg-said`, an edit refused, with its Undo where it has one), an edit held, and the
 * button that opens the details (`.pg-indicator`): what is not drawn as in the PDF (`.pg-unlike`),
 * a failed build's line (`.pg-error`), the notes on the paper's look (`.pages-note`) and its setup.
 */
export const PAGES_BAR = '[role="toolbar"][aria-label="Editor tools"] .pages-bar';
export const PAGES_STATUS = `${PAGES_BAR} .pg-status`;
export const PAGES_SAID = `${PAGES_BAR} .pg-said`;
export const PAGES_DETAILS = `${PAGES_BAR} .pg-details`;

/** Open the indicator's details (where they are not open). */
export async function openDetails(page: Page) {
  const toggle = page.locator(`${PAGES_BAR} .pg-indicator`);
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(page.locator(PAGES_DETAILS)).toBeVisible();
}

/** Close the indicator's details (where they are open). */
export async function closeDetails(page: Page) {
  const toggle = page.locator(`${PAGES_BAR} .pg-indicator`);
  if ((await toggle.getAttribute('aria-expanded')) === 'true') await toggle.click();
  await expect(page.locator(PAGES_DETAILS)).toBeHidden();
}

/**
 * The parts of the page the indicator's details name as not drawn as in the PDF (what "Show which"
 * listed before), read with the details opened and shut again as they were.
 */
export async function partsListed(page: Page): Promise<string[]> {
  const toggle = page.locator(`${PAGES_BAR} .pg-indicator`);
  const open = (await toggle.getAttribute('aria-expanded')) === 'true';
  if (!open) await openDetails(page);
  const parts = await page.locator(`${PAGES_DETAILS} .pg-unlike li`).allTextContents();
  if (!open) await closeDetails(page);
  return parts;
}

/** Everything axe can check against WCAG 2.1 A and AA on the page as it stands. */
export async function audit(page: Page, what: string) {
  expect(await axeFound(page, what)).toEqual([]);
}

/**
 * Pages at rest: the page as it stays, for axe (and anything else that reads colours) to read.
 * A build that comes in settles the page on TeX's lines, and the lines that moves fade in from
 * faint ink (settle.ts, motion.css); so does every line of a new view, which is made when the
 * paper's own look arrives. axe waits for no fade running as it starts (`axeFound`), but one that
 * starts while it reads was read part-way, at 0.35 opacity: color-contrast on those lines
 * (pages-reflow:32, pages-cite:233, pages-pdf:8). So, where a Pages view is on the page, this
 * waits until no settle is still to come:
 *
 * - no build is running, and the text is not ahead of the PDF (a build is then on its way), as
 *   the page's status says (`data-pdf`, lib/pdfstate.ts);
 * - the page is settled on the newest PDF it has heard of (`data-settled` = `data-newest`), and
 *   drawn in the look it keeps (`data-look`);
 * - the status no longer says the build is on its way (`data-state` "building", honest.ts
 *   `caughtUp`): what the page takes from the build has all come. The pictures of the blocks
 *   Pages cannot draw are asked for on a clock of their own (hardfeed.ts, every 1.5 to 5 s), and
 *   until they come those blocks are drawn as their LaTeX, taller: the title, a table and the
 *   references moved the page break of pages-onscreen's Page Down as they arrived (7 runs in 20
 *   with the page read as soon as it had settled on the PDF);
 * - nothing is left to lay out (`data-pending`).
 *
 * Where the page has heard of no PDF there is nothing to settle on. A spec that holds the page's
 * line maps back says so (`held`): a map held is never applied, so the page cannot settle and
 * nothing moves until the spec lets it through.
 */
export async function atRest(page: Page, { held = false }: { held?: boolean } = {}) {
  if (!(await page.getByTestId('pages-view').count())) return;
  await expect
    .poll(
      () =>
        page.evaluate((held) => {
          const view = document.querySelector('[data-testid="pages-view"]');
          if (!view) return 'at rest';
          const root = view.querySelector('.pg-root');
          // Pages' status: one indicator in the editor's toolbar row (PAGES_BAR), never on the page.
          const status =
            document.querySelector('[role="toolbar"] .pages-bar .pg-status') ??
            view.querySelector('.pg-status');
          const pdf = status?.getAttribute('data-pdf');
          if (!root) return 'not drawn yet';
          if (pdf === 'building') return 'a build is running';
          if (pdf === 'ahead') return 'the text is ahead of the PDF: a build is on its way';
          const newest = root.getAttribute('data-newest') ?? '';
          if (newest && view.getAttribute('data-look') !== 'final') return 'its look is to come';
          if (newest && !held && root.getAttribute('data-settled') !== newest)
            return `not settled on ${newest} yet`;
          if (newest && !held && status?.getAttribute('data-state') === 'built')
            return 'what the page takes from the build is still to come';
          if (view.getAttribute('data-pending') === 'true') return 'still laying out';
          return 'at rest';
        }, held),
      { message: 'Pages is at rest', timeout: 180_000, intervals: [250] },
    )
    .toBe('at rest');
}

/**
 * The page's spelling and grammar checks, watched from now on (call it before the paper opens).
 * `answered` waits for the check of the text as it now stands: the one asked for after the last
 * edit (`edited` says there was one), and its answer. For the rows that time keys (@timing).
 *
 * The editor asks for a check when a file opens, and again 1.5 s after what was typed is saved
 * (Language.tsx). The checker, LanguageTool, runs on the test machine, beside the browser, and a
 * check of a 30-page paper keeps it on two to three of a runner's four CPUs: for 1 to 8 s after
 * the job's first paper opens (its JVM is cold), and again after the first window's 200 keys. A
 * window that began meanwhile was timed with the page's main thread waiting for a CPU: the kernel
 * counted 15 to 70 ms of waiting inside single key tasks that used 10 to 28 ms of CPU, java the
 * largest user of the CPUs each time (PR #470). A person's checker is on a server, not on the
 * machine they type on, so a window starts once the check is answered. The answer's own work in
 * the page (the findings drawn, 25 a frame) is over by then too.
 */
export function languageChecks(page: Page) {
  const seen = { pending: 0, lastAsked: 0 };
  let edit = Date.now();
  const check = (r: { url(): string; method(): string }) =>
    r.method() === 'GET' && /\/projects\/[^/]+\/grammar\?file=/.test(r.url());
  page.on('request', (r) => {
    if (!check(r)) return;
    seen.pending++;
    seen.lastAsked = Date.now();
  });
  const over = (r: { url(): string; method(): string }) => {
    if (check(r)) seen.pending--;
  };
  page.on('requestfinished', over);
  page.on('requestfailed', over);
  return {
    /** The text was changed just now. */
    edited: () => void (edit = Date.now()),
    answered: () =>
      expect
        .poll(() => seen.lastAsked >= edit && seen.pending === 0, {
          message: 'the language check of the text as it stands is answered',
          timeout: 60_000,
          intervals: [100],
        })
        .toBe(true),
  };
}

/** What axe finds on the page (WCAG 2.1 A and AA), one line each, named for `what`. */
export async function axeFound(page: Page, what: string) {
  // On a client-side navigation the new page is drawn a moment (tens of milliseconds) before its
  // <title> is put in; a full load has it from the first byte. Audit the page once it is whole.
  await expect(page).toHaveTitle(/\S/);
  // Pages: the page as it stays, no settle still to come (`atRest`).
  await atRest(page);
  // axe reads each colour as it stands. A change of theme (or a hover) starts the colour
  // transitions of the buttons and the file tree (120 ms), and Pages fades in the lines the build
  // settled (120 ms); these only move when the page draws a frame. On a busy machine none may
  // come before axe runs, and it then read the old theme's background behind the new theme's
  // text, or the faint ink a settled line starts from. Audit once nothing that ends is moving
  // (a spinner never ends).
  await page.waitForFunction(
    () =>
      !document
        .getAnimations()
        .some(
          (a) => a.playState === 'running' && a.effect?.getComputedTiming().endTime !== Infinity,
        ),
  );
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return violations.map(
    (v) => `${what}: ${v.id} (${v.help}) at ${v.nodes.map((n) => n.target).join('; ')}`,
  );
}

/**
 * What sticks out past the right edge of a narrow window, so that the page has to be scrolled
 * sideways to read it. Things that scroll sideways within themselves are allowed to: a wide
 * table, a line of source, a page of the PDF.
 */
export const sticksOut = (page: Page) =>
  page.evaluate(() => {
    const wide = document.documentElement.scrollWidth - window.innerWidth;
    if (wide <= 1) return [];
    const inScroller = (el: Element) => {
      for (let p = el.parentElement; p; p = p.parentElement) {
        const o = getComputedStyle(p).overflowX;
        if (o === 'auto' || o === 'scroll' || o === 'hidden') return true;
      }
      return false;
    };
    const out: string[] = [`the page is ${wide}px wider than the window`];
    for (const el of document.querySelectorAll('body *')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.right <= window.innerWidth + 1 || inScroller(el)) continue;
      // The outermost culprits only.
      if ([...out].some((o) => o.includes(`<${el.parentElement?.tagName.toLowerCase()}`))) continue;
      out.push(
        `<${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? `.${el.className.split(' ')[0]}` : ''}> reaches ${Math.round(r.right)}px: "${(el.textContent ?? '').trim().slice(0, 40)}"`,
      );
      if (out.length > 6) break;
    }
    return out;
  });

/**
 * Wait until React has taken this element over from the server's markup: its handlers answer
 * from then on, and not before. The page is drawn, and `load` has fired, before that. For a
 * test that sends one event of its own making (`dispatchEvent`) straight after a page opens;
 * Playwright's own clicks and typing wait, and a person's drag sends its event again.
 *
 * React says so only in what it keeps on the element: the fiber it made for it. That is there
 * from the moment React starts on the element, some frames before the handlers answer; they do
 * once the tree the fiber is in is the one the root shows (`root.current`), and that is asked.
 */
export async function hydrated(target: Locator) {
  await expect
    .poll(() =>
      target.evaluate((el) => {
        type Fiber = { return: Fiber | null; stateNode?: { current?: Fiber } };
        const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
        let fiber = key ? (el as unknown as Record<string, Fiber>)[key] : null;
        while (fiber?.return) fiber = fiber.return;
        return !!fiber && fiber.stateNode?.current === fiber;
      }),
    )
    .toBe(true);
}

/**
 * A drop as the browser makes it: a dragover and then a drop, at the middle of the element (or,
 * with `at: 'end'`, just after its last word, so that a drop on a paragraph lands after its text
 * however wide the paragraph is drawn), carrying a file (given as base64) and/or words. Says
 * whether each was cancelled: one that is not makes the browser open a dropped file in the tab,
 * away from the app.
 */
export function dropOn(
  target: Locator,
  what: {
    file?: { name: string; type: string; base64: string };
    text?: string;
    html?: string;
    at?: 'middle' | 'end';
  },
) {
  return target.evaluate((el, c) => {
    const data = new DataTransfer();
    if (c.file) {
      const bytes = Uint8Array.from(atob(c.file.base64), (ch) => ch.charCodeAt(0));
      data.items.add(new File([bytes], c.file.name, { type: c.file.type }));
    }
    if (c.html) data.setData('text/html', c.html);
    if (c.text) data.setData('text/plain', c.text);
    const box = el.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(el);
    const last = [...range.getClientRects()].at(-1);
    const end = c.at === 'end' && last;
    const at = {
      clientX: end ? Math.min(last.right + 2, box.right - 1) : box.left + box.width / 2,
      clientY: end ? last.top + last.height / 2 : box.top + box.height / 2,
      bubbles: true,
      cancelable: true,
      dataTransfer: data,
    };
    const over = new DragEvent('dragover', at);
    el.dispatchEvent(over);
    const drop = new DragEvent('drop', at);
    el.dispatchEvent(drop);
    return { over: over.defaultPrevented, drop: drop.defaultPrevented };
  }, what);
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * A slow line to the sync server: every frame, each way, is held for `line.each` milliseconds,
 * in order. The delay can be changed while the page is open (0 is no delay). Set up before the
 * page that is to be slowed is loaded: it takes hold of the connections of pages loaded after it.
 */
export async function slowLine(page: Page, each = 0) {
  const line = { each };
  const lane = (send: (m: string | Buffer) => void) => {
    let chain = Promise.resolve();
    let last = 0;
    return (m: string | Buffer) => {
      const due = Math.max(Date.now() + line.each, last);
      last = due;
      chain = chain.then(async () => {
        const wait = due - Date.now();
        if (wait > 0) await sleep(wait);
        send(m);
      });
    };
  };
  await page.routeWebSocket(SYNC_SOCKET, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage(lane((m) => server.send(m)));
    server.onMessage(lane((m) => socket.send(m)));
  });
  return line;
}

/** A paper of three paragraphs and a table, for tests of the visual view over a slow line. */
const SLOW_MAIN = [
  '\\documentclass{article}',
  '\\usepackage{booktabs}',
  '\\begin{document}',
  '\\section{Intro}',
  '',
  'The first paragraph talks about latency in the editor and ends here alphaend.',
  '',
  'Latency stays below forty milliseconds for most edits, and emphasis bravoend.',
  '',
  'The third paragraph is where the person clicks and ends charlieend.',
  '',
  '\\begin{table}[t]',
  '  \\caption{Edits checked per template}',
  '  \\centering',
  '  \\begin{tabular}{@{}lrr@{}}',
  '    \\toprule',
  '    Template & Edits & Bytes \\\\',
  '    \\midrule',
  '    article & 4000 & 0 \\\\',
  '    amsart & 3000 & 0 \\\\',
  '    \\bottomrule',
  '  \\end{tabular}',
  '\\end{table}',
  '',
  '\\bibliographystyle{plain}',
  '\\bibliography{refs}',
  '\\end{document}',
  '',
].join('\n');
const SLOW_BIB =
  '@book{knuth1984,\n  author = {Donald E. Knuth},\n  title = {The {\\TeX}book},\n  publisher = {Addison-Wesley},\n  year = {1984}\n}\n';

/** Sign in, import the paper above, and open main.tex in the visual view, over a line not yet slowed. */
export async function slowPaper(browser: Browser, who: string) {
  const { page, email } = await person(browser, who);
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Slow ${who} ${run}.zip`);
  writeFileSync(
    zip,
    await writeZip([
      { path: 'main.tex', bytes: Buffer.from(SLOW_MAIN) },
      { path: 'refs.bib', bytes: Buffer.from(SLOW_BIB) },
    ]),
  );
  await page.goto('/sign-in');
  await signIn(page, email);
  // An import of one paper opens its editor on the root file, main.tex.
  await importPaper(page, zip);
  await expect(page).toHaveURL(EDITOR);
  const paper = page.url();
  const line = await slowLine(page);
  await page.goto(paper);
  await expect(page.locator('.editor .visual .ProseMirror')).toContainText('charlieend');
  await expect(
    page
      .getByRole('region', { name: /^Editor for/ })
      .locator('.editor-bar')
      .getByRole('status'),
  ).toHaveText('All edits saved.', { timeout: 30_000 });
  return { page, line };
}

/** A paper's editor, on one of its files: where a paper's own address leads. */
export const EDITOR = /\/projects\/[0-9a-f-]{36}\/files\/[0-9a-f-]{36}$/;
/** A paper's overview: the full page of files, labels, people, revisions and the rest. */
export const OVERVIEW = /\/projects\/[0-9a-f-]{36}\/overview$/;

/** The id of the paper whose page (editor, overview, or any page under it) is showing. */
export function paperId(page: Page) {
  const id = /\/projects\/([0-9a-f-]{36})/.exec(page.url())?.[1];
  if (!id) throw new Error(`${page.url()} is not a page of a paper`);
  return id;
}

/** Go to the overview of the paper whose page is showing (or of the paper with that id). */
export async function toOverview(page: Page, id = paperId(page)) {
  await page.goto(`/projects/${id}/overview`);
}

/** An archive to import: a path, or a file made in the test. */
export type Archive = string | { name: string; mimeType: string; buffer: Buffer };

/** What a new paper starts from: '' is an empty paper (no files), else a template's id. */
export type Start = '' | 'article' | 'ieee' | 'ams';
const START: Record<Start, string> = {
  '': 'Empty Paper',
  article: 'Blank Article',
  ieee: 'IEEE Conference',
  ams: 'AMS Math',
};

/**
 * On the papers page (/projects): `+ New Paper`, the kind of paper, its name, Create paper. An
 * empty paper (the default, as the old form's) opens on its overview, since it has no file to
 * edit; one from a template opens in the editor on its root file. Returns the paper's id.
 */
export async function newPaper(page: Page, name: string, start: Start = '') {
  await page.getByRole('button', { name: 'New Paper' }).click();
  await page.getByRole('menuitem', { name: START[start] }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name of a new paper').fill(name);
  await dialog.getByRole('button', { name: 'Create paper' }).click();
  await page.waitForURL(start ? EDITOR : OVERVIEW);
  return paperId(page);
}

/**
 * Import an archive as the dialog does, by the dialog: `+ New Paper`, `Upload Project`, the file,
 * the button. For the tests of importing and uploading; the others use `importPaper`.
 */
export async function importPaperByDialog(page: Page, archive: Archive) {
  await startImport(page, archive);
  await page.waitForURL((url) => url.pathname !== '/projects' || url.search !== '');
}

/**
 * Import an archive as one paper (or several) and open where the import leads, as the dialog
 * does, without the dialog: the archive is posted to the same route the dialog's form posts to
 * (/api/projects/import, which imports it with @paperweave/server's importZip), as the person
 * signed in on this page. The dialog itself is tested in import.spec.ts and uploading.spec.ts.
 * Choose `overview` to go directly to the overview of a single imported paper.
 */
export async function importPaper(
  page: Page,
  archive: Archive,
  open: 'paper' | 'overview' = 'paper',
) {
  const file =
    typeof archive === 'string'
      ? {
          name: archive.split('/').at(-1)!,
          mimeType: 'application/zip',
          buffer: readFileSync(archive),
        }
      : archive;
  const answer = await page.request.post(`${ORIGIN}/api/projects/import`, {
    multipart: { zip: file },
    headers: { origin: ORIGIN },
    maxRedirects: 0,
  });
  const to = answer.headers().location;
  expect(`${answer.status()} ${to}`, 'where the import leads').toMatch(/^303 \/projects/);
  if (open === 'overview')
    expect(to, 'a single imported paper').toMatch(/^\/projects\/[0-9a-f-]{36}$/);
  await page.goto(open === 'overview' ? `${to}/overview` : to);
  await page.waitForURL((url) => url.pathname !== '/projects' || url.search !== '');
}

/**
 * The same, without waiting for where it leads: for a test of the upload itself (its progress, a
 * store that does not answer). The dialog stays open until the page is left.
 */
export async function startImport(page: Page, archive: Archive) {
  await page.getByRole('button', { name: 'New Paper' }).click();
  await page.getByRole('menuitem', { name: 'Upload Project (ZIP/tar)' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Archive file').setInputFiles(archive);
  await dialog.getByRole('button', { name: 'Import ZIP or tar' }).click();
}

/**
 * On an invitation's page: Join this paper, then the paper's overview (where "You are an editor"
 * and the rest of the paper's page are). Joining opens the paper's address, which is its editor
 * when it has a file to edit.
 */
export async function joinPaper(page: Page) {
  await page.getByRole('button', { name: 'Join this paper' }).click();
  await page.waitForURL(/\/projects\/[0-9a-f-]{36}/);
  if (!OVERVIEW.test(new URL(page.url()).pathname)) await toOverview(page);
}

/**
 * In the editor: open the Review drawer (comments and proposals), unless it is open already. The
 * drawer's state is remembered by the browser, so pressing its button blindly could close it.
 */
export async function openReview(page: Page) {
  const button = page.getByRole('button', { name: /^Review \(/ });
  if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click();
  await expect(page.getByRole('region', { name: 'Comments' })).toBeVisible();
}
