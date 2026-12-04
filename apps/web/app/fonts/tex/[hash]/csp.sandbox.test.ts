// Needs Docker and the TeX image. Run: SANDBOX=1 vitest run "apps/web/app/fonts/tex/[hash]/csp.sandbox.test.ts"
//
// CSP stays clean: a page under the app's real policy (proxy.ts) loads a font the service made,
// from /fonts/tex/<hash>, as a style sheet of its own with the page's number, and the browser
// reports no violation and uses the font.
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from 'vitest';
import { makeTexFont } from '../../../../../workers/src/fonts.ts';
import { pagePolicy } from '../../../../proxy';

const RUN = process.env.SANDBOX === '1';

test.skipIf(!RUN)(
  'a served font loads under the pages policy with no violation',
  { timeout: 120_000 },
  async () => {
    const font = await makeTexFont('ptmr8r');
    const hash = createHash('sha256').update(font.woff2).digest('hex');
    const nonce = randomBytes(12).toString('base64');
    const policy = pagePolicy(nonce, 'ws://localhost:4100', false);
    const server = createServer((req, res) => {
      if (req.url === `/fonts/tex/${hash}`) {
        // What the route answers with (route.ts), headers included.
        res.writeHead(200, {
          'content-type': 'font/woff2',
          'x-content-type-options': 'nosniff',
          'cache-control': 'public, max-age=31536000, immutable',
          'content-security-policy': "frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
        });
        res.end(font.woff2);
      } else {
        res.writeHead(200, { 'content-type': 'text/html', 'content-security-policy': policy });
        res.end(
          `<!doctype html><meta charset="utf-8"><style nonce="${nonce}">` +
            `@font-face{font-family:"PW TeX Gyre Termes";font-weight:400;font-style:normal;` +
            `src:url(/fonts/tex/${hash}) format("woff2")}</style><p style="font-family:'PW TeX Gyre Termes'">Hello</p>`,
        );
      }
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const { chromium } = await import('@playwright/test');
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      const violations: string[] = [];
      await page.addInitScript(() =>
        document.addEventListener('securitypolicyviolation', (e) =>
          ((window as unknown as { v: string[] }).v ??= []).push(
            `${e.violatedDirective} ${e.blockedURI}`,
          ),
        ),
      );
      const failed: string[] = [];
      page.on('requestfailed', (r) => failed.push(r.url()));
      await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
      const loaded = await page.evaluate(async () => {
        await document.fonts.load('16px "PW TeX Gyre Termes"');
        return [...document.fonts].map((f) => f.family + ' ' + f.status);
      });
      violations.push(
        ...((await page.evaluate(() => (window as unknown as { v?: string[] }).v)) ?? []),
      );
      expect(violations).toEqual([]);
      expect(failed).toEqual([]);
      expect(loaded).toEqual(['PW TeX Gyre Termes loaded']);
    } finally {
      await browser.close();
      server.close();
    }
  },
);
