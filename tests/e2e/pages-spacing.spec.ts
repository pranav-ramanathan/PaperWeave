// Pages PAPER-SPACING: a paper that sets its paragraphs apart by space, not by an indent (6pt
// between paragraphs, no indent: fixtures/pages-spacing, the shape of the owner's ICML paper),
// keeps that space on the page while it is edited. The owner: "I just want the editing of the pdf
// to feel like I am editing the actual pdf."
//
// The page is held before the build's line map, so what is measured is the page's own layout:
// the one a person sees while typing, before a build comes back. Its look (TeX's numbers and the
// PDF's) is not held. Measured: the distance from the last line of one paragraph to the first line
// of the next, the line spacing (12pt) and \parskip (6pt), 18pt as the PDF has it; and the same
// between the two paragraphs Enter makes of one. Before, the page set nothing between paragraphs:
// 12pt, and Enter in a paper without indents looked like a new line, not a new paragraph.
//
// Waits are on what the page says it is doing (`data-look`, `data-pending`, `atRest`).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { atRest, choosePages, clickAfter, keysArrive, person, run } from './helpers';
import { GALLEY, PX, VIEW } from './pages-drawn';
import { signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const MAIN = readFileSync(join(import.meta.dirname, '../../fixtures/pages-spacing/main.tex'));
/** TeX points to PDF points. */
const BP = 72 / 72.27;
/** From the last baseline of a paragraph to the first of the next: \baselineskip and \parskip. */
const PITCH = (12 + 6) * BP;

/**
 * The paragraphs of the page as drawn: each one's text, and the top of its first and of its last
 * row, in points (rows of one face: the distance between two tops is the distance between their
 * baselines).
 */
const paragraphs = (page: Page) =>
  page.evaluate(
    ({ GALLEY, PX }) =>
      [...document.querySelectorAll<HTMLElement>(`${GALLEY} > p`)].flatMap((p) => {
        const rows = [...p.querySelectorAll('[data-line]')]
          .flatMap((piece) => [...piece.getClientRects()])
          .filter((r) => r.height > 1 && r.width > 0)
          .map((r) => r.top);
        if (!rows.length) return [];
        return [
          {
            text: (p.textContent ?? '').replace(/[\u200b\u2060]/g, '').replace(/\s+/g, ' '),
            first: Math.min(...rows) / PX,
            last: Math.max(...rows) / PX,
          },
        ];
      }),
    { GALLEY, PX },
  );

/** The distance from the last row of the paragraph starting `a` to the first of the one after it. */
async function pitchAfter(page: Page, a: RegExp) {
  const ps = await paragraphs(page);
  const i = ps.findIndex((p) => a.test(p.text.trim()));
  expect(i, `a paragraph ${a} with one after it`).toBeGreaterThanOrEqual(0);
  expect(ps[i + 1], `the paragraph after ${a}`).toBeTruthy();
  return { pitch: ps[i + 1]!.first - ps[i]!.last, next: ps[i + 1]!.text };
}

test('paragraphs of a paper set apart by 6pt are 6pt apart on the page, and Enter makes one', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-spacing');
  await page.setViewportSize({ width: 1280, height: 900 });
  // The build's line map is held for the whole test: the page stays on its own layout.
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route('**/builds/*/lines', async (route) => {
    await held;
    await route.fallback().catch(() => undefined);
  });
  try {
    await signInWithPaper(page, email, `pages-spacing ${run}`, [{ path: 'main.tex', text: MAIN }]);
    await page.getByRole('link', { name: 'main.tex' }).first().click();
    await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
    // A paper in two columns opens in Source (lib/pages/opens.ts).
    await choosePages(page);
    await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 180_000 });
    await atRest(page, { held: true });

    // Two paragraphs that follow one another at the top of the first column.
    const two = await pitchAfter(page, /^Openers of a paper/);
    expect(two.next).toMatch(/^Spacing that closes up/);
    expect(
      Math.abs(two.pitch - PITCH),
      'a line and 6pt from one paragraph to the next',
    ).toBeLessThanOrEqual(0.5);

    // Enter in the middle of the first: two paragraphs, as far apart as any two.
    await clickAfter(page, GALLEY, 'thought');
    await keysArrive(page, 1, () => page.keyboard.press('Enter'));
    await expect
      .poll(async () => (await paragraphs(page)).some((p) => /one thought$/.test(p.text.trim())), {
        message: 'the paragraph is split after "thought"',
      })
      .toBe(true);
    await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
    const split = await pitchAfter(page, /^Openers of a paper/);
    expect(split.next).toMatch(/^ends and the next begins/);
    expect(Math.abs(split.pitch - PITCH), 'a line and 6pt between the halves').toBeLessThanOrEqual(
      0.5,
    );
  } finally {
    release();
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  }
});
