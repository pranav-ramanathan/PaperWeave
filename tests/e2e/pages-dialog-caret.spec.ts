// Pages: a window closed gives the caret back where it was, every time (the follow-up to G1-F17;
// seen once in CI on pages-habits.spec.ts, "the shortcuts the toolbar advertises": after the
// Equation, Citation and Reference windows were opened and closed with Escape, the caret was at
// the start of the first heading, and the next shortcut was refused there).
//
// The cause: a native window closing hands the keyboard back to the text, with the document's
// selection still in the window that is gone. Given the page's focus then (a driver's next key,
// here the Escape coming up; for a person, the browser's window coming back to the front), Chrome
// puts a caret at the first place of the text and says so (`selectionchange`), and the editor
// took that for a move. The editor's own caret was put back when the window's `close` was heard,
// which normally came first; on a busy machine it came after the browser's word. Now the editor's
// caret is on the screen as the keyboard comes back (keys.ts, `watch`), and the browser has
// nothing to reset. Here the busy machine's order is made certain: each window's `close` is held
// back until the browser has said where its caret is, or two frames have gone by. Every window,
// closed by Escape and by Cancel, round and round while a build of the paper lands; after each,
// the keyboard is in the text just after "Swift", and what is typed at the end goes there.
//
// Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import { expect, type Page, test } from '@playwright/test';
import { readZip } from '../../packages/server/src/archive';
import { atRest, person, pointAfter, run } from './helpers';
import { signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');
test.use({ viewport: { width: 1280, height: 900 } });

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley.ProseMirror`;
const ROOT = `${VIEW} .pg-root`;

const BIRDS = ['Kestrel', 'Heron', 'Plover', 'Wren', 'Osprey', 'Swift', 'Tern', 'Gannet', 'Petrel'];
const about = (bird: string) => `${bird} is noted at the site on every visit.`;
// The text starts with a heading, as pages-habits' paper does: the browser's caret goes there.
const MAIN = [
  '\\documentclass[11pt]{article}',
  '\\begin{document}',
  '',
  '\\section{Introduction}',
  '',
  ...BIRDS.flatMap((bird) => [about(bird), '']),
  '\\end{document}',
  '',
].join('\n');

/** Every window an insert opens, by its shortcut. */
const WINDOWS = [
  ['ControlOrMeta+Shift+E', 'Insert an equation'],
  ['ControlOrMeta+Alt+K', 'Insert a citation'],
  ['ControlOrMeta+Alt+R', 'Insert a reference'],
  ['ControlOrMeta+Alt+F', 'Insert a footnote'],
  ['ControlOrMeta+Alt+G', 'Insert a figure'],
  ['ControlOrMeta+Alt+T', 'Insert a table'],
  ['ControlOrMeta+Alt+1', 'Insert a heading'],
] as const;

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;

/** The saved text of main.tex, as the paper's export gives it. */
async function exported(page: Page): Promise<string> {
  const res = await page.request.get(`/projects/${projectOf(page)}/export`);
  expect(res.status()).toBe(200);
  const { entries } = await readZip(new Uint8Array(await res.body()));
  return Buffer.from(entries.find((e) => e.path === 'main.tex')!.bytes).toString();
}

/** Where the keyboard is: in the text, and the text before the caret in its block. */
const where = (page: Page) =>
  page.evaluate((galley) => {
    const text = document.querySelector(galley);
    const sel = getSelection()!;
    const el = (n: Node | null) => (n instanceof Element ? n : (n?.parentElement ?? null));
    const block = el(sel.focusNode)?.closest('p, h2');
    let before = '';
    if (block && sel.focusNode && text?.contains(block)) {
      const range = document.createRange();
      range.setStart(block, 0);
      range.setEnd(sel.focusNode, sel.focusOffset);
      before = range.toString();
    }
    return {
      focused: document.activeElement === text,
      active: `${document.activeElement?.tagName.toLowerCase()}.${document.activeElement?.className}`,
      tag: block?.tagName.toLowerCase() ?? null,
      before,
      collapsed: sel.isCollapsed,
      said: document.querySelector('.pg-said')?.textContent ?? '',
    };
  }, GALLEY);

/**
 * Hold each window's `close` back from the page until the browser has said where it put the caret
 * in the text (the first `selectionchange` inside it after the close), as on a busy machine. Taken
 * on the window, before the page's own listeners hear it, and sent again then; at the latest two
 * frames on, if the browser says nothing. Counts the closes sent (`__closes`).
 */
const holdCloses = (page: Page, galley: string) =>
  page.evaluate((g) => {
    const again = new WeakSet<Event>();
    window.addEventListener(
      'close',
      (e) => {
        if (again.has(e) || !(e.target instanceof HTMLDialogElement)) return;
        e.stopImmediatePropagation();
        const dialog = e.target;
        let sent = false;
        const send = () => {
          if (sent) return;
          sent = true;
          document.removeEventListener('selectionchange', said);
          const next = new Event('close');
          again.add(next);
          dialog.dispatchEvent(next);
          // The page has heard it: what it does on a close is done, in this task.
          const w = window as unknown as { __closes?: number };
          w.__closes = (w.__closes ?? 0) + 1;
        };
        const said = () => {
          const at = getSelection()?.anchorNode;
          if (at && document.querySelector(g)?.contains(at)) send();
        };
        document.addEventListener('selectionchange', said);
        requestAnimationFrame(() => requestAnimationFrame(send));
      },
      true,
    );
  }, galley);

test('every window closed gives the caret back where it was, while a build lands', async ({
  browser,
}) => {
  test.setTimeout(360_000);
  const { page, email } = await person(browser, 'pages-dialog-caret');
  await signInWithPaper(page, email, `Pages dialog caret ${run}`, [
    { path: 'main.tex', text: MAIN },
  ]);
  await expect(page.locator(GALLEY)).toBeVisible();
  await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 180_000 });
  await atRest(page);
  expect(await exported(page)).toBe(MAIN);
  await holdCloses(page, GALLEY);

  const at = await pointAfter(page, GALLEY, 'Swift');
  await page.mouse.click(at.x, at.y);
  const back = { focused: true, tag: 'p', collapsed: true, before: 'Swift' };
  await expect.poll(() => where(page)).toMatchObject(back);

  // A build of the paper, asked for now, lands while the windows open and close.
  const settled = await page.locator(ROOT).getAttribute('data-settled');
  expect(settled, 'the page is settled on a build').toBeTruthy();
  await page.keyboard.press('ControlOrMeta+S');
  const landed = async () => {
    const now = await page.locator(ROOT).getAttribute('data-settled');
    return !!now && now !== settled;
  };

  const missed: string[] = [];
  for (let round = 0; round < 3 || !(await landed()); round++) {
    expect(round, 'the build lands while the windows open and close').toBeLessThan(12);
    for (const [keys, name] of WINDOWS)
      for (const how of ['Escape', 'Cancel'] as const) {
        const closes = await page.evaluate(
          () => (window as unknown as { __closes?: number }).__closes ?? 0,
        );
        await page.keyboard.press(keys);
        const win = page.getByRole('dialog', { name });
        await expect(win, `${keys} opens "${name}"`).toBeVisible();
        if (how === 'Escape') await page.keyboard.press('Escape');
        else await win.getByRole('button', { name: 'Cancel' }).click();
        await expect(win).toBeHidden();
        // Once the page has heard the close (the held one, sent again), the keyboard is back.
        await expect
          .poll(() => page.evaluate(() => (window as unknown as { __closes?: number }).__closes))
          .toBe(closes + 1);
        const now = await where(page);
        if (!(now.focused && now.tag === 'p' && now.collapsed && now.before === 'Swift')) {
          missed.push(`round ${round}, "${name}" by ${how}: ${JSON.stringify(now)}`);
          // Back after "Swift" for the next window.
          await page.mouse.click(at.x, at.y);
          await expect.poll(() => where(page)).toMatchObject(back);
        }
      }
  }
  expect(missed, 'closes that left the caret elsewhere').toEqual([]);

  // What is typed now goes in after "Swift".
  await page.keyboard.type(' too');
  await expect
    .poll(() => exported(page), { timeout: 15_000 })
    .toBe(MAIN.replace('Swift is', 'Swift too is'));
});

test('Escape from a toolbar dialog gives the next key back to Pages before the close event', async ({
  browser,
}) => {
  const { page, email } = await person(browser, 'pages-toolbar-cancel');
  await signInWithPaper(page, email, `Pages toolbar cancel ${run}`, [
    { path: 'main.tex', text: MAIN },
  ]);
  await expect(page.locator(GALLEY)).toBeVisible();
  await atRest(page);
  const at = await pointAfter(page, GALLEY, 'Swift');
  await page.mouse.click(at.x, at.y);

  const toolbar = page.getByRole('toolbar', { name: 'Editor tools' });
  let before = 'Swift';
  for (const [tool, name, text] of [
    ['Footnote', 'Insert a footnote', ' new'],
    ['Citation', 'Insert a citation', ' text'],
  ]) {
    await expect.poll(() => where(page)).toMatchObject({ focused: true, before, collapsed: true });
    await toolbar.getByRole('button', { name: tool, exact: true }).click();
    const dialog = page.getByRole('dialog', { name });
    await expect(dialog).toBeVisible();
    // A busy browser can give the keyboard back before it delivers the native close event.
    await dialog.evaluate((el) => {
      el.addEventListener('close', (e) => e.stopImmediatePropagation(), {
        capture: true,
        once: true,
      });
    });
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    expect(await where(page)).toMatchObject({ focused: true, before, collapsed: true });
    await page.keyboard.type(text);
    before += text;
    await expect.poll(() => exported(page)).toBe(MAIN.replace('Swift is', `${before} is`));
  }
});
