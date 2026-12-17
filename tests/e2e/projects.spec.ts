// Sign-in, papers, people and invitations, through the real pages and real emails.
// Needs the services in infra/compose.yaml; email is read back from the local mail catcher.
import { expect, test } from '@playwright/test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeZip } from '../../packages/server/src/archive';
import {
  address,
  audit,
  confirmSignIn,
  emailedLink,
  MAIL,
  ORIGIN,
  person,
  run,
  scriptsHeld,
  signInByEmail,
  importPaperByDialog,
  newPaper,
  EDITOR,
  OVERVIEW,
  paperId,
  toOverview,
  joinPaper,
} from './helpers';

test(
  'sign in, create a paper, invite people, and keep outsiders out',
  { tag: '@a11y' },
  async ({ browser }) => {
    const owner = await person(browser, 'owner');
    const reviewer = await person(browser, 'reviewer');
    const outsider = await person(browser, 'outsider');

    // Nobody is signed in: the app sends you to the sign-in page and back.
    await owner.page.goto('/projects');
    await expect(owner.page).toHaveURL(/\/sign-in\?next=%2Fprojects/);
    await signInByEmail(owner.page, owner.email);
    await expect(owner.page.getByRole('heading', { name: 'Your papers' })).toBeVisible();

    await newPaper(owner.page, `Merge latency ${run}`);
    await expect(owner.page.getByRole('heading', { name: `Merge latency ${run}` })).toBeVisible();
    await expect(owner.page.getByText('You are the owner')).toBeVisible();
    const paper = owner.page.url();

    await owner.page.getByLabel('Their email address').fill(reviewer.email);
    await owner.page.getByLabel('Their role').selectOption('reviewer');
    await owner.page.getByRole('button', { name: 'Send invitation' }).click();
    await expect(owner.page.getByRole('status')).toContainText(
      `Invitation sent to ${reviewer.email}`,
    );

    // The reviewer follows the invitation before ever signing in.
    const invitation = await emailedLink(reviewer.email, '/invitations/');
    await reviewer.page.goto(invitation);
    await expect(reviewer.page).toHaveURL(/\/sign-in\?next=%2Finvitations%2F/);
    await signInByEmail(reviewer.page, reviewer.email);
    await expect(
      reviewer.page.getByRole('heading', { name: `Join “Merge latency ${run}”` }),
    ).toBeVisible();
    await audit(reviewer.page, 'an invitation');
    await joinPaper(reviewer.page);
    await expect(reviewer.page.getByText('You are a reviewer')).toBeVisible();
    // A reviewer sees who is on the paper but cannot manage them.
    await expect(reviewer.page.getByRole('rowheader', { name: owner.email })).toBeVisible();
    await expect(reviewer.page.getByRole('heading', { name: 'Invite someone' })).toHaveCount(0);
    await expect(reviewer.page.getByRole('button', { name: 'Change' })).toHaveCount(0);

    // Someone else cannot see the paper, reuse the invitation, or use one sent to another address.
    await outsider.page.goto('/sign-in');
    await signInByEmail(outsider.page, outsider.email);
    expect((await outsider.page.goto(paper))?.status()).toBe(404);
    // In the app's own words, and no different from an address that leads nowhere.
    await expect(outsider.page.getByRole('heading', { name: 'Nothing here' })).toBeVisible();
    await outsider.page.goto(invitation);
    await expect(outsider.page.getByRole('heading', { name: 'not valid any more' })).toBeVisible();
    await audit(outsider.page, 'an invitation that is no longer valid');

    await owner.page.getByLabel('Their email address').fill(address('someone-else'));
    await owner.page.getByRole('button', { name: 'Send invitation' }).click();
    await outsider.page.goto(await emailedLink(address('someone-else'), '/invitations/'));
    // The page says whom it is for, offers no Join, and the account has not become a member.
    await expect(outsider.page.locator('main')).toContainText(
      `This invitation is for ${address('someone-else')}; you are signed in as ${outsider.email}.`,
    );
    await expect(outsider.page.getByRole('button', { name: 'Join this paper' })).toHaveCount(0);
    expect((await outsider.page.goto(paper))?.status()).toBe(404);

    // The owner changes the reviewer's role, then removes them: both take effect on the next request.
    await owner.page.reload();
    await owner.page.getByLabel(`Role of ${reviewer.email}`).selectOption('viewer');
    await owner.page
      .getByRole('row', { name: reviewer.email })
      .getByRole('button', { name: 'Change' })
      .click();
    await expect(owner.page.getByRole('status')).toContainText('Role changed');
    await reviewer.page.reload();
    await expect(reviewer.page.getByText('You are a viewer')).toBeVisible();
    await owner.page.getByRole('button', { name: `Remove ${reviewer.email}` }).click();
    await expect(owner.page.getByRole('rowheader', { name: reviewer.email })).toHaveCount(0);
    expect((await reviewer.page.reload())?.status()).toBe(404);

    // Signing out ends the session.
    await owner.page.getByRole('link', { name: 'All papers' }).click();
    await owner.page.getByRole('button', { name: 'Sign out' }).click();
    await expect(owner.page).toHaveURL(/\/sign-in/);
    await owner.page.goto(paper);
    await expect(owner.page).toHaveURL(/\/sign-in\?next=/);
  },
);

test('with sign-up closed, an invitee signs in and a stranger gets only a waitlist notice', async ({
  browser,
}) => {
  // The test servers close sign-up to everyone but @example.org (SIGNUP_ALLOW in
  // playwright.config.ts), as a deployment closes it to everyone but the people it lists.
  const owner = await person(browser, 'gate-owner');
  const guest = await person(browser, 'gate-guest');
  const stranger = await person(browser, 'gate-stranger');
  guest.email = `gate-guest-${run}@invited.example.net`;
  stranger.email = `gate-stranger-${run}@invited.example.net`;

  // A stranger sees the same sign-in confirmation as an invitee.
  await stranger.page.goto('/sign-in');
  await stranger.page.getByLabel('Email address').fill(stranger.email);
  const [answer] = await Promise.all([
    stranger.page.waitForResponse((r) => r.url().endsWith('/api/auth/sign-in/magic-link')),
    stranger.page.getByRole('button', { name: 'Email me a sign-in link' }).click(),
  ]);
  expect(answer.status()).toBe(200);
  expect(answer.headers()['x-paperweave-email-otp']).toBe('1');
  await expect(stranger.page.getByLabel('6-digit code')).toBeVisible();
  await expect(stranger.page.getByRole('status')).toContainText('Check');

  await owner.page.goto('/sign-in');
  await signInByEmail(owner.page, owner.email);
  await newPaper(owner.page, `Gated ${run}`);
  await owner.page.getByLabel('Their email address').fill(guest.email);
  await owner.page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(owner.page.getByRole('status')).toContainText(`Invitation sent to ${guest.email}`);

  // The invitation says who sent it and for which paper.
  const found = await (
    await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:${guest.email}`)}`)
  ).json();
  const { Text } = await (await fetch(`${MAIL}/api/v1/message/${found.messages[0].ID}`)).json();
  expect(Text).toContain(`${owner.email} invited you to work on the paper "Gated ${run}"`);

  await guest.page.goto(await emailedLink(guest.email, '/invitations/'));
  await signInByEmail(guest.page, guest.email);
  await joinPaper(guest.page);
  await expect(guest.page.getByText('You are an editor')).toBeVisible();

  // The stranger gets exactly one notice, with no sign-in credentials.
  const notices = await (
    await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:${stranger.email}`)}`)
  ).json();
  expect(notices.messages).toHaveLength(1);
  const notice = await (await fetch(`${MAIL}/api/v1/message/${notices.messages[0].ID}`)).json();
  expect(notice.Text.trim()).toBe(
    "You're on the PaperWeave waitlist; we'll email you when your invitation is ready.",
  );
});

test('a button pressed twice does its work once', { tag: '@a11y' }, async ({ browser }) => {
  test.setTimeout(120_000);
  const owner = await person(browser, 'twice-owner');
  const guest = await person(browser, 'twice-guest');
  const { page } = owner;
  const twice = (b: HTMLButtonElement) => {
    b.click();
    b.click();
  };
  await page.goto('/sign-in');
  await signInByEmail(page, owner.email);
  await expect(page.getByRole('heading', { name: 'Your papers' })).toBeVisible();

  // Create paper, pressed twice in one task: one paper.
  const name = `Twice ${run}`;
  const create = async () => {
    await page.getByRole('button', { name: 'New Paper' }).click();
    await page.getByRole('menuitem', { name: 'Empty Paper' }).click();
    return page.getByRole('dialog');
  };
  let dialog = await create();
  await dialog.getByLabel('Name of a new paper').fill(name);
  await dialog.getByRole('button', { name: 'Create paper' }).evaluate(twice);
  await page.waitForURL(OVERVIEW);
  await page.goto('/projects');
  await expect(page.getByRole('link', { name, exact: true })).toHaveCount(1);

  // The browser's own required check stops an empty name; the button works after it is filled.
  dialog = await create();
  await dialog.getByRole('button', { name: 'Create paper' }).click();
  await expect(page).toHaveURL(/\/projects$/);
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Name of a new paper').fill(`Twice again ${run}`);
  await dialog.getByRole('button', { name: 'Create paper' }).click();
  await page.waitForURL(OVERVIEW);
  await page.goto('/projects');

  // Import ZIP, pressed twice 300 ms apart: one paper.
  const files = [
    {
      path: 'main.tex',
      bytes: Buffer.from('\\documentclass{article}\n\\begin{document}\nHi.\n\\end{document}\n'),
    },
  ];
  for (let i = 0; i < 300; i++)
    files.push({ path: `parts/part-${i}.tex`, bytes: Buffer.from(`Part ${i}.\n`) });
  const zipName = `Zipped ${run}`;
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `${zipName}.zip`);
  writeFileSync(zip, await writeZip(files));
  await page.getByRole('button', { name: 'New Paper' }).click();
  await page.getByRole('menuitem', { name: 'Upload Project (ZIP/tar)' }).click();
  await page.getByRole('dialog').getByLabel('Archive file').setInputFiles(zip);
  await page
    .getByRole('button', { name: 'Import ZIP or tar' })
    .evaluate(
      (b: HTMLButtonElement) =>
        new Promise<void>((r) => {
          b.click();
          setTimeout(() => {
            b.click();
            r();
          }, 300);
        }),
    )
    .catch(() => {}); // the page may have left before the second press
  await page.waitForURL(/\/projects\/[0-9a-f-]{36}/);
  await page.goto('/projects');
  await expect(page.getByRole('link', { name: zipName, exact: true })).toHaveCount(1);

  // Remove, pressed twice: it works, and says nothing of an error.
  await page.getByRole('link', { name, exact: true }).click();
  await page.getByLabel('Their email address').fill(guest.email);
  await page.getByLabel('Their role').selectOption('reviewer');
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(page.getByRole('status')).toContainText(`Invitation sent to ${guest.email}`);
  await guest.page.goto(await emailedLink(guest.email, '/invitations/'));
  await signInByEmail(guest.page, guest.email);
  await joinPaper(guest.page);
  await expect(guest.page.getByText('You are a reviewer')).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: `Remove ${guest.email}` }).evaluate(twice);
  await page.waitForLoadState('load');
  await expect(page.getByRole('rowheader', { name: guest.email })).toHaveCount(0);
  expect(page.url()).not.toContain('error=');
  await expect(page.locator('[role=alert]').filter({ hasText: 'not in the project' })).toHaveCount(
    0,
  );

  await page.goto('/projects');
  await audit(page, 'the list of papers');
});

test("a button pressed twice before the page's script has started does its work once", async ({
  browser,
}) => {
  // The papers page makes papers in a dialog, which needs the page's script; the paper's overview
  // still has plain forms that work before it (and without it). Adding a file is one.
  const owner = await person(browser, 'twice-early');
  const { page } = owner;
  await page.goto('/sign-in');
  await signInByEmail(page, owner.email);
  await expect(page.getByRole('heading', { name: 'Your papers' })).toBeVisible();
  await newPaper(page, `Twice early ${run}`);
  const overview = new URL(page.url()).pathname;
  const release = await scriptsHeld(page);
  await page.goto(overview, { waitUntil: 'domcontentloaded' });
  const name = `early-${run}.tex`;
  await page.getByLabel('Name, with folders if you like').fill(name);
  let posts = 0;
  page.on('request', (r) => {
    if (r.method() === 'POST') posts++;
  });
  // The answer comes 300 ms late, so that the first post is still on its way at the second press
  // however fast the server is.
  await page.route(
    (u) => u.pathname.startsWith(overview.replace(/\/overview$/, '')),
    async (route) => {
      if (route.request().method() === 'POST') await new Promise((r) => setTimeout(r, 300));
      await route.continue();
    },
  );
  // Two presses 50 ms apart: in one task the browser itself drops the first post.
  await page
    .getByRole('button', { name: 'Add file' })
    .evaluate(
      (b: HTMLButtonElement) =>
        new Promise<void>((r) => {
          b.click();
          setTimeout(() => {
            b.click();
            r();
          }, 50);
        }),
    )
    .catch(() => {}); // the page may have left before the second press
  // Not 'load': the new page's scripts are held too.
  await page.waitForURL(/[?&]added=/, { waitUntil: 'domcontentloaded' });
  release();
  expect(posts).toBe(1);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await page.goto(overview);
  await expect(page.getByRole('link', { name, exact: true })).toHaveCount(1);
});

test("the sign-in form works for someone quicker than the page's script", async ({ browser }) => {
  const visitor = await person(browser, 'quick');
  const { page } = visitor;
  const release = await scriptsHeld(page);
  await page.goto('/sign-in?next=%2Fprojects', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Email address').fill(visitor.email);
  // Nothing can send it yet, and Enter in the field must not post it as a plain GET.
  await expect(page.getByRole('button', { name: 'Email me a sign-in link' })).toBeDisabled();
  await page.getByLabel('Email address').press('Enter');
  expect(page.url()).not.toContain('email=');
  // Scripts let through: what was typed is what is sent.
  release();
  const button = page.getByRole('button', { name: 'Email me a sign-in link' });
  await expect(button).toBeEnabled();
  await button.click();
  await expect(page.getByRole('status')).toContainText('Check');
  await expect(page.getByRole('status')).toContainText(visitor.email);
  await expect(page.getByRole('status')).toContainText(
    `If ${visitor.email} has access, look for a sign-in link and a 6-digit code. Both work once and expire in 15 minutes.`,
  );
  await expect(page.getByLabel('6-digit code')).toBeFocused();
});

test('the code in the same email signs in without opening the link', async ({ browser }) => {
  const { page, email } = await person(browser, 'email-code');
  await page.goto('/sign-in?next=%2Fprojects%3Ffrom%3Dcode');
  await page.getByLabel('Email address').fill(email);
  const [answer] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/auth/sign-in/magic-link')),
    page.getByRole('button', { name: 'Email me a sign-in link' }).click(),
  ]);
  expect(answer.headers()['x-paperweave-email-otp']).toBe('1');
  await expect(page.getByLabel('6-digit code')).toBeFocused();
  const link = await emailedLink(email, '/sign-in/confirm');
  const inbox = await (
    await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)
  ).json();
  expect(inbox.messages).toHaveLength(1);
  const { Text } = await (await fetch(`${MAIL}/api/v1/message/${inbox.messages[0].ID}`)).json();
  expect(Text).toContain(link);
  const match = /Or enter this code: ([0-9]{6}) \(expires in 15 minutes\)/.exec(Text);
  expect(match).not.toBeNull();
  await page.getByLabel('6-digit code').fill(match![1]);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(`${ORIGIN}/projects?from=code`);
  await expect(page.getByRole('heading', { name: 'Your papers' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Your papers' })).toBeVisible();
});

test('sign-in never sends people to another site', async ({ browser }) => {
  const visitor = await person(browser, 'redirect');
  await visitor.page.goto('/sign-in?next=//evil.example/steal');
  await signInByEmail(visitor.page, visitor.email);
  await expect(visitor.page).toHaveURL(`${ORIGIN}/projects`);
});

test('a tab between the slashes does not lead off the site, signed in or from the emailed page', async ({
  browser,
}) => {
  const visitor = await person(browser, 'tab-redirect');
  await visitor.page.goto('/sign-in');
  await signInByEmail(visitor.page, visitor.email);
  // Signed in: the sign-in page sends people on, and only to a path here.
  for (const next of ['/%09/evil.example/x', '/%0a/evil.example/x', '/%0d/evil.example/x']) {
    const answer = await visitor.page.request.get(`/sign-in?next=${next}`, { maxRedirects: 0 });
    expect(answer.status(), next).toBe(307);
    expect(answer.headers()['location'], next).toBe('/projects');
  }
  // The emailed page, with the destination swapped by someone who made the link up.
  const other = await person(browser, 'tab-confirm');
  await other.page.goto('/sign-in');
  await other.page.getByLabel('Email address').fill(other.email);
  await other.page.getByRole('button', { name: 'Email me a sign-in link' }).click();
  await expect(other.page.getByRole('status')).toContainText('Check');
  const link = new URL(await emailedLink(other.email, '/sign-in/confirm'));
  link.searchParams.set('next', '/\t/evil.example/x');
  await confirmSignIn(other.page, link.href);
  await expect(other.page).toHaveURL(`${ORIGIN}/projects`);
});

test('every answer says how it may be used: not in a frame, not guessed at, not posted elsewhere', async ({
  request,
}) => {
  const policies = new Map<string, string>();
  for (const path of ['/sign-in', '/projects', '/api/sync-ticket']) {
    const headers = (await request.get(path, { maxRedirects: 0 })).headers();
    expect(headers['x-frame-options'], path).toBe('DENY');
    expect(headers['x-content-type-options'], path).toBe('nosniff');
    expect(headers['referrer-policy'], path).toBe('same-origin');
    expect(headers['content-security-policy'], path).toContain("frame-ancestors 'none'");
    expect(headers['content-security-policy'], path).toContain("form-action 'self'");
    policies.set(path, headers['content-security-policy']);
  }
  // A picture is shown as a picture and as nothing else; the chart's page is still a page.
  for (const path of ['/projects/x/picture?target=a', '/projects/x/charts/y/png']) {
    const headers = (await request.get(path, { maxRedirects: 0 })).headers();
    expect(headers['content-security-policy'], path).toBe("default-src 'none'; sandbox");
    expect(headers['x-content-type-options'], path).toBe('nosniff');
    expect(headers['x-frame-options'], path).toBe('DENY');
  }
  const chartPage = await request.get('/projects/x/charts/y', { maxRedirects: 0 });
  expect(chartPage.headers()['content-security-policy']).toContain("script-src 'self' 'nonce-");
  // A page also says which scripts may run on it: those marked with a number made up for that
  // one answer, and what they load. Nothing else, and nothing from anywhere else.
  const page = policies.get('/sign-in')!;
  const number = /script-src 'self' 'nonce-([^']+)' 'strict-dynamic';/.exec(page)?.[1];
  expect(number, page).toBeTruthy();
  expect(page).toContain("default-src 'self'");
  expect(page).toContain("object-src 'none'");
  expect(page).not.toContain('unsafe-eval');
  // Style sheets are held to the same number.
  expect(page).toContain(`style-src-elem 'self' 'nonce-${number}'`);
  // A new number each time, and the page's own scripts carry it: they are the ones that run.
  const answer = await request.get('/sign-in');
  const sent = /'nonce-([^']+)'/.exec(answer.headers()['content-security-policy'])![1];
  expect(sent).not.toBe(number);
  const scripts = (await answer.text()).match(/<script[^>]*>/g) ?? [];
  expect(scripts.length).toBeGreaterThan(0);
  for (const script of scripts) expect(script).toContain(`nonce="${sent}"`);
});

test('a form posted to the site is answered with a path, not with an address', async ({
  request,
}) => {
  // Where a posted form sends the browser next must not be an address the server made up from
  // its own: behind a proxy that is the machine's inner address, which no browser can reach,
  // and which the pages' own policy forbids a form to lead to. A path is right wherever the
  // service is reached from.
  const form = { headers: { origin: ORIGIN }, maxRedirects: 0 };
  const paper = '/projects/00000000-0000-4000-8000-000000000000';
  for (const [to, sent, next] of [
    ['/api/projects/import', { zip: 'x' }, '/sign-in?next=%2Fprojects'],
    [`${paper}/files`, { path: 'a.tex' }, `/sign-in?next=${encodeURIComponent(paper)}`],
  ] as const) {
    const answer = await request.post(to, { ...form, multipart: sent });
    expect(answer.status(), to).toBe(303);
    expect(answer.headers().location, to).toBe(next);
  }
});

test('a sign-in link that has been used says so, and never shows its code', async ({ browser }) => {
  const visitor = await person(browser, 'used-link');
  const again = await person(browser, 'used-link-again');
  await visitor.page.goto('/sign-in');
  await signInByEmail(visitor.page, visitor.email);
  await expect(visitor.page.getByRole('heading', { name: 'Your papers' })).toBeVisible();
  // The same link, in a browser that is not signed in.
  const link = await emailedLink(visitor.email, '/sign-in/confirm');
  await confirmSignIn(again.page, link);
  await expect(again.page).toHaveURL(/\/sign-in/);
  await expect(again.page.locator('main [role=alert]')).toHaveText(
    'That sign-in link has been used or has expired. Ask for a new one below.',
  );
  expect(again.page.url()).not.toContain('INVALID_TOKEN');
  await expect(again.page.locator('body')).not.toContainText('INVALID_TOKEN');
  // Asking for a new one from there works, and goes where the first was going.
  await signInByEmail(again.page, visitor.email, link);
  await expect(again.page.getByRole('heading', { name: 'Your papers' })).toBeVisible();
});

test(
  'a mail scanner opening the sign-in link does not use it up; the person can still sign in',
  { tag: '@a11y' },
  async ({ browser, request, baseURL }) => {
    const visitor = await person(browser, 'scanned');
    await visitor.page.goto('/sign-in?next=%2Fprojects%3Fthread%3D1');
    await visitor.page.getByLabel('Email address').fill(visitor.email);
    await visitor.page.getByRole('button', { name: 'Email me a sign-in link' }).click();
    await expect(visitor.page.getByRole('status')).toContainText('Check');
    const link = await emailedLink(visitor.email, '/sign-in/confirm');
    // The scanner: no cookies, plain fetches, nothing pressed.
    const scan = await request.get(link, { maxRedirects: 0 });
    expect(scan.status()).toBe(200);
    expect(scan.headers()['set-cookie']).toBeUndefined();
    expect(scan.headers()['cache-control']).toContain('no-store');
    expect(scan.headers()['referrer-policy']).toBe('same-origin');
    // Not the library's own link either: it signs in on a GET, and is switched off.
    const token = new URL(link).searchParams.get('token')!;
    const old = await request.get(
      `${baseURL}/api/auth/magic-link/verify?token=${token}&callbackURL=%2Fprojects`,
      { maxRedirects: 0 },
    );
    expect(old.status()).toBe(404);
    expect(old.headers()['set-cookie']).toBeUndefined();
    // The person's own visit.
    await visitor.page.goto(link);
    await expect(
      visitor.page.getByRole('heading', { name: 'Sign in to PaperWeave' }),
    ).toBeVisible();
    await expect(visitor.page.getByRole('button', { name: 'Sign in', exact: true })).toBeFocused();
    await audit(visitor.page, 'the sign-in confirm page');
    await visitor.page.getByRole('button', { name: 'Sign in', exact: true }).click();
    // Where they were going survives.
    await expect(visitor.page).toHaveURL(/\/projects\?thread=1$/);
    await expect(visitor.page.getByRole('heading', { name: 'Your papers' })).toBeVisible();
    // A second press of the same link, elsewhere, says it is used.
    const other = await person(browser, 'scanned-again');
    await confirmSignIn(other.page, link);
    await expect(other.page.locator('main [role=alert]')).toHaveText(
      'That sign-in link has been used or has expired. Ask for a new one below.',
    );
  },
);

test('one address is sent a burst of sign-in links, then is spaced, whoever asks for them', async ({
  browser,
}) => {
  // Three people, each asking a few times for a link to be sent to someone else. None of them
  // asks often enough to be stopped for that; together they pass what one address is sent in a
  // burst (three), and the rest are told a link was sent a few minutes ago.
  const inbox = address(`inbox-${test.info().repeatEachIndex}`);
  let sent = 0;
  let refused = 0;
  for (const who of ['asks-a', 'asks-b', 'asks-c']) {
    const { page } = await person(browser, who);
    for (let i = 0; i < 4; i++) {
      await page.goto('/sign-in');
      await page.getByLabel('Email address').fill(inbox);
      await page.getByRole('button', { name: 'Email me a sign-in link' }).click();
      const said = page.getByRole('status').or(page.locator('main [role=alert]'));
      await expect(said).toBeVisible();
      if ((await said.getAttribute('role')) === 'status') sent++;
      else {
        refused++;
        await expect(said).toContainText(
          'A sign-in link was sent to this address a few minutes ago',
        );
      }
    }
  }
  expect({ sent, refused }).toEqual({ sent: 3, refused: 9 });
  const mail = await (
    await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:${inbox}`)}`)
  ).json();
  expect(mail.messages).toHaveLength(3);
});

test('the confirm page says whose sign-in it is, and showing it does not use the link up', async ({
  browser,
}) => {
  const visitor = await person(browser, 'whose');
  await visitor.page.goto('/sign-in');
  await visitor.page.getByLabel('Email address').fill(visitor.email);
  await visitor.page.getByRole('button', { name: 'Email me a sign-in link' }).click();
  await expect(visitor.page.getByRole('status')).toContainText('Check');
  const link = await emailedLink(visitor.email, '/sign-in/confirm');
  const masked = `${visitor.email[0]}…${visitor.email.slice(visitor.email.indexOf('@'))}`;
  // Seen twice: the page reads the link and changes nothing.
  for (let i = 0; i < 2; i++) {
    await visitor.page.goto(link);
    await expect(visitor.page.getByText(`This signs you in as ${masked}`)).toBeVisible();
    // The button says what it is for, to someone using a screen reader.
    await expect(
      visitor.page.getByRole('button', { name: 'Sign in', exact: true }),
    ).toHaveAccessibleDescription(new RegExp(`signs you in as ${masked}`));
    // The whole address is not on the page, which anyone holding the link can open.
    await expect(visitor.page.locator('body')).not.toContainText(visitor.email);
  }
  await visitor.page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(visitor.page.getByRole('heading', { name: 'Your papers' })).toBeVisible();
});

test(
  'the owner sees pending invitations and cancels one',
  { tag: '@a11y' },
  async ({ browser }) => {
    const owner = await person(browser, 'cancel-owner');
    const guest = await person(browser, 'cancel-guest');
    await owner.page.goto('/sign-in');
    await signInByEmail(owner.page, owner.email);
    await newPaper(owner.page, `Pending ${run}`);
    await expect(owner.page.getByRole('heading', { name: `Pending ${run}` })).toBeVisible();
    await expect(owner.page.getByRole('heading', { name: 'Invited, not yet joined' })).toHaveCount(
      0,
    );

    await owner.page.getByLabel('Their email address').fill(guest.email);
    await owner.page.getByRole('button', { name: 'Send invitation' }).click();
    await expect(owner.page.getByRole('status')).toContainText(`Invitation sent to ${guest.email}`);
    await expect(
      owner.page.getByRole('heading', { name: 'Invited, not yet joined' }),
    ).toBeVisible();
    await expect(owner.page.getByText(`${guest.email}, as an editor, until`)).toBeVisible();
    await audit(owner.page, 'the paper with a pending invitation');

    const link = await emailedLink(guest.email, '/invitations/');
    await owner.page
      .getByRole('button', { name: `Cancel the invitation to ${guest.email}` })
      .click();
    await expect(owner.page.getByRole('status')).toContainText(
      `Invitation to ${guest.email} cancelled`,
    );
    await expect(owner.page.getByRole('heading', { name: 'Invited, not yet joined' })).toHaveCount(
      0,
    );

    await guest.page.goto('/sign-in');
    await signInByEmail(guest.page, guest.email);
    await guest.page.goto(link);
    await expect(guest.page.getByRole('heading', { name: 'not valid any more' })).toBeVisible();
  },
);

test(
  'inviting someone already on the paper is refused and points to their role',
  { tag: '@a11y' },
  async ({ browser }) => {
    const owner = await person(browser, 'member-owner');
    const guest = await person(browser, 'member-guest');
    await owner.page.goto('/sign-in');
    await signInByEmail(owner.page, owner.email);
    await newPaper(owner.page, `Already ${run}`);
    await expect(owner.page.getByRole('heading', { name: `Already ${run}` })).toBeVisible();

    await owner.page.getByLabel('Their email address').fill(guest.email);
    await owner.page.getByLabel('Their role').selectOption('viewer');
    await owner.page.getByRole('button', { name: 'Send invitation' }).click();
    await expect(owner.page.getByRole('status')).toContainText('Invitation sent');
    await guest.page.goto('/sign-in');
    await signInByEmail(guest.page, guest.email);
    const firstLink = await emailedLink(guest.email, '/invitations/');
    await guest.page.goto(firstLink);
    await joinPaper(guest.page);
    await expect(guest.page.getByText('You are a viewer')).toBeVisible();

    await owner.page.getByLabel('Their email address').fill(guest.email);
    await owner.page.getByLabel('Their role').selectOption('editor');
    await owner.page.getByRole('button', { name: 'Send invitation' }).click();
    await expect(
      owner.page.getByRole('alert').filter({ hasText: 'already on this paper' }),
    ).toHaveText(
      `${guest.email} is already on this paper as a viewer. To change that, choose a role beside their address under People and press Change.`,
    );
    await expect(owner.page.getByRole('heading', { name: 'Invited, not yet joined' })).toHaveCount(
      0,
    );
    // No second email: the one invitation sent is the only one with a link.
    const found = await (
      await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:${guest.email}`)}`)
    ).json();
    let withLink = 0;
    for (const m of found.messages ?? []) {
      const { Text } = await (await fetch(`${MAIL}/api/v1/message/${m.ID}`)).json();
      if (/\/invitations\//.test(Text as string)) withLink++;
    }
    expect(withLink).toBe(1);
    await audit(owner.page, 'a refused invitation to someone already on the paper');

    // The pointer works: the role control under People.
    await owner.page.getByLabel(`Role of ${guest.email}`).selectOption('editor');
    await owner.page
      .getByRole('row', { name: guest.email })
      .getByRole('button', { name: 'Change' })
      .click();
    await expect(owner.page.getByRole('status')).toContainText('Role changed');
    await guest.page.reload();
    await expect(guest.page.getByText('You are an editor')).toBeVisible();
  },
);

test('the owner renames a paper; a viewer cannot', { tag: '@a11y' }, async ({ browser }) => {
  const owner = await person(browser, 'rename-owner');
  const guest = await person(browser, 'rename-guest');
  const { page } = owner;
  const oldName = `paper-final-v3 (1) ${run}`;
  const newName = `Merge latency: \u201Cfinal\u201D ${run}`;
  await page.goto('/sign-in');
  await signInByEmail(page, owner.email);
  await newPaper(page, oldName);
  await expect(page.getByRole('heading', { name: oldName })).toBeVisible();
  const paper = page.url();

  await page.getByLabel('Their email address').fill(guest.email);
  await page.getByLabel('Their role').selectOption('viewer');
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(page.getByRole('status')).toContainText('Invitation sent');
  await guest.page.goto('/sign-in');
  await signInByEmail(guest.page, guest.email);
  await guest.page.goto(await emailedLink(guest.email, '/invitations/'));
  await joinPaper(guest.page);
  await expect(guest.page.getByText('You are a viewer')).toBeVisible();

  await page.getByText('Rename this paper').click();
  await audit(page, 'the paper with its rename form open');
  await page.getByLabel('New name for this paper').fill(newName);
  await page.getByRole('button', { name: 'Rename paper' }).click();
  await expect(page.getByRole('status')).toContainText(
    `This paper is now called \u201C${newName}\u201D.`,
  );
  await expect(page.getByRole('heading', { name: newName })).toBeVisible();
  await expect(page).toHaveTitle(`${newName} \u2014 PaperWeave`);
  await audit(page, 'a renamed paper');

  await page.goto('/projects');
  await expect(page.getByRole('link', { name: newName, exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: oldName, exact: true })).toHaveCount(0);

  await page.goto(paper);
  await page.getByText('Rename this paper').click();
  await page.getByLabel('New name for this paper').fill('   ');
  await page.getByRole('button', { name: 'Rename paper' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'needs a name' })).toHaveText(
    'A project needs a name of at most 200 characters.',
  );
  await expect(page.getByRole('heading', { name: newName })).toBeVisible();

  await guest.page.reload();
  await expect(guest.page.getByRole('heading', { name: newName })).toBeVisible();
  await expect(guest.page.getByText('Rename this paper')).toHaveCount(0);
});

test('a sign-in form whose request is never answered gives up, says so and can be used again', async ({
  browser,
}) => {
  const visitor = await person(browser, 'quiet-signin');
  // The page's clock, moved by the test: the form waits 40 seconds of it, not of the test's.
  await visitor.page.clock.install();
  await visitor.page.goto('/sign-in');
  await visitor.page.getByLabel('Email address').fill(visitor.email);
  // The server takes the request and says nothing.
  await visitor.page.route('**/api/auth/sign-in/magic-link', () => {});
  const send = visitor.page.getByRole('button', { name: 'Email me a sign-in link' });
  const asked = visitor.page.waitForRequest('**/api/auth/sign-in/magic-link');
  await send.click();
  await asked;
  const sending = visitor.page.getByRole('button', { name: 'Sending…' });
  const alert = visitor.page.locator('main [role=alert]');
  await expect(sending).toBeDisabled();
  // Not before the 40 seconds are up.
  await visitor.page.clock.fastForward(35_000);
  await expect(sending).toBeDisabled();
  await expect(alert).toHaveCount(0);
  await visitor.page.clock.fastForward(6_000);
  await expect(alert).toContainText('did not answer');
  await expect(send).toBeEnabled();
});

test('after sending a sign-in link, the check-email step verifies a code, resends after 30 s, and can change address', async ({
  browser,
}) => {
  const visitor = await person(browser, 'check-email');
  const { page } = visitor;
  await page.clock.install();
  let magicLinkCalls = 0;
  const otpCalls: Array<{ email?: string; otp?: string }> = [];
  await page.route('**/api/auth/sign-in/magic-link', async (route) => {
    magicLinkCalls++;
    await route.fulfill({
      status: 200,
      headers: { 'X-PaperWeave-Email-OTP': '1' },
      contentType: 'application/json',
      body: '{}',
    });
  });
  await page.route('**/api/auth/sign-in/email-otp', async (route) => {
    const body = (route.request().postDataJSON() ?? {}) as { email?: string; otp?: string };
    otpCalls.push(body);
    if (body.otp === '333333') return route.fulfill({ status: 404 });
    if (body.otp === '111111') {
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Invalid OTP' }),
      });
      return;
    }
    if (body.otp === '222222') {
      await route.fulfill({
        status: 429,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Too many tries. Wait a minute.' }),
      });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  await page.route('**/projects?from=code', async (route) => {
    await route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Landed</h1>' });
  });

  await page.goto('/sign-in?next=%2Fprojects%3Ffrom%3Dcode');
  await expect(page.getByRole('heading', { name: 'Sign in to PaperWeave' })).toBeVisible();
  await expect(page.locator('main')).toContainText(
    'Write LaTeX papers on the page itself. Enter your email address to get a one-time sign-in link.',
  );
  const emailInput = page.getByLabel('Email address');
  await expect(emailInput).toHaveAttribute('type', 'email');
  await expect(emailInput).toHaveAttribute('autocomplete', 'email');
  await expect(emailInput).toHaveAttribute('autocapitalize', 'none');
  await expect(emailInput).toHaveAttribute('spellcheck', 'false');

  await emailInput.fill(visitor.email);
  await page.getByRole('button', { name: 'Email me a sign-in link' }).click();

  // Check-your-email step appears with bold address, 15-minute copy, and 6-digit code field.
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await expect(page.getByRole('status')).toContainText(
    `If ${visitor.email} has access, look for a sign-in link and a 6-digit code. Both work once and expire in 15 minutes.`,
  );
  await expect(page.locator('main strong')).toHaveText(visitor.email);
  expect(magicLinkCalls).toBe(1);

  const codeInput = page.getByLabel('6-digit code');
  await expect(codeInput).toHaveAttribute('inputmode', 'numeric');
  await expect(codeInput).toHaveAttribute('autocomplete', 'one-time-code');
  await expect(codeInput).toHaveAttribute('pattern', '[0-9]{6}');
  await expect(codeInput).toHaveAttribute('maxlength', '6');

  // Wrong code shows inline polite error and focuses the code field.
  await codeInput.fill('111111');
  await page.getByRole('button', { name: 'Sign in' }).click();
  const polite = page.locator('main [aria-live="polite"]');
  await expect(polite).toContainText("That code didn't work. Check it, or send a new one.");
  await expect(codeInput).toBeFocused();
  expect(otpCalls).toEqual([{ email: visitor.email, otp: '111111' }]);

  // 429 shows the server's message and focuses the code field.
  await codeInput.fill('222222');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(polite).toContainText('Too many tries. Wait a minute.');
  await expect(codeInput).toBeFocused();

  // "Send again" starts disabled with a 30 s countdown, enables at 0, and re-posts magic-link.
  const resendButton = page.getByRole('button', { name: /^Send again/ });
  await expect(resendButton).toBeDisabled();
  await expect(resendButton).toHaveText('Send again in 30s');
  await page.clock.fastForward(29_000);
  await expect(resendButton).toBeDisabled();
  await expect(resendButton).toHaveText('Send again in 1s');
  await page.clock.fastForward(2_000);
  await expect(resendButton).toBeEnabled();
  await expect(resendButton).toHaveText('Send again');
  await resendButton.click();
  await expect(resendButton).toBeDisabled();
  await expect(resendButton).toHaveText('Send again in 30s');
  expect(magicLinkCalls).toBe(2);

  // A link from a newer server may reach an older verification endpoint during rollout.
  await codeInput.fill('333333');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(codeInput).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText(
    `If ${visitor.email} has access, look for a sign-in link. It works once and expires in 15 minutes.`,
  );

  // "Use a different email" returns to the first step and keeps the entered email address.
  await page.getByRole('button', { name: 'Use a different email' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in to PaperWeave' })).toBeVisible();
  await expect(page.getByLabel('Email address')).toHaveValue(visitor.email);

  // Submitting again and pasting a full 6-digit code auto-submits and navigates to `next`.
  await page.getByRole('button', { name: 'Email me a sign-in link' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await page.getByLabel('6-digit code').evaluate((el) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', '654321');
    el.dispatchEvent(
      new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }),
    );
  });
  await expect(page).toHaveURL(/\/projects\?from=code$/);
  expect(otpCalls.at(-1)).toEqual({ email: visitor.email, otp: '654321' });
});

test(
  'an invitation opened before signing in says so and for which address; one no longer valid says that',
  { tag: '@a11y' },
  async ({ browser }) => {
    const owner = await person(browser, 'asks-owner');
    const guest = await person(browser, 'asks-guest');
    const late = await person(browser, 'asks-late');
    const name = `Asked in ${run}`;
    await owner.page.goto('/sign-in');
    await signInByEmail(owner.page, owner.email);
    await newPaper(owner.page, name);
    await expect(owner.page.getByRole('heading', { name })).toBeVisible();
    await owner.page.getByLabel('Their email address').fill(guest.email);
    await owner.page.getByRole('button', { name: 'Send invitation' }).click();
    await expect(owner.page.getByRole('status')).toContainText(`Invitation sent to ${guest.email}`);
    const invitation = await emailedLink(guest.email, '/invitations/');

    // Not signed in: the page that asks for an address says why it is asking, and for which one.
    await guest.page.goto(invitation);
    await expect(guest.page).toHaveURL(/\/sign-in\?next=%2Finvitations%2F/);
    const main = guest.page.locator('main');
    await expect(main).toContainText(
      'You have been invited to a paper on PaperWeave. The invitation is for a…@example.org: sign in with that address',
    );
    // To someone who has not signed in: not the whole address, nor anything of the paper.
    await expect(main).not.toContainText(guest.email);
    await expect(main).not.toContainText(name);
    await expect(guest.page.getByLabel('Email address')).toHaveValue('');
    await audit(guest.page, 'the sign-in page reached from an invitation');
    // It is still there while the link is on its way, and the link leads back to the invitation.
    await signInByEmail(guest.page, guest.email);
    await expect(guest.page.getByRole('heading', { name: `Join “${name}”` })).toBeVisible();
    await joinPaper(guest.page);
    await expect(guest.page.getByText('You are an editor')).toBeVisible();

    // The same link again, used by now, opened by someone not signed in: said before they sign in.
    await late.page.goto(invitation);
    await expect(late.page.locator('main')).toContainText(
      'This invitation is not valid any more. It may have been used already or have expired.',
    );
    await expect(late.page.locator('main')).not.toContainText('You have been invited');
    await audit(late.page, 'the sign-in page reached from an invitation that is no longer valid');
    await signInByEmail(late.page, late.email);
    await expect(late.page.getByRole('heading', { name: 'Your papers' })).toBeVisible();

    // An address that only looks like an invitation's, and the plain page, say nothing of one.
    const plain = await person(browser, 'asks-plain');
    await plain.page.goto('/sign-in?next=/invitations/not-a-token');
    await expect(plain.page.getByRole('heading', { name: 'Sign in to PaperWeave' })).toBeVisible();
    await expect(plain.page.locator('main')).not.toContainText('You have been invited');
    await expect(plain.page.locator('main')).not.toContainText(/invit/i);
  },
);

test(
  'the owner deletes a paper after being shown what goes; an editor with a file open is told, and nobody can open it again',
  { tag: '@a11y' },
  async ({ browser }) => {
    const owner = await person(browser, 'deletes-owner');
    const guest = await person(browser, 'deletes-guest');
    const { page } = owner;
    const name = `Wrong archive ${run}`;
    const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `${name}.zip`);
    const main =
      '\\documentclass{article}\n\\begin{document}\nNot for this place.\n\\end{document}\n';
    writeFileSync(zip, await writeZip([{ path: 'main.tex', bytes: Buffer.from(main) }]));
    await page.goto('/sign-in');
    await signInByEmail(page, owner.email);
    await importPaperByDialog(page, zip);
    // An imported paper opens in its editor; its overview has the invitation form and the rest.
    await expect(page).toHaveURL(EDITOR);
    const paper = `/projects/${paperId(page)}`;
    await toOverview(page);
    await expect(page.getByRole('heading', { name })).toBeVisible();

    await page.getByLabel('Their email address').fill(guest.email);
    await page.getByRole('button', { name: 'Send invitation' }).click();
    await expect(page.getByRole('status')).toContainText('Invitation sent');
    await guest.page.goto('/sign-in');
    await signInByEmail(guest.page, guest.email);
    await guest.page.goto(await emailedLink(guest.email, '/invitations/'));
    await joinPaper(guest.page);
    await expect(guest.page.getByText('You are an editor')).toBeVisible();

    // An editor is not offered it, and the page that asks is the owner's alone.
    await expect(guest.page.getByRole('link', { name: 'Delete this paper…' })).toHaveCount(0);
    await guest.page.goto(`${paper}/delete`);
    await expect(guest.page.getByRole('main').getByRole('alert')).toHaveText(
      'Only the owner of a paper can delete it.',
    );
    await expect(guest.page.getByRole('button')).toHaveCount(0);
    // The editor has the file open when the paper goes: the paper's address opens it.
    await guest.page.goto(paper);
    await expect(guest.page).toHaveURL(EDITOR);
    const status = guest.page.getByRole('region', { name: /^Editor for/ }).getByRole('status');
    await expect(status).toHaveText('All edits saved.');

    // The owner is shown what goes, and nothing has gone yet.
    await page.getByRole('link', { name: 'Delete this paper…' }).click();
    await expect(page.getByRole('heading', { name: `Delete \u201C${name}\u201D` })).toBeVisible();
    await expect(page.getByRole('main')).toContainText('one file');
    await expect(page.getByRole('main')).toContainText(
      'one other person is on the paper, and will lose it too',
    );
    await expect(page.getByRole('main')).toContainText('Nothing has been deleted yet.');
    await audit(page, 'the page that asks before a paper is deleted');
    // Back to the paper is back to its editor.
    await page.getByRole('link', { name: 'Back to the paper' }).click();
    await expect(page).toHaveURL(EDITOR);
    await expect(page.getByRole('heading', { name })).toBeVisible();

    await page.goto(`${paper}/overview`);
    await page.getByRole('link', { name: 'Delete this paper…' }).click();
    await expect(page.getByRole('main')).toContainText('It cannot be undone');
    // Without the paper's exact name nothing is deleted, and the page says why.
    await page.getByLabel(/To confirm, type the paper/).fill(`${name} `.toLowerCase());
    await page.getByRole('button', { name: 'Delete this paper for everyone' }).click();
    await expect(page.getByRole('main').getByRole('alert')).toContainText('Nothing was deleted');
    await page.goto(`${paper}/overview`);
    await expect(page.getByRole('heading', { name })).toBeVisible();
    // Each editor opened above asked for a build. One being made holds its row, and deleting
    // waits three seconds behind it and then says to try again (`deleteProject`): on a busy
    // build worker that was the answer here. So the paper's builds are let finish first.
    await expect
      .poll(
        async () =>
          (
            (await (await page.request.get(`${paper}/builds`)).json()) as {
              latest: { status: string } | null;
            }
          ).latest?.status,
        { timeout: 30_000 },
      )
      .not.toBe('queued');
    await page.getByRole('link', { name: 'Delete this paper…' }).click();
    await page.getByLabel(/To confirm, type the paper/).fill(name);
    await page.getByRole('button', { name: 'Delete this paper for everyone' }).click();
    await expect(page.getByRole('heading', { name: 'Your papers' })).toBeVisible();
    await expect(page.getByRole('status')).toHaveText(
      `Deleted \u201C${name}\u201D. It is gone for everyone who was on it.`,
    );
    await expect(page.getByRole('link', { name })).toHaveCount(0);
    await audit(page, 'the list of papers after one is deleted');

    // The editor's page says so, without a reload, and takes no more typing.
    await expect(status).toHaveText(
      'You no longer have access to this file, or it has been deleted.',
      { timeout: 20_000 },
    );
    await expect(guest.page.locator('.editor-notice')).toHaveText(
      /^You are no longer a member of this paper, or its owner has deleted it\./,
    );

    // Nobody can open it again: the paper, its file, its download, or the page that asks.
    for (const who of [page, guest.page]) {
      await who.goto(paper);
      await expect(who.getByRole('heading', { name: 'Nothing here' })).toBeVisible();
    }
    await page.goto(`${paper}/delete`);
    await expect(page.getByRole('heading', { name: 'Nothing here' })).toBeVisible();
    expect((await page.request.get(`${paper}/export`)).status()).toBe(404);
    await guest.page.goto('/projects');
    await expect(guest.page.getByRole('heading', { name: 'Your papers' })).toBeVisible();
    await expect(guest.page.getByRole('link', { name })).toHaveCount(0);
  },
);

test('the owner hands the paper to an editor', { tag: '@a11y' }, async ({ browser }) => {
  const owner = await person(browser, 'handover-owner');
  const guest = await person(browser, 'handover-guest');
  await owner.page.goto('/sign-in');
  await signInByEmail(owner.page, owner.email);
  await newPaper(owner.page, `Handover ${run}`);
  await expect(owner.page.getByRole('heading', { name: `Handover ${run}` })).toBeVisible();
  const paper = `/projects/${paperId(owner.page)}`;
  await owner.page.getByLabel('Their email address').fill(guest.email);
  await owner.page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(owner.page.getByRole('status')).toContainText('Invitation sent');
  await guest.page.goto('/sign-in');
  await signInByEmail(guest.page, guest.email);
  await guest.page.goto(await emailedLink(guest.email, '/invitations/'));
  await joinPaper(guest.page);
  await expect(guest.page.getByText('You are an editor')).toBeVisible();

  // Only the owner is offered the page, and it has no button for anyone else.
  await guest.page.goto(`${paper}/owner`);
  await expect(guest.page.getByRole('main').getByRole('alert')).toHaveText(
    'Only the owner of a paper can hand it to someone else.',
  );
  await expect(guest.page.getByRole('button')).toHaveCount(0);

  await owner.page.getByRole('link', { name: 'Hand this paper to someone else…' }).click();
  await expect(owner.page.getByRole('main')).toContainText('You cannot take it back');
  await audit(owner.page, 'the page that asks before a paper is handed over');
  await owner.page.getByLabel('The new owner').selectOption({ label: `${guest.email}, editor` });
  await owner.page.getByRole('button', { name: 'Hand over this paper' }).click();
  await expect(owner.page.getByRole('status')).toContainText(
    `${guest.email} is now the owner of this paper`,
  );
  await expect(owner.page.getByText('You are an editor', { exact: true })).toBeVisible();
  await expect(owner.page.getByLabel('Their email address')).toHaveCount(0);
  await expect(owner.page.getByRole('link', { name: 'Delete this paper…' })).toHaveCount(0);

  await guest.page.goto(`${paper}/overview`);
  await expect(guest.page.getByText('You are the owner')).toBeVisible();
  await expect(guest.page.getByLabel('Their email address')).toBeVisible();
  await expect(guest.page.getByRole('link', { name: 'Delete this paper…' })).toBeVisible();
});

test(
  'the papers page: a new paper from its dialog, views, search, sort, and each row’s actions',
  { tag: '@a11y' },
  async ({ browser }) => {
    test.setTimeout(150_000);
    const owner = await person(browser, 'home-owner');
    const other = await person(browser, 'home-other');
    const { page } = owner;
    await page.goto('/sign-in');
    await signInByEmail(page, owner.email);

    // No papers yet: both ways to start are in reach without opening the menu.
    await expect(page.getByRole('heading', { name: 'Start your first paper' })).toBeVisible();
    const welcome = page.getByRole('region', { name: 'Start your first paper' });
    await expect(
      welcome.getByText(
        'Start a paper from a template, or import a .zip from Overleaf or your computer.',
      ),
    ).toBeVisible();
    await expect(welcome.getByRole('button')).toHaveCount(2);
    await audit(page, 'the papers page with no papers');
    await welcome.getByRole('button', { name: 'Import project' }).click();
    await expect(page.getByRole('dialog').getByLabel('Archive file')).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: /Blank Article/ }).click();
    let dialog = page.getByRole('dialog', { name: 'New paper — Blank Article' });
    await expect(dialog.getByLabel('Name of a new paper')).toBeFocused();
    await expect(dialog.getByLabel('Template')).toHaveValue('article');
    await audit(page, 'the New paper dialog');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Start your first paper' })).toBeVisible();

    // + New Paper: a menu of what to start from; the dialog's template can still be changed.
    await page.getByRole('button', { name: 'New Paper' }).click();
    await expect(page.getByRole('menuitem')).toHaveText([
      'Blank Article',
      'IEEE Conference',
      'AMS Math',
      'Upload Project (ZIP/tar)',
      'Empty Paper',
    ]);
    await page.getByRole('menuitem', { name: 'AMS Math' }).click();
    dialog = page.getByRole('dialog', { name: 'New paper — AMS Math' });
    await dialog.getByLabel('Template').selectOption('article');
    await expect(page.getByRole('dialog', { name: 'New paper — Blank Article' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // A template opens the editor on its root file; an empty paper opens its overview.
    const alpha = `Alpha ${run}`;
    const beta = `Beta ${run}`;
    const gamma = `Gamma ${run}`;
    const alphaId = await newPaper(page, alpha, 'article');
    await expect(page).toHaveURL(EDITOR);
    await page.goto('/projects');
    await newPaper(page, beta);
    await expect(page).toHaveURL(OVERVIEW);

    // Someone else's paper, shared with the owner as a reviewer.
    await other.page.goto('/sign-in');
    await signInByEmail(other.page, other.email);
    await newPaper(other.page, gamma);
    await other.page.getByLabel('Their email address').fill(owner.email);
    await other.page.getByLabel('Their role').selectOption('reviewer');
    await other.page.getByRole('button', { name: 'Send invitation' }).click();
    await expect(other.page.getByRole('status')).toContainText('Invitation sent');
    await page.goto(await emailedLink(owner.email, '/invitations/'));
    await joinPaper(page);
    await expect(page.getByText('You are a reviewer')).toBeVisible();

    await page.goto('/projects');
    const table = page.getByRole('table', { name: 'Papers' });
    const titles = table.locator('.papers-title-link');
    const views = page.getByRole('navigation', { name: 'Paper views' });
    const current = views.locator('[aria-current="page"]');
    await expect(current).toHaveCount(1);
    await expect(current).toHaveAccessibleName(/^All Papers/);
    // Newest first, by default.
    await expect(titles).toHaveText([gamma, beta, alpha]);
    await expect(page.getByText('3 papers', { exact: true })).toBeVisible();
    await expect(table.getByRole('columnheader', { name: 'Last Modified' })).toHaveAttribute(
      'aria-sort',
      'descending',
    );
    // Who owns each, and in what role the person is on it.
    const gammaRow = table.getByRole('row', { name: new RegExp(gamma) });
    await expect(gammaRow.getByRole('cell').first()).toContainText('reviewer');
    await expect(gammaRow.getByRole('cell').first()).toContainText(
      other.email.slice(0, other.email.indexOf('@')),
    );
    await expect(
      table
        .getByRole('row', { name: new RegExp(alpha) })
        .getByRole('cell')
        .first(),
    ).toContainText('You');
    await audit(page, 'the papers page with papers');

    // Sorted by title: from the menu, then the other way from the column's header.
    await page.getByLabel('Sort by').selectOption('title');
    await expect(titles).toHaveText([alpha, beta, gamma]);
    await table.getByRole('button', { name: 'Title' }).click();
    await expect(titles).toHaveText([gamma, beta, alpha]);
    await expect(table.getByRole('columnheader', { name: 'Title' })).toHaveAttribute(
      'aria-sort',
      'descending',
    );
    await table.getByRole('button', { name: 'Last Modified' }).click();
    await expect(titles).toHaveText([gamma, beta, alpha]);

    // Views: the person's own, those shared with them, those waiting for review.
    await views.getByRole('button', { name: /^Your Papers/ }).click();
    await expect(views.getByRole('button', { name: /^Your Papers/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(titles).toHaveText([beta, alpha]);
    await expect(page.getByText('2 of 3 papers')).toBeVisible();
    await views.getByRole('button', { name: /^Shared with You/ }).click();
    await expect(page.getByRole('heading', { name: 'Shared with you', level: 1 })).toBeVisible();
    await expect(current).toHaveCount(1);
    await expect(current).toHaveAccessibleName(/^Shared with You/);
    await expect(titles).toHaveText([gamma]);
    await views.getByRole('button', { name: /^Needs Review/ }).click();
    await expect(page.getByText('No papers match your current view or search.')).toBeVisible();
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(titles).toHaveText([gamma, beta, alpha]);

    // Search: by name, case aside; cleared from its own button.
    await page.getByRole('searchbox', { name: 'Search papers' }).fill(`beta ${run}`.toUpperCase());
    await expect(titles).toHaveText([beta]);
    await expect(page.getByText('1 of 3 papers')).toBeVisible();
    await page.getByRole('button', { name: 'Clear search' }).click();
    await expect(titles).toHaveText([gamma, beta, alpha]);

    // A row's actions: rename (the owner's paper only), then delete after typing its name.
    await page.getByRole('button', { name: `More actions for ${gamma}` }).click();
    await expect(page.getByRole('menuitem', { name: 'Rename' })).toHaveCount(0);
    await expect(page.getByRole('menuitem', { name: 'Leave paper' })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: `More actions for ${alpha}` }).click();
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    dialog = page.getByRole('dialog', { name: 'Rename paper' });
    await expect(dialog.getByLabel('New name')).toHaveValue(alpha);
    await dialog.getByLabel('New name').fill(`Aleph ${run}`);
    await dialog.getByRole('button', { name: 'Save name' }).click();
    await expect(page.getByText(`Renamed paper to “Aleph ${run}”.`)).toBeVisible();
    await expect(titles).toContainText([`Aleph ${run}`]);
    await page.reload();
    await expect(titles).toContainText([`Aleph ${run}`]);

    await page.getByRole('button', { name: `More actions for ${beta}` }).click();
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    dialog = page.getByRole('dialog', { name: `Delete “${beta}”` });
    const confirm = dialog.getByRole('button', { name: 'Delete this paper for everyone' });
    await expect(confirm).toBeDisabled();
    await dialog.getByLabel(/to confirm/).fill(beta);
    await confirm.click();
    await expect(
      page.getByText(`Deleted “${beta}”. It is gone for everyone who was on it.`),
    ).toBeVisible();
    await expect(titles).toHaveText([gamma, `Aleph ${run}`]);

    // A title opens the paper's editor.
    await table.getByRole('link', { name: `Aleph ${run}`, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/projects/${alphaId}/files/[0-9a-f-]{36}$`));
  },
);

test('a long title stays on one compact row and clicking the edit time opens that paper', async ({
  browser,
}) => {
  const { page, email } = await person(browser, 'papers-row');
  await page.goto('/sign-in');
  await signInByEmail(page, email);
  const name = `Long ${'title'.repeat(30)} ${run}`;
  const id = await newPaper(page, name);
  await page.goto('/projects');
  const row = page.getByRole('row', { name: /Long title/ });
  const title = row.getByRole('link', { name, exact: true });
  await expect(title).toHaveAttribute('title', name);
  await expect(row.locator('time')).toHaveText(/^Edited (just now|\d+ minutes? ago)$/);
  await expect(row.getByRole('button', { name: `More actions for ${name}` })).toBeVisible();
  await expect(title.locator('button, a')).toHaveCount(0);
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 800 });
    const height = await row.evaluate((el) => el.getBoundingClientRect().height);
    expect(height).toBeGreaterThanOrEqual(52);
    expect(height).toBeLessThanOrEqual(60);
    expect(
      await title
        .locator('span')
        .evaluate(
          (el) =>
            el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis',
        ),
    ).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  }
  const time = await row.locator('time').boundingBox();
  await page.mouse.click(time!.x + time!.width / 2, time!.y + time!.height / 2);
  await expect(page).toHaveURL(new RegExp(`/projects/${id}/overview$`));
});

test('a paper’s address opens its editor on the root file; with nothing to edit, or a query, its overview', async ({
  browser,
}) => {
  const { page, email } = await person(browser, 'address');
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Address ${run}.zip`);
  writeFileSync(
    zip,
    await writeZip([
      { path: 'appendix.tex', bytes: Buffer.from('An appendix.\n') },
      {
        path: 'paper.tex',
        bytes: Buffer.from(
          '\\documentclass{article}\n\\begin{document}\nThe root.\n\\input{appendix}\n\\end{document}\n',
        ),
      },
    ]),
  );
  await page.goto('/sign-in');
  await signInByEmail(page, email);
  await importPaperByDialog(page, zip);
  await expect(page).toHaveURL(EDITOR);
  const id = paperId(page);
  // The root file, not the first in the list.
  await expect(page.getByRole('region', { name: 'Editor for paper.tex' })).toBeVisible();
  await page.goto(`/projects/${id}`);
  await expect(page).toHaveURL(EDITOR);
  await expect(page.getByRole('region', { name: 'Editor for paper.tex' })).toBeVisible();
  // Asked with a query (as the flows that report back are): the overview, query and all.
  await page.goto(`/projects/${id}?error=Something%20went%20wrong`);
  await expect(page).toHaveURL(
    new RegExp(`/projects/${id}/overview\\?error=Something(\\+|%20)went(\\+|%20)wrong$`),
  );
  await expect(page.getByRole('main').getByRole('alert').first()).toContainText(
    'Something went wrong',
  );

  // An empty paper has nothing to edit: its address is its overview.
  await page.goto('/projects');
  const empty = await newPaper(page, `Nothing to edit ${run}`);
  await page.goto(`/projects/${empty}`);
  await expect(page).toHaveURL(`${ORIGIN}/projects/${empty}/overview`);
  await expect(page.getByRole('heading', { name: `Nothing to edit ${run}` })).toBeVisible();
});
