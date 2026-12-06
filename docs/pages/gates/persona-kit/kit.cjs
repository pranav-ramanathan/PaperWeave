/* A Node script run with `node`, outside the app's build: Node's own globals. */
/* global require, module, process, fetch, setTimeout */
/* eslint-disable @typescript-eslint/no-require-imports */
// Shared helpers for the end-user test of the local PaperWeave instance (http://localhost:3200).
// require('playwright') resolves from any directory here; run scripts with: node <script>.cjs
const { chromium } = require('playwright');
const BASE = process.env.PW_BASE ?? 'http://localhost:3200';
const MAIL = process.env.PW_MAIL ?? 'http://localhost:8025';
let people = 0;

/** The sign-in link last emailed to this address that contains `containing`. */
async function emailedLink(to, containing = '/sign-in/confirm', after = 0) {
  for (let i = 0; i < 60; i++) {
    const found = await (
      await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`)
    ).json();
    for (const m of found.messages ?? []) {
      if (after && new Date(m.Created).getTime() < after) continue;
      const { Text } = await (await fetch(`${MAIL}/api/v1/message/${m.ID}`)).json();
      const link = /https?:\/\/\S+/.exec(Text)?.[0];
      if (link?.includes(containing)) return link;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`no email with a ${containing} link reached ${to}`);
}

/** The text of every email sent to an address (invitations, mentions, ...). */
async function emails(to) {
  const found = await (
    await fetch(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`)
  ).json();
  const out = [];
  for (const m of found.messages ?? []) {
    const msg = await (await fetch(`${MAIL}/api/v1/message/${m.ID}`)).json();
    out.push({ subject: msg.Subject, text: msg.Text, created: m.Created });
  }
  return out;
}

/**
 * A new browser window for one person. Each person gets an address of their own in
 * x-forwarded-for, as a proxy in front would report, so that per-address rate limits behave as
 * they would for real people. Options go to browser.newContext (viewport, colorScheme,
 * reducedMotion, deviceScaleFactor...).
 */
async function person(browser, opts = {}) {
  const ip = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${++people}`;
  const context = await browser.newContext({
    baseURL: BASE,
    viewport: { width: 1440, height: 900 },
    ...opts,
    extraHTTPHeaders: { 'x-forwarded-for': ip, ...(opts.extraHTTPHeaders ?? {}) },
  });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
  page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message));
  return { context, page, consoleErrors };
}

/** Sign in on the sign-in page by emailed link, as a person does. */
async function signIn(page, email) {
  const asked = Date.now() - 1000;
  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Email me a sign-in link' }).click();
  await page.getByRole('status').filter({ hasText: 'Check' }).waitFor();
  await page.goto(await emailedLink(email, '/sign-in/confirm', asked));
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL((url) => url.pathname !== '/sign-in/confirm');
}

module.exports = { chromium, BASE, MAIL, emailedLink, emails, person, signIn };
