import { expect, type Page, test } from '@playwright/test';
import { writeZip } from '../../packages/server/src/archive';
import {
  audit,
  caretLine,
  emailedLink,
  importPaper,
  joinPaper,
  person,
  run,
  showSource,
  signIn,
  toOverview,
} from './helpers';

const INLINE = '$a^2+b^2=c^2$';
const MAIN = [
  '\\documentclass[14pt]{extarticle}',
  '\\begin{document}',
  `Pythagoras gives the useful identity ${INLINE} for the sides of a right triangle in this sentence.`,
  '',
  'The following display expresses another identity.',
  '\\begin{equation}',
  'x+y=z',
  '\\end{equation}',
  'Our reference is \\cite{knuth1984}.',
  '\\bibliographystyle{plain}',
  '\\bibliography{refs}',
  '\\end{document}',
  '',
].join('\n');
const box = (page: Page) => page.getByRole('dialog');
const pdfLink = (page: Page) => page.getByRole('link', { name: 'Open PDF in new tab' });
const saved = (page: Page) =>
  expect(page.getByRole('region', { name: /^Editor for/ }).getByRole('status')).toHaveText(
    'All edits saved.',
    { timeout: 15_000 },
  );

// Read CodeMirror's document: DOM textContent omits the line separators and virtualized lines.
const fileText = (page: Page) =>
  page.locator('.editor .cm-content').evaluate((el) => {
    const content = el as HTMLElement & {
      cmTile: { root: { view: { state: { doc: { toString(): string } } } } };
    };
    return content.cmTile.root.view.state.doc.toString();
  });

async function ready(page: Page) {
  await expect(
    page
      .locator('.build')
      .getByRole('status')
      .filter({ hasText: /^The PDF is up to date\.$/ }),
  ).toHaveText('The PDF is up to date.', { timeout: 90_000 });
  await expect(page.locator('.pdf-page .textLayer span').first()).toBeVisible();
  const href = (await pdfLink(page).getAttribute('href'))!;
  const endpoint = href.replace(/\/pdf(?:\?.*)?$/, '/piece');
  await expect
    .poll(
      async () => {
        const response = await page.request.get(`${endpoint}?page=1&x=0&y=0`);
        expect(response.ok()).toBe(true);
        return (await response.json()).pending === true;
      },
      { timeout: 90_000, message: 'the PDF edit map becomes ready' },
    )
    .toBe(false);
  return endpoint;
}

// Query real glyph centres, in PDF points. A successful lookup must identify the requested
// source exactly; the subsequent mouse click still exercises the viewer's coordinate conversion.
//
// The pane can move while the glyphs are looked up one by one: a status line above the pages
// (such as "Changed in main.tex. Compiling…", which goes after a few seconds) takes its height
// with it. So each glyph is measured together with its page, in the same moment, and the place
// found is kept relative to the page, not to the window.
async function point(page: Page, endpoint: string, text: string) {
  const found = await page.evaluate(
    async ({ endpoint, text }) => {
      for (const holder of document.querySelectorAll<HTMLElement>('.pdf-page')) {
        for (const span of holder.querySelectorAll('.textLayer span')) {
          const node = span.firstChild;
          if (!(node instanceof Text)) continue;
          for (let i = 0; i < node.length; i++) {
            const range = document.createRange();
            range.setStart(node, i);
            range.setEnd(node, i + 1);
            const r = range.getBoundingClientRect();
            const bounds = holder.getBoundingClientRect();
            if (!r.width || !r.height || !bounds.width || !bounds.height) continue;
            // From the page's top-left corner, in CSS pixels.
            const x = r.x + r.width / 2 - bounds.x;
            const y = r.y + r.height / 2 - bounds.y;
            const px = (x / bounds.width) * Number(holder.dataset.width);
            const py = (y / bounds.height) * Number(holder.dataset.height);
            const response = await fetch(`${endpoint}?page=${holder.dataset.page}&x=${px}&y=${py}`);
            if (!response.ok) throw new Error(`piece lookup: ${response.status}`);
            const piece = await response.json();
            if (piece.text === text) return { page: holder.dataset.page!, x, y };
          }
        }
      }
      return null;
    },
    { endpoint, text },
  );
  expect(found, `a PDF glyph maps exactly to ${text}`).not.toBeNull();
  return found!;
}

async function clickPiece(page: Page, text: string) {
  const at = await point(page, await ready(page), text);
  await page.evaluate(() => getSelection()?.removeAllRanges());
  // Where the page is now: the click lands on the glyph found even if the pane moved since.
  await page.locator(`.pdf-page[data-page="${at.page}"]`).click({ position: { x: at.x, y: at.y } });
  return at;
}

test('PDF editing preserves source, citations, double-click navigation, viewer access and conflicts', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const owner = await person(browser, 'pdf-edit-owner');
  const second = await person(browser, 'pdf-edit-second');
  const viewer = await person(browser, 'pdf-edit-viewer');
  const page = owner.page;
  await page.goto('/sign-in');
  await signIn(page, owner.email);
  await importPaper(page, {
    name: `PDF edit ${run}.zip`,
    mimeType: 'application/zip',
    buffer: Buffer.from(
      await writeZip([
        { path: 'main.tex', bytes: Buffer.from(MAIN) },
        {
          path: 'refs.bib',
          bytes: Buffer.from(
            '@book{knuth1984, author={Donald Knuth}, title={The TeXbook}, year={1984}}\n',
          ),
        },
      ]),
    ),
  });
  await toOverview(page);
  const overview = page.url();
  for (const [person, role] of [
    [second, 'editor'],
    [viewer, 'viewer'],
  ] as const) {
    await page.getByLabel('Their email address').fill(person.email);
    await page.getByLabel('Their role').selectOption(role);
    await page.getByRole('button', { name: 'Send invitation' }).click();
    await expect(page.getByRole('status')).toContainText(person.email);
    await person.page.goto(await emailedLink(person.email, '/invitations/'));
    await signIn(person.page, person.email);
    await joinPaper(person.page);
    await person.page.getByRole('link', { name: 'main.tex', exact: true }).first().click();
  }
  await page.goto(overview);
  await page.getByRole('link', { name: 'main.tex', exact: true }).first().click();
  await showSource(page);
  await showSource(second.page);
  await saved(page);
  await expect.poll(() => fileText(page)).toBe(MAIN);

  await clickPiece(page, INLINE);
  await expect(box(page).getByLabel('LaTeX')).toHaveValue(INLINE);
  await audit(page, 'PDF formula editor open');
  const changed = '$a^2+b^2=d^2$';
  await box(page).getByLabel('LaTeX').fill(changed);
  const previous = await pdfLink(page).getAttribute('href');
  const buildStarted = page.waitForRequest(
    (r) => r.method() === 'POST' && r.url().endsWith('/builds'),
  );
  await box(page).getByRole('button', { name: 'Apply', exact: true }).click();
  await buildStarted;
  await expect(box(page)).toBeHidden();
  await expect.poll(() => fileText(page)).toBe(MAIN.replace(INLINE, changed));
  expect((await fileText(page)).split(changed)).toHaveLength(2);
  await ready(page);
  await expect(pdfLink(page)).not.toHaveAttribute('href', previous!);

  await clickPiece(page, '\\begin{equation}\nx+y=z\n\\end{equation}');
  await expect(box(page).getByLabel('LaTeX')).toHaveValue(
    '\\begin{equation}\nx+y=z\n\\end{equation}',
  );
  await box(page).getByRole('button', { name: 'Cancel' }).click();
  await clickPiece(page, '\\cite{knuth1984}');
  await expect(box(page).getByLabel('LaTeX')).toHaveValue('\\cite{knuth1984}');
  await box(page).getByRole('button', { name: 'Cancel' }).click();

  const prose = page.locator('.textLayer span').filter({ hasText: 'Pythagoras' }).first();
  const word = await prose.evaluate((el) => {
    const node = el.firstChild!;
    const start = node.textContent!.indexOf('Pythagoras');
    const range = document.createRange();
    range.setStart(node, start + 1);
    range.setEnd(node, start + 2);
    const r = range.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await page.mouse.dblclick(word.x, word.y);
  await expect.poll(() => caretLine(page)).toBe(3);
  await expect(box(page)).toBeHidden();

  // The viewer's pane shows the rebuilt PDF a moment after the owner's: wait for the new formula.
  await expect(async () => {
    await clickPiece(viewer.page, changed);
  }).toPass({ timeout: 60_000 });
  await expect(viewer.page.locator('.pdf-edit-said')).toHaveText(
    'You can read this paper, but not change it.',
  );
  await expect(box(viewer.page)).toBeHidden();

  await clickPiece(page, changed);
  await expect(box(page).getByLabel('LaTeX')).toHaveValue(changed);
  await box(page).getByLabel('LaTeX').fill('$a^2+b^2=e^2$');
  const theirs = '$a^2+b^2=f^2$';
  await expect.poll(() => fileText(second.page)).toBe(MAIN.replace(INLINE, changed));
  await second.page.locator('.editor .cm-content').click();
  await second.page.keyboard.press('ControlOrMeta+a');
  await second.page.keyboard.insertText(MAIN.replace(INLINE, theirs));
  await saved(second.page);
  await expect.poll(() => fileText(page)).toBe(MAIN.replace(INLINE, theirs));
  await box(page).getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(box(page).getByRole('alert')).toContainText('This changed while you were editing.');
  expect(await fileText(second.page)).toBe(MAIN.replace(INLINE, theirs));
  expect(await fileText(page)).toBe(MAIN.replace(INLINE, theirs));
});

test('a plain prose glyph explains that it cannot be edited in the PDF', async ({ browser }) => {
  const { page, email } = await person(browser, 'pdf-edit-prose');
  await page.goto('/sign-in');
  await signIn(page, email);
  await importPaper(page, {
    name: `PDF prose ${run}.zip`,
    mimeType: 'application/zip',
    buffer: Buffer.from(
      await writeZip([
        { path: 'main.tex', bytes: Buffer.from(MAIN) },
        {
          path: 'refs.bib',
          bytes: Buffer.from(
            '@book{knuth1984, author={Donald Knuth}, title={The TeXbook}, year={1984}}\n',
          ),
        },
      ]),
    ),
  });
  await ready(page);
  const prose = page.locator('.textLayer span').filter({ hasText: 'Pythagoras' }).first();
  const word = await prose.evaluate((el) => {
    const node = el.firstChild!;
    const start = node.textContent!.indexOf('Pythagoras');
    const range = document.createRange();
    range.setStart(node, start + 1);
    range.setEnd(node, start + 2);
    const r = range.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  const lookup = page.waitForResponse((response) => response.url().includes('/piece?'));
  await page.mouse.click(word.x, word.y);
  const response = await lookup;
  await test.info().attach('prose-piece', {
    body: await response.body(),
    contentType: 'application/json',
  });
  await expect(box(page)).toBeHidden();
  // Prose is refused; which plain reason depends on whether the sentence is on one line.
  const body = await response.json();
  expect(body.refused).toBe(true);
  await expect(page.locator('.pdf-edit-said')).toHaveText(body.why);
  await expect(page.locator('.pdf-edit-said')).toContainText(/citation|formula/);
});
