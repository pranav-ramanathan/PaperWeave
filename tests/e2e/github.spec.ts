// GitHub sync in the browser (PLAN.md section 2.7, slice 8), against the fake GitHub this run
// starts (scripts/fake-github.ts; tests/e2e/github.ts). An owner links a paper from its menu and
// merges what was on GitHub, pushes, pulls again and is told "Pull first"; who may do what, each
// with their own GitHub account's rights; the line on the history page. The web app sends
// the browser to github.com as a deployment does, and the test's browser answers for it from the
// fake: nothing reaches the real GitHub. Everything is behind `GITHUB_SYNC`, which needs versions:
// with VERSIONS=0 none of this exists, and none of these tests is declared.
import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import {
  audit,
  emailedLink,
  joinPaper,
  newPaper as createPaper,
  person,
  showSource,
  signIn,
  sticksOut,
  typingSaved,
} from './helpers';
import {
  githubAccount,
  githubCommit,
  githubHead,
  githubInstall,
  githubLog,
  githubRead,
  githubRepo,
  githubSignIn,
  githubUser,
} from './github';

type Person = Awaited<ReturnType<typeof person>>;
const ON = process.env.VERSIONS?.trim() !== '0';

// What is on GitHub when the paper is linked: a main.tex that is not the paper's (the one
// conflict of the first pull), and a file the paper does not have.
const ON_GITHUB = {
  'main.tex':
    '\\documentclass{article}\n\\begin{document}\nThis text was written on GitHub.\n\\end{document}\n',
  'notes.tex': '% notes kept on GitHub\n',
};
const MERGE = /\/projects\/[0-9a-f-]{36}\/versions\/[0-9a-f-]{36}\/merge$/;
const said = (page: Page) => page.locator('.merge-said [role=status], .merge-said [role=alert]');
const into = (page: Page) => page.getByRole('button', { name: 'Merge into main', exact: true });
const conflict = (page: Page) => page.getByRole('group', { name: /^Conflict 1 of 1: main\.tex/ });
const heading = (page: Page, sha: string) =>
  page.getByRole('heading', { level: 1, name: `Changes from GitHub, commit ${sha.slice(0, 7)}` });
/** The page's own controls: the app bar has the theme's, which everyone has. */
const sheet = (page: Page) => page.locator('.sheet');

/** A paper made from the article template, as its owner sees it: the address of the paper. */
async function newPaper(owner: Person) {
  await owner.page.goto('/sign-in');
  await signIn(owner.page, owner.email);
  const id = await createPaper(owner.page, `GitHub ${Date.now().toString(36)}`, 'article');
  return `${new URL(owner.page.url()).origin}/projects/${id}`;
}

async function invite(owner: Person, paper: string, guest: Person, role: string) {
  await owner.page.goto(`${paper}/overview`);
  await owner.page.getByLabel('Their email address').fill(guest.email);
  await owner.page.getByLabel('Their role').selectOption(role);
  await owner.page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(owner.page.getByRole('status')).toContainText(guest.email);
  await guest.page.goto(await emailedLink(guest.email, '/invitations/'));
  await signIn(guest.page, guest.email);
  await joinPaper(guest.page);
  await expect(guest.page.getByText(/You are an? /)).toBeVisible();
}

/** Everything a page of this browser is refused by its content policy, as the browser reports it. */
async function refused(context: BrowserContext) {
  const seen: string[] = [];
  await context.exposeBinding('__refused', (_source, what: string) => void seen.push(what));
  await context.addInitScript(() =>
    document.addEventListener('securitypolicyviolation', (e) =>
      (window as unknown as { __refused(what: string): void }).__refused(
        `${e.violatedDirective}: ${e.blockedURI}`,
      ),
    ),
  );
  return seen;
}

/**
 * On the paper's GitHub page, as its owner: Link to GitHub, the trip to GitHub and back, the
 * repository chosen, Link, the trip again, and the page the browser lands on: the merge of what
 * was on GitHub.
 */
async function link(page: Page, repo: string) {
  await sheet(page).getByRole('button', { name: 'Link to GitHub', exact: true }).click();
  // GitHub authorises without asking and sends the browser back; the list comes when gitsync has it.
  await expect(page).toHaveURL(/\/github\?job=[0-9a-f-]{36}$/, { timeout: 30_000 });
  await expect(page.getByLabel('Repository')).toBeVisible({ timeout: 30_000 });
  await page.getByLabel('Repository').selectOption({ label: repo });
  await expect(page.getByLabel('Branch')).toHaveValue('main');
  await sheet(page).getByRole('button', { name: 'Link', exact: true }).click();
  await page.waitForURL(MERGE, { timeout: 60_000 });
}

const source = (page: Page) => page.locator('.editor .cm-content');
const editorStatus = (page: Page) =>
  page.getByRole('region', { name: /^Editor for/ }).getByRole('status');

/** The text of a paper's file, in the editor's source view. */
async function textOf(page: Page, paper: string, file = 'main.tex') {
  await page.goto(`${paper}/overview`);
  await page.getByRole('link', { name: file }).first().click();
  await showSource(page);
  return source(page);
}

/** Type at the end of the paper's main.tex, and let it save. */
async function typeAtEnd(page: Page, paper: string, text: string) {
  await textOf(page, paper);
  await expect(editorStatus(page)).toHaveText('All edits saved.');
  await source(page).click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type(text);
  await typingSaved(page);
}

/**
 * On the paper's GitHub page: say what changed and press Push. The browser goes to GitHub and
 * comes back to the page, which watches the push until it has ended.
 */
async function push(page: Page, paper: string, message: string) {
  await page.goto(`${paper}/github`);
  await page.getByLabel('What changed').fill(message);
  await sheet(page).getByRole('button', { name: 'Push', exact: true }).click();
  await expect(page).toHaveURL(/\/github\?job=[0-9a-f-]{36}$/, { timeout: 30_000 });
}
const pushed = (page: Page) => page.getByText(/^Pushed revision \d+ as [0-9a-f]{7}\.$/);
/** The requests about a repository that wrote to it. */
const writes = async (repo: string) =>
  (await githubLog(`/repos/${repo}/`)).filter((r) => r.method !== 'GET');
const noreply = (user: { id: number; login: string }) =>
  `${user.id}+${user.login}@users.noreply.github.com`;

if (ON) {
  test(
    'GitHub: an owner links a paper from its menu, decides the first pull in one choice, and the paper is in step',
    { tag: '@a11y' },
    async ({ browser }) => {
      test.setTimeout(300_000);
      const owner = await person(browser, 'github-owner');
      const { page } = owner;
      const violations = await refused(page.context());
      const paper = await newPaper(owner);
      const { repo, user } = await githubAccount(page.context(), 'ada', ON_GITHUB, {
        name: 'Ada Example',
      });
      const commit = (await githubHead(repo))!;
      const sha = commit.slice(0, 7);

      // From the editor: the paper's menu has GitHub, which opens the paper's GitHub page.
      await page.getByRole('button', { name: 'Menu', exact: true }).click();
      await page.getByRole('menuitem', { name: 'GitHub', exact: true }).click();
      await expect(page).toHaveURL(`${paper}/github`);
      await expect(page.getByRole('heading', { level: 1, name: 'GitHub' })).toBeVisible();
      await expect(
        page.getByText(/^This paper is not linked to GitHub\. Link it to/),
      ).toBeVisible();
      await audit(page, 'the GitHub page of a paper that is not linked');
      await page.setViewportSize({ width: 320, height: 640 });
      expect(await sticksOut(page)).toEqual([]);
      await page.setViewportSize({ width: 1280, height: 720 });

      // Link: to GitHub and back twice (the list of repositories, then the link itself), and the
      // browser lands on the merge of what was on GitHub.
      await sheet(page).getByRole('button', { name: 'Link to GitHub', exact: true }).click();
      await expect(page.getByLabel('Repository')).toBeVisible({ timeout: 30_000 });
      await audit(page, 'the GitHub page with the form to link');
      await page.setViewportSize({ width: 320, height: 640 });
      expect(await sticksOut(page)).toEqual([]);
      await audit(page, 'the form to link at 320 px');
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.getByLabel('Repository').selectOption({ label: repo });
      await expect(page.getByLabel('Branch')).toHaveValue('main');
      await sheet(page).getByRole('button', { name: 'Link', exact: true }).click();
      await page.waitForURL(MERGE, { timeout: 60_000 });

      // The merge screen says where the changes are from, and names the commit, linked to GitHub.
      await expect(heading(page, commit)).toBeVisible();
      await expect(page.getByRole('heading', { level: 1 }).getByRole('link')).toHaveAttribute(
        'href',
        `https://github.com/${repo}/commit/${commit}`,
      );
      await expect(page.getByText('New on GitHub. It is added to main.')).toBeVisible();
      // Only into the paper: nothing offers to bring the GitHub version up to date from main.
      await expect(page.getByRole('link', { name: /up to date/ })).toHaveCount(0);
      // The first pull has one conflict: main.tex is on both sides, and not the same.
      await expect(page.getByRole('group', { name: /^Conflict / })).toHaveCount(1);
      await expect(conflict(page).getByText('On GitHub', { exact: true })).toBeVisible();
      await expect(conflict(page).getByRole('radio', { checked: true })).toHaveCount(0);
      await audit(page, 'the merge of changes from GitHub');
      await page.setViewportSize({ width: 320, height: 640 });
      expect(await sticksOut(page)).toEqual([]);
      await audit(page, 'the merge of changes from GitHub at 320 px');
      await page.setViewportSize({ width: 1280, height: 720 });

      // One choice for every conflict: it fills the conflict's own choice, which stays changeable.
      const keep = page.getByRole('button', { name: 'Keep the paper’s for every conflict' });
      const take = page.getByRole('button', { name: 'Take GitHub’s for every conflict' });
      await keep.click();
      await expect(conflict(page).getByRole('radio', { name: /^Keep .* on main$/ })).toBeChecked();
      await take.click();
      await expect(conflict(page).getByRole('radio', { name: /^Take .* GitHub$/ })).toBeChecked();
      await expect(sheet(page).getByRole('status')).toHaveText(
        'Chosen for the one conflict. Change any below before you merge.',
      );
      await audit(page, 'the merge of changes from GitHub, decided in one choice');
      await into(page).click();
      await expect(said(page)).toContainText('Merged: main is now revision');
      await expect(said(page)).toContainText('1 conflict decided');

      // The GitHub page: in step with that commit. The paper has GitHub's text and its other file.
      await said(page).getByRole('link', { name: 'Back to GitHub' }).click();
      await expect(page).toHaveURL(`${paper}/github`);
      await expect(page.getByText(`Linked to ${repo}, branch main.`)).toBeVisible();
      await expect(
        page.getByText(new RegExp(`^In step with commit ${sha}, pulled by `)),
      ).toBeVisible();
      await expect(page.getByRole('link', { name: sha, exact: true })).toHaveAttribute(
        'href',
        `https://github.com/${repo}/commit/${commit}`,
      );
      await audit(page, 'the GitHub page of a linked paper');
      await page.setViewportSize({ width: 320, height: 640 });
      expect(await sticksOut(page)).toEqual([]);
      await audit(page, 'the GitHub page of a linked paper at 320 px');
      await page.setViewportSize({ width: 1280, height: 720 });

      // The history page says the same in one line, which leads back here.
      await page.goto(`${paper}/history`);
      const line = page.getByRole('link', {
        name: `GitHub: in step with commit ${sha} of ${repo}`,
      });
      await expect(line).toHaveAttribute('href', new RegExp('/github$'));
      // The merge is in the ledger under what it was: not a version of the paper's.
      await expect(page.getByText('Merged the changes from GitHub into main')).toBeVisible();
      await audit(page, 'the history page of a linked paper');
      await page.setViewportSize({ width: 320, height: 640 });
      expect(await sticksOut(page)).toEqual([]);
      await page.setViewportSize({ width: 1280, height: 720 });

      await expect(await textOf(page, paper)).toContainText('This text was written on GitHub.');
      await page.goto(`${paper}/overview`);
      await expect(page.getByRole('link', { name: 'notes.tex' }).first()).toBeVisible();

      // Linking and pulling wrote nothing to GitHub: the branch is where it was, and every request
      // about the repository only read. And no page was refused anything on the way there and back.
      expect(await githubHead(repo)).toBe(commit);
      const asked = await githubLog(`/repos/${repo}`);
      expect(asked.length).toBeGreaterThan(0);
      expect(asked.filter((r) => r.method !== 'GET')).toEqual([]);
      expect(violations).toEqual([]);

      // In step, the page offers the one thing to send: what changed, in the person's words.
      await page.goto(`${paper}/github`);
      await expect(page.getByLabel('What changed')).toBeVisible();
      await expect(
        page.getByText(
          'Your GitHub name and GitHub’s private noreply address go into the commit. Your PaperWeave email never does.',
        ),
      ).toBeVisible();

      // Edit, then Push: GitHub holds one more commit, of the paper's text, in the pusher's
      // GitHub name and GitHub's noreply address for them, on top of the commit it was in step with.
      await typeAtEnd(page, paper, '% a line written in PaperWeave');
      await push(page, paper, 'Tighten the introduction');
      await expect(pushed(page)).toBeVisible({ timeout: 60_000 });
      const second = (await githubHead(repo))!;
      expect(second).not.toBe(commit);
      const there = await githubRead(second);
      expect(there.parents).toEqual([commit]);
      expect(there.message).toBe('Tighten the introduction\n\nPushed from PaperWeave.');
      expect(there.author).toMatchObject({ name: 'Ada Example', email: noreply(user) });
      expect(there.author.email).not.toContain('example.org');
      expect(there.files['main.tex']).toContain('This text was written on GitHub.');
      expect(there.files['main.tex']).toContain('% a line written in PaperWeave');
      expect(there.files['notes.tex']).toBe(ON_GITHUB['notes.tex']);
      await expect(pushed(page).getByRole('link')).toHaveAttribute(
        'href',
        `https://github.com/${repo}/commit/${second}`,
      );
      await expect(
        page.getByText(new RegExp(`^In step with commit ${second.slice(0, 7)}, pushed by `)),
      ).toBeVisible();
      await audit(page, 'the GitHub page after a push');
      await page.setViewportSize({ width: 320, height: 640 });
      expect(await sticksOut(page)).toEqual([]);
      await audit(page, 'the GitHub page after a push at 320 px');
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.goto(`${paper}/history`);
      await expect(
        page.getByRole('link', {
          name: `GitHub: in step with commit ${second.slice(0, 7)} of ${repo}`,
        }),
      ).toBeVisible();

      // Someone commits on GitHub. Pull brings it to the merge, and once merged it is in the
      // text of an editor left open in another window, which says who merged what.
      const open = await page.context().newPage();
      await textOf(open, paper);
      await expect(editorStatus(open)).toHaveText('All edits saved.');
      await expect(open.locator('.editor-notice')).toHaveCount(0);
      const third = await githubCommit(repo, {
        'main.tex': `${there.files['main.tex']}\n% a line committed on GitHub\n`,
      });
      await page.goto(`${paper}/github`);
      await sheet(page).getByRole('button', { name: 'Pull', exact: true }).click();
      await page.waitForURL(MERGE, { timeout: 60_000 });
      await expect(heading(page, third)).toBeVisible();
      // Only GitHub changed the file: nothing to decide.
      await expect(page.getByRole('group', { name: /^Conflict / })).toHaveCount(0);
      await expect(
        page.getByRole('button', { name: 'Take GitHub’s for every conflict' }),
      ).toHaveCount(0);
      await audit(page, 'the merge of a later pull, with nothing to decide');
      await into(page).click();
      await expect(said(page)).toContainText('Merged: main is now revision');
      await expect(source(open)).toContainText('% a line committed on GitHub');
      await expect(open.locator('.editor-notice [aria-live]')).toContainText(
        'You merged the changes from GitHub into this paper at ',
      );
      await audit(open, 'an editor told of a merge from GitHub');
      await open.close();
      await page.goto(`${paper}/github`);
      await expect(
        page.getByText(new RegExp(`^In step with commit ${third.slice(0, 7)}, pulled by `)),
      ).toBeVisible();

      // GitHub moves on again, and the paper is pushed without pulling: refused in plain words,
      // and nothing is written to GitHub.
      const fourth = await githubCommit(repo, { 'notes.tex': '% notes, changed on GitHub\n' });
      const before = (await writes(repo)).length;
      await typeAtEnd(page, paper, '% another line written in PaperWeave');
      await push(page, paper, 'A push that is behind');
      await expect(sheet(page).getByRole('alert')).toContainText(
        'GitHub has changes this paper does not have. Pull first.',
        { timeout: 60_000 },
      );
      await expect(pushed(page)).toHaveCount(0);
      expect(await githubHead(repo)).toBe(fourth);
      expect((await writes(repo)).length).toBe(before);
      await audit(page, 'the GitHub page after a push that was refused');
      await page.setViewportSize({ width: 320, height: 640 });
      expect(await sticksOut(page)).toEqual([]);
      await page.setViewportSize({ width: 1280, height: 720 });
      // No page was refused anything by its content policy on any of these trips.
      expect(violations).toEqual([]);
    },
  );

  test(
    'GitHub: a reviewer reads how things stand, an editor cannot link but merges a pull that waits',
    { tag: '@a11y' },
    async ({ browser }) => {
      test.setTimeout(300_000);
      const owner = await person(browser, 'github-roles-owner');
      const editor = await person(browser, 'github-roles-editor');
      const reviewer = await person(browser, 'github-roles-reviewer');
      const paper = await newPaper(owner);
      await invite(owner, paper, editor, 'editor');
      await invite(owner, paper, reviewer, 'reviewer');

      // Not linked: only the owner is offered the link, and the history page says nothing of GitHub.
      for (const who of [editor, reviewer]) {
        await who.page.goto(`${paper}/github`);
        await expect(
          who.page.getByText('This paper is not linked to GitHub. The owner can link it.'),
        ).toBeVisible();
        await expect(sheet(who.page).getByRole('button')).toHaveCount(0);
        await who.page.goto(`${paper}/history`);
        await expect(who.page.getByRole('heading', { level: 1, name: 'History' })).toBeVisible();
        await expect(who.page.getByRole('link', { name: /^GitHub:/ })).toHaveCount(0);
      }
      await editor.page.goto(`${paper}/github`);
      await audit(editor.page, 'the GitHub page of an unlinked paper, for an editor');

      // The owner links, and leaves the changes from GitHub waiting.
      const { repo } = await githubAccount(owner.page.context(), 'grace', ON_GITHUB);
      const commit = (await githubHead(repo))!;
      const sha = commit.slice(0, 7);
      await owner.page.goto(`${paper}/github`);
      await link(owner.page, repo);
      await expect(heading(owner.page, commit)).toBeVisible();
      const merge = owner.page.url();

      // Everyone's history page says so in one line, which leads to the GitHub page.
      await reviewer.page.goto(`${paper}/history`);
      const waits = `GitHub: changes from commit ${sha} wait to be merged`;
      await expect(reviewer.page.getByRole('link', { name: waits })).toBeVisible();
      await audit(reviewer.page, 'the history page with changes from GitHub waiting');
      await reviewer.page.getByRole('link', { name: waits }).click();
      await expect(reviewer.page).toHaveURL(`${paper}/github`);

      // A reviewer: how things stand, and nothing to press.
      await expect(reviewer.page.getByText(`Linked to ${repo}, branch main.`)).toBeVisible();
      await expect(
        reviewer.page.getByText(new RegExp(`^Changes from GitHub, commit ${sha}, pulled by `)),
      ).toContainText('wait to be merged.');
      await expect(sheet(reviewer.page).getByRole('button')).toHaveCount(0);
      await expect(reviewer.page.getByRole('link', { name: 'Review the changes' })).toHaveCount(0);
      await audit(reviewer.page, 'the GitHub page with changes waiting, for a reviewer');
      // The merge's own address tells a reviewer who may, and offers no form.
      await reviewer.page.goto(merge);
      await expect(heading(reviewer.page, commit)).toBeVisible();
      await expect(
        reviewer.page.getByText(
          'Only the owner and the editors of a paper can merge its versions.',
        ),
      ).toBeVisible();
      await expect(into(reviewer.page)).toHaveCount(0);

      // An editor: neither Link nor Unlink, but the changes that wait are theirs to merge. They
      // may pull, as anyone who may write and export the paper may; nothing is pushed past
      // changes that wait.
      await editor.page.goto(`${paper}/github`);
      await expect(sheet(editor.page).getByRole('button')).toHaveText(['Pull']);
      await expect(editor.page.getByLabel('What changed')).toHaveCount(0);
      await audit(editor.page, 'the GitHub page with changes waiting, for an editor');
      await editor.page.getByRole('link', { name: 'Review the changes' }).click();
      await expect(editor.page).toHaveURL(merge);
      await expect(heading(editor.page, commit)).toBeVisible();
      // The other way round is not there to ask for: the same page, the same one button.
      await editor.page.goto(`${merge}?direction=up`);
      await expect(heading(editor.page, commit)).toBeVisible();
      await expect(editor.page.getByRole('button', { name: /up to date/ })).toHaveCount(0);
      await editor.page
        .getByRole('button', { name: 'Keep the paper’s for every conflict' })
        .click();
      await expect(
        conflict(editor.page).getByRole('radio', { name: /^Keep .* on main$/ }),
      ).toBeChecked();
      await into(editor.page).click();
      await expect(said(editor.page)).toContainText('Merged: main is now revision');
      await expect(said(editor.page)).toContainText('1 conflict decided');

      // In step, for everyone; the paper kept its own main.tex and took GitHub's other file.
      await reviewer.page.goto(`${paper}/github`);
      await expect(
        reviewer.page.getByText(new RegExp(`^In step with commit ${sha}, pulled by `)),
      ).toBeVisible();
      await reviewer.page.goto(`${paper}/history`);
      await expect(
        reviewer.page.getByRole('link', {
          name: `GitHub: in step with commit ${sha} of ${repo}`,
        }),
      ).toBeVisible();
      await expect(await textOf(editor.page, paper)).not.toContainText('written on GitHub');
      await editor.page.goto(`${paper}/overview`);
      await expect(editor.page.getByRole('link', { name: 'notes.tex' }).first()).toBeVisible();

      // In step, a reviewer still has nothing to press; an editor has Pull and Push, and no more.
      await reviewer.page.goto(`${paper}/github`);
      await expect(sheet(reviewer.page).getByRole('button')).toHaveCount(0);
      await expect(reviewer.page.getByLabel('What changed')).toHaveCount(0);
      await editor.page.goto(`${paper}/github`);
      await expect(sheet(editor.page).getByRole('button')).toHaveText(['Pull', 'Push']);
      await audit(editor.page, 'the GitHub page of a paper in step, for an editor');
    },
  );

  test(
    'GitHub: an editor pushes with their own GitHub account’s rights, and one whose account cannot reach the repository merges but cannot push',
    { tag: '@a11y' },
    async ({ browser }) => {
      test.setTimeout(300_000);
      const owner = await person(browser, 'github-push-owner');
      const outside = await person(browser, 'github-push-outside');
      const inside = await person(browser, 'github-push-inside');
      const paper = await newPaper(owner);
      await invite(owner, paper, outside, 'editor');
      await invite(owner, paper, inside, 'editor');

      // Three accounts at GitHub: the owner's, which holds the repository; one editor's, which
      // may push to it; and the other editor's, which GitHub shows nothing of it.
      const grace = await githubUser('grace', 'Grace Example');
      const linus = await githubUser('linus', 'Linus Example');
      const mallory = await githubUser('mallory', 'Mallory Example');
      await githubSignIn(owner.page.context(), grace);
      await githubSignIn(inside.page.context(), linus);
      await githubSignIn(outside.page.context(), mallory);
      const installation = await githubInstall(grace.login);
      const repo = await githubRepo({
        repo: `${grace.login}/paper`,
        installation,
        access: { [grace.id]: 'admin', [linus.id]: 'push' },
        files: ON_GITHUB,
      });
      const first = (await githubHead(repo))!;
      await owner.page.goto(`${paper}/github`);
      await link(owner.page, repo);
      await expect(heading(owner.page, first)).toBeVisible();

      // The editor GitHub shows nothing to merges the changes that wait: that asks nothing of
      // GitHub. Their push is refused in plain words, before anything is sent.
      await outside.page.goto(`${paper}/github`);
      await outside.page.getByRole('link', { name: 'Review the changes' }).click();
      await expect(heading(outside.page, first)).toBeVisible();
      await outside.page.getByRole('button', { name: 'Take GitHub’s for every conflict' }).click();
      await into(outside.page).click();
      await expect(said(outside.page)).toContainText('Merged: main is now revision');
      await typeAtEnd(outside.page, paper, '% a line by the editor GitHub does not know');
      await push(outside.page, paper, 'A push GitHub will not take');
      await expect(sheet(outside.page).getByRole('alert')).toContainText(
        `Your GitHub account cannot reach ${repo} through the PaperWeave app.`,
        { timeout: 60_000 },
      );
      await audit(outside.page, 'the GitHub page after a push GitHub did not allow');
      expect(await githubHead(repo)).toBe(first);
      expect(await writes(repo)).toEqual([]);

      // The editor who may push at GitHub pushes: the commit is theirs there, by their GitHub
      // name, and holds the paper as it is, the other editor's line included.
      await inside.page.goto(`${paper}/github`);
      await expect(sheet(inside.page).getByRole('button')).toHaveText(['Pull', 'Push']);
      await push(inside.page, paper, 'An editor’s push');
      await expect(pushed(inside.page)).toBeVisible({ timeout: 60_000 });
      const second = (await githubHead(repo))!;
      const there = await githubRead(second);
      expect(there.parents).toEqual([first]);
      expect(there.message).toBe('An editor’s push\n\nPushed from PaperWeave.');
      expect(there.author).toMatchObject({ name: 'Linus Example', email: noreply(linus) });
      expect(there.files['main.tex']).toContain('% a line by the editor GitHub does not know');
      await expect(
        inside.page.getByText(new RegExp(`^In step with commit ${second.slice(0, 7)}, pushed by `)),
      ).toBeVisible();
      // Still the owner's to link and unlink, and only theirs.
      await expect(sheet(inside.page).getByRole('button')).toHaveText(['Pull', 'Push']);
      await owner.page.goto(`${paper}/github`);
      await expect(
        sheet(owner.page).getByRole('button', { name: 'Unlink from GitHub' }),
      ).toBeVisible();
    },
  );
}
