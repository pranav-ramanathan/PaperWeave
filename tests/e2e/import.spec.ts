// Importing a ZIP and getting the same bytes back out, through the real pages.
// Needs the services in infra/compose.yaml.
import { expect, test } from '@playwright/test';
import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { gzipSync } from 'node:zlib';
import { readZip, writeZip } from '../../packages/server/src/archive';
import { tarFiles } from '../../packages/server/src/tarbuild';
import {
  address,
  audit,
  dropOn,
  EDITOR,
  emailedLink,
  hydrated,
  person,
  run,
  selectWord,
  showSource,
  signIn,
  typingSaved,
  importPaperByDialog,
  toOverview,
  joinPaper,
} from './helpers';

const FIXTURE = join(import.meta.dirname, '../../fixtures/ieee-multifile');

function fixtureFiles(prefix: string) {
  const out: { path: string; bytes: Buffer }[] = [];
  const walk = (dir: string) => {
    for (const f of readdirSync(dir).sort()) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) walk(p);
      else out.push({ path: prefix + relative(FIXTURE, p), bytes: readFileSync(p) });
    }
  };
  walk(FIXTURE);
  return out;
}

test('drop archives on the empty and populated list, see progress and open the saved papers', async ({
  browser,
}) => {
  const { page, email } = await person(browser, 'drop-import');
  await page.goto('/sign-in');
  await signIn(page, email);
  const list = page.getByRole('region', { name: 'Your papers' });
  // One `dragover` is sent here, where a person's drag sends one every few hundred milliseconds
  // for as long as the file is over the list. Sent before the list answered to events, it was
  // lost, and nothing came after it to show the prompt.
  await hydrated(list);
  const dataTransfer = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.items.add(new File([''], 'paper.zip', { type: 'application/zip' }));
    return data;
  });
  await list.dispatchEvent('dragover', { dataTransfer });
  const prompt = page.getByText('Drop to import');
  await expect(prompt).toBeVisible();
  await expect(list.locator('.papers-drop')).toHaveCSS('border-top-style', 'dashed');
  await list.dispatchEvent('dragleave', { dataTransfer });
  await expect(prompt).toHaveCount(0);
  await dataTransfer.dispose();

  await dropOn(list, { file: { name: 'text.tex', type: 'text/plain', base64: '' } });
  await expect(list.getByRole('alert')).toHaveText('Drop one .zip, .tar.gz, .tgz or .tar file.');
  for (const extension of ['zip', 'tar.gz']) {
    const name = `Dropped ${extension} ${run}`;
    const files = fixtureFiles(`${name}/`);
    const zip = extension === 'zip';
    const bytes = zip ? await writeZip(files) : gzipSync(tarFiles(files));
    const file = {
      name: `${name}.${extension}`,
      type: zip ? 'application/zip' : 'application/gzip',
      base64: Buffer.from(bytes).toString('base64'),
    };
    const request = page.waitForRequest('**/api/projects/import');
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route(
      '**/api/projects/import',
      async (route) => {
        await gate;
        await route.continue();
      },
      { times: 1 },
    );
    try {
      expect(await dropOn(list, { file })).toEqual({ over: true, drop: true });
      expect((await request).resourceType()).toBe('xhr');
      await expect(page.getByRole('progressbar', { name: 'Uploaded so far' })).toBeVisible();
    } finally {
      release();
    }
    await expect(page).toHaveURL(EDITOR);
    await page.goto('/projects');
    await expect(page.getByRole('link', { name, exact: true })).toBeVisible();
  }
});

test('a failed archive upload keeps the file ready to retry from the dialog', async ({
  browser,
}) => {
  const { page, email } = await person(browser, 'import-retry');
  await page.goto('/sign-in');
  await signIn(page, email);
  const name = `Retry ${run}`;
  await page.route('**/api/projects/import', (route) => route.abort(), { times: 1 });
  await page.getByRole('button', { name: 'Import project' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Archive file').setInputFiles({
    name: `${name}.zip`,
    mimeType: 'application/zip',
    buffer: Buffer.from(await writeZip(fixtureFiles(`${name}/`))),
  });
  const submit = dialog.getByRole('button', { name: 'Import ZIP or tar' });
  await submit.click();
  await expect(dialog.getByRole('alert')).toContainText('The import failed');
  await expect(dialog.getByRole('progressbar')).toHaveCount(0);
  await submit.click();
  await expect(page).toHaveURL(EDITOR);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(name);
  await page.goto('/projects');
  await expect(page.getByRole('link', { name, exact: true })).toHaveCount(1);
});

test('import a ZIP, read the report, and download the same bytes', async ({ browser }) => {
  const owner = await person(browser, 'importer');
  const viewer = await person(browser, 'import-viewer');
  const dir = mkdtempSync(join(tmpdir(), 'paperweave-e2e-'));
  const name = `Splice paper ${run}`;
  const files = fixtureFiles(`${name}/`);
  const zip = join(dir, `${name}.zip`);
  writeFileSync(
    zip,
    await writeZip([...files, { path: `${name}/latexmkrc`, bytes: Buffer.from('system("id");') }]),
  );

  await owner.page.goto('/sign-in');
  await signIn(owner.page, owner.email);
  await importPaperByDialog(owner.page, zip);
  // A paper of one archive opens in its editor; this test starts on its overview.
  await toOverview(owner.page);

  // The paper is named after the ZIP, and the report says what was found.
  await expect(owner.page.getByRole('heading', { name })).toBeVisible();
  await expect(owner.page.getByText('Root file: main.tex. Compiler: pdflatex.')).toBeVisible();
  const row = (path: string) => owner.page.getByRole('row', { name: path });
  await expect(row('macros.tex')).toContainText('Definitions: edited in source only');
  await expect(row('sections/intro.tex')).toContainText('% editable visually');
  const report = owner.page.locator('.report:not(.first-steps)');
  await expect(report).toContainText('Comments, history and sharing settings');
  await expect(report).toContainText('latexmkrc (build script, never run)');

  // What comes back out is byte for byte what went in.
  const [download] = await Promise.all([
    owner.page.waitForEvent('download'),
    owner.page.getByRole('link', { name: 'Download ZIP' }).click(),
  ]);
  const back = await readZip(readFileSync(await download.path()));
  expect(back.entries.map((e) => e.path).sort()).toEqual(
    files.map((f) => f.path.slice(name.length + 1)).sort(),
  );
  for (const f of files) {
    const got = back.entries.find((e) => e.path === f.path.slice(name.length + 1))!;
    expect(Buffer.from(got.bytes).equals(f.bytes), f.path).toBe(true);
  }

  // A viewer sees the files but is not offered, and cannot get, the download.
  const paper = owner.page.url();
  await owner.page.getByLabel('Their email address').fill(viewer.email);
  await owner.page.getByLabel('Their role').selectOption('viewer');
  await owner.page.getByRole('button', { name: 'Send invitation' }).click();
  await viewer.page.goto(await emailedLink(viewer.email, '/invitations/'));
  await signIn(viewer.page, viewer.email);
  await joinPaper(viewer.page);
  await expect(viewer.page.getByRole('row', { name: 'main.tex' })).toBeVisible();
  await expect(viewer.page.getByRole('link', { name: 'Download ZIP' })).toHaveCount(0);
  expect(
    (await viewer.page.request.get(`${paper.replace(/\/overview$/, '')}/export`)).status(),
  ).toBe(403);
});

test('a long list of left-out files is cut to 200 rows, the picture first, with a count of the rest', async ({
  browser,
}) => {
  const owner = await person(browser, 'import-many-skipped');
  const dir = mkdtempSync(join(tmpdir(), 'paperweave-e2e-'));
  const name = `Many left out ${run}`;
  const junk = Array.from({ length: 205 }, (_, i) => ({
    path: `${name}/scratch/n${i}.docx`,
    bytes: Buffer.from(`n${i}`),
  }));
  const zip = join(dir, `${name}.zip`);
  writeFileSync(
    zip,
    await writeZip([
      ...fixtureFiles(`${name}/`),
      ...junk,
      { path: `${name}/fig.svg`, bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') },
    ]),
  );
  await owner.page.goto('/sign-in');
  await signIn(owner.page, owner.email);
  await importPaperByDialog(owner.page, zip);
  // A paper of one archive opens in its editor; this test starts on its overview.
  await toOverview(owner.page);
  await expect(owner.page.getByRole('heading', { name })).toBeVisible();
  const left = owner.page.locator('.report:not(.first-steps) li', { hasText: /^Left out:/ });
  await expect(left).toHaveCount(200);
  await expect(left.first()).toContainText('fig.svg');
  await expect(left.first()).toContainText('convert it to PDF or PNG');
  await expect(owner.page.getByText('And 6 more files were left out.')).toBeVisible();
});

test('a ZIP that is not a LaTeX project is refused and creates nothing', async ({ browser }) => {
  const visitor = await person(browser, 'bad-zip');
  const dir = mkdtempSync(join(tmpdir(), 'paperweave-e2e-'));
  writeFileSync(
    join(dir, 'empty.zip'),
    await writeZip([{ path: 'notes.txt', bytes: Buffer.from('hello') }]),
  );
  writeFileSync(join(dir, 'fake.zip'), 'this is not a zip file');

  await visitor.page.goto('/sign-in');
  await signIn(visitor.page, visitor.email);
  for (const [file, why] of [
    ['empty.zip', 'No file here has \\begin{document}'],
    ['fake.zip', 'not a readable ZIP file'],
  ]) {
    await importPaperByDialog(visitor.page, join(dir, file));
    await expect(visitor.page.locator('main [role=alert]')).toContainText(why);
  }
  await expect(visitor.page.getByRole('heading', { name: 'Start your first paper' })).toBeVisible();
  expect(address('bad-zip')).toBe(visitor.email);
});

test('a root in a folder with its figures and bibliography beside it imports whole and builds', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const owner = await person(browser, 'rooted');
  const name = `Rooted ${run}`;
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `${name}.zip`);
  writeFileSync(
    zip,
    await writeZip([
      {
        path: 'src/main.tex',
        bytes: Buffer.from(
          '\\documentclass{article}\n\\usepackage{graphicx}\n\\begin{document}\n' +
            'Rooted \\cite{k} \\includegraphics{../figures/a}\n' +
            '\\bibliographystyle{plain}\n\\bibliography{../refs}\n\\end{document}\n',
        ),
      },
      { path: 'figures/a.png', bytes: png },
      {
        path: 'refs.bib',
        bytes: Buffer.from(
          '@book{k, author={A. Author}, title={A Book}, publisher={P}, year=2020}\n',
        ),
      },
    ]),
  );
  await owner.page.goto('/sign-in');
  await signIn(owner.page, owner.email);
  await importPaperByDialog(owner.page, zip);
  // A paper of one archive opens in its editor; this test starts on its overview.
  await toOverview(owner.page);

  // Named after the ZIP, not after the folder; nothing of the archive was left out.
  await expect(owner.page.getByRole('heading', { name })).toBeVisible();
  await expect(owner.page.getByText('Root file: src/main.tex. Compiler: pdflatex.')).toBeVisible();
  await expect(owner.page.getByRole('row', { name: 'figures/a.png' })).toBeVisible();
  await expect(owner.page.getByRole('row', { name: 'refs.bib' })).toBeVisible();
  await expect(owner.page.locator('.report:not(.first-steps)')).not.toContainText('outside');

  // It builds, with the figure and the bibliography found beside the folder.
  await owner.page.getByRole('link', { name: 'src/main.tex' }).click();
  await expect(owner.page.locator('.build').getByRole('status')).toHaveText(
    'The PDF is up to date.',
    { timeout: 90_000 },
  );
});

test('a picture named in the wrong letter case is pointed out in the report and the build pane, and builds once it matches', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const owner = await person(browser, 'lettercase');
  const { page } = owner;
  const name = `Letter case ${run}`;
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `${name}.zip`);
  writeFileSync(
    zip,
    await writeZip([
      {
        path: 'main.tex',
        bytes: Buffer.from(
          '\\documentclass{article}\n\\usepackage{graphicx}\n\\begin{document}\n' +
            '\\includegraphics{Figures/Plot}\n\\end{document}\n',
        ),
      },
      { path: 'figures/plot.png', bytes: png },
    ]),
  );
  await page.goto('/sign-in');
  await signIn(page, owner.email);
  await importPaperByDialog(page, zip);
  // A paper of one archive opens in its editor; this test starts on its overview.
  await toOverview(page);
  await expect(page.getByRole('heading', { name })).toBeVisible();

  const report = page.locator('.report:not(.first-steps)');
  await expect(report).toContainText(
    'The paper has figures/plot.png: only the capital letters differ',
  );
  await expect(report).not.toContainText('may come with the TeX installation');
  await audit(page, 'import report with a near name');

  await page.getByRole('link', { name: 'main.tex', exact: true }).click();
  const errors = page.locator('.build').getByRole('list', { name: 'Build errors' });
  // The diagnostics badge counts the errors once the build is done; a failed build opens the
  // list under it by itself (a click on the badge would close it again).
  const badge = page.locator('.build').getByRole('button', { name: /^Build diagnostics: [1-9]/ });
  await expect(badge).toBeVisible({ timeout: 90_000 });
  await expect(badge).toHaveAttribute('aria-expanded', 'true');
  await expect(errors).toContainText("File `Figures/Plot' not found");
  await expect(errors).toContainText('The paper has figures/plot.png');
  await audit(page, 'build pane with a near name');

  // Make the name match: the build succeeds and the list goes.
  await showSource(page);
  const source = page.locator('.editor .cm-content');
  await source.click();
  await page.keyboard.press('ControlOrMeta+Home');
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  for (let i = 0; i < 13; i++) await page.keyboard.press('ArrowLeft');
  for (let i = 0; i < 12; i++) await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.type('figures/plot');
  await typingSaved(page);
  await expect(page.locator('.build').getByRole('status')).toHaveText('The PDF is up to date.', {
    timeout: 90_000,
  });
  await expect(errors).toHaveCount(0);
});

test('a paper with a percent-encoded address imports whole, takes typing after it, and builds', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const owner = await person(browser, 'natbib');
  const dir = join(import.meta.dirname, '../../fixtures/real-natbib');
  const files: { path: string; bytes: Buffer }[] = [];
  const walk = (d: string) => {
    for (const f of readdirSync(d).sort()) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else files.push({ path: relative(dir, p), bytes: readFileSync(p) });
    }
  };
  walk(dir);
  const name = `Natbib ${run}`;
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `${name}.zip`);
  writeFileSync(zip, await writeZip(files));
  await owner.page.goto('/sign-in');
  await signIn(owner.page, owner.email);
  await importPaperByDialog(owner.page, zip);
  // A paper of one archive opens in its editor; this test starts on its overview.
  await toOverview(owner.page);
  await expect(owner.page.getByText('Root file: main.tex. Compiler: pdflatex.')).toBeVisible();
  await expect(owner.page.getByRole('row', { name: 'sections/method.tex' })).toContainText(
    '% editable visually',
  );

  // The paragraph with the address, and the one after it, are text, not a frozen block.
  await owner.page.getByRole('link', { name: 'main.tex', exact: true }).click();
  const visual = '.editor .visual .ProseMirror';
  await expect(owner.page.locator(`${visual} p`, { hasText: 'The three stations' })).toBeVisible();
  await expect(owner.page.locator(`${visual} .pw-frozen`)).toHaveCount(0);
  await expect(
    owner.page.locator(`${visual} .pw-raw_inline[title*="raw%20logs/2024#march"]`),
  ).toHaveCount(1);
  // A word typed there lands, with the % of the address left alone.
  await selectWord(owner.page, visual, 'listed');
  await owner.page.keyboard.press('ArrowRight');
  await owner.page.keyboard.type(' zqword');
  await typingSaved(owner.page);

  // The build finds nothing wrong with it.
  await expect(owner.page.locator('.build').getByRole('status')).toHaveText(
    'The PDF is up to date.',
    { timeout: 90_000 },
  );

  // Downloaded, the paper differs from what came in by that word and nothing else.
  // The paper's full page is in the editor's Menu.
  await owner.page.getByRole('button', { name: 'Menu' }).click();
  await owner.page.getByRole('menuitem', { name: 'Full paper overview' }).click();
  const [download] = await Promise.all([
    owner.page.waitForEvent('download'),
    owner.page.getByRole('link', { name: 'Download ZIP' }).click(),
  ]);
  const back = await readZip(readFileSync(await download.path()));
  expect(back.entries.map((e) => e.path).sort()).toEqual(files.map((f) => f.path).sort());
  for (const f of files) {
    const got = Buffer.from(back.entries.find((e) => e.path === f.path)!.bytes);
    if (f.path === 'main.tex')
      expect(got.toString()).toBe(f.bytes.toString().replace('listed', 'listed zqword'));
    else expect(got.equals(f.bytes), f.path).toBe(true);
  }
});

test('an Elsevier paper imports with its abstract editable, shows the edit to a second person, and builds', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const owner = await person(browser, 'elsevier');
  const viewer = await person(browser, 'elsevier-viewer');
  const dir = join(import.meta.dirname, '../../fixtures/real-elsevier');
  const files: { path: string; bytes: Buffer }[] = [];
  const walk = (d: string) => {
    for (const f of readdirSync(d).sort()) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else files.push({ path: relative(dir, p), bytes: readFileSync(p) });
    }
  };
  walk(dir);
  const name = `Elsevier ${run}`;
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `${name}.zip`);
  writeFileSync(zip, await writeZip(files));
  await owner.page.goto('/sign-in');
  await signIn(owner.page, owner.email);
  await importPaperByDialog(owner.page, zip);
  // A paper of one archive opens in its editor; this test starts on its overview.
  await toOverview(owner.page);
  await expect(owner.page.getByText('Root file: main.tex. Compiler: pdflatex.')).toBeVisible();
  await expect(owner.page.getByRole('row', { name: 'main.tex' })).toContainText(
    '% editable visually',
  );

  // The abstract, inside \begin{frontmatter}, is a paragraph that takes typing.
  await owner.page.getByRole('link', { name: 'main.tex', exact: true }).click();
  const visual = '.editor .visual .ProseMirror';
  await expect(owner.page.locator(`${visual} p`, { hasText: 'River gauges' })).toBeVisible();
  await selectWord(owner.page, visual, 'recover');
  await owner.page.keyboard.press('ArrowRight');
  await owner.page.keyboard.type(' zqword');
  await typingSaved(owner.page);

  // A second person, let in to the paper, sees the word in the same place.
  // The paper's full page is in the editor's Menu.
  await owner.page.getByRole('button', { name: 'Menu' }).click();
  await owner.page.getByRole('menuitem', { name: 'Full paper overview' }).click();
  await owner.page.getByLabel('Their email address').fill(viewer.email);
  await owner.page.getByLabel('Their role').selectOption('viewer');
  await owner.page.getByRole('button', { name: 'Send invitation' }).click();
  await viewer.page.goto(await emailedLink(viewer.email, '/invitations/'));
  await signIn(viewer.page, viewer.email);
  await joinPaper(viewer.page);
  await viewer.page.getByRole('link', { name: 'main.tex', exact: true }).click();
  await expect(viewer.page.locator(`${visual} p`, { hasText: 'recover zqword' })).toBeVisible();

  // The build finds nothing wrong with it.
  await owner.page.getByRole('link', { name: 'main.tex', exact: true }).click();
  await expect(owner.page.locator('.build').getByRole('status')).toHaveText(
    'The PDF is up to date.',
    { timeout: 120_000 },
  );

  // Downloaded, the paper differs from what came in by that word and nothing else.
  // The paper's full page is in the editor's Menu.
  await owner.page.getByRole('button', { name: 'Menu' }).click();
  await owner.page.getByRole('menuitem', { name: 'Full paper overview' }).click();
  const [download] = await Promise.all([
    owner.page.waitForEvent('download'),
    owner.page.getByRole('link', { name: 'Download ZIP' }).click(),
  ]);
  const back = await readZip(readFileSync(await download.path()));
  expect(back.entries.map((e) => e.path).sort()).toEqual(files.map((f) => f.path).sort());
  for (const f of files) {
    const got = Buffer.from(back.entries.find((e) => e.path === f.path)!.bytes);
    if (f.path === 'main.tex')
      expect(got.toString()).toBe(f.bytes.toString().replace('recover', 'recover zqword'));
    else expect(got.equals(f.bytes), f.path).toBe(true);
  }
});

test('a paper whose \\documentclass is in an \\input-ed file imports and builds', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const owner = await person(browser, 'split-class');
  const name = `Split ${run}`;
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `${name}.zip`);
  writeFileSync(
    zip,
    await writeZip([
      {
        path: 'main.tex',
        bytes: Buffer.from('\\input{setup}\n\\begin{document}\nSplit class.\n\\end{document}\n'),
      },
      { path: 'setup.tex', bytes: Buffer.from('\\documentclass{article}\n') },
    ]),
  );
  await owner.page.goto('/sign-in');
  await signIn(owner.page, owner.email);
  await importPaperByDialog(owner.page, zip);
  // A paper of one archive opens in its editor; this test starts on its overview.
  await toOverview(owner.page);
  await expect(owner.page.getByRole('heading', { name })).toBeVisible();
  await expect(owner.page.getByText('Root file: main.tex. Compiler: pdflatex.')).toBeVisible();
  await owner.page.getByRole('link', { name: 'main.tex' }).click();
  await expect(owner.page.locator('.build').getByRole('status')).toHaveText(
    'The PDF is up to date.',
    { timeout: 90_000 },
  );
});

test('a .tar.gz of a paper imports through the page and comes back byte for byte; nobody else is let in', async ({
  browser,
}) => {
  const owner = await person(browser, 'tar-importer');
  const other = await person(browser, 'tar-other');
  const name = `Tarred paper ${run}`;
  const files = fixtureFiles(`${name}/`);
  const archive = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `${name}.tar.gz`);
  writeFileSync(archive, gzipSync(tarFiles(files)));

  await owner.page.goto('/sign-in');
  await signIn(owner.page, owner.email);
  await importPaperByDialog(owner.page, archive);
  // A paper of one archive opens in its editor; this test starts on its overview.
  await toOverview(owner.page);

  // The paper is named after the archive, without ".tar.gz".
  await expect(owner.page.getByRole('heading', { name, exact: true })).toBeVisible();
  await expect(owner.page.getByText('Root file: main.tex. Compiler: pdflatex.')).toBeVisible();
  const paper = owner.page.url();

  const [download] = await Promise.all([
    owner.page.waitForEvent('download'),
    owner.page.getByRole('link', { name: 'Download ZIP' }).click(),
  ]);
  const back = await readZip(readFileSync(await download.path()));
  expect(back.entries.map((e) => e.path).sort()).toEqual(
    files.map((f) => f.path.slice(name.length + 1)).sort(),
  );
  for (const f of files) {
    const got = back.entries.find((e) => e.path === f.path.slice(name.length + 1))!;
    expect(Buffer.from(got.bytes).equals(f.bytes), f.path).toBe(true);
  }

  // Someone else, signed in, is told there is nothing there: not that there is a paper.
  await other.page.goto('/sign-in');
  await signIn(other.page, other.email);
  expect((await other.page.goto(paper))?.status()).toBe(404);
  await expect(other.page.getByRole('heading', { name: 'Nothing here' })).toBeVisible();
  expect(
    (await other.page.request.get(`${paper.replace(/\/overview$/, '')}/export`)).status(),
  ).toBe(404);
});

test('a damaged .tar.gz is refused on the projects page and makes no paper', async ({
  browser,
}) => {
  const visitor = await person(browser, 'bad-tar');
  const dir = mkdtempSync(join(tmpdir(), 'paperweave-e2e-'));
  const tar = tarFiles(fixtureFiles('paper/'));
  // A header whose checksum no longer fits; and a gzip that stops short.
  const flipped = Buffer.from(tar);
  flipped[3] ^= 1;
  writeFileSync(join(dir, 'flipped.tar.gz'), gzipSync(flipped));
  const whole = gzipSync(tar);
  writeFileSync(join(dir, 'cut.tar.gz'), whole.subarray(0, whole.length - 40));

  await visitor.page.goto('/sign-in');
  await signIn(visitor.page, visitor.email);
  for (const [file, why] of [
    ['flipped.tar.gz', 'This archive cannot be imported: a header in it has a bad checksum.'],
    ['cut.tar.gz', 'This archive cannot be imported: '],
  ]) {
    await importPaperByDialog(visitor.page, join(dir, file));
    await expect(visitor.page).toHaveURL(/\/projects\?error=/);
    await expect(visitor.page.locator('main [role=alert]')).toContainText(why);
  }
  // No paper was made: the page still offers a first one.
  await expect(visitor.page.getByRole('heading', { name: 'Start your first paper' })).toBeVisible();
});
