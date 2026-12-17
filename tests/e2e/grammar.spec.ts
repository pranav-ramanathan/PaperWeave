// Spelling and grammar: findings in the prose and never in code, taken up with one click,
// silenced by the paper's own words and rules, and proposed rather than made by a reviewer.
// Needs the services (the grammar checker among them) and the sync server.
import { expect, type Page, test } from '@playwright/test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { type AddressInfo } from 'node:net';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeZip } from '../../packages/server/src/archive';
import { connect } from '../../packages/server/src/db';
import { pdfText } from '../../packages/server/src/pdftext';
import { emailedLink, person, run, showSource, showVisual, signIn } from './helpers';
import { drawer, drawerToggle, importZip, paperId, showReview } from './review-kit';

const MAIN = [
  '\\documentclass{article}',
  '\\begin{document}',
  'The sentense is short. Our system, Weavely, is fast.',
  '',
  'We we measure the colour of \\texttt{teh output}.',
  '\\end{document}',
  '',
].join('\n');
/** What has been counted for a paper: the kind, the outcome and how often, and nothing else. */
async function counted(paperUrl: string) {
  const pool = connect(
    process.env.DATABASE_URL ?? 'postgres://paperweave:paperweave@localhost:5432/paperweave',
  );
  try {
    const projectId = paperUrl.split('/projects/')[1].split(/[/?#]/)[0];
    return (
      await pool.query(
        'select kind, outcome, count::int from grammar_outcomes where project_id = $1 order by 1, 2',
        [projectId],
      )
    ).rows;
  } finally {
    await pool.end();
  }
}
const counts = (page: Page) =>
  page.waitForResponse((r) => r.url().endsWith('/grammar') && r.request().method() === 'POST');
const VISUAL = '.editor .visual .ProseMirror';
const panel = (page: Page) => page.getByRole('region', { name: 'Spelling and grammar' });
const finding = (page: Page, name: string | RegExp) => panel(page).getByRole('article', { name });
/** Import a ZIP from the papers page and go to the paper's overview, as the old import did. */
async function importToOverview(page: Page, zip: string) {
  await importZip(page, zip);
  await page.goto(`/projects/${paperId(page)}/overview`);
}
/** Open main.tex in the editor with the Review drawer showing (findings are listed there). */
async function openMain(page: Page) {
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await page.waitForURL(/\/files\/[0-9a-f-]{36}/);
  await showReview(page);
}

test('findings are shown in the prose, taken up, silenced, and proposed by a reviewer', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const owner = await person(browser, 'grammar-owner');
  const reviewer = await person(browser, 'grammar-reviewer');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Grammar ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(MAIN) }]));
  await owner.page.goto('/sign-in');
  await signIn(owner.page, owner.email);
  await importToOverview(owner.page, zip);
  await expect(owner.page.getByRole('heading', { name: 'Language' })).toBeVisible();
  const paper = owner.page.url();
  await owner.page.getByLabel('Their email address').fill(reviewer.email);
  await owner.page.getByLabel('Their role').selectOption('reviewer');
  await owner.page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(owner.page.getByRole('status')).toContainText(reviewer.email);
  await reviewer.page.goto(await emailedLink(reviewer.email, '/invitations/'));
  await signIn(reviewer.page, reviewer.email);
  await reviewer.page.getByRole('button', { name: 'Join this paper' }).click();
  await reviewer.page.waitForURL(/\/files\/[0-9a-f-]{36}/);

  // The reviewer reads the findings and can only propose: the paper does not change.
  await openMain(reviewer.page);
  await expect(finding(reviewer.page, 'Spelling: “sentense”')).toBeVisible({ timeout: 30_000 });
  const proposedCount = counts(reviewer.page);
  await finding(reviewer.page, 'Spelling: “sentense”')
    .getByRole('button', { name: 'Propose “sentence”' })
    .click();
  expect((await proposedCount).ok()).toBe(true);
  await expect(panel(reviewer.page)).toContainText('Proposed changing “sentense” to “sentence”.');
  await expect(
    reviewer.page
      .getByRole('region', { name: 'Proposed changes' })
      .getByRole('article', { name: 'Proposal to change “sentense”' }),
  ).toContainText('Proposed: sentence', { timeout: 15_000 });
  await expect(reviewer.page.locator(VISUAL)).toContainText('The sentense is short.');

  // The owner sees the findings marked in the text. Nothing is found in the code.
  await openMain(owner.page);
  await expect(finding(owner.page, 'Spelling: “sentense”')).toBeVisible({ timeout: 30_000 });
  await expect(owner.page.locator(`${VISUAL} .finding-mark`)).toHaveText([
    'sentense',
    'Weavely',
    'We we',
  ]);
  await expect(panel(owner.page)).not.toContainText('teh');
  // British by default: "colour" is right.
  await expect(panel(owner.page)).not.toContainText('colour');

  // One click makes the change, and the finding goes.
  const changedCount = counts(owner.page);
  await finding(owner.page, 'Spelling: “sentense”')
    .getByRole('button', { name: 'Change to “sentence”' })
    .click();
  expect((await changedCount).ok()).toBe(true);
  await expect(owner.page.locator(VISUAL)).toContainText('The sentence is short.');
  await expect(finding(owner.page, 'Spelling: “sentense”')).toHaveCount(0);
  // A name is made one of the paper's own words; a rule is switched off for the paper.
  const wordCount = counts(owner.page);
  await finding(owner.page, 'Spelling: “Weavely”')
    .getByRole('button', { name: 'Add to dictionary' })
    .click();
  expect((await wordCount).ok()).toBe(true);
  await expect(finding(owner.page, 'Spelling: “Weavely”')).toHaveCount(0);
  const ruleCount = counts(owner.page);
  await finding(owner.page, /“We we”/)
    .getByRole('button', { name: 'Ignore rule' })
    .click();
  expect((await ruleCount).ok()).toBe(true);
  await expect(panel(owner.page).getByText('Nothing found in this file.')).toBeVisible({
    timeout: 15_000,
  });
  await expect(owner.page.locator(`${VISUAL} .finding-mark`)).toHaveCount(0);
  // Each was counted, by kind and outcome only (the change was the owner's second request).
  await expect
    .poll(() => counted(paper))
    .toEqual([
      { kind: 'grammar', outcome: 'rule_off', count: 1 },
      { kind: 'spelling', outcome: 'changed', count: 1 },
      { kind: 'spelling', outcome: 'proposed', count: 1 },
      { kind: 'spelling', outcome: 'word', count: 1 },
    ]);

  // The paper's page holds both, and the choice of spelling. American English finds "colour".
  await owner.page.goto(paper);
  await expect(owner.page.getByLabel(/The paper.s own words/)).toHaveValue('Weavely');
  await expect(
    owner.page.getByRole('checkbox', { name: 'ENGLISH_WORD_REPEAT_RULE' }),
  ).toBeChecked();
  await owner.page.getByRole('combobox', { name: 'Spelling', exact: true }).selectOption('en-US');
  await owner.page.getByRole('checkbox', { name: 'ENGLISH_WORD_REPEAT_RULE' }).uncheck();
  await owner.page.getByRole('button', { name: 'Save language settings' }).click();
  await expect(owner.page.getByRole('status')).toHaveText('Language settings saved.');
  await openMain(owner.page);
  await expect(finding(owner.page, 'Spelling: “colour”')).toBeVisible({ timeout: 30_000 });
  await expect(finding(owner.page, /“We we”/)).toBeVisible();
});

test('a paper page left open does not undo words and rules chosen in the editor', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const owner = await person(browser, 'grammar-stale');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Stale ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(MAIN) }]));
  await owner.page.goto('/sign-in');
  await signIn(owner.page, owner.email);
  await importToOverview(owner.page, zip);
  await expect(owner.page.getByRole('heading', { name: 'Language' })).toBeVisible();
  const paper = owner.page.url();
  const words = owner.page.getByLabel(/The paper.s own words/);
  const rule = owner.page.getByRole('checkbox', { name: 'ENGLISH_WORD_REPEAT_RULE' });
  await expect(words).toHaveValue('');

  // The paper's page (A) stays open. In another tab (B) a name and a rule are dismissed.
  const b = await owner.page.context().newPage();
  await b.goto(paper);
  await openMain(b);
  await expect(finding(b, 'Spelling: “Weavely”')).toBeVisible({ timeout: 30_000 });
  await expect(drawer(b)).toContainText('3 open in this file');
  await expect(drawerToggle(b, 'review')).toHaveAccessibleName('Review (3)');
  const wordCount = counts(b);
  await finding(b, 'Spelling: “Weavely”')
    .getByRole('button', { name: 'Add to dictionary' })
    .click();
  expect((await wordCount).ok()).toBe(true);
  await expect(finding(b, 'Spelling: “Weavely”')).toHaveCount(0);
  const ruleCount = counts(b);
  await finding(b, /“We we”/)
    .getByRole('button', { name: 'Ignore rule' })
    .click();
  expect((await ruleCount).ok()).toBe(true);
  await expect(finding(b, /“We we”/)).toHaveCount(0);
  await expect(drawer(b)).toContainText('1 open in this file');
  await expect(drawerToggle(b, 'review')).toHaveAccessibleName('Review (1)');

  // A has not heard of either. Saving it for another reason keeps both, and shows them.
  await expect(words).toHaveValue('');
  await expect(rule).toHaveCount(0);
  await owner.page.getByRole('combobox', { name: 'Spelling', exact: true }).selectOption('en-US');
  await owner.page.getByRole('button', { name: 'Save language settings' }).click();
  await expect(owner.page.getByRole('status')).toHaveText('Language settings saved.');
  await expect(words).toHaveValue('Weavely');
  await expect(rule).toBeChecked();

  // In B the file is checked again: still the paper's own word, still without the rule, and
  // American spelling is in force.
  await b.reload();
  await expect(finding(b, 'Spelling: “colour”')).toBeVisible({ timeout: 30_000 });
  await expect(finding(b, 'Spelling: “Weavely”')).toHaveCount(0);
  await expect(finding(b, /“We we”/)).toHaveCount(0);

  // What a person removes on the page is removed.
  await words.fill('');
  await rule.uncheck();
  await owner.page.getByRole('button', { name: 'Save language settings' }).click();
  await expect(owner.page.getByRole('status')).toHaveText('Language settings saved.');
  await expect(words).toHaveValue('');
  await expect(rule).toHaveCount(0);
});

test('a suggestion is taken as LaTeX source, so the build keeps the rest of the line', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const owner = await person(browser, 'grammar-escape');
  const main = [
    '\\documentclass{article}',
    '\\begin{document}',
    'We fund R\\&D R\\&D every year and nothing else.',
    '\\end{document}',
    '',
  ].join('\n');
  const dir = mkdtempSync(join(tmpdir(), 'paperweave-e2e-'));
  const zip = join(dir, `Escape ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await owner.page.goto('/sign-in');
  await signIn(owner.page, owner.email);
  await importToOverview(owner.page, zip);
  await expect(owner.page.getByRole('heading', { name: 'Language' })).toBeVisible();

  // Made to look like a misspelling, a finding over R\&D is not offered for the paper's words.
  await owner.page.route(/\/projects\/[^/]+\/grammar\?file=/, async (r) => {
    const found = (await (await r.fetch()).json()) as { kind: string }[];
    for (const f of found) f.kind = 'spelling';
    await r.fulfill({ json: found });
  });
  await openMain(owner.page);
  const f = finding(owner.page, /“R\\&D R\\&D”/);
  await expect(f).toBeVisible({ timeout: 30_000 });
  await expect(f.getByRole('button', { name: 'Add to dictionary' })).toHaveCount(0);
  await expect(f.getByRole('button', { name: 'Change to “R\\&D”' })).toBeVisible();
  await owner.page.unroute(/\/projects\/[^/]+\/grammar\?file=/);
  // The PDF of the text as imported, first: the one the suggestion's build must replace.
  const status = owner.page.locator('.build').getByRole('status');
  const pdfLink = owner.page.locator('.build').getByRole('link', { name: 'Open PDF in new tab' });
  await expect(status).toHaveText('The PDF is up to date.', { timeout: 90_000 });
  const before = await pdfLink.getAttribute('href');

  // Taking the suggestion leaves \& in the source, and the build keeps "every year".
  await expect(finding(owner.page, /“R\\&D R\\&D”/)).toBeVisible({ timeout: 30_000 });
  await finding(owner.page, /“R\\&D R\\&D”/)
    .getByRole('button', { name: 'Change to “R\\&D”' })
    .click();
  await expect(finding(owner.page, /“R\\&D R\\&D”/)).toHaveCount(0);
  await showSource(owner.page);
  const src = owner.page.locator('.editor .cm-content');
  await expect(src).toContainText('We fund R\\&D every year');
  // A PDF built after the change: until the pane has heard of it, the status still speaks of the
  // PDF from before, which is up to date with the text as it was.
  await expect.poll(() => pdfLink.getAttribute('href'), { timeout: 90_000 }).not.toBe(before);
  await expect(status).toHaveText('The PDF is up to date.', { timeout: 90_000 });
  const href = await pdfLink.getAttribute('href');
  // Read here, not with a tool the machine running the tests may not have.
  const text = pdfText(await (await owner.page.request.get(href!)).body());
  expect(text).toContain('We fund R&D every year and nothing else.');
});

test('a check that gets no answer says so and keeps the findings and their marks', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const owner = await person(browser, 'grammar-offline');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Offline ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(MAIN) }]));
  await owner.page.goto('/sign-in');
  await signIn(owner.page, owner.email);
  await importToOverview(owner.page, zip);
  await expect(owner.page.getByRole('heading', { name: 'Language' })).toBeVisible();
  await openMain(owner.page);
  await expect(finding(owner.page, 'Spelling: “sentense”')).toBeVisible({ timeout: 30_000 });
  await expect(owner.page.locator(`${VISUAL} .finding-mark`)).toHaveCount(3);

  // The next check does not get through. A word typed makes one.
  let refused = 0;
  await owner.page.route(/\/projects\/[^/]+\/grammar\?file=/, (r) => {
    refused++;
    return r.abort();
  });
  await showSource(owner.page);
  await owner.page.locator('.editor .cm-content').click();
  await owner.page.keyboard.press('ControlOrMeta+End');
  await owner.page.keyboard.type('% a note');
  await expect(panel(owner.page)).toContainText(
    'The spelling and grammar checker did not answer. Try again in a moment.',
    {
      timeout: 15_000,
    },
  );
  expect(refused).toBeGreaterThan(0);
  await expect(finding(owner.page, 'Spelling: “sentense”')).toBeVisible();
  await showVisual(owner.page);
  await expect(owner.page.locator(`${VISUAL} .finding-mark`)).toHaveCount(3);
  await expect(drawerToggle(owner.page, 'review')).toHaveAccessibleName('Review (3)');

  // A checker that reports it is unavailable clears its list and both totals.
  await owner.page.route(/\/projects\/[^/]+\/grammar\?file=/, (r) =>
    r.fulfill({ status: 503, json: { error: 'Checking is unavailable.' } }),
  );
  await showSource(owner.page);
  await owner.page.locator('.editor .cm-content').click();
  await owner.page.keyboard.press('ControlOrMeta+End');
  await owner.page.keyboard.type('% another note');
  await expect(panel(owner.page)).toContainText('Checking is unavailable.', { timeout: 15_000 });
  await expect(drawer(owner.page)).toContainText('0 open in this file');
  await expect(drawerToggle(owner.page, 'review')).toHaveAccessibleName('Review (0)');
});

test('a check whose answer starts and never ends says so, and throws nothing on the page', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  // An answer that begins and stops: the page gives up on it 25 seconds after asking, while it is
  // reading it, as a slow checker on a busy server did in CI (a long paper, its findings late).
  const stalled = createServer((_asked, answer) => {
    answer.writeHead(200, { 'content-type': 'application/json' });
    answer.write('[');
  });
  await new Promise<void>((up) => stalled.listen(0, '127.0.0.1', up));
  const { port } = stalled.address() as AddressInfo;
  try {
    const owner = await person(browser, 'grammar-stalled');
    const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Stalled ${run}.zip`);
    writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(MAIN) }]));
    await owner.page.goto('/sign-in');
    await signIn(owner.page, owner.email);
    await importToOverview(owner.page, zip);
    await openMain(owner.page);
    await expect(finding(owner.page, 'Spelling: “sentense”')).toBeVisible({ timeout: 30_000 });

    // The next check is answered from the stalled server. A word typed makes one.
    await owner.page.route(/\/projects\/[^/]+\/grammar\?file=/, (r) =>
      r.continue({ url: `http://127.0.0.1:${port}/` }),
    );
    await showSource(owner.page);
    await owner.page.locator('.editor .cm-content').click();
    await owner.page.keyboard.press('ControlOrMeta+End');
    await owner.page.keyboard.type('% a note');
    await expect(panel(owner.page)).toContainText(
      'The spelling and grammar checker did not answer. Try again in a moment.',
      { timeout: 45_000 },
    );
    await expect(finding(owner.page, 'Spelling: “sentense”')).toBeVisible();
  } finally {
    stalled.closeAllConnections();
    stalled.close();
  }
});

test("a name with a TeX accent is made one of the paper's own words", async ({ browser }) => {
  test.setTimeout(120_000);
  const owner = await person(browser, 'grammar-accent');
  const main = [
    '\\documentclass{article}',
    '\\begin{document}',
    'The H\\"older bound is short.',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Accent ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await owner.page.goto('/sign-in');
  await signIn(owner.page, owner.email);
  await importToOverview(owner.page, zip);
  await expect(owner.page.getByRole('heading', { name: 'Language' })).toBeVisible();
  const paper = owner.page.url();
  await openMain(owner.page);
  const f = finding(owner.page, /“H\\"older”/);
  await expect(f).toBeVisible({ timeout: 30_000 });
  const added = counts(owner.page);
  await f.getByRole('button', { name: 'Add to dictionary' }).click();
  expect((await added).ok()).toBe(true);
  await expect(panel(owner.page)).toContainText(
    'Added \u201cH\u00f6lder\u201d to this paper\u2019s dictionary.',
  );
  await expect(finding(owner.page, /H/)).toHaveCount(0);
  // A fresh check of the file, on opening it again, finds nothing either.
  const again = owner.page.waitForResponse(
    (r) => r.url().includes('/grammar?file=') && r.request().method() === 'GET',
    { timeout: 60_000 },
  );
  await owner.page.reload();
  await again;
  await expect(panel(owner.page).getByText('Nothing found in this file.')).toBeVisible({
    timeout: 30_000,
  });
  await owner.page.goto(paper);
  await expect(owner.page.getByLabel(/The paper.s own words/)).toHaveValue('H\u00f6lder');
});

test("a paper's own word macro is read as the word it prints, so the panel finds the agreement", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const owner = await person(browser, 'grammar-words');
  const main = [
    '\\documentclass{article}',
    '\\newcommand{\\dbs}{databases}',
    '\\newcommand{\\etc}{etc}',
    '\\begin{document}',
    'These \\dbs is used here.',
    '',
    'We use it \\etc. it works.',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Words ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await owner.page.goto('/sign-in');
  await signIn(owner.page, owner.email);
  await importToOverview(owner.page, zip);
  await expect(owner.page.getByRole('heading', { name: 'Language' })).toBeVisible();
  await openMain(owner.page);
  await expect(finding(owner.page, /“is”/)).toBeVisible({ timeout: 30_000 });
  await expect(owner.page.locator(`${VISUAL} .finding-mark`)).toHaveText(['is']);
  // The macro itself is never marked, and nothing is made of the sentence after "\etc.".
  await expect(panel(owner.page)).not.toContainText('\\');
  await expect(finding(owner.page, /“it”/)).toHaveCount(0);
});

test('a mistake in a caption and in a footnote is found and put right', async ({ browser }) => {
  test.setTimeout(120_000);
  const owner = await person(browser, 'grammar-asides');
  const main = [
    '\\documentclass{article}',
    '\\begin{document}',
    'The sentense is short.\\footnote{See the the appendix.} It ends here.',
    '',
    '\\begin{figure}',
    '  \\caption{Merge latency by number of concurent writers.}',
    '\\end{figure}',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Asides ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await owner.page.goto('/sign-in');
  await signIn(owner.page, owner.email);
  await importToOverview(owner.page, zip);
  await expect(owner.page.getByRole('heading', { name: 'Language' })).toBeVisible();
  await openMain(owner.page);

  // The caption and the footnote are listed like the text; clicks only, no key is pressed.
  await expect(finding(owner.page, 'Spelling: “concurent”')).toBeVisible({ timeout: 30_000 });
  await expect(finding(owner.page, /“the the”/)).toBeVisible({ timeout: 30_000 });
  await expect(finding(owner.page, 'Spelling: “sentense”')).toBeVisible({ timeout: 30_000 });
  await expect(panel(owner.page).getByRole('article')).toHaveCount(3);
  // The visual view marks the one in the text and draws nothing in the figure or the chip.
  await expect(owner.page.locator(`${VISUAL} .finding-mark`)).toHaveText(['sentense']);

  await finding(owner.page, 'Spelling: “concurent”')
    .getByRole('button', { name: 'Change to “concurrent”' })
    .click();
  await expect(panel(owner.page)).toContainText('Changed “concurent” to “concurrent”.');
  await expect(owner.page.locator(VISUAL)).toContainText(
    'Merge latency by number of concurrent writers.',
  );
  await expect(finding(owner.page, 'Spelling: “concurent”')).toHaveCount(0);

  // In the source view the footnote's words are underlined where they are written.
  await showSource(owner.page);
  const src = owner.page.locator('.editor .cm-content');
  await expect(src.locator('.finding-mark')).toHaveText(['sentense', 'the the']);
  await finding(owner.page, /“the the”/)
    .getByRole('button', { name: 'Change to “the”' })
    .click();
  await expect(src).toContainText('\\footnote{See the appendix.}');
  await expect(src).toContainText('\\caption{Merge latency by number of concurrent writers.}');
  await expect(finding(owner.page, /“the the”/)).toHaveCount(0);
  await expect(src.locator('.finding-mark')).toHaveText(['sentense']);
});

test('a paper written in American English is checked as American from the start', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const owner = await person(browser, 'grammar-american');
  const main = [
    '\\documentclass{article}',
    '\\begin{document}',
    'We model the behavior of each neighbor and color the labeled nodes.',
    'The centered plots were analyzed twice, and one recieved a new color.',
    'Modeling the tumor data took teh longest.',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `American ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await owner.page.goto('/sign-in');
  await signIn(owner.page, owner.email);
  await importToOverview(owner.page, zip);
  await expect(owner.page.getByRole('heading', { name: 'Language' })).toBeVisible();

  // The report says what was chosen, and the Spelling setting shows it.
  await expect(owner.page.locator('.report:not(.first-steps)')).toContainText(
    'Spelling was set to American English',
  );
  await expect(owner.page.getByRole('combobox', { name: 'Spelling', exact: true })).toHaveValue(
    'en-US',
  );
  await openMain(owner.page);
  await expect(finding(owner.page, 'Spelling: “recieved”')).toBeVisible({ timeout: 30_000 });
  await expect(finding(owner.page, 'Spelling: “color”')).toHaveCount(0);
});

test('comments and proposed changes come before a long list of findings', async ({ browser }) => {
  test.setTimeout(120_000);
  const owner = await person(browser, 'grammar-order');
  // Twelve misspelt words, the same in British and American English, and no word that differs
  // between the two: the real checker lists exactly twelve.
  const main = [
    '\\documentclass{article}',
    '\\begin{document}',
    'The sentense is short. It was recieved late.',
    '',
    'This occured twice. We keep them seperate.',
    '',
    'It is definately so. The adress is known.',
    '',
    'We beleive the result. The begining is slow.',
    '',
    'It lasts untill noon. The goverment agreed.',
    '',
    'It is neccessary here. The enviroment is dry.',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Order ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await owner.page.goto('/sign-in');
  await signIn(owner.page, owner.email);
  await importToOverview(owner.page, zip);
  await expect(owner.page.getByRole('heading', { name: 'Language' })).toBeVisible();
  await openMain(owner.page);
  await expect(finding(owner.page, 'Spelling: “sentense”')).toBeVisible({ timeout: 30_000 });
  await expect(panel(owner.page).getByRole('article')).toHaveCount(12);

  const where = await owner.page.evaluate(() => {
    const top = (el: Element) => el.getBoundingClientRect().top;
    const button = (name: string) =>
      [...document.querySelectorAll('button')].find((b) => b.textContent === name)!;
    const language = document.getElementById('language')!;
    const comment = button('Comment on the selected text');
    const stops = [
      ...document.querySelectorAll('button, a[href], textarea, input, select, [tabindex="0"]'),
    ];
    return {
      proposeFirst: top(button('Propose a change here')) < top(language),
      commentFirst: top(comment) < top(language),
      // What the Tab key passes on its way from the text to the button: no finding's button.
      findingStopsBefore: stops
        .slice(0, stops.indexOf(comment))
        .filter((el) => language.contains(el)).length,
      findingStops: language.querySelectorAll('button').length,
    };
  });
  expect(where).toMatchObject({ proposeFirst: true, commentFirst: true, findingStopsBefore: 0 });
  // The list really is long: twelve findings, each with "Show in the text" and more.
  expect(where.findingStops).toBeGreaterThanOrEqual(24);
});

test('a word misspelt in three places is one line, and one press changes one place', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const owner = await person(browser, 'grammar-places');
  // One word misspelt three times and another once, the same in British and American English.
  const main = [
    '\\documentclass{article}',
    '\\begin{document}',
    'The measurment is taken twice. A second measurment follows it.',
    '',
    'The last measurment was recieved late.',
    '\\end{document}',
    '',
  ].join('\n');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Places ${run}.zip`);
  writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
  await owner.page.goto('/sign-in');
  await signIn(owner.page, owner.email);
  await importToOverview(owner.page, zip);
  await expect(owner.page.getByRole('heading', { name: 'Language' })).toBeVisible();
  await openMain(owner.page);

  // Two lines for four findings; every place is still underlined in the text.
  const word = finding(owner.page, 'Spelling: “measurment”');
  await expect(word).toBeVisible({ timeout: 30_000 });
  await expect(panel(owner.page).getByRole('article')).toHaveCount(2);
  await expect(word).toContainText('Place 1 of 3.');
  await expect(finding(owner.page, 'Spelling: “recieved”')).not.toContainText('Place');
  await expect(owner.page.locator(`${VISUAL} .finding-mark`)).toHaveCount(4);

  // "Show in the text" shows the place the line is at, and the next one when pressed again.
  await word.getByRole('button', { name: 'Show in the text' }).click();
  await expect(panel(owner.page)).toContainText('Place 1 of 3 of “measurment”.');
  await word.getByRole('button', { name: 'Show in the text' }).click();
  await expect(panel(owner.page)).toContainText('Place 2 of 3 of “measurment”.');
  await expect(word).toContainText('Place 2 of 3.');

  // "Change to" changes the place shown and no other. The line stays, for the two that are left.
  await word.getByRole('button', { name: 'Change to “measurement”' }).click();
  await expect(panel(owner.page)).toContainText(
    'Changed “measurment” to “measurement”. It stands in 2 more places.',
  );
  await expect(owner.page.locator(VISUAL)).toContainText('A second measurement follows it.');
  await expect(owner.page.locator(VISUAL)).toContainText('The measurment is taken twice.');
  await expect(owner.page.locator(VISUAL)).toContainText('The last measurment was');
  await expect(word).toContainText('Place 2 of 2.');
  await expect(owner.page.locator(`${VISUAL} .finding-mark`)).toHaveCount(3);

  // Pressed again without showing: the place the line moved on to, which is the last.
  await word.getByRole('button', { name: 'Change to “measurement”' }).click();
  await expect(panel(owner.page)).toContainText('It stands in 1 more place.');
  await expect(owner.page.locator(VISUAL)).toContainText('The last measurement was');
  await expect(owner.page.locator(VISUAL)).toContainText('The measurment is taken twice.');
  await expect(word).toBeVisible();
  await expect(word).not.toContainText('Place');
  await expect(panel(owner.page).getByRole('article')).toHaveCount(2);
});
