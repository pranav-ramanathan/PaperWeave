// Pages, theorems and proofs (P32; DESIGN 3.2, "Theorems and proofs"). Until P32 a theorem, a
// lemma, a definition or a proof was the PDF's picture of it (G1-F8). Now it is drawn as the paper
// prints it and typed in as prose:
//
// - its head as the build printed it ("Definition 1.", "Lemma 2 (Zorn).", "Proof."), in the
//   class's style learned from the build's look (bold, italic), at the start of its first line;
// - its body as the page's own paragraphs, in the body's printed font: italic where the class
//   sets it so (a theorem, a lemma), upright where it does not (a definition, a proof);
// - the proof's end mark at the end of its last line, at the right edge, as the PDF puts it;
// - Enter inside adds a paragraph inside; Enter twice at the end leaves it; the optional name
//   ("[Zorn]") is text in the head, typed in place; the rest of the head opens the `\begin` line;
//   the head goes only with the whole (Backspace before the body deletes nothing);
// - a screen reader hears a group named by its head ("Theorem 3"), and a proof ending with "end
//   of proof".
//
// The paper is fixtures/pages-theorem (article with amsthm, and a theorem style of its own for its
// corollary, whose head is drawn as printed only when it is learned). The bytes checked are the
// paper's own, as its export gives them once the editor says they are saved. Runs only where the
// web server was started with PAGES=1 (README.md, "Test slots").
import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readZip } from '../../packages/server/src/archive';
import { atRest, PAGES_SAID } from './helpers';
import { GALLEY, settledPaper, VIEW } from './pages-drawn';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const MAIN = readFileSync(
  join(import.meta.dirname, '..', '..', 'fixtures', 'pages-theorem', 'main.tex'),
  'utf8',
);
const HEAD = `${GALLEY} .pg-thm-head`;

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

/** What axe says about the page, as a list of what is wrong. */
async function wrong(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .include(VIEW)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join('; ')}`);
}

/** The paragraph of the galley that holds `words`. */
const para = (page: Page, words: string) =>
  page.locator(`${GALLEY} > p`).filter({ hasText: words });

/** A face as drawn: weight and slant. */
const face = (l: Locator) =>
  l.evaluate((e) => {
    const cs = getComputedStyle(e);
    return `${cs.fontWeight} ${cs.fontStyle}`;
  });

/** The paragraphs a theorem's group holds, by their first words (the head is the group's name). */
const owned = (group: Locator) =>
  group.evaluate((g) =>
    (g.getAttribute('aria-owns') ?? '')
      .split(/\s+/)
      .filter(Boolean)
      .map((id) => {
        const p = document.getElementById(id)?.cloneNode(true) as HTMLElement | undefined;
        p?.querySelectorAll('.pg-thm-head').forEach((h) => h.remove());
        return (p?.textContent ?? '').slice(0, 20);
      }),
  );

/** Put the caret at the end of the paragraph that holds `words`. */
async function atEndOf(page: Page, words: string) {
  await para(page, words).getByText(words).click();
  await page.keyboard.press('End');
}

test('theorems and proofs: heads as printed, bodies typed in as prose, the Enter rules, the name in place', async ({
  browser,
}) => {
  test.setTimeout(480_000);
  const { page } = await settledPaper(
    browser,
    { name: 'theorem', files: [{ path: 'main.tex', text: MAIN }] },
    'pages-theorem',
  );
  expect(await exported(page)).toBe(MAIN);

  // ---- Not a picture: no theorem is cut from the PDF.
  for (const env of ['definition', 'lemma', 'theorem', 'proof', 'corollary'])
    await expect(page.locator(`${GALLEY} [data-crop="${env}"]`)).toHaveCount(0);

  // ---- The heads as the build printed them, each at the start of its first line.
  const heads = page.locator(HEAD);
  await expect(heads).toHaveText([
    'Definition 1.',
    'Lemma 2 (Zorn).',
    'Theorem 3.',
    'Proof.',
    'Corollary 4:',
  ]);
  for (const [i, words] of [
    [0, 'A chain is a set'],
    [1, 'Every partially ordered set'],
    [2, 'Every vector space'],
    [3, 'Apply the lemma'],
    [4, 'Two spaces with bases'],
  ] as const) {
    const p = para(page, words);
    await expect(p.locator('.pg-thm-head')).toHaveCount(1);
    const [h, b] = [(await heads.nth(i).boundingBox())!, (await p.boundingBox())!];
    expect(Math.abs(h.x - b.x), `the head of “${words}” starts its line`).toBeLessThan(1);
  }
  // In the class's style, learned from the build: amsthm's bold heads, an upright name, an italic
  // "Proof".
  const label = (i: number) => heads.nth(i).locator('.pg-thm-label');
  expect(await face(label(0))).toBe('700 normal');
  expect(await face(label(1))).toBe('700 normal');
  expect(await face(label(2))).toBe('700 normal');
  expect(await face(heads.nth(1).locator('.pg-thm-note'))).toBe('400 normal');
  expect(await face(label(3))).toBe('400 italic');
  // The paper's own style for its corollary (`\newtheoremstyle{aside}`): an italic head that ends
  // in a colon, an upright body. amsthm's defaults for a corollary are a bold head that ends in a
  // full stop and an italic body: drawn so ("Corollary 4:" above, these faces), the head is the
  // build's, not the defaults'.
  expect(await face(label(4))).toBe('400 italic');
  expect(await face(para(page, 'Two spaces with bases'))).toBe('400 normal');

  // ---- The bodies in the printed font: italic for the lemma and the theorem, upright for the
  // definition and the proof, the closing words as any paragraph.
  expect(await face(para(page, 'Every partially ordered set'))).toBe('400 italic');
  expect(await face(para(page, 'Every vector space'))).toBe('400 italic');
  expect(await face(para(page, 'A chain is a set'))).toBe('400 normal');
  expect(await face(para(page, 'Apply the lemma'))).toBe('400 normal');
  expect(await face(para(page, 'Closing words'))).toBe('400 normal');

  // ---- The proof's end mark: at the end of its last line, at the right edge of the column.
  const proof = para(page, 'Apply the lemma');
  const qed = proof.getByRole('img', { name: 'end of proof' });
  await expect(qed).toHaveCount(1);
  const [q, pb, last] = [
    (await qed.boundingBox())!,
    (await proof.boundingBox())!,
    (await proof.getByText('inclusion.').boundingBox())!,
  ];
  expect(Math.abs(q.x + q.width - (pb.x + pb.width)), 'the mark is at the right edge').toBeLessThan(
    2,
  );
  expect(q.y + q.height / 2, 'the mark is on the last line').toBeGreaterThan(last.y);
  expect(q.y + q.height / 2, 'the mark is on the last line').toBeLessThan(last.y + last.height);

  // ---- What a screen reader hears: a group named by its head, holding its paragraphs.
  for (const name of ['Definition 1', 'Lemma 2 (Zorn)', 'Theorem 3', 'Proof', 'Corollary 4'])
    await expect(page.getByRole('group', { name })).toHaveCount(1);
  expect(await owned(page.getByRole('group', { name: 'Theorem 3' }))).toEqual([
    'Every vector space h',
  ]);
  expect(await wrong(page)).toEqual([]);

  // ---- The body is prose: a word typed at the end of the lemma is saved as only its bytes.
  let want = MAIN;
  await atEndOf(page, 'bound has a maximal element.');
  await page.keyboard.type(' Indeed.');
  want = want.replace('a maximal element.\n', 'a maximal element. Indeed.\n');
  await savedAs(page, want);

  // ---- Enter inside adds a paragraph inside: in the lemma's font, before its `\end`.
  await page.keyboard.press('Enter');
  await page.keyboard.type('So it is.');
  want = want.replace('element. Indeed.\n', 'element. Indeed.\n\nSo it is.\n');
  await savedAs(page, want);
  expect(await face(para(page, 'So it is.'))).toBe('400 italic');
  expect(await owned(page.getByRole('group', { name: 'Lemma 2 (Zorn)' }))).toEqual([
    'Every partially orde',
    'So it is.',
  ]);

  // ---- Enter twice at the end leaves it: what is typed then is after `\end{lemma}`, upright.
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('After the lemma.');
  want = want.replace('So it is.\n\\end{lemma}\n', 'So it is.\n\\end{lemma}\n\nAfter the lemma.\n');
  await savedAs(page, want);
  expect(await face(para(page, 'After the lemma.'))).toBe('400 normal');
  await expect(para(page, 'After the lemma.').locator('.pg-thm-head')).toHaveCount(0);

  // ---- The name is text in the head: typed in place, saved in its brackets and nowhere else.
  const note = heads.nth(1).locator('.pg-thm-note');
  await note.click();
  const name = page.getByRole('textbox', { name: 'Name of Lemma 2' });
  await expect(name).toBeFocused();
  await expect(name).toHaveValue('Zorn');
  await page.keyboard.press('End');
  await page.keyboard.type(' and Kuratowski');
  await page.keyboard.press('Enter');
  want = want.replace('\\begin{lemma}[Zorn]', '\\begin{lemma}[Zorn and Kuratowski]');
  await savedAs(page, want);
  await expect(heads.nth(1)).toHaveText('Lemma 2 (Zorn and Kuratowski).');

  // ---- The rest of the head opens the `\begin` line; Escape leaves it as it was.
  await label(2).click();
  const latex = page.getByRole('textbox', { name: 'LaTeX of Theorem 3' });
  await expect(latex).toBeFocused();
  await expect(latex).toHaveValue('\\begin{theorem}');
  await page.keyboard.press('Escape');
  await expect(latex).toHaveCount(0);
  expect(await exported(page)).toBe(want);

  // ---- The head goes only with the whole: Backspace at the start of the body deletes nothing.
  await para(page, 'Every vector space').getByText('Every vector space').click();
  await page.keyboard.press('Home');
  const toolbar = page.getByRole('toolbar', { name: 'Editor tools' });
  const rowHeight = () => toolbar.evaluate((el) => el.getBoundingClientRect().height);
  const height = await rowHeight();
  await page.keyboard.press('Backspace');
  const said = page.locator(PAGES_SAID);
  const refusal =
    'Backspace here would delete the head of Theorem 3, which goes only with the whole of Theorem 3: nothing was deleted. Edit it in Source.';
  await expect(said).toHaveText(refusal);
  await said.hover();
  await expect(said).toHaveAttribute('title', refusal);
  expect(await rowHeight()).toBe(height);
  await expect(said).toHaveCSS('opacity', '0', { timeout: 10_000 });
  await expect(said).toHaveCSS('position', 'absolute');
  await expect(said).toHaveAttribute('aria-live', 'polite');
  await expect(said).toHaveText(refusal);
  expect(await rowHeight()).toBe(height);
  await expect(heads.nth(2)).toHaveText('Theorem 3.');
  expect(await exported(page)).toBe(want);
  expect(await wrong(page)).toEqual([]);
  await atRest(page);
});
