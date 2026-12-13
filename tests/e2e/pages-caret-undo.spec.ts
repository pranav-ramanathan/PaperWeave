// Pages: the caret is where you clicked, and undo shows you what it undid (CARET-UNDO; the feel
// check's edits 3 and 10, docs/pages-feel.md).
//
// - A click just before the first word of a line that the paragraph wrapped onto (after a space,
//   not a hyphen) put the caret at the end of the line above, past its last space: the place in
//   the text is the same, but the caret was drawn a line up, at the column's right edge.
// - Undo and redo changed the text where the change had been made, which could be pages away
//   from what the person was looking at: the view stayed where it was, and the caret was left
//   wherever it had been. Pressed in the title's field, they left the keyboard there, though the
//   text they changed could be anywhere in the paper.
//
// The papers are the feel check's (fixtures/pages-feel/), in our own words. At twice the usual
// pixel density, as the feel check draws them. Runs only where the web server was started with
// PAGES=1 (README.md, "Test slots").
import { expect, type Page, type Route, test } from '@playwright/test';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readZip, writeZip } from '../../packages/server/src/archive';
import {
  atRest,
  choosePages,
  keysArrive,
  person,
  run,
  savedBytes,
  signIn,
  typingSaved,
} from './helpers';
import { importZip } from './start';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');
test.use({ deviceScaleFactor: 2, viewport: { width: 1400, height: 1500 } });

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;
const FIXTURES = join(import.meta.dirname, '..', '..', 'fixtures', 'pages-feel');

const sourceOf = (paper: string) => readFileSync(join(FIXTURES, paper, 'main.tex'), 'utf8');

/** The fixture paper `paper`, imported and open in Pages, settled on its first build. */
async function open(browser: Parameters<typeof person>[0], paper: 'twocol' | 'article') {
  const { page, email } = await person(browser, 'pages-caret-undo');
  await page.goto('/sign-in');
  await signIn(page, email);
  const dir = join(FIXTURES, paper);
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Caret ${paper} ${run}.zip`);
  writeFileSync(
    zip,
    await writeZip(readdirSync(dir).map((f) => ({ path: f, bytes: readFileSync(join(dir, f)) }))),
  );
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible({
    timeout: 60_000,
  });
  await choosePages(page);
  await expect(page.locator(GALLEY)).not.toBeEmpty({ timeout: 120_000 });
  await expect
    .poll(
      () =>
        page.locator(`${VIEW} .pg-root`).evaluate((root) => {
          const { settled, newest } = (root as HTMLElement).dataset;
          return !!settled && settled === newest;
        }),
      { message: 'settled on the first build', timeout: 300_000 },
    )
    .toBe(true);
  await atRest(page);
  return page;
}

/** The text of main.tex as the page's editor holds it (the source editor, bound to the file). */
const editorText = (page: Page) =>
  page.locator('.editor .source .cm-content').evaluate((content) => {
    type View = { state: { doc: { toString(): string } } };
    const view = (content as Element & { cmTile?: { root?: { view?: View } } }).cmTile?.root?.view;
    return view ? view.state.doc.toString() : null;
  });

/** Two frames and the tasks queued before them: what a click or a key set off has been drawn. */
const drawn = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((done) =>
        requestAnimationFrame(() =>
          setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
        ),
      ),
  );

/** Where the caret is drawn (the selection's box, as the feel check reads it), and what is before it in its paragraph. */
const caretOf = (page: Page) =>
  page.evaluate((GALLEY) => {
    const sel = getSelection();
    if (!sel?.rangeCount || !sel.isCollapsed) return null;
    const range = sel.getRangeAt(0);
    const r = range.getClientRects()[0] ?? range.getBoundingClientRect();
    const host =
      range.startContainer instanceof Element
        ? range.startContainer
        : range.startContainer.parentElement;
    const block = host?.closest(`${GALLEY} > *`);
    let before = '';
    if (block) {
      const pre = document.createRange();
      pre.selectNodeContents(block);
      pre.setEnd(range.startContainer, range.startOffset);
      before = pre.toString().replace(/[\s\u00ad\u200b\u2060]+/g, ' ');
    }
    return {
      box: { left: r.left, right: r.right, top: r.top, bottom: r.bottom },
      before,
      paragraph: block?.textContent?.replace(/\s+/g, ' ').trimStart() ?? '',
      inWindow: r.height > 0 && r.top >= 0 && r.bottom <= innerHeight,
    };
  }, GALLEY);

/** Whether the keyboard is in the page's own text: not in a field of it (the title's), nor elsewhere. */
const keyboardInText = (page: Page) =>
  page.evaluate((GALLEY) => document.activeElement === document.querySelector(GALLEY), GALLEY);

/**
 * Where `phrase` is drawn (spaces and line ends ignored): the box of its k-th character that is not
 * a space (from 1; 0: its first), and whether it is in the window.
 */
const charOf = (page: Page, phrase: string, k: number, paragraph?: string) =>
  page.evaluate(
    ({ GALLEY, phrase, k, paragraph }) => {
      const gap = /[\s\u00ad\u200b\u2060]/;
      const want = phrase.replace(/[\s\u00ad\u200b\u2060]/g, '');
      for (const block of document.querySelector(GALLEY)!.children) {
        if (paragraph && !block.textContent?.replace(/\s+/g, ' ').trimStart().startsWith(paragraph))
          continue;
        const chars: { node: Text; i: number }[] = [];
        let text = '';
        const walk = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, {
          acceptNode: (n) =>
            n.parentElement?.closest('.katex-mathml, .pg-probe')
              ? NodeFilter.FILTER_REJECT
              : NodeFilter.FILTER_ACCEPT,
        });
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          const t = n as Text;
          for (let i = 0; i < t.data.length; i++) {
            if (gap.test(t.data[i]!)) continue;
            chars.push({ node: t, i });
            text += t.data[i];
          }
        }
        const j = text.indexOf(want);
        if (j < 0) continue;
        const c = chars[j + Math.max(0, k - 1)]!;
        const range = document.createRange();
        range.setStart(c.node, c.i);
        range.setEnd(c.node, c.i + 1);
        const r = range.getBoundingClientRect();
        return {
          left: r.left,
          right: r.right,
          top: r.top,
          bottom: r.bottom,
          inWindow: r.top >= 0 && r.bottom <= innerHeight,
        };
      }
      return null;
    },
    { GALLEY, phrase, k, paragraph },
  );

/**
 * Bring `phrase` into the middle of the window with the mouse wheel, as a person scrolls to it;
 * not where it is well in the window already (the page may scroll no further).
 */
async function scrollTo(page: Page, phrase: string) {
  const at = await charOf(page, phrase, 0);
  expect(at, `"${phrase}" is drawn`).not.toBeNull();
  if (at!.top > 350 && at!.bottom < 1150) return;
  await page.mouse.move(700, 750);
  await page.mouse.wheel(0, at!.top - 700);
  let last = at!.top;
  await expect
    .poll(async () => {
      const y = (await charOf(page, phrase, 0))!.top;
      const still = Math.abs(y - last) < 0.5 && Math.abs(y - at!.top) > 0.5;
      last = y;
      return still;
    })
    .toBe(true);
  await atRest(page);
  expect((await charOf(page, phrase, 0))!.inWindow, `"${phrase}" is in the window`).toBe(true);
}

/** `add` put into `text` right after its only `anchor`. */
function insertAfter(text: string, anchor: string, add: string) {
  const i = text.indexOf(anchor);
  expect(i, `"${anchor}" in the source`).toBeGreaterThanOrEqual(0);
  expect(text.indexOf(anchor, i + 1), `"${anchor}" once in the source`).toBe(-1);
  return text.slice(0, i + anchor.length) + add + text.slice(i + anchor.length);
}

const pressUndo = (page: Page) => keysArrive(page, 2, () => page.keyboard.press('ControlOrMeta+z'));

async function holdWrappedCaret(page: Page) {
  const paragraph = 'Papers are written in the same source format';
  await scrollTo(page, paragraph);
  const root = page.locator(`${VIEW} .pg-root`);
  const firstBuild = (await root.getAttribute('data-settled'))!;
  const block = page.locator(`${GALLEY} > p`).filter({ hasText: paragraph });
  await expect(block).toHaveCount(1);
  const lineMaps = '**/projects/*/builds/*/lines';
  const hold = (route: Route) =>
    new URL(route.request().url()).pathname.endsWith(`/${firstBuild}/lines`)
      ? route.fallback()
      : route.fulfill({ status: 202, json: { pending: true } });
  await page.route(lineMaps, hold);

  // Words typed at the end of the paragraph: until their build lands, the paragraph's lines are
  // wrapped by the browser, as any paragraph just typed in is. (Once it lands, TeX breaks its
  // first lines as before: the line clicked starts with the same word.)
  const end = 'for every page of the paper';
  const typed = ' and more here';
  const last = await charOf(page, end, end.replace(/\s/g, '').length);
  await page.mouse.click(last!.right - 0.6, (last!.top + last!.bottom) / 2);
  await expect
    .poll(async () => (await caretOf(page))?.before.trimEnd().endsWith('paper'))
    .toBe(true);
  await keysArrive(page, typed.length, () => page.keyboard.type(typed, { delay: 30 }));
  const source = insertAfter(sourceOf('twocol'), end, typed);
  await expect(block).toContainText(end + typed);
  await expect(block).not.toHaveAttribute('data-pinned', /.*/);
  await expect(root).toHaveAttribute('data-settled', firstBuild);

  // The first line of the paragraph after its first that it wrapped onto after a space (not
  // inside a hyphenated word): its first word, the text before it, and where its first letter is
  // drawn.
  const line = await page.evaluate(
    ({ GALLEY, paragraph }) => {
      const block = [...document.querySelector(GALLEY)!.children].find((b) =>
        b.textContent!.replace(/\s+/g, ' ').includes(paragraph),
      )!;
      const chars: { node: Text; i: number; box: DOMRect }[] = [];
      const walk = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const t = n as Text;
        for (let i = 0; i < t.data.length; i++) {
          if (/[\s\u00ad\u200b\u2060]/.test(t.data[i]!)) continue;
          const range = document.createRange();
          range.setStart(t, i);
          range.setEnd(t, i + 1);
          chars.push({ node: t, i, box: range.getBoundingClientRect() });
        }
      }
      for (let c = 1; c < chars.length; c++) {
        const { box, node, i } = chars[c]!;
        if (box.top < chars[c - 1]!.box.bottom - box.height / 2) continue;
        const pre = document.createRange();
        pre.selectNodeContents(block);
        pre.setEnd(node, i);
        const before = pre.toString();
        if (!/\s$/.test(before) || /[-\u00ad]\s*$/.test(before)) continue;
        return {
          before: before.replace(/[\u00ad\u200b\u2060]/g, '').normalize('NFKC'),
          word: /^[\p{L}\p{N}]+/u.exec(node.data.slice(i).normalize('NFKC'))![0],
          box: { left: box.left, right: box.right, top: box.top, bottom: box.bottom },
        };
      }
      return null;
    },
    { GALLEY, paragraph },
  );
  expect(line, 'the paragraph has a line it wrapped onto after a space').not.toBeNull();
  const words = line!.before.trim().split(/\s+/).slice(-4);
  const previous = words.at(-1)!;
  /** Where the caret is to be: at the left edge of the word's first letter, on its line. */
  const atTheWord = async (when: string) => {
    const pair = `${previous}${line!.word}`;
    const letter = (await charOf(page, pair, previous.length + 1, paragraph))!;
    const previousLetter = (await charOf(page, pair, previous.length, paragraph))!;
    expect(
      (previousLetter.top + previousLetter.bottom) / 2,
      `${when}, the word still starts on a different row from the letter before it`,
    ).toBeLessThan(letter.top);
    const caret = await caretOf(page);
    expect(caret, 'a caret in the text').not.toBeNull();
    expect(caret!.paragraph.startsWith(paragraph)).toBe(true);
    expect(
      {
        // Within a point (4/3 of a pixel) of the letter's left edge.
        left: Math.abs(caret!.box.left - letter.left) <= 4 / 3,
        onTheLine: caret!.box.bottom > letter.top && caret!.box.top < letter.bottom,
      },
      `${when}, the caret is drawn at the left edge of the line that starts with "${line!.word}", where it was clicked (it is drawn at x ${caret!.box.left.toFixed(1)}, y ${caret!.box.top.toFixed(1)}; the line is at x ${letter.left.toFixed(1)}, y ${letter.top.toFixed(1)})`,
    ).toEqual({ left: true, onTheLine: true });
    return caret!.box;
  };

  // Clicked where a person would, just inside the left edge of its first letter, at once.
  await page.mouse.click(line!.box.left + 0.6, (line!.box.top + line!.box.bottom) / 2);
  await drawn(page);
  const clicked = await atTheWord('Clicked');
  // And it stays there.
  await drawn(page);
  expect((await caretOf(page))!.box).toEqual(clicked);
  await expect.poll(() => editorText(page)).toBe(source);
  await typingSaved(page);
  // The build of the words typed lands, and the paragraph is drawn again under the caret.
  const project = /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1];
  const builds = `/projects/${project}/builds`;
  let nextBuild = '';
  await expect
    .poll(
      async () => {
        const { latest } = (await (await page.request.get(builds)).json()) as {
          latest: { id: string; stale: boolean; status: string } | null;
        };
        if (!latest || latest.id === firstBuild || latest.stale || latest.status !== 'succeeded')
          return false;
        if ((await page.request.get(`${builds}/${latest.id}/lines`)).status() !== 200) return false;
        nextBuild = latest.id;
        return true;
      },
      { message: 'the edited paragraph has a new real build and line map', timeout: 180_000 },
    )
    .toBe(true);
  await expect(root).toHaveAttribute('data-newest', nextBuild, { timeout: 60_000 });
  await expect(root).toHaveAttribute('data-settled', firstBuild);
  await expect(block).not.toHaveAttribute('data-pinned', /.*/);
  await page.unroute(lineMaps, hold);
  await expect(root).toHaveAttribute('data-settled', nextBuild, { timeout: 60_000 });
  await expect(root).toHaveAttribute('data-newest', nextBuild);
  await expect(block).toHaveAttribute('data-pinned', '');
  await atRest(page);
  await drawn(page);
  await atTheWord('Once the build has landed');
  return { source, words, previous, word: line!.word };
}

test('a click just before the first word of a wrapped line puts the caret there', async ({
  browser,
}) => {
  test.setTimeout(10 * 60_000);
  const page = await open(browser, 'twocol');
  const { source, words, previous, word } = await holdWrappedCaret(page);

  // What is typed lands before that word, and is drawn at the start of that line.
  await keysArrive(page, 1, () => page.keyboard.type('Q'));
  const anchor = new RegExp(
    `${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+')}\\s+(?=${word})`,
  );
  const found = anchor.exec(source);
  expect(found, `"${words.join(' ')} ${word}" in the source`).not.toBeNull();
  const want = insertAfter(source, found![0], 'Q');
  await expect
    .poll(() => editorText(page), { message: 'the letter typed is in the file' })
    .toBe(want);
  await typingSaved(page);
  await drawn(page);
  // On the word's line, and the letter before it on a line above. (The page itself may have
  // moved since the click: a note on the PDF being behind comes and goes above the pages.)
  const q = await charOf(page, `Q${word}`, 1);
  const firstLetter = await charOf(page, `Q${word}`, 2);
  const before = await charOf(page, `${previous}Q${word}`, previous.length);
  expect(q && firstLetter && before, `"${previous} Q${word}" is drawn`).toBeTruthy();
  // (A letter's box is as tall as its face's ascent and descent, which can reach past the next
  // line's top: the letter before is on a line above where its middle is above that line.)
  expect(
    {
      onTheWordsLine: Math.abs(q!.top - firstLetter!.top) < 1,
      startsTheLine: (before!.top + before!.bottom) / 2 < q!.top,
    },
    `the letter typed is drawn where the line clicked starts ("Q" at x ${q!.left.toFixed(1)}, y ${q!.top.toFixed(1)}-${q!.bottom.toFixed(1)}; "${word}" at y ${firstLetter!.top.toFixed(1)}; the letter before at x ${before!.left.toFixed(1)}, y ${before!.top.toFixed(1)}-${before!.bottom.toFixed(1)})`,
  ).toEqual({ onTheWordsLine: true, startsTheLine: true });
});

test('both letters typed in the title stay there after a click on a wrapped body line', async ({
  browser,
}) => {
  test.setTimeout(10 * 60_000);
  const page = await open(browser, 'twocol');
  const { source } = await holdWrappedCaret(page);
  const titleEnd = 'Two-Column Paper';
  const titleField = page.getByRole('textbox', { name: 'Paper title', exact: true });
  await titleField.scrollIntoViewIfNeeded();
  const last = await charOf(page, titleEnd, 15);
  expect(last?.inWindow, 'the last letter of the title is in the window').toBe(true);
  await page.mouse.click(last!.right - 0.6, (last!.top + last!.bottom) / 2);
  await expect(titleField).toBeFocused();

  await keysArrive(page, 1, () => page.keyboard.type('X'));
  await expect.poll(() => editorText(page)).toBe(insertAfter(source, titleEnd, 'X'));
  await keysArrive(page, 1, () => page.keyboard.type('Z'));
  await expect(titleField).toContainText('PaperXZ');
  await expect(titleField).toBeFocused();
  const project = /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;
  await savedBytes(
    page,
    insertAfter(source, titleEnd, 'XZ'),
    async () => {
      const res = await page.request.get(`/projects/${project}/export`);
      expect(res.status()).toBe(200);
      const { entries } = await readZip(new Uint8Array(await res.body()));
      return Buffer.from(entries.find((e) => e.path === 'main.tex')!.bytes).toString();
    },
    { within: 15_000, message: 'both letters are saved in the title' },
  );
});

test('undo of a change on page 3, looked at from page 1, brings the change into the window', async ({
  browser,
}) => {
  test.setTimeout(10 * 60_000);
  const page = await open(browser, 'article');
  const source = sourceOf('article');
  const phrase = 'And reports and follow noise follow';
  await scrollTo(page, phrase);
  const where = await charOf(page, phrase, phrase.replace(/\s/g, '').length);
  const sheet = await page.evaluate(
    ({ x, y }) => {
      const sheets = [...document.querySelectorAll('[data-testid="pages-view"] .pg-sheet')];
      return sheets.findIndex((s) => {
        const r = s.getBoundingClientRect();
        return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
      });
    },
    { x: where!.right - 1, y: (where!.top + where!.bottom) / 2 },
  );
  expect(sheet, `"${phrase}" is on page 3`).toBe(2);
  await page.mouse.click(where!.right - 0.6, (where!.top + where!.bottom) / 2);
  await expect
    .poll(async () => (await caretOf(page))?.before.trimEnd().endsWith('follow'))
    .toBe(true);
  await keysArrive(page, 6, () => page.keyboard.type(' zebra', { delay: 30 }));
  await expect.poll(() => editorText(page)).toBe(insertAfter(source, phrase, ' zebra'));
  await typingSaved(page);
  await atRest(page);

  // Back to page 1, with the wheel: the change is out of sight.
  await page.mouse.move(700, 750);
  await page.mouse.wheel(0, -20_000);
  await expect
    .poll(() => charOf(page, 'Part 1', 0).then((p) => p?.inWindow ?? false), {
      message: 'page 1 is in the window',
    })
    .toBe(true);
  await atRest(page);
  expect((await charOf(page, `${phrase} zebra`, 0))!.inWindow, 'the change is out of sight').toBe(
    false,
  );

  await pressUndo(page);
  await expect.poll(() => editorText(page), { message: 'the change is undone' }).toBe(source);
  await drawn(page);
  const caret = await caretOf(page);
  expect(caret, 'a caret in the text').not.toBeNull();
  expect(
    { inWindow: caret!.inWindow, before: caret!.before.trimEnd().endsWith('follow') },
    `the caret is at the change, in the window (it is at y ${caret!.box.top.toFixed(0)} after "${caret!.before.slice(-30)}")`,
  ).toEqual({ inWindow: true, before: true });
  expect((await charOf(page, phrase, 0))!.inWindow, 'the place of the change is in sight').toBe(
    true,
  );
  expect(await keyboardInText(page), 'the keyboard is in the text').toBe(true);
  await typingSaved(page);
});

test('undo after retyping the title leaves the keyboard in the text, and shows each change', async ({
  browser,
}) => {
  test.setTimeout(10 * 60_000);
  const page = await open(browser, 'twocol');
  const source = sourceOf('twocol');
  const typedAt = 'Submissions to the workshop will be';
  const body = insertAfter(source, typedAt, ' almost');
  const at = await charOf(page, typedAt, typedAt.replace(/\s/g, '').length);
  expect(at?.inWindow, `"${typedAt}" is in the window`).toBe(true);
  await page.mouse.click(at!.right - 0.6, (at!.top + at!.bottom) / 2);
  await expect
    .poll(async () => (await caretOf(page))?.before.trimEnd().endsWith('will be'))
    .toBe(true);
  await keysArrive(page, 7, () => page.keyboard.type(' almost', { delay: 30 }));
  await expect.poll(() => editorText(page)).toBe(body);
  await typingSaved(page);

  // The title, typed over in its field.
  const brace = body.indexOf('\\icmltitle{') + '\\icmltitle{'.length;
  const titleEnd = body.indexOf('}', brace);
  const originalTitle = body.slice(brace, titleEnd);
  const titleField = page.getByRole('textbox', { name: 'Paper title', exact: true });
  // Its last letter: the 15th of "Two-Column Paper" that is not a space.
  const last = await charOf(page, 'Two-Column Paper', 15);
  expect(last?.inWindow, 'the title is in the window').toBe(true);
  await page.mouse.click(last!.right - 0.6, (last!.top + last!.bottom) / 2);
  await expect(titleField).toBeFocused();
  await page.keyboard.press('ControlOrMeta+a');
  await expect
    .poll(
      () =>
        titleField.evaluate((field) => {
          const selection = document.getSelection();
          if (
            document.activeElement !== field ||
            !selection?.rangeCount ||
            !field.contains(selection.anchorNode) ||
            !field.contains(selection.focusNode)
          )
            return null;
          return selection.getRangeAt(0).toString().replace(/\s+/g, ' ').trim();
        }),
      { message: 'the complete title is selected in its field' },
    )
    .toBe(originalTitle);
  const title = 'Following the Printed Page';
  await keysArrive(page, title.length, () => page.keyboard.type(title, { delay: 30 }));
  const retitled = `${body.slice(0, brace)}${title}${body.slice(titleEnd)}`;
  await expect.poll(() => editorText(page)).toBe(retitled);
  await typingSaved(page);
  const galleyTop = () =>
    page.locator(GALLEY).evaluate((g) => Math.round(g.getBoundingClientRect().top));
  const top = await galleyTop();

  // Undo: the title comes back, and the keyboard is in the text, not in the title's field.
  await pressUndo(page);
  await expect.poll(() => editorText(page), { message: 'the title is undone' }).toBe(body);
  await drawn(page);
  expect(await keyboardInText(page), 'the keyboard is in the text after the undo').toBe(true);
  expect(await galleyTop(), 'the title was in sight: the view stays where it was').toBe(top);
  await typingSaved(page);

  // Undo again: the word typed in the text goes, and the caret is where it was.
  await pressUndo(page);
  await expect.poll(() => editorText(page), { message: 'the word is undone' }).toBe(source);
  await drawn(page);
  expect(await keyboardInText(page), 'the keyboard is in the text after the second undo').toBe(
    true,
  );
  const caret = await caretOf(page);
  expect(
    { inWindow: caret?.inWindow, before: caret?.before.trimEnd().endsWith('will be') },
    `the caret is where the word was (after "${caret?.before.slice(-30)}")`,
  ).toEqual({ inWindow: true, before: true });
  await typingSaved(page);
});
