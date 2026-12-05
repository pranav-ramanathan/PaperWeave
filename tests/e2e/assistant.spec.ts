// The editor's right-hand drawer (Wave 3): Review and the Assistant as two tabs of one drawer,
// Review's lists that filter, highlights in the text that lead to their cards, the floating menu
// over a selection, and the Prism-style Assistant. No real model is ever asked: the assistant's
// answer is made up in the browser (page.route), and only "Send to Proposed Changes" reaches the
// server, which makes an ordinary proposal of it. Needs the services and the sync server; the
// "Fix with AI" test needs the build worker too.
import { expect, type Page, type Request, test } from '@playwright/test';
import { person, run, selectWord } from './helpers';
import {
  allowModel,
  drawer,
  drawerToggle,
  inviteAndJoin,
  openDrawer,
  showReview,
  signInWithPaper,
} from './review-kit';

const MAIN = [
  '\\documentclass{article}',
  '\\begin{document}',
  'Latency stays below forty milliseconds for most edits.',
  '',
  'Nothing else is claimed here.',
  '\\end{document}',
  '',
].join('\n');
const VISUAL = '.editor .visual .ProseMirror';
const comments = (page: Page) => page.getByRole('region', { name: 'Comments' });
const changes = (page: Page) => page.getByRole('region', { name: 'Proposed changes' });
const assistant = (page: Page) => page.getByRole('region', { name: 'Manuscript assistant' });
const menu = (page: Page) => page.getByRole('toolbar', { name: 'Selection actions' });
const fileIdOf = (page: Page) => new URL(page.url()).pathname.split('/')[4];

/** Start a thread on a word, from the Review drawer. */
async function commentOn(page: Page, word: string, text: string) {
  await showReview(page);
  await selectWord(page, VISUAL, word);
  await comments(page).getByRole('button', { name: 'Comment on the selected text' }).click();
  await comments(page).getByLabel('Comment', { exact: true }).fill(text);
  await comments(page).getByRole('button', { name: 'Start thread' }).click();
  await expect(page.getByRole('article', { name: `Thread on “${word}”` })).toBeVisible();
}

/** Propose another word for a word, from the Review drawer. */
async function proposeFor(page: Page, word: string, replacement: string) {
  await showReview(page);
  await selectWord(page, VISUAL, word);
  await changes(page).getByRole('button', { name: 'Propose a change here' }).click();
  await changes(page).getByLabel('Replace it with').fill(replacement);
  await changes(page).getByRole('button', { name: 'Propose', exact: true }).click();
  await expect(page.getByRole('article', { name: `Proposal to change “${word}”` })).toBeVisible();
}

type Asked = Record<string, unknown>;
/**
 * Stand in for the model: every question to the assistant is answered by `answer`, and kept in
 * the list returned. A proposal made from an answer ("action: propose") goes on to the server.
 */
async function fakeModel(page: Page, answer: (asked: Asked) => unknown) {
  const asked: Asked[] = [];
  await page.route(/\/projects\/[0-9a-f-]{36}\/assistant$/, async (route) => {
    const body = (route.request().postDataJSON() ?? {}) as Asked;
    if (body.action === 'propose') return route.continue();
    asked.push(body);
    await route.fulfill({ json: answer(body) });
  });
  return asked;
}

test('the drawer opens on Review or the Assistant, switches between them, and closes', async ({
  browser,
}) => {
  const { page, email } = await person(browser, 'drawer-tabs');
  await signInWithPaper(page, email, `Drawer ${run}`, [{ path: 'main.tex', text: MAIN }]);

  // Closed at first: the text and the PDF have the room.
  await expect(drawer(page)).toBeHidden();
  await expect(drawerToggle(page, 'review')).toHaveAttribute('aria-pressed', 'false');
  await expect(drawerToggle(page, 'assistant')).toHaveAttribute('aria-pressed', 'false');

  await openDrawer(page, 'review');
  await expect(page.getByRole('complementary', { name: 'Review' })).toBeVisible();
  await expect(comments(page)).toBeVisible();
  await expect(assistant(page)).toBeHidden();

  // The other pill switches the same drawer over.
  await drawerToggle(page, 'assistant').click();
  await expect(drawerToggle(page, 'assistant')).toHaveAttribute('aria-pressed', 'true');
  await expect(drawerToggle(page, 'review')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('complementary', { name: 'AI Assistant' })).toBeVisible();
  await expect(assistant(page)).toBeVisible();
  await expect(comments(page)).toBeHidden();

  // Pressed again, the pill closes the drawer; so does the drawer's own close button.
  await drawerToggle(page, 'assistant').click();
  await expect(drawer(page)).toBeHidden();
  await openDrawer(page, 'review');
  await drawer(page).getByRole('button', { name: 'Close drawer' }).click();
  await expect(drawer(page)).toBeHidden();

  // What was left open is open again after a reload.
  await openDrawer(page, 'assistant');
  await page.reload();
  await expect(assistant(page)).toBeVisible();
  await expect(drawerToggle(page, 'assistant')).toHaveAttribute('aria-pressed', 'true');
});

test("Review's All, Comments and Changes show only what they name, with their counts", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { page, email } = await person(browser, 'drawer-filter');
  await signInWithPaper(page, email, `Filter ${run}`, [{ path: 'main.tex', text: MAIN }]);
  await commentOn(page, 'forty', 'Median or tail?');
  await proposeFor(page, 'Nothing', 'Little');
  const show = drawer(page).getByRole('group', { name: 'Show' });
  await expect(show.getByRole('button', { name: /^Comments/ })).toContainText('1');
  await expect(show.getByRole('button', { name: /^Changes/ })).toContainText('1');
  await expect(drawer(page)).toContainText('2 open in this file');

  await showReview(page, 'Comments');
  await expect(comments(page)).toBeVisible();
  await expect(changes(page)).toBeHidden();
  await expect(page.getByRole('region', { name: 'Spelling and grammar' })).toBeHidden();

  await showReview(page, 'Changes');
  await expect(changes(page)).toBeVisible();
  await expect(comments(page)).toBeHidden();

  await showReview(page, 'Language');
  await expect(page.getByRole('region', { name: 'Spelling and grammar' })).toBeVisible();
  await expect(comments(page)).toBeHidden();
  await expect(changes(page)).toBeHidden();

  await showReview(page, 'All');
  await expect(comments(page)).toBeVisible();
  await expect(changes(page)).toBeVisible();
});

test('a click on a marked stretch of the text opens Review on its card', async ({ browser }) => {
  test.setTimeout(120_000);
  const { page, email } = await person(browser, 'drawer-marks');
  await signInWithPaper(page, email, `Marks ${run}`, [{ path: 'main.tex', text: MAIN }]);
  await commentOn(page, 'forty', 'Median or tail?');
  await proposeFor(page, 'Nothing', 'Little');
  const thread = page.getByRole('article', { name: 'Thread on “forty”' });
  const proposal = page.getByRole('article', { name: 'Proposal to change “Nothing”' });

  // The drawer is on the other list, then closed.
  await showReview(page, 'Changes');
  await drawer(page).getByRole('button', { name: 'Close drawer' }).click();
  await expect(drawer(page)).toBeHidden();

  // The comment's words: the drawer opens on Comments, with that thread marked.
  await page.locator(`${VISUAL} .thread-mark`).click();
  await expect(drawer(page)).toBeVisible();
  await expect(
    drawer(page)
      .getByRole('group', { name: 'Show' })
      .getByRole('button', { name: /^Comments/ }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(thread).toHaveAttribute('aria-current', 'true');
  await expect(thread).toBeInViewport();

  // The proposal's words: Changes, with that proposal marked.
  await page.locator(`${VISUAL} .proposal-mark`).click();
  await expect(
    drawer(page)
      .getByRole('group', { name: 'Show' })
      .getByRole('button', { name: /^Changes/ }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(proposal).toHaveAttribute('aria-current', 'true');
  await expect(proposal).toBeInViewport();
});

test('the menu over a selection comments, suggests, and asks the AI about it', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const owner = await person(browser, 'selmenu-owner');
  const reviewer = await person(browser, 'selmenu-reviewer');
  await signInWithPaper(owner.page, owner.email, `Selection ${run}`, [
    { path: 'main.tex', text: MAIN },
  ]);
  const { page } = owner;

  // Nothing selected, no menu. A word selected: the menu, by the words.
  await expect(menu(page)).toHaveCount(0);
  await selectWord(page, VISUAL, 'forty');
  await expect(menu(page)).toBeVisible();
  await expect(menu(page).getByRole('button', { name: 'Comment' })).toBeVisible();
  await expect(menu(page).getByRole('button', { name: 'Suggest' })).toBeVisible();
  // AI is off for this paper: no Ask AI.
  await expect(menu(page).getByRole('button', { name: 'Ask AI' })).toHaveCount(0);
  // Escape puts it away.
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
  // Until the words are selected again, the same words too: here selected with keys, put away,
  // and double-clicked. This double-click's two clicks come within a frame (a person's can, on a
  // busy page), so the editor never saw the caret the first one puts down: as far as it saw, the
  // selection did not change, and the menu stayed away (CI, run 47535084261). The keys keep this
  // double-click from being the third click of the one before, which ProseMirror counts within
  // 500 ms and 10 px and makes a paragraph of: the menu then came back for the paragraph.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  for (let i = 0; i < 'milliseconds'.length; i++) await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(() => page.evaluate(() => getSelection()!.toString())).toBe('milliseconds');
  await expect(menu(page)).toBeVisible();
  // Escape is for the words selected when it is pressed. The menu is told where the selection is
  // once a frame, and here it can still be the one for "millisecond", a key behind: put away for
  // that, it came back a frame later for "milliseconds" and stayed (#462's repeat job, run
  // 47545135983, 3 runs in 5).
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
  // And it stays away while they stay selected: the text without the keyboard and with it again
  // has the selection it had. Two frames, for the menu to have been told.
  await page.locator(VISUAL).blur();
  await page.locator(VISUAL).focus();
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  await expect.poll(() => page.evaluate(() => getSelection()!.toString())).toBe('milliseconds');
  await expect(menu(page)).toHaveCount(0);
  await selectWord(page, VISUAL, 'milliseconds');
  await expect(menu(page)).toBeVisible();

  // Comment: the Review drawer opens on Comments with the new comment's form, about the words.
  await selectWord(page, VISUAL, 'forty');
  await menu(page).getByRole('button', { name: 'Comment' }).click();
  await expect(comments(page)).toBeVisible();
  await expect(comments(page).locator('blockquote')).toHaveText('forty');
  await expect(comments(page).getByLabel('Comment', { exact: true })).toBeVisible();
  await expect(changes(page)).toBeHidden();
  await comments(page).getByLabel('Comment', { exact: true }).fill('From the menu.');
  await comments(page).getByRole('button', { name: 'Start thread' }).click();
  await expect(page.getByRole('article', { name: 'Thread on “forty”' })).toContainText(
    'From the menu.',
  );

  // Suggest: Changes, with the proposal's form holding the words.
  await selectWord(page, VISUAL, 'Nothing');
  await menu(page).getByRole('button', { name: 'Suggest' }).click();
  await expect(changes(page)).toBeVisible();
  await expect(changes(page).getByLabel('Replace it with')).toHaveValue('Nothing');
  await expect(comments(page)).toBeHidden();

  // With AI allowed, Ask AI opens the Assistant with the words attached, and sends nothing yet.
  await allowModel(page);
  const asked = await fakeModel(page, () => ({ reply: 'Fine.', edits: [], model: 'fake' }));
  await selectWord(page, VISUAL, 'edits');
  await menu(page).getByRole('button', { name: 'Ask AI' }).click();
  await expect(assistant(page)).toBeVisible();
  await expect(assistant(page).locator('.assistant-chip-selection')).toContainText('“edits”');
  await expect(assistant(page).getByLabel('Ask about your manuscript')).toBeFocused();
  expect(asked).toHaveLength(0);

  // A reviewer, who cannot edit, is offered Comment and Suggest too.
  await inviteAndJoin(page, reviewer.page, reviewer.email);
  await selectWord(reviewer.page, VISUAL, 'Latency');
  await expect(menu(reviewer.page).getByRole('button', { name: 'Comment' })).toBeVisible();
  await expect(menu(reviewer.page).getByRole('button', { name: 'Suggest' })).toBeVisible();
});

test('the Assistant answers, and its edit becomes a proposed change only when sent there', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const { page, email } = await person(browser, 'assistant-chat');
  await signInWithPaper(page, email, `Assistant ${run}`, [{ path: 'main.tex', text: MAIN }]);
  await allowModel(page);
  const fileId = fileIdOf(page);
  const asked = await fakeModel(page, (body) =>
    (body.history as unknown[]).length === 0
      ? {
          reply: 'The **median** is lower. With $n = 40$ samples the tail is noisy.',
          model: 'fake-model',
          edits: [
            {
              fileId,
              path: 'main.tex',
              before: 'below forty milliseconds',
              after: 'below thirty milliseconds',
              reason: 'The newer measurement.',
              flags: ['The numbers differ: forty → thirty.'],
            },
            {
              fileId,
              path: 'main.tex',
              before: 'Nothing else is claimed here.',
              after: 'Nothing more is claimed here.',
              reason: 'Reads better.',
              flags: [],
            },
          ],
        }
      : { reply: 'You are welcome.', model: 'fake-model', edits: [] },
  );
  await openDrawer(page, 'assistant');
  const box = assistant(page).getByLabel('Ask about your manuscript');
  await box.fill('Is forty the median?');
  await box.press('Enter');

  // The question went with the file it is about and the paper's outline, and no history yet.
  await expect.poll(() => asked.length).toBe(1);
  expect(asked[0]).toMatchObject({
    prompt: 'Is forty the median?',
    fileId,
    includeContext: true,
    history: [],
  });
  // The answer reads as Markdown with its maths drawn.
  const answer = assistant(page).locator('.assistant-msg-bot .assistant-markdown');
  await expect(answer.locator('strong')).toHaveText('median');
  await expect(answer.locator('.katex')).toHaveCount(1);
  // Each edit is a card with its words marked, and the one that changes a number says so.
  const numberCard = assistant(page).getByRole('article', { name: 'Suggested edit for main.tex' });
  await expect(numberCard).toHaveCount(2);
  const flagged = numberCard.filter({ hasText: 'Material change' });
  await expect(flagged).toHaveCount(1);
  await expect(flagged.locator('del')).toHaveText('forty');
  await expect(flagged.locator('ins')).toHaveText('thirty');
  await expect(flagged.getByRole('note')).toContainText('The numbers differ: forty → thirty.');
  // Nothing has changed in the paper.
  await expect(page.locator(VISUAL)).toContainText('below forty milliseconds');

  // Sent to Proposed Changes: a proposal from the AI, marked as more than wording.
  await flagged.getByRole('button', { name: 'Send to Proposed Changes' }).click();
  await expect(flagged.getByRole('button', { name: 'Proposed' })).toBeDisabled();
  await expect(page.locator(VISUAL)).toContainText('below forty milliseconds');
  await showReview(page, 'Changes');
  const proposal = page.getByRole('article', {
    name: 'Proposal to change “below forty milliseconds”',
  });
  await expect(proposal).toContainText('Proposed: below thirty milliseconds', { timeout: 15_000 });
  await expect(proposal).toContainText('This changes more than the wording.');
  await expect(proposal).toContainText('From an AI Review (fake-model');
  await expect(proposal).toContainText('Why: The newer measurement.');
  // Still only proposed: accepting it is the owner's choice, here.
  await proposal.getByRole('button', { name: 'Accept' }).click();
  await expect(page.locator(VISUAL)).toContainText('below thirty milliseconds');

  // A second question carries the conversation so far.
  await openDrawer(page, 'assistant');
  await box.fill('Thanks.');
  await assistant(page).getByRole('button', { name: 'Send message' }).click();
  await expect.poll(() => asked.length).toBe(2);
  expect(asked[1].history).toEqual([
    { role: 'user', content: 'Is forty the median?' },
    {
      role: 'assistant',
      content: 'The **median** is lower. With $n = 40$ samples the tail is noisy.',
    },
  ]);
  await expect(assistant(page)).toContainText('You are welcome.');
  // Cleared, the conversation starts again.
  await assistant(page).getByRole('button', { name: 'Clear conversation' }).click();
  await expect(assistant(page).locator('.assistant-msg')).toHaveCount(0);
});

test('Fix with AI on a build error opens the Assistant with the error attached', async ({
  browser,
}) => {
  test.setTimeout(240_000);
  const { page, email } = await person(browser, 'assistant-fix');
  const broken = MAIN.replace('Nothing else', '\\notacommand Nothing else');
  await signInWithPaper(page, email, `Fix ${run}`, [{ path: 'main.tex', text: broken }]);
  await allowModel(page);
  const asked = await fakeModel(page, () => ({
    reply: '`\\notacommand` is not defined.',
    model: 'fake-model',
    edits: [],
  }));

  // The failed build opens its diagnostics, each error with a Fix with AI button.
  const fix = page.getByRole('button', { name: 'Fix with AI' }).first();
  // The build that opening the file starts may already be done; if not, one is asked for.
  if (!(await fix.isVisible()))
    await page
      .getByRole('region', { name: 'PDF toolbar' })
      .getByRole('button', { name: 'Recompile', exact: true })
      .click({ timeout: 10_000 })
      .catch(() => {}); // busy compiling already
  await expect(fix).toBeVisible({ timeout: 150_000 });
  await fix.click();

  await expect(assistant(page)).toBeVisible();
  const chip = assistant(page).locator('.assistant-chip-error');
  await expect(chip).toContainText(/Undefined control sequence/i);
  const box = assistant(page).getByLabel('Ask about your manuscript');
  await expect(box).toHaveValue('Fix this compile error.');
  await expect(box).toBeFocused();
  // The quick action for it is offered now that there is an error.
  await expect(
    assistant(page).getByRole('button', { name: 'Fix compile error', exact: true }),
  ).toBeEnabled();
  await box.press('Enter');
  await expect.poll(() => asked.length).toBe(1);
  expect(asked[0].diagnostic).toMatchObject({ message: expect.stringMatching(/Undefined/i) });
  await expect(assistant(page)).toContainText('is not defined.');
  expect(asked[0].prompt).toBe('Fix this compile error.');
});

test('with AI off the Assistant sends nothing, and only the owner is offered Settings', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const owner = await person(browser, 'assistant-off-owner');
  const reviewer = await person(browser, 'assistant-off-reviewer');
  await signInWithPaper(owner.page, owner.email, `Off ${run}`, [{ path: 'main.tex', text: MAIN }]);
  const sent: Request[] = [];
  for (const page of [owner.page, reviewer.page])
    page.on('request', (r) => {
      if (/\/projects\/[0-9a-f-]{36}\/assistant$/.test(r.url())) sent.push(r);
    });

  await openDrawer(owner.page, 'assistant');
  const gate = assistant(owner.page).getByRole('region', { name: 'AI privacy setting' });
  await expect(gate).toContainText('AI assistance is off for this paper');
  await expect(gate).toContainText('No manuscript text');
  const box = assistant(owner.page).getByLabel('Ask about your manuscript');
  await expect(box).toBeDisabled();
  await expect(assistant(owner.page).getByRole('button', { name: 'Send message' })).toBeDisabled();
  for (const quick of await assistant(owner.page)
    .getByRole('group', { name: 'Quick actions' })
    .getByRole('button')
    .all())
    await expect(quick).toBeDisabled();
  // Forced, the form still sends nothing.
  await assistant(owner.page)
    .locator('form.assistant-composer')
    .evaluate((f: HTMLFormElement) => f.requestSubmit());

  // The owner is taken to the setting itself.
  await gate.getByRole('button', { name: 'Enable in Settings' }).click();
  const settings = owner.page.getByRole('dialog', { name: 'Project settings' });
  await expect(settings).toBeVisible();
  await expect(settings).toContainText('AI writing assistance');
  await owner.page.keyboard.press('Escape');

  // A reviewer is told whom to ask, and is offered no button.
  await inviteAndJoin(owner.page, reviewer.page, reviewer.email);
  await openDrawer(reviewer.page, 'assistant');
  const theirs = assistant(reviewer.page).getByRole('region', { name: 'AI privacy setting' });
  await expect(theirs).toContainText('Ask the paper owner to enable it in Settings.');
  await expect(theirs.getByRole('button')).toHaveCount(0);
  await expect(assistant(reviewer.page).getByLabel('Ask about your manuscript')).toBeDisabled();

  expect(sent).toHaveLength(0);
});
