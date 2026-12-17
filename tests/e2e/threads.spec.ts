// Comments about a stretch of text: started by a reviewer who cannot edit, answered by the
// owner, shown in the text, and kept when the text is deleted. Needs the services and the sync
// server.
import { type Browser, expect, type Page, test } from '@playwright/test';
import { connect } from '../../packages/server/src/db';
import {
  audit,
  emailedLink,
  MAIL,
  PAPER,
  person,
  run,
  selectWord,
  showSource,
  signIn,
  signInByEmail,
  typingSaved,
} from './helpers';
import {
  drawer,
  drawerToggle,
  importZip,
  zipOf,
  inviteAndJoin,
  paperId,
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
const VISUAL = PAPER;
/** How the Review drawer names a person: the part of their address before the @. */
const short = (email: string) => email.split('@')[0];
/** Open the reply form under a thread: it waits behind a compact `Reply` button. */
async function startReply(page: Page, thread: ReturnType<Page['getByRole']>, words: string) {
  await thread.getByRole('button', { name: 'Reply', exact: true }).click();
  await thread.getByLabel('Reply about “forty”').fill(words);
}

test('a reviewer starts a thread, the owner answers, and it outlives the text it was about', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const owner = await person(browser, 'thread-owner');
  const reviewer = await person(browser, 'thread-reviewer');
  await signInWithPaper(owner.page, owner.email, `Threads ${run}`, [
    { path: 'main.tex', text: MAIN },
  ]);
  // Joined, the reviewer lands in the editor of the paper's root file.
  await inviteAndJoin(owner.page, reviewer.page, reviewer.email);

  // The reviewer cannot type into the paper, but can select words in it and comment on them,
  // in the Review drawer.
  await showReview(reviewer.page);
  const theirs = reviewer.page.getByRole('region', { name: 'Comments' });
  await expect(theirs.getByText('No open threads on this file.')).toBeVisible();
  await theirs.getByRole('button', { name: 'Comment on the selected text' }).click();
  await expect(theirs.getByText('Select the text the comment is about first.')).toBeVisible();
  await selectWord(reviewer.page, VISUAL, 'forty');
  await theirs.getByRole('button', { name: 'Comment on the selected text' }).click();
  await expect(theirs.locator('blockquote')).toHaveText('forty');
  await theirs.getByLabel('Comment', { exact: true }).fill('Is that the median or the tail?');
  // People are offered by the short form of their address, with the whole of it as a title.
  await theirs.getByRole('checkbox', { name: short(owner.email) }).check();
  // Pressed twice at once, it starts one thread.
  await theirs.getByRole('button', { name: 'Start thread' }).evaluate((b: HTMLButtonElement) => {
    b.click();
    b.click();
  });
  const thread = (page: typeof owner.page) =>
    page.getByRole('article', { name: 'Thread on “forty”' });
  await expect(thread(reviewer.page)).toHaveCount(1);
  await expect(thread(reviewer.page)).toContainText('Is that the median or the tail?');
  await expect(thread(reviewer.page)).toContainText(`to ${short(owner.email)}`);

  // The words are marked in the text, where the reviewer reads it.
  await expect(reviewer.page.locator(`${VISUAL} .thread-mark`)).toHaveText('forty');

  // The owner is told by email where to look, and not what was said.
  const link = await emailedLink(owner.email, '#comments');
  await owner.page.goto(link);
  // The link opens the Review drawer on its own (its own test below); make sure it is shown.
  await showReview(owner.page);
  await expect(thread(owner.page)).toContainText('Is that the median or the tail?');
  // "Show in the text" selects the words the thread is about.
  await thread(owner.page).getByRole('button', { name: 'Show in the text' }).click();
  await expect.poll(() => owner.page.evaluate(() => getSelection()!.toString())).toBe('forty');
  // Who can be mentioned is listed once a reply is begun, and not under every thread before:
  // with many threads and many people that was a box for each person under each thread.
  await expect(thread(owner.page).getByRole('checkbox')).toHaveCount(0);
  // The reply box itself waits behind a compact Reply button.
  await expect(thread(owner.page).getByLabel('Reply about “forty”')).toHaveCount(0);
  await startReply(owner.page, thread(owner.page), 'The 95th percentile.');
  await expect(
    thread(owner.page).getByRole('checkbox', { name: short(reviewer.email) }),
  ).toBeVisible();
  await thread(owner.page).getByRole('button', { name: 'Reply', exact: true }).click();
  // Sent, the form folds away again behind its button.
  await expect(thread(owner.page).getByLabel('Reply about “forty”')).toHaveCount(0);
  await expect(
    thread(owner.page).getByRole('button', { name: 'Reply', exact: true }),
  ).toBeVisible();
  // The reviewer sees the answer without asking.
  await expect(thread(reviewer.page)).toContainText('The 95th percentile.', { timeout: 15_000 });

  // Marked in the source view too, and on the paper's page the thread is listed.
  await showSource(owner.page);
  await expect(owner.page.locator('.editor .cm-content .thread-mark')).toHaveText('forty');

  // The owner changes the word: the thread says its text has changed, and how it reads now.
  await selectWord(owner.page, '.editor .cm-content', 'forty');
  // Inside the word. (Typed against either end, it would stay outside the thread's text.)
  await owner.page.keyboard.press('ArrowLeft');
  for (let i = 0; i < 3; i++) await owner.page.keyboard.press('ArrowRight');
  await owner.page.keyboard.type('-');
  await typingSaved(owner.page);
  await expect(thread(owner.page)).toContainText('Changed since. It now reads: for-ty', {
    timeout: 15_000,
  });
  // The mark has grown with the word, without waiting for the server.
  await expect(owner.page.locator('.editor .cm-content .thread-mark')).toHaveText('for-ty');

  // Then cuts the sentence. The thread is kept, with the words it was about and their place.
  await selectWord(owner.page, '.editor .cm-content', 'Latency');
  await owner.page.keyboard.press('Home');
  await owner.page.keyboard.press('Shift+End');
  await owner.page.keyboard.press('Backspace');
  await typingSaved(owner.page);
  await expect(thread(owner.page)).toContainText('This text has been deleted.', {
    timeout: 15_000,
  });
  await expect(thread(owner.page)).toContainText('Latency stays below forty');
  await expect(thread(owner.page).getByRole('button', { name: 'Show in the text' })).toHaveCount(0);
  await expect(thread(owner.page)).toContainText('Is that the median or the tail?');

  await expect(owner.page.locator('.editor .thread-mark')).toHaveCount(0);

  // The words it was started on are written again, once: the thread can be attached to them,
  // and is marked there.
  await thread(owner.page).getByRole('button', { name: 'Attach to the same words again' }).click();
  await expect(owner.page.getByRole('region', { name: 'Comments' })).toContainText(
    'Those words are not in the file now.',
  );
  await owner.page.locator('.editor .cm-content').click();
  await owner.page.keyboard.press('ControlOrMeta+End');
  await owner.page.keyboard.type('% It was under forty, we think.');
  await typingSaved(owner.page);
  await thread(owner.page).getByRole('button', { name: 'Attach to the same words again' }).click();
  await expect(thread(owner.page)).not.toContainText('This text has been deleted.');
  await expect(owner.page.locator('.editor .cm-content .thread-mark')).toHaveText('forty');
  // The paper's overview lists what is still open.
  const paperPage = await owner.page.context().newPage();
  await paperPage.goto(`/projects/${paperId(owner.page)}/overview`);
  await expect(paperPage.getByRole('listitem').filter({ hasText: 'the latest by' })).toContainText(
    `main.tex: forty. 2 comments, the latest by ${owner.email}.`,
  );

  // The paper is downloaded with its review and imported again: the thread arrives with it,
  // under the names of the people who wrote it.
  const [download] = await Promise.all([
    paperPage.waitForEvent('download'),
    paperPage.getByRole('link', { name: 'ZIP with review data' }).click(),
  ]);
  await importZip(paperPage, (await download.path())!);
  const editorOfCopy = paperPage.url();
  await paperPage.goto(`/projects/${paperId(paperPage)}/overview`);
  await expect(
    paperPage.getByText(/Review data came with the archive: 1 thread and 0 proposed changes/),
  ).toBeVisible();
  await expect(paperPage.getByRole('listitem').filter({ hasText: 'the latest by' })).toContainText(
    `main.tex: forty. 2 comments, the latest by ${owner.email}.`,
  );
  await paperPage.goto(editorOfCopy);
  await expect(paperPage.getByRole('article', { name: 'Thread on “forty”' })).toContainText(
    short(reviewer.email),
  );
  await paperPage.close();

  // Resolved, it moves out of the way but is not gone.
  await thread(owner.page).getByRole('button', { name: 'Resolve' }).click();
  const mine = owner.page.getByRole('region', { name: 'Comments' });
  await expect(mine.getByText('No open threads on this file.')).toBeVisible();
  await mine.getByText('Resolved (1)').click();
  await expect(thread(owner.page)).toContainText('The 95th percentile.');
  await thread(owner.page).getByRole('button', { name: 'Open again' }).click();

  // A thread resolved by one person while another is part-way through a reply to it: the
  // reply is not thrown away. The thread stays where it was for its writer and says what
  // happened, and the reply can still be sent.
  await expect(thread(reviewer.page).getByRole('button', { name: 'Resolve' })).toBeVisible({
    timeout: 15_000,
  });
  await startReply(reviewer.page, thread(reviewer.page), 'Thank you, that settles it.');
  await thread(owner.page).getByRole('button', { name: 'Resolve' }).click();
  await expect(thread(reviewer.page)).toContainText(
    'This thread was resolved while you were writing. Your reply can still be sent.',
    { timeout: 15_000 },
  );
  await expect(thread(reviewer.page).getByLabel('Reply about “forty”')).toHaveValue(
    'Thank you, that settles it.',
  );
  await audit(reviewer.page, 'a thread resolved under a reply being written');
  await thread(reviewer.page).getByRole('button', { name: 'Reply', exact: true }).click();
  // Sent, the thread goes where resolved threads go, with the reply in it.
  await expect(theirs.getByText('No open threads on this file.')).toBeVisible();
  await theirs.getByText('Resolved (1)').click();
  await expect(thread(reviewer.page)).toContainText('Thank you, that settles it.');
});

/** The texts of the mention emails sent to an address, once there are `count` of them. */
async function mentionMails(to: string, count: number): Promise<string[]> {
  for (let i = 0; i < 60; i++) {
    const found = await (
      await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:${to} subject:mentioned`)}`)
    ).json();
    const texts: string[] = await Promise.all(
      (found.messages ?? []).map(
        async (m: { ID: string }) =>
          ((await (await fetch(`${MAIL}/api/v1/message/${m.ID}`)).json()) as { Text: string }).Text,
      ),
    );
    if (texts.length >= count) return texts;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`fewer than ${count} mention emails reached ${to}`);
}

test('a thread survives a deletion that is undone, for everyone and after a reload', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const owner = await person(browser, 'undo-owner');
  const reviewer = await person(browser, 'undo-reviewer');
  await signInWithPaper(owner.page, owner.email, `Undo ${run}`, [{ path: 'main.tex', text: MAIN }]);
  // Joined, the reviewer lands in the editor of the paper's root file.
  await inviteAndJoin(owner.page, reviewer.page, reviewer.email);
  await showReview(reviewer.page);
  const theirs = reviewer.page.getByRole('region', { name: 'Comments' });
  await selectWord(reviewer.page, VISUAL, 'forty');
  await theirs.getByRole('button', { name: 'Comment on the selected text' }).click();
  await theirs.getByLabel('Comment', { exact: true }).fill('Median or tail?');
  await theirs.getByRole('button', { name: 'Start thread' }).click();
  const thread = (page: typeof owner.page) =>
    page.getByRole('article', { name: 'Thread on “forty”' });
  await expect(thread(reviewer.page)).toContainText('Median or tail?');

  await owner.page.goto(reviewer.page.url());
  await showReview(owner.page);
  await expect(thread(owner.page)).toContainText('Median or tail?');
  await showSource(owner.page);
  const mark = '.editor .cm-content .thread-mark';
  await expect(owner.page.locator(mark)).toHaveText('forty');

  // The owner deletes the commented line by mistake, and it is saved.
  await selectWord(owner.page, '.editor .cm-content', 'Latency');
  await owner.page.keyboard.press('Home');
  await owner.page.keyboard.press('Shift+End');
  await owner.page.keyboard.press('Backspace');
  await typingSaved(owner.page);
  await expect(thread(owner.page)).toContainText('This text has been deleted.', {
    timeout: 15_000,
  });
  // Then undoes it, and that is saved too.
  await owner.page.keyboard.press('ControlOrMeta+z');
  await typingSaved(owner.page);
  await expect(thread(owner.page)).not.toContainText('This text has been deleted.', {
    timeout: 15_000,
  });
  await expect(thread(owner.page).getByRole('button', { name: 'Show in the text' })).toBeVisible();

  // The other person sees it marked, and so does everyone after a reload.
  await expect(reviewer.page.locator(`${VISUAL} .thread-mark`)).toHaveText('forty', {
    timeout: 20_000,
  });
  // While the comments are still on their way, the header keeps the server's count, not 0.
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  await reviewer.page.route(/\/projects\/[^/]+\/threads\?file=/, async (r) => {
    await held;
    await r.continue();
  });
  const asked = reviewer.page.waitForRequest(/\/projects\/[^/]+\/threads\?file=/);
  await reviewer.page.reload();
  await asked;
  await expect(drawer(reviewer.page)).toContainText('No open proposals on this file.');
  await expect(drawerToggle(reviewer.page, 'review')).toHaveAccessibleName('Review (1)');
  release();
  await expect(reviewer.page.locator(`${VISUAL} .thread-mark`)).toHaveText('forty');
  await expect(thread(reviewer.page)).not.toContainText('This text has been deleted.');
  await reviewer.page.unroute(/\/projects\/[^/]+\/threads\?file=/);
  await owner.page.reload();
  await showSource(owner.page);
  await expect(owner.page.locator(mark)).toHaveText('forty');
  await expect(thread(owner.page).getByRole('button', { name: 'Show in the text' })).toBeVisible();
});

/**
 * Two threads mentioning the owner, the second resolved, on a paper whose name has line breaks:
 * the links of the two mention emails, and a check that a page shows the thread a link names.
 */
async function mentionLinks(browser: Browser, ownerTag = 'link-owner') {
  const owner = await person(browser, ownerTag);
  const reviewer = await person(browser, 'link-reviewer');
  await signInWithPaper(owner.page, owner.email, `Links ${run}`, [
    { path: 'main.tex', text: MAIN },
  ]);
  // Joined, the reviewer lands in the editor of the paper's root file.
  await inviteAndJoin(owner.page, reviewer.page, reviewer.email);

  // A paper made before names were checked can have a line break in its name. What is in the
  // name must not become lines of the email.
  const projectId = owner.page.url().split('/projects/')[1].split(/[/?#]/)[0];
  const pool = connect(
    process.env.DATABASE_URL ?? 'postgres://paperweave:paperweave@localhost:5432/paperweave',
  );
  try {
    await pool.query('update projects set name = $2 where id = $1', [
      projectId,
      'Line one\nLine two\nBcc: someone@example.org',
    ]);
  } finally {
    await pool.end();
  }

  // The reviewer comments on two places, mentioning the owner each time, and resolves the second.
  await showReview(reviewer.page);
  const panel = reviewer.page.getByRole('region', { name: 'Comments' });
  for (const word of ['forty', 'edits']) {
    await selectWord(reviewer.page, VISUAL, word);
    await panel.getByRole('button', { name: 'Comment on the selected text' }).click();
    await panel.getByLabel('Comment', { exact: true }).fill(`About ${word}.`);
    await panel.getByRole('checkbox', { name: short(owner.email) }).check();
    await panel.getByRole('button', { name: 'Start thread' }).click();
    await expect(reviewer.page.getByRole('article', { name: `Thread on “${word}”` })).toBeVisible();
  }
  await reviewer.page
    .getByRole('article', { name: 'Thread on “edits”' })
    .getByRole('button', { name: 'Resolve' })
    .click();
  await expect(panel.getByText('Resolved (1)')).toBeVisible();

  const texts = await mentionMails(owner.email, 2);
  const links = texts.map((t) => /https?:\/\/\S+/.exec(t)![0]);
  for (const t of texts) {
    // On one line, and with nothing of what was written.
    expect(t).toContain('on the paper "Line one Line two Bcc: someone@example.org"');
    expect(t).not.toMatch(/^Bcc:/m);
    expect(t).not.toContain('About ');
  }
  for (const l of links)
    expect(l).toMatch(/\/files\/[0-9a-f-]{36}\?thread=[0-9a-f-]{36}#comments$/);

  // Which link is which: the thread each names, found by opening the file as the reviewer.
  await panel.getByText('Resolved (1)').click();
  const resolvedId = await reviewer.page
    .getByRole('article', { name: 'Thread on “edits”' })
    .getAttribute('id')
    .then((id) => id!.replace('thread-', ''));
  const openId = await reviewer.page
    .getByRole('article', { name: 'Thread on “forty”' })
    .getAttribute('id')
    .then((id) => id!.replace('thread-', ''));
  const linkTo = (id: string) => links.find((l) => l.includes(`thread=${id}`))!;
  expect(linkTo(resolvedId)).toBeTruthy();
  expect(linkTo(openId)).toBeTruthy();

  const marked = (page: Page, word: string) =>
    page.getByRole('article', { name: `Thread on “${word}”` });
  const seen = async (page: Page, word: string, id: string) => {
    await expect(page).toHaveURL(new RegExp(`thread=${id}`));
    // The drawer is shown (the link opens it on its own: its own test below), and the thread it
    // names is the one marked and scrolled to.
    await showReview(page);
    await expect(marked(page, word)).toHaveAttribute('aria-current', 'true', { timeout: 30_000 });
    await expect(marked(page, word)).toBeInViewport();
    await expect(marked(page, word)).toHaveCSS('outline-style', 'solid');
    // And only that one.
    await expect(page.locator('article[aria-current=true]')).toHaveCount(1);
  };

  return { owner, linkTo, openId, resolvedId, seen };
}

test('the link in a mention email opens the comment it is about, resolved or not', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const { owner, linkTo, openId, resolvedId, seen } = await mentionLinks(browser);

  // Signed in already: the same, with no sign-in in between.
  await owner.page.goto(linkTo(openId));
  await seen(owner.page, 'forty', openId);
  await owner.page.goto(linkTo(resolvedId));
  await seen(owner.page, 'edits', resolvedId);
  await expect(owner.page.locator('details[open]')).toContainText('Resolved (1)');

  // A thread that is gone: the panel says so.
  await owner.page.goto(linkTo(openId).replace(openId, '00000000-0000-4000-8000-000000000000'));
  await expect(owner.page.getByRole('region', { name: 'Comments' })).toContainText(
    'The comment this link was about is no longer here.',
  );
  await expect(owner.page.locator('article[aria-current=true]')).toHaveCount(0);
});

test('the link in a mention email survives signing in first', async ({ browser }) => {
  test.setTimeout(180_000);
  // An owner of its own: sign-in links to one address come three in a burst (SIGN_IN_BURST,
  // packages/server/src/auth.ts), and this test asks for three. Shared with the test above, the
  // address had already had one, and the third here was refused.
  const tag = 'link-signed-out-owner';
  const { owner, linkTo, openId, resolvedId, seen } = await mentionLinks(browser, tag);

  // Signed out: the link goes through sign-in and arrives at the marked thread.
  const guest = await person(browser, tag);
  await guest.page.goto(linkTo(openId));
  await expect(guest.page).toHaveURL(/\/sign-in\?next=.*thread%3D/);
  await signInByEmail(guest.page, owner.email);
  await seen(guest.page, 'forty', openId);

  // The resolved one: the list of resolved threads is opened for it.
  const resolved = await person(browser, tag);
  await resolved.page.goto(linkTo(resolvedId));
  await signInByEmail(resolved.page, owner.email);
  await seen(resolved.page, 'edits', resolvedId);
  await expect(resolved.page.locator('details[open]')).toContainText('Resolved (1)');
});

test('the link in a mention email opens the Review drawer on its thread', async ({ browser }) => {
  const owner = await person(browser, 'drawer-link-owner');
  await signInWithPaper(owner.page, owner.email, `Drawer link ${run}`, [
    { path: 'main.tex', text: MAIN },
  ]);
  await showReview(owner.page);
  await selectWord(owner.page, VISUAL, 'forty');
  const panel = owner.page.getByRole('region', { name: 'Comments' });
  await panel.getByRole('button', { name: 'Comment on the selected text' }).click();
  await panel.getByLabel('Comment', { exact: true }).fill('Median or tail?');
  await panel.getByRole('button', { name: 'Start thread' }).click();
  const thread = owner.page.getByRole('article', { name: 'Thread on “forty”' });
  const id = (await thread.getAttribute('id'))!.replace('thread-', '');
  // A fresh window, as an email's reader has: the drawer was never opened there.
  const reader = await owner.page.context().browser()!.newContext();
  await reader.addCookies(await owner.page.context().cookies());
  const page = await reader.newPage();
  await page.goto(`${owner.page.url()}?thread=${id}#comments`);
  await expect(drawer(page)).toBeVisible();
  await expect(page.getByRole('article', { name: 'Thread on “forty”' })).toHaveAttribute(
    'aria-current',
    'true',
  );
  await reader.close();
});

test('a comment is changed by its author and deleted by its author or the owner, on both pages', async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const owner = await person(browser, 'change-owner');
  const reviewer = await person(browser, 'change-reviewer');
  await signInWithPaper(owner.page, owner.email, `Changes ${run}`, [
    { path: 'main.tex', text: MAIN },
  ]);
  // Joined, the reviewer lands in the editor of the paper's root file.
  await inviteAndJoin(owner.page, reviewer.page, reviewer.email);

  // The reviewer comments on a word; the owner answers.
  await showReview(reviewer.page);
  const theirs = reviewer.page.getByRole('region', { name: 'Comments' });
  await selectWord(reviewer.page, VISUAL, 'forty');
  await theirs.getByRole('button', { name: 'Comment on the selected text' }).click();
  await theirs.getByLabel('Comment', { exact: true }).fill('Is that the mean?');
  await theirs.getByRole('button', { name: 'Start thread' }).click();
  const thread = (page: typeof owner.page) =>
    page.getByRole('article', { name: 'Thread on “forty”' });
  const comment = (page: typeof owner.page, words: string) =>
    thread(page).locator('ol > li').filter({ hasText: words });
  await expect(reviewer.page.locator(`${VISUAL} .thread-mark`)).toHaveText('forty');
  await showReview(owner.page);
  await expect(comment(owner.page, 'Is that the mean?')).toBeVisible({ timeout: 15_000 });
  await startReply(owner.page, thread(owner.page), 'The tail.');
  await thread(owner.page).getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(comment(reviewer.page, 'The tail.')).toBeVisible({ timeout: 15_000 });

  // Who is offered what: each person may edit their own words; the owner may delete both.
  await expect(
    comment(reviewer.page, 'Is that the mean?').getByRole('button', { name: 'Edit' }),
  ).toBeVisible();
  await expect(comment(reviewer.page, 'The tail.').getByRole('button')).toHaveCount(0);
  await expect(
    comment(owner.page, 'Is that the mean?').getByRole('button', { name: 'Edit' }),
  ).toHaveCount(0);
  await expect(
    comment(owner.page, 'Is that the mean?').getByRole('button', { name: 'Delete' }),
  ).toBeVisible();
  await expect(
    comment(owner.page, 'The tail.').getByRole('button', { name: 'Edit' }),
  ).toBeVisible();

  // The reviewer changes their comment with the keyboard alone; the owner sees it, marked.
  await comment(reviewer.page, 'Is that the mean?').getByRole('button', { name: 'Edit' }).focus();
  await reviewer.page.keyboard.press('Enter');
  await expect(theirs.getByLabel('Your comment')).toBeFocused();
  await expect(theirs.getByLabel('Your comment')).toHaveValue('Is that the mean?');
  await reviewer.page.keyboard.press('ControlOrMeta+A');
  await reviewer.page.keyboard.type('Is that the median?');
  await audit(reviewer.page, 'a comment being changed');
  await reviewer.page.keyboard.press('Tab');
  await expect(theirs.getByRole('button', { name: 'Save' })).toBeFocused();
  await reviewer.page.keyboard.press('Enter');
  await expect(comment(reviewer.page, 'Is that the median?')).toContainText('(changed)');
  await expect(comment(owner.page, 'Is that the median?')).toContainText('(changed)', {
    timeout: 15_000,
  });
  await expect(comment(owner.page, 'The tail.')).not.toContainText('(changed)');

  // The owner resolves the thread while the reviewer has the form open: the form stays, with
  // the words in it, and they can still be saved.
  await comment(reviewer.page, 'Is that the median?').getByRole('button', { name: 'Edit' }).click();
  await theirs.getByLabel('Your comment').fill('Is that the median, then?');
  await thread(owner.page).getByRole('button', { name: 'Resolve' }).click();
  await expect(thread(reviewer.page)).toContainText(
    'This thread was resolved while you were changing a comment. What you wrote can still be saved.',
    { timeout: 15_000 },
  );
  await expect(theirs.getByLabel('Your comment')).toHaveValue('Is that the median, then?');
  await theirs.getByRole('button', { name: 'Save' }).click();
  await theirs.getByText('Resolved (1)').click();
  await expect(comment(reviewer.page, 'Is that the median, then?')).toBeVisible();
  await owner.page.getByRole('region', { name: 'Comments' }).getByText('Resolved (1)').click();
  await thread(owner.page).getByRole('button', { name: 'Open again' }).click();
  await expect(thread(reviewer.page).getByRole('button', { name: 'Resolve' })).toBeVisible({
    timeout: 15_000,
  });

  // The reviewer adds a reply and takes it back: asked once, kept if declined, gone on both pages.
  await startReply(reviewer.page, thread(reviewer.page), 'Sorry, wrong thread.');
  await thread(reviewer.page).getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(comment(owner.page, 'Sorry, wrong thread.')).toBeVisible({ timeout: 15_000 });
  const wrong = comment(reviewer.page, 'Sorry, wrong thread.');
  await wrong.getByRole('button', { name: 'Delete' }).click();
  await expect(wrong).toContainText('Delete this comment for everyone?');
  await audit(reviewer.page, 'a comment about to be deleted');
  await wrong.getByRole('button', { name: 'Keep it' }).click();
  await expect(wrong.getByRole('button', { name: 'Delete', exact: true })).toBeVisible();
  await wrong.getByRole('button', { name: 'Delete', exact: true }).click();
  await wrong.getByRole('button', { name: 'Delete it' }).click();
  await expect(comment(reviewer.page, 'Sorry, wrong thread.')).toHaveCount(0);
  await expect(comment(owner.page, 'Sorry, wrong thread.')).toHaveCount(0, { timeout: 15_000 });

  // A comment deleted while its author is changing it: the form goes, and they are told.
  await comment(reviewer.page, 'Is that the median, then?')
    .getByRole('button', { name: 'Edit' })
    .click();
  await comment(owner.page, 'Is that the median, then?')
    .getByRole('button', { name: 'Delete' })
    .click();
  await comment(owner.page, 'Is that the median, then?')
    .getByRole('button', { name: 'Delete it' })
    .click();
  await expect(theirs).toContainText('The comment you were changing has been deleted.', {
    timeout: 15_000,
  });
  await expect(theirs.getByLabel('Your comment')).toHaveCount(0);

  // The last comment goes: so does the thread, and its mark in the text, on both pages.
  await comment(owner.page, 'The tail.').getByRole('button', { name: 'Delete' }).click();
  await comment(owner.page, 'The tail.').getByRole('button', { name: 'Delete it' }).click();
  await expect(thread(owner.page)).toHaveCount(0);
  await expect(owner.page.locator(`${VISUAL} .thread-mark`)).toHaveCount(0);
  await expect(thread(reviewer.page)).toHaveCount(0, { timeout: 15_000 });
  await expect(reviewer.page.locator(`${VISUAL} .thread-mark`)).toHaveCount(0);
  await expect(theirs.getByText('No open threads on this file.')).toBeVisible();
});

test('Resolve refuses a thread someone wrote in after it was drawn', async ({ browser }) => {
  test.setTimeout(150_000);
  const owner = await person(browser, 'seen-owner');
  const reviewer = await person(browser, 'seen-reviewer');
  await signInWithPaper(owner.page, owner.email, `Seen ${run}`, [{ path: 'main.tex', text: MAIN }]);
  // Joined, the reviewer lands in the editor of the paper's root file.
  await inviteAndJoin(owner.page, reviewer.page, reviewer.email);

  await showReview(reviewer.page);
  await showReview(owner.page);
  const theirs = reviewer.page.getByRole('region', { name: 'Comments' });
  const mine = owner.page.getByRole('region', { name: 'Comments' });
  const thread = (page: typeof owner.page) =>
    page.getByRole('article', { name: 'Thread on “forty”' });
  await selectWord(reviewer.page, VISUAL, 'forty');
  await theirs.getByRole('button', { name: 'Comment on the selected text' }).click();
  await theirs.getByLabel('Comment', { exact: true }).fill('Is this measured?');
  await theirs.getByRole('button', { name: 'Start thread' }).click();
  await expect(thread(owner.page)).toContainText('Is this measured?', { timeout: 15_000 });

  // The owner's page can no longer read the threads, so what it shows stays as it was drawn.
  await owner.page.route(/\/projects\/[^/]+\/threads\?file=/, (r) => r.abort());
  await startReply(reviewer.page, thread(reviewer.page), 'Wait: the number is wrong.');
  // The unsent draft in the reply box is part of the thread's text, so the words alone do not
  // show that the server has the reply: wait for the POST that saves it to be answered.
  const saved = reviewer.page.waitForResponse(
    (r) => r.request().method() === 'POST' && /\/threads\/[0-9a-f-]+$/.test(r.url()) && r.ok(),
  );
  await thread(reviewer.page).getByRole('button', { name: 'Reply', exact: true }).click();
  await saved;
  await expect(thread(reviewer.page)).toContainText('Wait: the number is wrong.');
  await expect(thread(owner.page)).not.toContainText('Wait: the number is wrong.');

  const resolve = thread(owner.page).getByRole('button', { name: 'Resolve' });
  await resolve.click();
  await expect(mine).toContainText('after you last saw it');
  await expect(resolve).toBeFocused();
  await expect(owner.page.getByText('Resolved (')).toHaveCount(0);
  await reviewer.page.waitForTimeout(6000);
  await expect(thread(reviewer.page).getByRole('button', { name: 'Resolve' })).toBeVisible();
  await expect(reviewer.page.getByText('Resolved (1)')).toHaveCount(0);
  await audit(owner.page, 'a resolve refused because the thread changed');

  // Read again, the owner sees the reply, and resolving then goes through.
  await owner.page.unroute(/\/projects\/[^/]+\/threads\?file=/);
  await expect(thread(owner.page)).toContainText('Wait: the number is wrong.', {
    timeout: 30_000,
  });
  await thread(owner.page).getByRole('button', { name: 'Resolve' }).click();
  await expect(mine).toContainText('Thread resolved.');
  await expect(mine.getByText('Resolved (1)')).toBeVisible();
  await expect(theirs.getByText('Resolved (1)')).toBeVisible({ timeout: 15_000 });
});

test('"Show in the text" pressed before the file has arrived waits for it, and never says the text is gone', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const owner = await person(browser, 'early-owner');
  const zip = await zipOf(`Early ${run}`, [{ path: 'main.tex', text: MAIN }]);
  await owner.page.goto('/sign-in');
  await signIn(owner.page, owner.email);
  await importZip(owner.page, zip);
  await showReview(owner.page);
  const panel = owner.page.getByRole('region', { name: 'Comments' });
  await selectWord(owner.page, VISUAL, 'forty');
  await panel.getByRole('button', { name: 'Comment on the selected text' }).click();
  await panel.getByLabel('Comment', { exact: true }).fill('Median or tail?');
  await panel.getByRole('button', { name: 'Start thread' }).click();
  const thread = owner.page.getByRole('article', { name: 'Thread on “forty”' });
  await expect(thread).toBeVisible();

  // The page is opened again with the sync connection held back: the thread is listed, but the
  // editor has no text yet.
  let release!: () => void;
  const released = new Promise<void>((r) => (release = r));
  await owner.page.route('**/api/sync-ticket**', async (route) => {
    await released;
    await route.continue();
  });
  await owner.page.reload();
  await expect(thread).toBeVisible();
  await thread.getByRole('button', { name: 'Show in the text' }).click();
  await owner.page.waitForTimeout(500);
  await expect(panel).not.toContainText('no longer in the file');
  release();

  // Once the text is here the words are selected, and the message never showed.
  await expect.poll(() => owner.page.evaluate(() => getSelection()!.toString())).toBe('forty');
  await expect(panel).not.toContainText('no longer in the file');
});
