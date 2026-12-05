// The visual editor in the app, through the real sync server: visual typing, a visual edit racing
// a source edit, a structural edit made by the server, and switching views with the selection.
import { expect, type Page, test } from '@playwright/test';
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { readZip, writeZip } from '../../packages/server/src/archive';
import {
  audit,
  clickAfter,
  dropOn,
  emailedLink,
  joinPaper,
  ORIGIN,
  person,
  run,
  showSource,
  showVisual,
  signIn,
  sourceText,
} from './helpers';
import { importZip, openOverview } from './start';

const FIXTURE = join(import.meta.dirname, '../../fixtures/ieee-multifile');
const VISUAL = '.editor .visual .ProseMirror';
const SOURCE = '.editor .cm-content';
const status = (page: Page) =>
  page.getByRole('region', { name: /^Editor for/ }).getByRole('status');
const view = (page: Page, name: string) =>
  page.getByRole('group', { name: 'View' }).getByRole('button', { name });
// A one-pixel picture, as base64.
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const selected = (page: Page) => page.evaluate(() => getSelection()!.toString());

/**
 * Select a word in an editor. The selection is made on the word's own text, not by clicking
 * where it was last drawn: the page lays itself out again as status lines and previews arrive,
 * and a click aimed at old coordinates can land on something else. It is made again until it
 * holds: another person's caret arriving redraws the editor, and a redraw between setting the
 * selection and the editor reading it puts the editor's earlier selection back.
 */
async function pick(page: Page, within: string, word: string) {
  await expect(async () => {
    await choose(page, within, word);
    expect(await selected(page)).toBe(word);
  }).toPass({ timeout: 10_000 });
  await expect(page.locator(within)).toBeFocused();
}
async function choose(page: Page, within: string, word: string) {
  const found = await page.evaluate(
    ([sel, w]) => {
      const host = document.querySelector<HTMLElement>(sel)!;
      const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const i = n.textContent!.indexOf(w);
        if (i < 0) continue;
        host.focus();
        const range = document.createRange();
        range.setStart(n, i);
        range.setEnd(n, i + w.length);
        getSelection()!.removeAllRanges();
        getSelection()!.addRange(range);
        return true;
      }
      return false;
    },
    [within, word] as const,
  );
  if (!found) throw new Error(`"${word}" is not shown in ${within}`);
  // Let the editor read the selection before it is checked.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 50))));
}
/** Type just after a word. */
async function typeAfter(page: Page, within: string, word: string, text: string) {
  await pick(page, within, word);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.type(text);
}

test('visual edits reach the source through the server, byte for byte', async ({ browser }) => {
  const owner = await person(browser, 'vis-owner');
  const editor = await person(browser, 'vis-editor');
  const reviewer = await person(browser, 'vis-reviewer');
  const files: { path: string; bytes: Buffer }[] = [];
  const walk = (dir: string) => {
    for (const f of readdirSync(dir).sort()) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) walk(p);
      else files.push({ path: relative(FIXTURE, p), bytes: readFileSync(p) });
    }
  };
  walk(FIXTURE);
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Visual ${run}.zip`);
  writeFileSync(zip, await writeZip(files));

  await owner.page.goto('/sign-in');
  await signIn(owner.page, owner.email);
  await importZip(owner.page, zip);
  await expect(owner.page.getByRole('heading', { name: `Visual ${run}` })).toBeVisible();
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

  // A .tex file opens in the visual view. The owner stays there; the editor works in the source.
  await owner.page.getByRole('link', { name: 'sections/intro.tex' }).click();
  await expect(view(owner.page, 'Visual')).toHaveAttribute('aria-pressed', 'true');
  await expect(
    owner.page.locator(VISUAL).getByRole('heading', { name: 'Introduction' }),
  ).toBeVisible();
  await expect(status(owner.page)).toHaveText('All edits saved.');
  await editor.page.goto(owner.page.url());
  await showSource(editor.page);
  await expect(status(editor.page)).toHaveText('All edits saved.');

  // Typing in the visual view arrives in the other person's source.
  await typeAfter(owner.page, VISUAL, 'opposite', ' and simpler');
  // The owner's caret is drawn there too, with their name.
  await expect
    .poll(() => sourceText(editor.page))
    .toContain('takes the opposite and simpler approach');

  // The owner goes offline and edits visually while the editor edits the same sentence in source.
  await owner.page.context().setOffline(true);
  await expect(status(owner.page)).toContainText('Offline.');
  await typeAfter(owner.page, VISUAL, 'splice', ' (visual)');
  await typeAfter(editor.page, SOURCE, 'characters', ' (source)');
  await expect(status(editor.page)).toHaveText('All edits saved.');
  await owner.page.context().setOffline(false);
  await expect(status(owner.page)).toHaveText('All edits saved.', { timeout: 30_000 });
  const both = 'a splice (visual) of a few characters (source), ';
  await expect(owner.page.locator(VISUAL)).toContainText(both);
  await expect.poll(() => sourceText(editor.page)).toContain(both);

  // Emphasis is a structural edit: the server checks and makes it, and it can be undone.
  await pick(owner.page, VISUAL, 'Reviewers');
  await owner.page.getByRole('button', { name: 'Emphasise' }).click();
  await expect.poll(() => sourceText(editor.page)).toContain('\\emph{Reviewers} then see');
  await expect(owner.page.locator(`${VISUAL} em`, { hasText: 'Reviewers' })).toBeVisible();
  await owner.page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => sourceText(editor.page)).not.toContain('\\emph{Reviewers}');
  await expect.poll(() => sourceText(editor.page)).toContain(both);

  // Bold is the same kind of edit: the button and Ctrl+B, undone, and taken off again. The
  // other person sees each change in their source.
  await pick(owner.page, VISUAL, 'Reviewers');
  await owner.page.getByRole('button', { name: 'Bold' }).click();
  await expect.poll(() => sourceText(editor.page)).toContain('\\textbf{Reviewers} then see');
  await expect(owner.page.locator(`${VISUAL} strong`, { hasText: 'Reviewers' })).toBeVisible();
  await owner.page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => sourceText(editor.page)).not.toContain('\\textbf{Reviewers} then see');
  await pick(owner.page, VISUAL, 'Reviewers');
  // Each shortcut acts on the text as the person sees it, so the next waits until the visual
  // view shows the last one done: pressed sooner, it would act on text the server has changed.
  const marked = (page: Page, tag: 'strong' | 'em') =>
    page.locator(`${VISUAL} ${tag}`, { hasText: 'Reviewers' });
  await owner.page.keyboard.press('ControlOrMeta+b');
  await expect.poll(() => sourceText(editor.page)).toContain('\\textbf{Reviewers}');
  await expect(marked(owner.page, 'strong')).toBeVisible();
  await owner.page.keyboard.press('ControlOrMeta+i');
  await expect
    .poll(() => sourceText(editor.page))
    .toContain('\\textbf{\\emph{Reviewers}} then see');
  await expect(marked(owner.page, 'em')).toBeVisible();
  // Bold off leaves the emphasis; emphasis off then leaves the plain word.
  await owner.page.keyboard.press('ControlOrMeta+b');
  await expect.poll(() => sourceText(editor.page)).toContain('\\emph{Reviewers} then see');
  await expect.poll(() => sourceText(editor.page)).not.toContain('\\textbf{');
  await expect(marked(owner.page, 'strong')).toHaveCount(0);
  await expect(marked(owner.page, 'em')).toBeVisible();
  await owner.page.keyboard.press('ControlOrMeta+i');
  await expect.poll(() => sourceText(editor.page)).toContain(both);
  await expect.poll(() => sourceText(editor.page)).not.toContain('\\textbf{Reviewers}');
  await expect.poll(() => sourceText(editor.page)).not.toContain('\\emph{Reviewers}');

  // A fast typist presses the next shortcut before the server has answered the last. Each acts
  // on what the one before made, and none is refused as stale.
  await pick(owner.page, VISUAL, 'Reviewers');
  await owner.page.keyboard.press('ControlOrMeta+b');
  await owner.page.keyboard.press('ControlOrMeta+i');
  await expect
    .poll(() => sourceText(editor.page))
    .toContain('\\textbf{\\emph{Reviewers}} then see');
  await owner.page.keyboard.press('ControlOrMeta+b');
  await owner.page.keyboard.press('ControlOrMeta+i');
  await expect.poll(() => sourceText(editor.page)).toContain(both);
  await expect.poll(() => sourceText(editor.page)).not.toContain('\\textbf{');
  await expect.poll(() => sourceText(editor.page)).not.toContain('\\emph{Reviewers}');
  await expect(owner.page.getByText('changed before the edit arrived')).toHaveCount(0);

  // Switching views carries the selection across, both ways.
  await pick(owner.page, VISUAL, 'organised');
  await view(owner.page, 'Source').click();
  await expect(owner.page.locator(SOURCE)).toBeVisible();
  await expect(owner.page.locator(VISUAL)).toBeHidden();
  await expect.poll(() => selected(owner.page)).toBe('organised');
  await pick(owner.page, SOURCE, 'measured');
  await view(owner.page, 'Visual').click();
  await expect(owner.page.locator(VISUAL)).toBeVisible();
  await expect.poll(() => selected(owner.page)).toBe('measured');

  // LaTeX the visual view does not edit is shown as it is, with a way to its source.
  await owner.page.getByRole('link', { name: 'main.tex' }).click();
  // The file that was open has such buttons too: wait for the one that was asked for.
  await expect(owner.page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  await owner.page.locator(VISUAL).getByRole('button', { name: 'Edit in source' }).first().click();
  await expect(view(owner.page, 'Source')).toHaveAttribute('aria-pressed', 'true');
  await expect(owner.page.locator(SOURCE)).toBeFocused();

  // A reviewer can read the visual view but not change it.
  await reviewer.page.goto(editor.page.url());
  await expect(status(reviewer.page)).toHaveText('Read only. You can read along but not edit.');
  await expect(reviewer.page.locator(VISUAL)).toContainText(both);
  await expect(reviewer.page.locator(VISUAL)).toHaveAttribute('aria-readonly', 'true');
  await expect(reviewer.page.locator(VISUAL)).toHaveAttribute('contenteditable', 'true');
  await expect(reviewer.page.getByRole('button', { name: 'Emphasise' })).toHaveCount(0);
  await expect(reviewer.page.getByRole('button', { name: 'Bold' })).toHaveCount(0);

  // The download: the edited file differs by exactly what was typed, every other file by nothing.
  await openOverview(owner.page);
  const [download] = await Promise.all([
    owner.page.waitForEvent('download'),
    owner.page.getByRole('link', { name: 'Download ZIP' }).click(),
  ]);
  const back = await readZip(readFileSync(await download.path()));
  const bytes = (path: string) => Buffer.from(back.entries.find((e) => e.path === path)!.bytes);
  const original = files.find((f) => f.path === 'sections/intro.tex')!.bytes.toString();
  expect(bytes('sections/intro.tex').toString()).toBe(
    original
      .replace('opposite', 'opposite and simpler')
      .replace('a splice', 'a splice (visual)')
      .replace('characters', 'characters (source)'),
  );
  for (const f of files)
    if (f.path !== 'sections/intro.tex') expect(bytes(f.path).equals(f.bytes), f.path).toBe(true);
});

test('something pasted into the visual view goes in as its words', async ({ browser }) => {
  const { page, email } = await person(browser, 'vis-paste');
  const main = [
    '\\documentclass{article}',
    '\\begin{document}',
    'Latency stays below forty milliseconds for most edits.',
    '',
    'Nothing else is claimed here.',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Paste ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(status(page)).toHaveText('All edits saved.');

  // A paste as the browser makes it: the clipboard's several forms, and any files.
  const paste = (clip: { text: string; html?: string; png?: boolean }) =>
    page.locator(VISUAL).evaluate(
      (el, c) => {
        const data = new DataTransfer();
        if (c.html) data.setData('text/html', c.html);
        if (c.text) data.setData('text/plain', c.text);
        if (c.png) {
          const bytes = Uint8Array.from(atob(c.png), (ch) => ch.charCodeAt(0));
          data.items.add(new File([bytes], 'p.png', { type: 'image/png' }));
        }
        el.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
        );
      },
      { ...clip, png: clip.png ? PNG : '' },
    );
  const note = page.locator('.editor .toolbar .note');
  const source = async () => {
    await showSource(page);
    const text = (await page.locator(`${SOURCE} .cm-line`).allInnerTexts())
      .join('\n')
      .replace(/\n{2,}/g, '\n\n');
    await view(page, 'Visual').click();
    await expect(page.locator(VISUAL)).toBeVisible();
    return text;
  };

  // Paragraphs go in as paragraphs.
  await clickAfter(page, VISUAL, 'claimed here.');
  await paste({ text: 'First para.\n\nSecond para.' });
  await expect(page.locator(VISUAL)).toContainText('Second para.');
  await expect(status(page)).toHaveText('All edits saved.');
  await expect(page.locator(VISUAL).locator('p', { hasText: 'First para.' })).toHaveCount(1);
  await expect(page.locator(VISUAL).locator('p', { hasText: /^Second para\.$/ })).toHaveCount(1);
  await expect.poll(source).toContain('First para.\n\nSecond para.');

  // What the clipboard says about lists and tables is not LaTeX: only the words go in.
  await clickAfter(page, VISUAL, 'Second para.');
  await paste({ html: '<ul><li>a</li><li>b</li></ul>', text: 'a\nb' });
  await expect.poll(source).toContain('Second para.a b');
  await paste({
    html: '<table><tr><td>1</td><td>2</td></tr><tr><td>3</td><td>4</td></tr></table>',
    text: '1\t2\n3\t4',
  });
  await expect.poll(source).toContain('Second para.a b1 2 3 4');

  // A picture is uploaded beside the file, and the figure window opens with it chosen; put
  // away, nothing goes into the text.
  const before = await source();
  await paste({ text: '', png: true });
  const figure = page.getByRole('dialog', { name: 'Insert a figure' });
  await expect(figure).toBeVisible({ timeout: 30_000 });
  await expect(note).not.toContainText('cannot');
  await page.keyboard.press('Escape');
  await expect(figure).toBeHidden();
  expect(await source()).toBe(before);

  // Characters LaTeX reads are escaped, as when typing, in one paragraph or several.
  await paste({ text: '50% of R&D cost $5 for item_1 #2' });
  await expect.poll(source).toContain('50\\% of R\\&D cost \\$5 for item\\_1 \\#2');
  await paste({ text: '50% & more\n\nand $x$ too' });
  await expect.poll(source).toContain('\\#250\\% \\& more\n\nand \\$x\\$ too');

  // Unusual spaces and invisible characters would stop pdfLaTeX: thin ones become \\, and
  // zero-width ones go, pasted or typed. A paragraph of nothing else is not kept.
  const bad = /[\u202f\u2009\u200b\u200e]/;
  await clickAfter(page, VISUAL, 'and $x$ too');
  await paste({ text: 'Caf\u00e9\u202f! 10\u2009km zero\u200bwidth' });
  await expect.poll(source).toContain('Caf\u00e9\\,! 10\\,km zerowidth');
  await page.keyboard.insertText('a\u200bb');
  await expect.poll(source).toContain('zerowidthab');
  expect(await source()).not.toMatch(bad);
  await paste({ text: 'One\u200b.\n\n\u200b\n\nTwo.' });
  await expect(page.locator(VISUAL)).toContainText('Two.');
  await expect(status(page)).toHaveText('All edits saved.');
  await showSource(page);
  const raw = (await page.locator(`${SOURCE} .cm-line`).allInnerTexts()).join('\n');
  await view(page, 'Visual').click();
  // One blank line between them reads as three newlines here; an empty paragraph would add two.
  expect(raw).toMatch(/One\.\n{1,3}Two\./);
  expect(raw).not.toMatch(bad);
});

test('something dropped on the visual view goes in as its words, and the source view takes no file', async ({
  browser,
}) => {
  const { page, email } = await person(browser, 'vis-drop');
  const main = [
    '\\documentclass{article}',
    '\\begin{document}',
    'Latency stays below forty milliseconds for most edits.',
    '',
    'Nothing else is claimed here.',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Drop ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(status(page)).toHaveText('All edits saved.');

  const png = { name: 'p.png', type: 'image/png', base64: PNG };
  const bib = {
    name: 'refs.bib',
    type: 'text/plain',
    base64: Buffer.from('@article{key,\n  title={T},\n  year={2020}\n}\n').toString('base64'),
  };
  const note = page.locator('.editor .toolbar .note');
  const paragraph = page.locator(VISUAL).locator('p', { hasText: 'Nothing else is claimed' });
  const source = async () => {
    await showSource(page);
    const text = (await page.locator(`${SOURCE} .cm-line`).allInnerTexts())
      .join('\n')
      .replace(/\n{2,}/g, '\n\n');
    await view(page, 'Visual').click();
    await expect(page.locator(VISUAL)).toBeVisible();
    return text;
  };

  // A picture is not opened in the tab: it is uploaded, and the figure window opens with it
  // chosen. Put away, nothing goes into the text.
  const before = await source();
  const dropped = await dropOn(paragraph, { file: png, at: 'end' });
  expect(dropped.over, 'the dragover of a picture was cancelled').toBe(true);
  expect(dropped.drop, 'the drop of a picture was cancelled').toBe(true);
  const figure = page.getByRole('dialog', { name: 'Insert a figure' });
  await expect(figure).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press('Escape');
  await expect(figure).toBeHidden();
  expect(await source()).toBe(before);

  // Several paragraphs go in as paragraphs, where they were dropped.
  await dropOn(paragraph, { text: 'First para.\n\nSecond para.', at: 'end' });
  await expect(page.locator(VISUAL)).toContainText('Second para.');
  await expect(status(page)).toHaveText('All edits saved.');
  await expect.poll(source).toContain('First para.\n\nSecond para.');

  // What is dragged along with a list is only its words.
  await dropOn(paragraph, { html: '<ul><li>a</li><li>b</li></ul>', text: 'a\nb', at: 'end' });
  await expect.poll(source).toContain('a b');

  // Characters LaTeX reads are escaped, as when typing.
  await dropOn(paragraph, { text: '50% of R&D', at: 'end' });
  await expect.poll(source).toContain('50\\% of R\\&D');

  // The source view takes no file that is not a picture: it is not opened in the tab, and
  // nothing goes in.
  const text = await source();
  await showSource(page);
  const inSource = await dropOn(page.locator(SOURCE), { file: bib });
  expect(inSource.drop, 'the drop of a file on the source was cancelled').toBe(true);
  await expect(note).toContainText('Only pictures (PNG, JPEG, PDF or EPS) can be dropped');
  await expect(page.locator(`${SOURCE} .cm-line`).first()).toBeVisible();
  await view(page, 'Visual').click();
  expect(await source()).toBe(text);
});

test('a caret at the end of the source is kept in the visual view', async ({ browser }) => {
  const { page, email } = await person(browser, 'vis-caret');
  const main = [
    '\\documentclass{article}',
    '\\begin{document}',
    'Latency stays below forty milliseconds for most edits.',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Caret ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(status(page)).toHaveText('All edits saved.');

  // After \end{document} no text can go. The visual view used to put the caret there all the
  // same, where it is not drawn, and the editor's library warned of it (`person` refuses such
  // warnings). Now it goes to the nearest place that can take text.
  await showSource(page);
  await page.locator(SOURCE).click();
  await page.keyboard.press('ControlOrMeta+End');
  await view(page, 'Visual').click();
  await expect(page.locator(VISUAL)).toBeVisible();
  await page.waitForTimeout(1000);
  await page.keyboard.type('Z');
  await expect(page.locator(VISUAL)).toContainText('Z');
});

test('undo leaves a caret that can be typed at', async ({ browser }) => {
  const { page, email } = await person(browser, 'vis-undo');
  const main = [
    '\\documentclass{article}',
    '\\usepackage{booktabs}',
    '\\begin{document}',
    'The first paragraph ends alphaend.',
    '',
    'The third paragraph is where the person clicks and ends charlieend.',
    '',
    '\\begin{table}[t]',
    '  \\caption{Edits}',
    '  \\begin{tabular}{@{}lr@{}}',
    '    \\toprule',
    '    Template & Edits \\\\',
    '    \\bottomrule',
    '  \\end{tabular}',
    '\\end{table}',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Undo ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(status(page)).toHaveText('All edits saved.');
  const note = page.locator('.editor .toolbar .note');
  const text = async () => {
    await showSource(page);
    await page.waitForTimeout(800);
    const t = (await page.locator(SOURCE).innerText()).replace(/⁠/g, '');
    await view(page, 'Visual').click();
    await expect(page.locator(VISUAL)).toBeVisible();
    return t;
  };

  // Case 8b: a paragraph opened with Enter and typed in, then undone.
  await clickAfter(page, VISUAL, 'charlieend');
  await page.keyboard.press('End');
  await page.keyboard.type(' pre');
  // Let each step be its own undo step.
  await page.waitForTimeout(1500);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1500);
  await page.keyboard.type('x');
  await page.waitForTimeout(1500);
  await page.keyboard.press('ControlOrMeta+z');
  await page.waitForTimeout(600);
  await page.keyboard.type('ZZ');
  await page.waitForTimeout(600);
  expect(await text()).toMatch(/charlieend\. preZZ\s*\\begin\{table\}/);
  await expect(note).toHaveText('');

  // Case 8: Enter and straight back. The empty paragraph goes, and " pre" stays.
  await clickAfter(page, VISUAL, 'ZZ');
  await page.keyboard.press('End');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await page.waitForTimeout(1500);
  await page.keyboard.press('Enter');
  await page.keyboard.press('ControlOrMeta+z');
  const empty = await page
    .locator(`${VISUAL} p`)
    .evaluateAll((ps) => ps.filter((p) => !p.textContent).length);
  expect(empty).toBe(0);
  await page.keyboard.type('QQ');
  await page.waitForTimeout(600);
  const t = await text();
  expect(t).toMatch(/charlieend\. preQQ\s*\\begin\{table\}/);
});

test('the ordinary keys', async ({ browser }) => {
  const { page, email } = await person(browser, 'vis-keys');
  const main = [
    '\\documentclass{article}',
    '\\begin{document}',
    'Alpha one two alphaend.',
    '',
    'Bravo three four bravoend.',
    '',
    'Charlie five six charlieend.',
    '',
    '\\begin{itemize}',
    '  \\item item uno',
    '  \\item item dos',
    '\\end{itemize}',
    '',
    'Delta seven eight deltaend.',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Keys ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(status(page)).toHaveText('All edits saved.');
  await expect(page.locator(VISUAL)).toContainText('deltaend');
  const note = page.locator('.editor .toolbar .note');
  const text = async () => {
    await expect(status(page)).toHaveText('All edits saved.');
    await showSource(page);
    await page.waitForTimeout(800);
    const t = (await page.locator(SOURCE).innerText()).replace(/⁠/g, '');
    await view(page, 'Visual').click();
    await expect(page.locator(VISUAL)).toBeVisible();
    return t;
  };

  // A selection from one paragraph into the next, deleted: the two join.
  await clickAfter(page, VISUAL, 'Alpha');
  await page.keyboard.down('Shift');
  await clickAfter(page, VISUAL, 'Bravo');
  await page.keyboard.up('Shift');
  await page.keyboard.press('Delete');
  await expect(page.locator(VISUAL)).not.toContainText('alphaend');
  expect(await text()).toMatch(/^Alpha three four bravoend\.$/m);
  await expect(note).toHaveText('');

  // Delete at the end of the paragraph before a list: nothing happens, and the caret can type.
  await clickAfter(page, VISUAL, 'charlieend');
  await page.keyboard.press('End');
  await page.keyboard.press('Delete');
  await page.keyboard.type('ZZ');
  await expect(page.locator(VISUAL)).toContainText('charlieend.ZZ');
  expect(await text()).toMatch(/charlieend\.ZZ\s*\\begin\{itemize\}/);

  // Backspace at the start of the first list item: nothing happens, and the caret can type.
  await clickAfter(page, VISUAL, 'item uno');
  await page.keyboard.press('Home');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('ZZ');
  await expect(page.locator(VISUAL)).toContainText('ZZitem uno');
  expect(await text()).toMatch(/\\item ZZitem uno/);
  await expect(note).toHaveText('');

  // A key that cannot be done says why; the next edit that goes through clears the note.
  await clickAfter(page, VISUAL, 'charlieend');
  await page.keyboard.down('Shift');
  await clickAfter(page, VISUAL, 'ZZitem');
  await page.keyboard.up('Shift');
  await page.keyboard.press('Delete');
  await expect(note).toHaveText('That edit spans LaTeX structure. Make it in the source editor.');
  await page.keyboard.press('ArrowRight');
  // The editor hears of the collapsed selection a moment after it happens.
  await page.waitForTimeout(500);
  await page.keyboard.type('q');
  await expect(note).toHaveText('');

  // Shift+Enter says where a line break is made.
  await clickAfter(page, VISUAL, 'deltaend');
  await page.keyboard.press('Shift+Enter');
  await expect(note).toHaveText(
    'A line break inside a paragraph is made in the source, with \\\\.',
  );

  // Click, End and Enter with no wait between them: the new paragraph is after the full stop.
  await clickAfter(page, VISUAL, 'deltaend');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('NEW');
  await expect(page.locator(VISUAL)).toContainText('NEW');
  expect(await text()).toMatch(/deltaend\.\s*\n\s*\nNEW/);
});

test('Enter in a list item opens a new item; undo takes it back; another person sees it', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page, email } = await person(browser, 'vis-list');
  const other = await person(browser, 'vis-list-2');
  const main = [
    '\\documentclass{article}',
    '\\begin{document}',
    'Alpha one two alphaend.',
    '',
    '\\begin{itemize}',
    '  \\item item uno',
    '  \\item item dos',
    '\\end{itemize}',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `List ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, zip);
  await page.getByLabel('Their email address').fill(other.email);
  await page.getByLabel('Their role').selectOption('editor');
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(page.getByRole('status')).toContainText(other.email);
  await other.page.goto(await emailedLink(other.email, '/invitations/'));
  await signIn(other.page, other.email);
  await joinPaper(other.page);
  await expect(other.page.getByText('You are an editor')).toBeVisible();
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(status(page)).toHaveText('All edits saved.');
  await other.page.goto(page.url());
  await expect(other.page.locator(VISUAL)).toContainText('item dos');
  await expect(other.page.locator(`${VISUAL} li`)).toHaveCount(2);
  const note = page.locator('.editor .toolbar .note');
  const text = async () => {
    await expect(status(page)).toHaveText('All edits saved.');
    await showSource(page);
    await page.waitForTimeout(800);
    const t = (await page.locator(SOURCE).innerText()).replace(/⁠/g, '');
    await view(page, 'Visual').click();
    await expect(page.locator(VISUAL)).toBeVisible();
    return t;
  };

  await clickAfter(page, VISUAL, 'item uno');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('tres');
  await expect(page.locator(`${VISUAL} li`)).toHaveCount(3);
  expect(await text()).toMatch(/\\item item uno\n {2}\\item tres\n {2}\\item item dos/);
  await expect(note).toHaveText('');
  await expect(other.page.locator(`${VISUAL} li`)).toHaveCount(3);
  await expect(other.page.locator(VISUAL)).toContainText('tres');

  // Undo takes back the new item, typing included (the two may go together).
  await page.keyboard.press('ControlOrMeta+z');
  if ((await page.locator(`${VISUAL} li`).count()) === 3)
    await page.keyboard.press('ControlOrMeta+z');
  await expect(page.locator(`${VISUAL} li`)).toHaveCount(2);
  expect(await text()).toMatch(/\\item item uno\n {2}\\item item dos/);
  await expect(other.page.locator(`${VISUAL} li`)).toHaveCount(2);
});

test("Enter at the start of a list's first item opens an item above it, twice over; typing fills it; undo takes it back", async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page, email } = await person(browser, 'vis-listtop');
  const other = await person(browser, 'vis-listtop-2');
  const main = [
    '\\documentclass{article}',
    '\\begin{document}',
    'Alpha one two alphaend.',
    '',
    '\\begin{itemize}',
    '  \\item item uno',
    '  \\item item dos',
    '\\end{itemize}',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `ListTop ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, zip);
  await page.getByLabel('Their email address').fill(other.email);
  await page.getByLabel('Their role').selectOption('editor');
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(page.getByRole('status')).toContainText(other.email);
  await other.page.goto(await emailedLink(other.email, '/invitations/'));
  await signIn(other.page, other.email);
  await joinPaper(other.page);
  await expect(other.page.getByText('You are an editor')).toBeVisible();
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(status(page)).toHaveText('All edits saved.');
  await other.page.goto(page.url());
  await expect(other.page.locator(VISUAL)).toContainText('item dos');
  await expect(other.page.locator(`${VISUAL} li`)).toHaveCount(2);
  const note = page.locator('.editor .toolbar .note');
  const text = async () => {
    await expect(status(page)).toHaveText('All edits saved.');
    await showSource(page);
    await page.waitForTimeout(800);
    const t = (await page.locator(SOURCE).innerText()).replace(/⁠/g, '');
    await view(page, 'Visual').click();
    await expect(page.locator(VISUAL)).toBeVisible();
    return t;
  };

  // 1. Enter at the start of the first item: an empty item above it, and nothing is said.
  await clickAfter(page, VISUAL, 'item uno');
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await expect(page.locator(`${VISUAL} li`)).toHaveText(['', 'item uno', 'item dos']);
  await expect(note).toHaveText('');
  await expect(other.page.locator(`${VISUAL} li`)).toHaveCount(3);

  // 2. The caret stayed with the text.
  await page.keyboard.type('ZZ');
  await expect(page.locator(VISUAL)).toContainText('ZZitem uno');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await expect(page.locator(`${VISUAL} li`)).toHaveText(['', 'item uno', 'item dos']);

  // 3. ArrowLeft goes into the new item, which takes what is typed.
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.type('cero');
  await expect(page.locator(`${VISUAL} li`)).toHaveText(['cero', 'item uno', 'item dos']);
  expect(await text()).toMatch(
    /\\begin\{itemize\}\n {2}\\item cero\n {2}\\item item uno\n {2}\\item item dos/,
  );
  await expect(other.page.locator(VISUAL)).toContainText('cero');

  // 4. After an empty one: Enter twice at the start of the first item gives two.
  await clickAfter(page, VISUAL, 'cero');
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(page.locator(`${VISUAL} li`)).toHaveText(['', '', 'cero', 'item uno', 'item dos']);
  await expect(note).toHaveText('');

  // 5. Undo takes it all back.
  for (let i = 0; i < 8 && (await page.locator(`${VISUAL} li`).count()) > 2; i++)
    await page.keyboard.press('ControlOrMeta+z');
  await expect(page.locator(`${VISUAL} li`)).toHaveCount(2);
  expect(await text()).toMatch(/\\begin\{itemize\}\n {2}\\item item uno\n {2}\\item item dos/);
  await expect(other.page.locator(`${VISUAL} li`)).toHaveCount(2);
});

test('a list with an option is an editable list in the visual view', async ({ browser }) => {
  test.setTimeout(180_000);
  const { page, email } = await person(browser, 'vis-listopt');
  const main = [
    '\\documentclass{article}',
    '\\usepackage{enumitem}',
    '\\begin{document}',
    'Alpha one two alphaend.',
    '',
    '\\begin{enumerate}[label=(\\alph*), noitemsep]',
    '  \\item item uno',
    '  \\item item dos',
    '\\end{enumerate}',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `ListOpt ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(status(page)).toHaveText('All edits saved.');
  await expect(page.locator(`${VISUAL} li`)).toHaveCount(2);
  await expect(page.locator(VISUAL)).not.toContainText('noitemsep');
  await clickAfter(page, VISUAL, 'item dos');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('tres');
  await expect(page.locator(`${VISUAL} li`)).toHaveCount(3);
  await expect(status(page)).toHaveText('All edits saved.');
  await showSource(page);
  await expect
    .poll(async () => (await sourceText(page)).replace(/⁠/g, ''))
    .toMatch(
      /\\begin\{enumerate\}\[label=\(\\alph\*\), noitemsep\]\s*\\item item uno\s*\\item item dos\s*\\item tres\s*\\end\{enumerate\}/,
    );
  await showVisual(page);
  await expect(page.locator(VISUAL)).toBeVisible();
  await audit(page, 'visual view, list with an option');
});

test('words in {\\em } and {\\bf } are typed into like any others', async ({ browser }) => {
  test.setTimeout(180_000);
  const { page, email } = await person(browser, 'vis-oldfont');
  const main = [
    '\\documentclass{article}',
    '\\begin{document}',
    'Alpha {\\em emphatic} beta {\\bf Stations.} gamma.',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `OldFont ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(status(page)).toHaveText('All edits saved.');
  await expect(page.locator(`${VISUAL} em`)).toHaveText('emphatic');
  await expect(page.locator(`${VISUAL} strong`)).toHaveText('Stations.');
  await expect(page.locator(`${VISUAL} .pw-raw_inline`)).toHaveCount(0);
  await clickAfter(page, VISUAL, 'emphat');
  await page.keyboard.type('XY');
  await expect(status(page)).toHaveText('All edits saved.');
  await showSource(page);
  await expect
    .poll(async () => (await sourceText(page)).replace(/\u2060/g, ''))
    .toContain('{\\em emphatXYic}');
  const src = (await sourceText(page)).replace(/\u2060/g, '');
  expect(src).toContain('{\\em emphatXYic}');
  expect(src).toContain('{\\bf Stations.}');
  await showVisual(page);
  await expect(page.locator(VISUAL)).toBeVisible();
  await audit(page, 'visual view, old font groups');
});

test('commented-out lines in a paragraph are one quiet note', async ({ browser }) => {
  test.setTimeout(180_000);
  const { page, email } = await person(browser, 'vis-comment');
  const main = [
    '\\documentclass{article}',
    '\\begin{document}',
    'Alpha one that',
    '% old claim one',
    '% old claim two',
    'beta gamma. % why',
    'Delta end.',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Comment ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(status(page)).toHaveText('All edits saved.');
  await expect(page.locator(`${VISUAL} .pw-comment`)).toHaveCount(2);
  await expect(page.locator(`${VISUAL} .pw-comment`).first()).toHaveText(
    '% old claim one old claim two',
  );
  await expect(page.locator(`${VISUAL} .pw-comment`).nth(1)).toHaveText('% why');
  await clickAfter(page, VISUAL, 'Alpha one');
  await page.keyboard.type('XY');
  await expect(status(page)).toHaveText('All edits saved.');
  await showSource(page);
  await expect
    .poll(async () => (await sourceText(page)).replace(/\u2060/g, ''))
    .toContain('Alpha oneXY that% old claim one% old claim twobeta gamma. % whyDelta end.');
  const src = (await sourceText(page)).replace(/\u2060/g, '');
  expect(src).toContain(
    // The source view's text has no line breaks, so the lines run together.
    'Alpha oneXY that% old claim one% old claim twobeta gamma. % whyDelta end.',
  );
  await showVisual(page);
  await expect(page.locator(VISUAL)).toBeVisible();
  await audit(page, 'visual view, comments in a paragraph');
});

test('commands that print nothing are quiet marks', async ({ browser }) => {
  test.setTimeout(180_000);
  const { page, email } = await person(browser, 'vis-quiet');
  const main = [
    '\\documentclass{article}',
    '\\begin{document}',
    '\\noindent\\textbf{Setup.} Alpha one\\\\',
    'beta hy\\-phen gamma.',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Quiet ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(status(page)).toHaveText('All edits saved.');
  const quiet = page.locator(`${VISUAL} .pw-quiet`);
  await expect(quiet).toHaveCount(3);
  await expect(quiet.nth(0)).toHaveText('¶');
  await expect(quiet.nth(1)).toHaveText('↵');
  await expect(quiet.nth(2)).toHaveText('·');
  await expect(quiet.first()).toHaveAttribute('aria-label', 'no indent');
  await expect(quiet.first()).toHaveAttribute('title', '\\noindent');
  await expect(page.locator(`${VISUAL} .pw-raw_inline:not(.pw-quiet)`)).toHaveCount(0);
  await clickAfter(page, VISUAL, 'Alpha');
  await page.keyboard.type('XY');
  await expect(status(page)).toHaveText('All edits saved.');
  await showSource(page);
  await expect
    .poll(async () => (await sourceText(page)).replace(/\u2060/g, ''))
    .toContain('\\noindent\\textbf{Setup.} AlphaXY one\\\\beta hy\\-phen gamma.');
  const src = (await sourceText(page)).replace(/\u2060/g, '');
  expect(src).toContain(
    // The source view's text has no line breaks, so the lines run together.
    '\\noindent\\textbf{Setup.} AlphaXY one\\\\beta hy\\-phen gamma.',
  );
  await showVisual(page);
  await expect(page.locator(VISUAL)).toBeVisible();
  await audit(page, 'visual view, quiet commands');
});

test('a selection across list items is deleted or typed over; undo restores it; another person sees it', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page, email } = await person(browser, 'vis-xitem');
  const other = await person(browser, 'vis-xitem-2');
  const main = [
    '\\documentclass{article}',
    '\\begin{document}',
    '\\begin{itemize}',
    '  \\item kilo lima',
    '  \\item mike november',
    '  \\item oscar papa',
    '\\end{itemize}',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Items ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, zip);
  await page.getByLabel('Their email address').fill(other.email);
  await page.getByLabel('Their role').selectOption('editor');
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(page.getByRole('status')).toContainText(other.email);
  await other.page.goto(await emailedLink(other.email, '/invitations/'));
  await signIn(other.page, other.email);
  await joinPaper(other.page);
  await expect(other.page.getByText('You are an editor')).toBeVisible();
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(status(page)).toHaveText('All edits saved.');
  await other.page.goto(page.url());
  await expect(other.page.locator(`${VISUAL} li`)).toHaveCount(3);
  const note = page.locator('.editor .toolbar .note');
  const text = async () => {
    await expect(status(page)).toHaveText('All edits saved.');
    await showSource(page);
    await page.waitForTimeout(800);
    const t = (await page.locator(SOURCE).innerText()).replace(/⁠/g, '');
    await view(page, 'Visual').click();
    await expect(page.locator(VISUAL)).toBeVisible();
    return t;
  };

  // Shift-select from inside the first item into the second, and delete: the two join.
  await clickAfter(page, VISUAL, 'kilo');
  await page.keyboard.down('Shift');
  await clickAfter(page, VISUAL, 'mike');
  await page.keyboard.up('Shift');
  await page.keyboard.press('Delete');
  await expect(page.locator(`${VISUAL} li`)).toHaveCount(2);
  expect(await text()).toMatch(/\\item kilo november\n {2}\\item oscar papa\n\\end\{itemize\}/);
  await expect(note).toHaveText('');
  await expect(other.page.locator(`${VISUAL} li`)).toHaveCount(2);
  await expect(other.page.locator(VISUAL)).toContainText('kilo november');

  // Undo brings back every byte.
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.locator(`${VISUAL} li`)).toHaveCount(3);
  expect(await text()).toMatch(
    /\\item kilo lima\n {2}\\item mike november\n {2}\\item oscar papa\n\\end\{itemize\}/,
  );
  await expect(other.page.locator(`${VISUAL} li`)).toHaveCount(3);

  // Typing over a selection from the first item into the third replaces it all.
  await clickAfter(page, VISUAL, 'kilo');
  await page.keyboard.down('Shift');
  await clickAfter(page, VISUAL, 'oscar');
  await page.keyboard.up('Shift');
  await page.keyboard.type('Z');
  await expect(page.locator(`${VISUAL} li`)).toHaveCount(1);
  expect(await text()).toMatch(/\\item kiloZ papa\n\\end\{itemize\}/);
  await expect(note).toHaveText('');
  await expect(other.page.locator(`${VISUAL} li`)).toHaveCount(1);
  await expect(other.page.locator(VISUAL)).toContainText('kiloZ papa');
});

test('a selection across a formula and a heading is deleted, typed over and cut; undo restores it; another person sees it', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const { page, email } = await person(browser, 'vis-xblock');
  const other = await person(browser, 'vis-xblock-2');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], {
    origin: ORIGIN,
  });
  const main = [
    '\\documentclass{article}',
    '\\begin{document}',
    'Alpha one two alphaend.',
    '',
    '\\[ x = 1 \\]',
    '',
    'Bravo three four bravoend.',
    '',
    '\\section{Charlie}',
    '',
    'Delta five six deltaend.',
    '',
    'Echo seven eight echoend.',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Blocks ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, zip);
  await page.getByLabel('Their email address').fill(other.email);
  await page.getByLabel('Their role').selectOption('editor');
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(page.getByRole('status')).toContainText(other.email);
  await other.page.goto(await emailedLink(other.email, '/invitations/'));
  await signIn(other.page, other.email);
  await joinPaper(other.page);
  await expect(other.page.getByText('You are an editor')).toBeVisible();
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(status(page)).toHaveText('All edits saved.');
  await other.page.goto(page.url());
  await expect(other.page.locator(`${VISUAL} h2`)).toHaveCount(1);
  const note = page.locator('.editor .toolbar .note');
  const text = async () => {
    await expect(status(page)).toHaveText('All edits saved.');
    await showSource(page);
    await page.waitForTimeout(800);
    const t = (await page.locator(SOURCE).innerText()).replace(/⁠/g, '');
    await view(page, 'Visual').click();
    await expect(page.locator(VISUAL)).toBeVisible();
    return t;
  };
  const shiftTo = async (word: string) => {
    await page.keyboard.down('Shift');
    await clickAfter(page, VISUAL, word);
    await page.keyboard.up('Shift');
  };
  const original = await text();

  // From inside the first paragraph, across the formula, into the second: the two join.
  await clickAfter(page, VISUAL, 'Alpha one');
  await shiftTo('Bravo three');
  await page.keyboard.press('Delete');
  const joined = await text();
  expect(joined).toMatch(/^Alpha one four bravoend\.$/m);
  expect(joined).not.toContain('x = 1');
  await expect(note).toHaveText('');
  await expect(other.page.locator(VISUAL)).toContainText('Alpha one four bravoend.');
  // The caret is where the text was.
  await page.keyboard.type('Q');
  expect(await text()).toContain('Alpha oneQ four');

  // Undo brings back every byte.
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+z');
  expect(await text()).toBe(original);

  // Typed over a selection across the second paragraph and a heading: no heading is left.
  await clickAfter(page, VISUAL, 'Bravo three');
  await shiftTo('Delta five');
  await page.keyboard.type('Z');
  expect(await text()).toMatch(/^Bravo threeZ six deltaend\.$/m);
  expect(await text()).not.toContain('\\section{Charlie}');
  await expect(page.locator(`${VISUAL} h2`)).toHaveCount(0);
  await expect(other.page.locator(`${VISUAL} h2`)).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  expect(await text()).toBe(original);
  await expect(other.page.locator(`${VISUAL} h2`)).toHaveCount(1);

  // A section is cut whole and pasted after another paragraph, as LaTeX.
  await clickAfter(page, VISUAL, 'Charlie');
  // To the start of the heading.
  await page.keyboard.press('Home');
  await shiftTo('deltaend.');
  await page.keyboard.press('ControlOrMeta+x');
  const cut = await text();
  expect(cut).not.toContain('\\section{Charlie}');
  expect(cut).not.toContain('Delta');
  await clickAfter(page, VISUAL, 'echoend.');
  await page.keyboard.press('ControlOrMeta+v');
  const pasted = await text();
  expect(pasted).toMatch(/echoend\.\s*\\section\{Charlie\}\s+Delta five six deltaend\./);
  expect(pasted.split('\\section{Charlie}').length - 1).toBe(1);
  await expect(other.page.locator(`${VISUAL} h2`)).toHaveCount(1);
  await expect(other.page.locator(VISUAL)).toContainText('echoend.');
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+z');
  expect(await text()).toBe(original);

  // An end in the middle of a title is still refused, and the source is left alone.
  await clickAfter(page, VISUAL, 'Bravo three');
  await shiftTo('Char');
  await page.keyboard.press('Delete');
  await expect(note).toHaveText('That edit spans LaTeX structure. Make it in the source editor.');
  expect(await text()).toBe(original);
});

/** The text of the caret's paragraph up to where another person's caret is drawn. */
const textBeforeCaret = (page: Page, name: string) =>
  page.evaluate((n) => {
    const caret = [...document.querySelectorAll('.visual .remote-caret')].find(
      (e) => e.getAttribute('data-name') === n,
    );
    const p = caret?.closest('p');
    if (!caret || !p) return null;
    const range = document.createRange();
    range.setStart(p, 0);
    range.setEnd(caret.parentNode!, [...caret.parentNode!.childNodes].indexOf(caret as ChildNode));
    return range.toString();
  }, name);
const caretOf = (page: Page, name: string) =>
  page.locator(`.visual .remote-caret[data-name="${name}"]`);

// Home and End in a one-line heading go to the start and the end of its title (apps/web/lib/visual.ts
// lineEdge); with Shift they select to there.
test('Home in a heading goes to its start', async ({ browser }) => {
  const { page, email } = await person(browser, 'vis-home');
  const main =
    '\\documentclass{article}\n\\begin{document}\n\\section{Charlie}\nDelta five.\n\\end{document}\n';
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Home ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await clickAfter(page, VISUAL, 'Charlie');
  await page.keyboard.press('Home');
  await expect.poll(() => page.evaluate(() => getSelection()!.anchorOffset)).toBe(0);
  await page.keyboard.press('End');
  await expect.poll(() => page.evaluate(() => getSelection()!.focusOffset)).toBe(7);
  await page.keyboard.press('Shift+Home');
  await expect.poll(() => selected(page)).toBe('Charlie');
});

test('each person sees where the other is, in either view', async ({ browser }) => {
  const owner = await person(browser, 'car-owner');
  const editor = await person(browser, 'car-editor');
  const reviewer = await person(browser, 'car-reviewer');
  const main = [
    '\\documentclass{article}',
    '\\begin{document}',
    'Latency stays below forty milliseconds for the opposite approach to scaling.',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Carets ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await owner.page.goto('/sign-in');
  await signIn(owner.page, owner.email);
  await importZip(owner.page, zip);
  await expect(owner.page.getByRole('heading', { name: `Carets ${run}` })).toBeVisible();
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
  await owner.page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(status(owner.page)).toHaveText('All edits saved.');
  await editor.page.goto(owner.page.url());
  await expect(editor.page.locator(VISUAL)).toContainText('opposite approach');
  await expect(status(editor.page)).toHaveText('All edits saved.');

  // Both in the visual view: the owner's caret is drawn where it is, with the owner's name.
  await clickAfter(owner.page, VISUAL, 'opposite');
  await expect(caretOf(editor.page, owner.email)).toBeVisible();
  await expect
    .poll(() => textBeforeCaret(editor.page, owner.email))
    .toMatch(/^Latency .* the opposite$/);

  // It stays where it is when someone types before it, and follows the owner's keys.
  await typeAfter(editor.page, VISUAL, 'Latency', ' Zed');
  await expect(owner.page.locator(VISUAL)).toContainText('Latency Zed stays');
  await expect
    .poll(() => textBeforeCaret(editor.page, owner.email))
    .toMatch(/^Latency Zed .* opposite$/);
  for (let i = 0; i < 3; i++) await owner.page.keyboard.press('ArrowRight');
  await expect
    .poll(() => textBeforeCaret(editor.page, owner.email))
    .toMatch(/^Latency Zed .* opposite ap$/);

  // The name is drawn, not written in the text: it is not read, selected or copied.
  await expect(editor.page.locator(VISUAL)).not.toContainText(owner.email);
  await pick(editor.page, VISUAL, 'scaling');
  expect(await selected(editor.page)).toBe('scaling');
  // Nor is it in a selection reaching across the caret.
  const across = await editor.page.evaluate(() => {
    const p = document.querySelector('.visual .ProseMirror p')!;
    getSelection()!.selectAllChildren(p);
    return getSelection()!.toString();
  });
  expect(across).toContain('the opposite approach');
  expect(across).not.toContain(owner.email);

  // Across views: the owner's caret shows in the editor's source, and the editor's in the
  // owner's visual view.
  await showSource(editor.page);
  await expect(editor.page.locator('.editor .cm-ySelectionCaret')).toHaveCount(1);
  await pick(editor.page, SOURCE, 'milliseconds');
  await expect(caretOf(owner.page, editor.email)).toBeVisible();
  await expect(owner.page.locator('.visual .remote-selection').first()).toHaveText('milliseconds');

  // The owner's selection is shown to the editor in the visual view.
  await showVisual(editor.page);
  await pick(owner.page, VISUAL, 'forty');
  await expect(editor.page.locator('.visual .remote-selection').first()).toHaveText('forty');

  // A reviewer sees it too, and the page is still accessible with a caret drawn.
  await reviewer.page.goto(owner.page.url());
  await expect(caretOf(reviewer.page, owner.email)).toBeVisible();
  await expect.poll(() => textBeforeCaret(reviewer.page, owner.email)).toMatch(/forty$/);
  await audit(editor.page, "visual view with another person's caret");

  // When the owner leaves, the caret goes.
  await owner.page.close();
  await expect(caretOf(editor.page, owner.email)).toHaveCount(0, { timeout: 30_000 });
  await expect(caretOf(reviewer.page, owner.email)).toHaveCount(0);
});

test('the body of an environment the paper declares itself is typed into, and its formulas edited', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const owner = await person(browser, 'own-theorem');
  const main = [
    '\\documentclass{article}',
    '\\newtheorem{observation}{Observation}',
    '\\begin{document}',
    '',
    '\\begin{observation}',
    'Gauges drift slowly when $x+1$ stays small.',
    '\\end{observation}',
    '',
    'Closing words here.',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Own theorem ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await owner.page.goto('/sign-in');
  await signIn(owner.page, owner.email);
  await importZip(owner.page, zip);
  await owner.page.getByRole('link', { name: 'main.tex' }).click();
  await expect(owner.page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  const file = owner.page.url();
  // A second tab on the same file, in the source view: another person's view of the text.
  const other = await owner.page.context().newPage();
  await other.goto(file);
  await showSource(other);
  await expect(other.locator(SOURCE)).toContainText('Gauges drift slowly');
  await showVisual(owner.page);

  // The words of the observation are text, not a block of LaTeX.
  await typeAfter(owner.page, VISUAL, 'drift', ' quite');
  await expect
    .poll(() => sourceText(other))
    .toContain('Gauges drift quite slowly when $x+1$ stays small.');
  // The environment's own lines are untouched.
  expect(await sourceText(other)).toContain('\\end{observation}');

  // A formula inside it opens in the formula box and goes through the server.
  const box = owner.page.getByRole('dialog', { name: 'Edit formula' });
  await owner.page.locator(`${VISUAL} span.pw-math`).first().dblclick();
  await expect(box.getByLabel('LaTeX')).toHaveValue('$x+1$');
  await box.getByLabel('LaTeX').fill('$x+2$');
  await box.getByRole('button', { name: 'Apply' }).click();
  await expect(box).toBeHidden();
  await expect.poll(() => sourceText(other)).toContain('when $x+2$ stays small.');
  expect(await sourceText(other)).toContain('Closing words here.');
  await audit(owner.page, 'own theorem environment');
});

test('cut and paste keep formulas, citations, references, footnotes and emphasis', async ({
  browser,
}) => {
  const owner = await person(browser, 'vis-clip-owner');
  const reviewer = await person(browser, 'vis-clip-reviewer');
  const origin = ORIGIN;
  for (const p of [owner, reviewer])
    await p.page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  const sentence =
    'The effect was significant ($p < 0.05$) as shown by \\cite{smith2020} in Figure~\\ref{fig:a}\\footnote{See appendix.}, with p \\textless{} 0.05 in 50\\% of \\emph{all} cases.';
  const main = [
    '\\documentclass{article}',
    '\\begin{document}',
    sentence,
    '',
    'Second paragraph here.',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Clip ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await owner.page.goto('/sign-in');
  await signIn(owner.page, owner.email);
  await importZip(owner.page, zip);
  await owner.page.getByLabel('Their email address').fill(reviewer.email);
  await owner.page.getByLabel('Their role').selectOption('reviewer');
  await owner.page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(owner.page.getByRole('status')).toContainText(reviewer.email);
  await reviewer.page.goto(await emailedLink(reviewer.email, '/invitations/'));
  await signIn(reviewer.page, reviewer.email);
  await joinPaper(reviewer.page);
  await expect(reviewer.page.getByText('You are a reviewer')).toBeVisible();
  await owner.page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(status(owner.page)).toHaveText('All edits saved.');
  await reviewer.page.goto(owner.page.url());
  await expect(status(reviewer.page)).toHaveText('Read only. You can read along but not edit.');
  await showSource(reviewer.page);
  const count = async (page: Page, part: string) => (await sourceText(page)).split(part).length - 1;
  await expect.poll(() => count(reviewer.page, sentence)).toBe(1);
  await view(reviewer.page, 'Visual').click();

  // Select the whole sentence, formula and citation in it, and cut it.
  const selectSentence = (page: Page) =>
    page.evaluate((sel) => {
      const host = document.querySelector<HTMLElement>(sel)!;
      const p = [...host.querySelectorAll('p')].find((x) =>
        x.textContent!.includes('significant'),
      )!;
      host.focus();
      const range = document.createRange();
      range.selectNodeContents(p);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(range);
    }, VISUAL);
  await selectSentence(owner.page);
  await owner.page.keyboard.press('ControlOrMeta+x');
  await expect.poll(() => count(reviewer.page, '$p < 0.05$')).toBe(0);

  // Pasted at another paragraph, all of it arrives, byte for byte, for the other person too.
  await clickAfter(owner.page, VISUAL, 'Second paragraph here.');
  await owner.page.keyboard.press('ControlOrMeta+v');
  await showSource(reviewer.page);
  await expect.poll(() => sourceText(reviewer.page)).toContain(`Second paragraph here.${sentence}`);
  expect(await count(reviewer.page, sentence)).toBe(1);
  await expect(status(owner.page)).toHaveText('All edits saved.');

  // Undo takes the paste back; undoing again takes the cut back.
  await owner.page.locator(VISUAL).focus();
  await owner.page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => count(reviewer.page, '$p < 0.05$')).toBe(0);
  await owner.page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => count(reviewer.page, sentence)).toBe(1);
  await expect.poll(() => sourceText(reviewer.page)).not.toContain(`here.${sentence}`);

  // Copied from the visual view, the sentence goes into the source view as LaTeX.
  await selectSentence(owner.page);
  await owner.page.keyboard.press('ControlOrMeta+c');
  await showSource(owner.page);
  await clickAfter(owner.page, SOURCE, 'Second paragraph here.');
  await owner.page.keyboard.press('End');
  await owner.page.keyboard.press('ControlOrMeta+v');
  await expect.poll(() => sourceText(reviewer.page)).toContain(`Second paragraph here.${sentence}`);
  expect(await count(reviewer.page, sentence)).toBe(2);
  await expect(status(owner.page)).toHaveText('All edits saved.');

  // A reviewer cannot edit, but can copy: the clipboard carries the words and the LaTeX.
  await view(reviewer.page, 'Visual').click();
  await selectSentence(reviewer.page);
  await reviewer.page.keyboard.press('ControlOrMeta+c');
  expect(await reviewer.page.evaluate(() => navigator.clipboard.readText())).toContain(
    '\\cite{smith2020}',
  );
  await reviewer.page.evaluate(() => {
    const box = document.createElement('textarea');
    box.id = 'probe';
    document.body.append(box);
    box.addEventListener('paste', (e) => {
      (window as unknown as { clip: string }).clip = e.clipboardData!.getData(
        'application/x-paperweave-latex',
      );
      e.preventDefault();
    });
    box.focus();
  });
  await reviewer.page.keyboard.press('ControlOrMeta+v');
  await expect
    .poll(() => reviewer.page.evaluate(() => (window as unknown as { clip?: string }).clip))
    .toBe(sentence);
});

test('a [ pasted at the start of a list item does not become its label', async ({ browser }) => {
  const { page, email } = await person(browser, 'vis-clip-guard');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], {
    origin: ORIGIN,
  });
  const main = [
    '\\documentclass{article}',
    '\\begin{document}',
    '\\begin{itemize}',
    '\\item {}[Optional] Run it.',
    '\\item Stop.',
    '\\end{itemize}',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Guard ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(status(page)).toHaveText('All edits saved.');
  await expect(page.locator(VISUAL)).toContainText('Stop.');

  // Cut the text of the first item (the {} stays behind); paste it at the start of the second.
  await pick(page, VISUAL, '[Optional] Run it.');
  await page.keyboard.press('ControlOrMeta+x');
  await pick(page, VISUAL, 'Stop.');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ControlOrMeta+v');
  await expect(status(page)).toHaveText('All edits saved.');
  await showSource(page);
  await expect.poll(() => sourceText(page)).toContain('\\item {}[Optional] Run it.Stop.');
});

test('a copy across list items is not pasted as a lonely \\item, and paragraphs are not pasted into a heading', async ({
  browser,
}) => {
  const { page, email } = await person(browser, 'vis-clip-place');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], {
    origin: ORIGIN,
  });
  const main = [
    '\\documentclass{article}',
    '\\begin{document}',
    '\\section{Intro}',
    '',
    'Before text.',
    '',
    '\\begin{itemize}',
    '\\item alpha',
    '\\item beta two',
    '\\end{itemize}',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Place ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(status(page)).toHaveText('All edits saved.');
  await expect(page.locator(VISUAL)).toContainText('beta two');
  const note = page.locator('.editor .toolbar .note');

  // From inside the first bullet to inside the second, pasted in a paragraph: words, no \item.
  await page.evaluate((sel) => {
    const host = document.querySelector<HTMLElement>(sel)!;
    const [a, b] = [...host.querySelectorAll('li')];
    host.focus();
    const range = document.createRange();
    range.setStart(a.firstChild!.firstChild ?? a.firstChild!, 2);
    range.setEnd(b.firstChild!.firstChild ?? b.firstChild!, 4);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
  }, VISUAL);
  await page.keyboard.press('ControlOrMeta+c');
  // The selection's own bar stands over the line above it: the selection is let go first.
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('toolbar', { name: 'Selection actions' })).toBeHidden();
  await clickAfter(page, VISUAL, 'Before text.');
  await page.keyboard.press('ControlOrMeta+v');
  await expect(status(page)).toHaveText('All edits saved.');
  await expect(page.locator(VISUAL)).toContainText('Before text.pha');
  await showSource(page);
  const src = await sourceText(page);
  expect(src).toContain('Before text.');
  expect(src.slice(0, src.indexOf('\\begin{itemize}'))).not.toContain('\\item');
  expect(src.match(/\\item/g)).toHaveLength(2);
  await view(page, 'Visual').click();

  // Two paragraphs with the caret in a heading: said, and the source is as it was.
  await clickAfter(page, VISUAL, 'Intro');
  await page.locator(VISUAL).evaluate((el) => {
    const data = new DataTransfer();
    data.setData('text/plain', 'P one.\n\nP two.');
    el.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
  });
  await expect(note).toContainText('Several paragraphs cannot be pasted here.');
  await showSource(page);
  expect(await sourceText(page)).toBe(src);
});

test('TeX accents show as one character each, and typing and deleting treat each as one', async ({
  browser,
}) => {
  const { page, email } = await person(browser, 'vis-accent');
  const main = [
    '\\documentclass{article}',
    '\\begin{document}',
    'We met Paul Erd\\H{o}s at the Caf\\\'e Gro\\ss{}e in Z\\"urich.',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Accent ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(status(page)).toHaveText('All edits saved.');
  await expect(page.locator(VISUAL)).toContainText('Paul Erdős at the Café Große in Zürich');
  await expect(page.locator(`${VISUAL} .pw-raw_inline`)).toHaveCount(0);

  await typeAfter(page, VISUAL, 'Café', 's');
  await expect(status(page)).toHaveText('All edits saved.');
  await showSource(page);
  await expect.poll(() => sourceText(page)).toContain("Caf\\'es Gro\\ss{}e");
  await showVisual(page);
  await pick(page, VISUAL, 'ő');
  await page.keyboard.press('Backspace');
  await expect(status(page)).toHaveText('All edits saved.');
  await showSource(page);
  await expect.poll(() => sourceText(page)).toContain('Erds at');
  expect(await sourceText(page)).not.toContain('\\H');
});

test('text commands read as what they print, and typing around them keeps the source', async ({
  browser,
}) => {
  const { page, email } = await person(browser, 'vis-textcmd');
  const main = [
    '\\documentclass{article}',
    '\\begin{document}',
    'Written in \\LaTeX{}, sizes 1, 2, \\ldots, 9 and so on \\ldots then 5\\,km for Gro\\ss e.',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Textcmd ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(status(page)).toHaveText('All edits saved.');
  await expect(page.locator(VISUAL)).toContainText(
    'Written in LaTeX, sizes 1, 2, \u2026, 9 and so on \u2026then 5',
  );
  await expect(page.locator(VISUAL)).toContainText('km for Gro\u00dfe.');
  const logo = page.locator(`${VISUAL} .pw-raw_inline`);
  await expect(logo).toHaveCount(1);
  await expect(logo).toHaveClass(/pw-word/);
  await expect(logo).toHaveText('LaTeX');
  await expect(logo).toHaveAttribute('title', '\\LaTeX{}');
  await expect(page.locator(`${VISUAL} .pw-raw_inline:not(.pw-word)`)).toHaveCount(0);
  expect(await page.evaluate((v) => document.querySelector(v)!.textContent, VISUAL)).toContain(
    '5\u2009km',
  );

  await typeAfter(page, VISUAL, 'so on \u2026', ' ');
  await expect(status(page)).toHaveText('All edits saved.');
  await showSource(page);
  await expect.poll(() => sourceText(page)).toContain('so on \\ldots \\ then');
  await showVisual(page);
  await expect(page.locator(VISUAL)).toContainText('so on \u2026 then');
  await pick(page, VISUAL, '\u2026');
  await page.keyboard.press('Backspace');
  await expect(status(page)).toHaveText('All edits saved.');
  await showSource(page);
  await expect.poll(() => sourceText(page)).toContain('1, 2, , 9');
  expect(await sourceText(page)).toContain('\\ldots \\ then');
});

test('labels and theorem lines are one line, and the source is untouched', async ({ browser }) => {
  const { page, email } = await person(browser, 'vis-marker');
  const main = [
    '\\documentclass{article}',
    '\\begin{document}',
    '\\section{Introduction}',
    '\\label{sec:intro}',
    'We study things.',
    '',
    '\\section{Setup}',
    '\\label{sec:setup}',
    '',
    '\\begin{theorem}[Convergence]',
    '\\label{thm:main}',
    'Every sequence converges.',
    '\\end{theorem}',
    '',
    '\\begin{proof}',
    'Obvious.',
    '\\end{proof}',
    '',
    '\\label{thm:two} Text after the label.',
    '',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Marker ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(status(page)).toHaveText('All edits saved.');
  await expect(page.locator(VISUAL)).toContainText('Every sequence converges.');
  // The source line by line, so that line breaks count.
  const lines = () =>
    page
      .locator(`${SOURCE} .cm-line`)
      .evaluateAll((els) => els.map((e) => e.textContent).join('\n'));

  // Three labels, two begin lines, two end lines and the end of the document: eight one-line
  // markers. The preamble is the one box left.
  await expect(page.locator(`${VISUAL} .pw-slim`)).toHaveCount(8);
  await expect(page.locator(`${VISUAL} div.pw-raw:not(.pw-slim)`)).toHaveCount(1);
  await expect(page.locator(`${VISUAL} .pw-slim pre`)).toHaveCount(0);
  await expect(page.locator(VISUAL)).not.toContainText('LaTeX: label');
  await expect(page.locator(VISUAL)).not.toContainText('LaTeX: end');
  const markers = page.locator(`${VISUAL} .pw-slim .pw-label`);
  await expect(markers).toHaveText([
    'label sec:intro',
    'label sec:setup',
    'Theorem (Convergence)',
    'label thm:main',
    'End of theorem',
    'Proof',
    'End of proof',
    'End of document',
  ]);

  // A label inside a paragraph is a small tag with its key.
  const tag = page.locator(`${VISUAL} .pw-raw_inline`);
  await expect(tag).toHaveCount(1);
  await expect(tag).toHaveClass(/pw-tag/);
  await expect(tag).toHaveText('thm:two');
  await expect(tag).toHaveAttribute('title', '\\label{thm:two}');

  await audit(page, 'editor, visual view with markers');

  // The way to the source is a button on the line.
  await page.getByRole('button', { name: 'Edit in source: label sec:intro' }).click();
  await expect(view(page, 'Source')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator(SOURCE)).toBeFocused();
  await showVisual(page);
  await expect(page.locator(VISUAL)).toContainText('Every sequence converges.');

  // Typing in the theorem changes only what was typed.
  await typeAfter(page, VISUAL, 'Every', ' really');
  await expect(status(page)).toHaveText('All edits saved.');
  const typed = main.replace('Every sequence', 'Every really sequence');
  await showSource(page);
  await expect.poll(() => lines()).toBe(typed);
  await showVisual(page);

  // Selecting a lone label and pressing Backspace removes that line and no other.
  await page.locator(`${VISUAL} .pw-slim`, { hasText: 'sec:setup' }).locator('.pw-label').click();
  await page.keyboard.press('Backspace');
  await expect(status(page)).toHaveText('All edits saved.');
  await showSource(page);
  await expect.poll(() => lines()).toBe(typed.replace('\\label{sec:setup}\n', ''));
});

test("a paper's own text macros read as words, and the source keeps what was written", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { page, email } = await person(browser, 'vis-words');
  const main = [
    '\\documentclass{article}',
    '\\newcommand{\\sys}{PaperWeave}',
    '\\newcommand{\\two}[1]{a #1}',
    '\\begin{document}',
    'We built \\sys{} and then \\two{x} ran.',
    '',
    '\\begin{table}[t]',
    '  \\caption{The \\sys results}',
    '  \\begin{tabular}{ll}',
    '    Tool & Speed \\\\',
    '    \\sys & fast \\\\',
    '  \\end{tabular}',
    '\\end{table}',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Words ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(status(page)).toHaveText('All edits saved.');

  // The macro prints a word: it reads as that word. One that takes an argument is still a chip.
  const word = page.locator(`${VISUAL} .pw-raw_inline.pw-word`);
  await expect(word).toHaveCount(1);
  await expect(word).toHaveText('PaperWeave');
  await expect(word).toHaveAttribute('title', '\\sys{}');
  const chip = page.locator(`${VISUAL} .pw-raw_inline:not(.pw-word)`);
  await expect(chip).toHaveCount(1);
  await expect(chip).toHaveAttribute('title', '\\two{x}');

  // So do a caption and a cell, whose fields still hold the LaTeX.
  const table = page.locator(VISUAL).getByRole('group', { name: 'Table' });
  const caption = table.getByRole('button', { name: /^Caption:/ });
  await expect(caption).toHaveText('The PaperWeave results');
  const cell = table.getByRole('button', { name: /^Row 2, column 1:/ });
  await expect(cell).toHaveText('PaperWeave');
  await caption.click();
  await expect(table.getByLabel('Caption', { exact: true })).toHaveValue('The \\sys results');
  await page.keyboard.press('Escape');
  await cell.click();
  await expect(table.getByLabel('Row 2, column 1', { exact: true })).toHaveValue('\\sys');
  await page.keyboard.press('Escape');
  await audit(page, 'own text macros read as words');

  // A double click opens the word's LaTeX, not its reading.
  await word.dblclick();
  const box = page.getByRole('dialog', { name: 'Edit LaTeX' });
  await expect(box.getByLabel('LaTeX')).toHaveValue('\\sys{}');
  await page.keyboard.press('Escape');
  await expect(box).toBeHidden();

  // Typing beside it leaves its bytes as they were.
  await typeAfter(page, VISUAL, 'built', ' fast');
  await expect(status(page)).toHaveText('All edits saved.');
  await showSource(page);
  // The text of the editor has its lines run together.
  await expect
    .poll(() => sourceText(page))
    .toBe(main.replace('We built \\sys{}', 'We built fast \\sys{}').replace(/\n/g, ''));
});

// TeX's ligatures are Pages' (G1-F15): the visual view, with PAGES off, shows the text as typed.
test("TeX's ligatures are not drawn in the visual view: -- --- `` '' and \" are as typed", async ({
  browser,
}) => {
  const { page, email } = await person(browser, 'vis-ligatures');
  const LINE = 'One machine -- no hops --- none, the ``slow\'\' way, "yes" alphaend.';
  const main = [
    '\\documentclass{article}',
    '\\begin{document}',
    LINE,
    '',
    'A second paragraph.',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Ligatures ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await page.goto('/sign-in');
  await signIn(page, email);
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(status(page)).toHaveText('All edits saved.');
  // Shown literally, as on main.
  await expect(page.locator(VISUAL).locator('p').filter({ hasText: 'One machine' })).toHaveText(
    LINE,
  );
  // Typing - - gives two hyphens, and the source holds them, byte for byte.
  await clickAfter(page, VISUAL, 'alphaend');
  await page.keyboard.type('--');
  await expect(page.locator(VISUAL).locator('p').filter({ hasText: 'One machine' })).toHaveText(
    LINE.replace('alphaend.', 'alphaend--.'),
  );
  await showSource(page);
  await expect.poll(() => sourceText(page)).toContain(LINE.replace('alphaend.', 'alphaend--.'));
});
