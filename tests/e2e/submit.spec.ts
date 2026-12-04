// The checks before submitting: what is wrong with the paper is listed with its place, and once
// nothing is, the ZIP and the PDF of one revision are offered. Needs the services, the sync
// server and the worker.
import { expect, test } from '@playwright/test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readZip, writeZip } from '../../packages/server/src/archive';
import {
  audit,
  caretLine,
  clickAfter,
  person,
  run,
  showSource,
  signIn,
  typingSaved,
  importPaper,
  toOverview,
  EDITOR,
} from './helpers';

const MAIN = [
  '\\documentclass{article}',
  '\\begin{document}',
  '\\section{Introduction}',
  'As Section~\\ref{sec:intro} says.',
  '\\end{document}',
  '',
].join('\n');

test(
  'a paper is checked before submitting, put right, and downloaded as one revision',
  { tag: '@a11y' },
  async ({ browser }) => {
    test.setTimeout(180_000);
    const { page, email } = await person(browser, 'submit-owner');
    const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Submit ${run}.zip`);
    writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(MAIN) }]));
    await page.goto('/sign-in');
    await signIn(page, email);
    await importPaper(page, zip);
    // A paper of one archive opens in its editor; this test starts on its overview.
    await toOverview(page);
    await page.getByRole('link', { name: 'Check before submitting' }).click();
    await expect(
      page.getByRole('heading', { name: /^Check Submit .* before submitting$/ }),
    ).toBeVisible();
    const submit = page.url();

    // Two things stand in the way, and nothing is offered for download.
    const problems = page.getByRole('listitem');
    await expect(problems).toHaveText([
      /\\ref\{sec:intro\} refers to a label the paper does not have\. main\.tex, line 4/,
      'The paper has not been built yet.',
    ]);
    await expect(page.getByRole('link', { name: /Download/ })).toHaveCount(0);

    // The finding leads to the file. The label is added there.
    await page.getByRole('link', { name: 'main.tex, line 4' }).click();
    await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
    // And to the line: the caret is on it.
    await expect(page).toHaveURL(/line=4$/);
    await showSource(page);
    await expect.poll(() => caretLine(page)).toBe(4);
    await clickAfter(page, '.editor .cm-content', 'Introduction}');
    await page.keyboard.type('\\label{sec:intro}');
    await typingSaved(page);

    // Built again from the page. It looks again by itself until the build is done.
    await page.goto(submit);
    const ready = page.getByText('Nothing stands in the way.');
    const again = page.getByRole('button', { name: 'Build the paper and check again' });
    // The editor may have asked for a build already; then there is nothing to press yet.
    await expect(again.or(ready).first()).toBeVisible({ timeout: 60_000 });
    if (!(await ready.isVisible())) {
      await again.click();
      // While it builds the page looks again by itself, not by a <meta> reload, which would
      // restart a screen reader and drop the keyboard.
      const building = page.getByText('The paper is being built');
      await expect(building).toBeVisible();
      // Counted at once: toHaveCount(0) would wait for the meta to go, and it goes when done.
      expect(await page.locator('meta[http-equiv="refresh"]').count()).toBe(0);
      await audit(page, 'the checks while a build runs');
      const back = page.getByRole('link', { name: 'Back to the paper' });
      await back.focus();
      await page.waitForTimeout(2_500);
      await expect(back).toBeFocused();
    }
    await expect(ready).toBeVisible({ timeout: 90_000 });
    await expect(page.getByRole('heading', { name: 'To put right' })).toHaveCount(0);

    // The PDF and the ZIP are of the same revision: the ZIP has the label that was just added.
    const fetched = async (name: string) => {
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        page.getByRole('link', { name, exact: true }).click(),
      ]);
      return readFileSync(await download.path());
    };
    const files = (await readZip(await fetched('Download the ZIP'))).entries;
    expect(Buffer.from(files.find((f) => f.path === 'main.tex')!.bytes).toString()).toContain(
      '\\section{Introduction}\\label{sec:intro}',
    );
    const pdf = await page.request.get(
      (await page.getByRole('link', { name: 'Download the PDF' }).getAttribute('href'))!,
    );
    expect((await pdf.body()).subarray(0, 5).toString()).toBe('%PDF-');
  },
);

test('a paper with a hand-written bibliography is ready once built, and offers its downloads', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page, email } = await person(browser, 'submit-thebib');
  const main = [
    '\\documentclass{article}',
    '\\begin{document}',
    'As \\cite{one} and \\cite{two} say.',
    '\\begin{thebibliography}{9}',
    '\\bibitem{one} A. One. First. 2001.',
    '\\bibitem[Two(2002)]{two} B. Two. Second. 2002.',
    '\\end{thebibliography}',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Handbib ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await page.goto('/sign-in');
  await signIn(page, email);
  await importPaper(page, zip);
  // A paper of one archive opens in its editor; this test starts on its overview.
  await toOverview(page);
  await page.getByRole('link', { name: 'Check before submitting' }).click();
  const ready = page.getByText('Nothing stands in the way.');
  const again = page.getByRole('button', { name: 'Build the paper and check again' });
  await expect(again.or(ready).first()).toBeVisible({ timeout: 60_000 });
  if (!(await ready.isVisible())) await again.click();
  await expect(ready).toBeVisible({ timeout: 90_000 });
  await expect(page.getByRole('heading', { name: 'To put right' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Download the ZIP', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Download the PDF', exact: true })).toBeVisible();
});

test(
  'warnings with one cause are one line, with every place',
  { tag: '@a11y' },
  async ({ browser }) => {
    test.setTimeout(180_000);
    const { page, email } = await person(browser, 'submit-cause');
    const main = [
      '\\documentclass{article}',
      '\\usepackage{hyperref}',
      '\\begin{document}',
      '\\section{Bound $x_1 + \\alpha$}',
      ...Array.from({ length: 7 }, (_, i) => `Item ${i + 1} is $\\o$.\n`),
      '\\end{document}',
      '',
    ].join('\n');
    const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Cause ${run}.zip`);
    writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
    await page.goto('/sign-in');
    await signIn(page, email);
    await importPaper(page, zip);
    // A paper of one archive opens in its editor; this test starts on its overview.
    await toOverview(page);
    await page.getByRole('link', { name: 'Check before submitting' }).click();
    const ready = page.getByText('Nothing stands in the way.');
    const again = page.getByRole('button', { name: 'Build the paper and check again' });
    await expect(again.or(ready).first()).toBeVisible({ timeout: 60_000 });
    if (!(await ready.isVisible())) await again.click();
    await expect(ready).toBeVisible({ timeout: 90_000 });
    const worth = page.getByRole('heading', { name: 'Worth a look' });
    await expect(worth).toBeVisible();
    const items = page.getByRole('listitem');
    await expect(items.filter({ hasText: 'PDF bookmark' })).toHaveCount(1);
    const small = items.filter({ hasText: 'Command \\o invalid in math mode' });
    await expect(small).toHaveCount(1);
    await expect(small.getByRole('link', { name: /^main\.tex, line \d+$/ })).toHaveCount(5);
    await expect(small).toContainText('and 2 more places');
    await audit(page, 'the checks with grouped warnings');
    await small
      .getByRole('link', { name: /^main\.tex, line \d+$/ })
      .first()
      .click();
    await expect(page).toHaveURL(/line=\d+$/);
  },
);

test('downloads are named after the paper, with its letters, and the PDF too', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page, email } = await person(browser, 'submit-names');
  const main = '\\documentclass{article}\n\\begin{document}\nBonjour.\n\\end{document}\n';
  const importAs = async (name: string) => {
    const bytes = Buffer.from(await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
    await page.goto('/projects');
    await importPaper(page, { name: `${name}.zip`, mimeType: 'application/zip', buffer: bytes });
    await expect(page).toHaveURL(EDITOR);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
    // Its downloads and checks are on its overview.
    await toOverview(page);
  };
  /**
   * What the link saves as: the name in the header (filename* read back, and the plain one for
   * old clients), and the name the browser suggests. The test browser reports any name with a
   * letter outside ASCII as "download", so the header is where the letters are looked for.
   */
  const saved = async (link: string) => {
    const [answer, download] = await Promise.all([
      page.waitForResponse((r) => r.headers()['content-disposition'] !== undefined),
      page.waitForEvent('download'),
      page.getByRole('link', { name: link, exact: true }).click(),
    ]);
    const header = answer.headers()['content-disposition'];
    const parts = /^attachment; filename="([^"]*)"; filename\*=UTF-8''(\S+)$/.exec(header);
    expect(parts, header).not.toBeNull();
    return {
      plain: parts![1],
      full: decodeURIComponent(parts![2]),
      suggested: download.suggestedFilename(),
    };
  };
  await page.goto('/sign-in');
  await signIn(page, email);

  await importAs('机器学习综述');
  expect(await saved('Download ZIP')).toMatchObject({
    plain: 'paper.zip',
    full: '机器学习综述.zip',
  });

  await importAs('Étude sur les réseaux');
  expect(await saved('Download ZIP')).toMatchObject({
    plain: '_tude sur les r_seaux.zip',
    full: 'Étude sur les réseaux.zip',
  });
  await page.getByRole('link', { name: 'Check before submitting' }).click();
  const ready = page.getByText('Nothing stands in the way.');
  const again = page.getByRole('button', { name: 'Build the paper and check again' });
  await expect(again.or(ready).first()).toBeVisible({ timeout: 60_000 });
  if (!(await ready.isVisible())) await again.click();
  await expect(ready).toBeVisible({ timeout: 90_000 });
  expect((await saved('Download the ZIP')).full).toMatch(/^Étude sur les réseaux r\d+\.zip$/);
  // The PDF is named after the paper and its revision, as the ZIP is.
  expect((await saved('Download the PDF')).full).toMatch(/^Étude sur les réseaux r\d+\.pdf$/);

  // A name of plain letters is what the browser suggests, for the ZIP and the PDF alike.
  await importAs('Network study');
  expect(await saved('Download ZIP')).toMatchObject({ suggested: 'Network study.zip' });
  await page.getByRole('link', { name: 'Check before submitting' }).click();
  await expect(again.or(ready).first()).toBeVisible({ timeout: 60_000 });
  if (!(await ready.isVisible())) await again.click();
  await expect(ready).toBeVisible({ timeout: 90_000 });
  expect((await saved('Download the PDF')).suggested).toMatch(/^Network study r\d+\.pdf$/);
});

test('a ready paper with a cover letter offers a ZIP of only the files it uses, without the letter', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { page, email } = await person(browser, 'submit-used');
  const files = [
    {
      path: 'main.tex',
      bytes: Buffer.from(
        MAIN.replace(
          'As Section~\\ref{sec:intro} says.',
          'Plain~\\cite{k}.\n\\bibliographystyle{plain}\n\\bibliography{refs}',
        ),
      ),
    },
    { path: 'cover-letter.tex', bytes: Buffer.from('Dear editor.\n') },
    {
      path: 'refs.bib',
      bytes: Buffer.from(
        '@article{k,\n  author = {Author, Ann},\n  title = {Weaving},\n  journal = {J},\n  year = {2001}\n}\n',
      ),
    },
  ];
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Used ${run}.zip`);
  writeFileSync(zip, await writeZip(files));
  await page.goto('/sign-in');
  await signIn(page, email);
  await importPaper(page, zip);
  // A paper of one archive opens in its editor; this test starts on its overview.
  await toOverview(page);
  await page.getByRole('link', { name: 'Check before submitting' }).click();
  const ready = page.getByText('Nothing stands in the way.');
  const again = page.getByRole('button', { name: 'Build the paper and check again' });
  await expect(again.or(ready).first()).toBeVisible({ timeout: 60_000 });
  if (!(await ready.isVisible())) await again.click();
  await expect(ready).toBeVisible({ timeout: 90_000 });
  // The letter is worth a look, not a problem, and the plain ZIP still holds it.
  await expect(page.getByText('never opened cover-letter.tex')).toBeVisible();
  const link = page.getByRole('link', {
    name: 'Download the ZIP of only the files the paper uses',
    exact: true,
  });
  await expect(link).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
  const used = (await readZip(readFileSync(await download.path()))).entries.map((e) => e.path);
  expect(used).toContain('main.tex');
  expect(used).not.toContain('cover-letter.tex');
  // The build's .bbl is in it too, for a venue that does not run BibTeX. (Our reader sets a .bbl
  // aside when the archive has a .bib, so it is read from there.)
  const read = await readZip(readFileSync(await download.path()));
  expect([...read.entries, ...read.bbl].map((e) => e.path)).toContain('main.bbl');
});
