// P18: the page is drawn in the type of the paper's own look. Builds a real `article` paper and an
// IEEE one, waits for the build's look, and compares what Pages draws (computed sizes and
// positions, in points) with what the look says the PDF has; saves a shot of the page and of the
// PDF's raster beside it. Runs only where the web server was started with PAGES=1.
import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { choosePages, newPaper, paperId, person, run, signIn, type Start } from './helpers';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const PT = 72 / 96;
const SHOTS = process.env.PAGES_SHOTS ?? 'test-results/pages-type';

type Served = {
  body: { size: number };
  leading: { value: number };
  columns: { left: number; width: number }[];
  margins: { topToFirstBaseline: number | null };
  page: { width: number };
  headings: { section?: { size: number; font: string } };
  confidence: string;
};

for (const [start, name] of [
  ['article', 'article'],
  ['ieee', 'IEEEtran'],
] as [Start, string][]) {
  test(`${name}: Pages draws the PDF's type to within 0.5 pt`, async ({ browser }) => {
    test.setTimeout(240_000);
    const { page, email } = await person(browser, `pages-type-${name}`);
    await page.goto('/sign-in');
    await signIn(page, email);
    await newPaper(page, `Pages type ${name} ${run}`, start);
    // IEEEtran, in two columns, opens in Source (lib/pages/opens.ts).
    await choosePages(page);
    const id = await paperId(page);

    // The real build, then its look.
    await expect(page.locator('.build').getByRole('status', { includeHidden: true })).toHaveText(
      'The PDF is up to date.',
      { timeout: 150_000 },
    );
    let look: Served | null = null;
    await expect
      .poll(
        async () => {
          const b = await (await page.request.get(`/projects/${id}/builds`)).json();
          if (!b.lastGood) return 0;
          const r = await page.request.get(`/projects/${id}/builds/${b.lastGood.id}/look`);
          if (r.status() === 200) look = (await r.json()) as Served;
          return r.status();
        },
        { timeout: 90_000, intervals: [1000] },
      )
      .toBe(200);
    await page.reload();
    const view = page.getByTestId('pages-view');
    await expect(view.locator('.pg-sheet').first()).toBeVisible({ timeout: 30_000 });

    const drawn = await view.evaluate((root) => {
      const galley = root.querySelector('.pg-galley')!;
      const sheet = root.querySelector('.pg-sheet')!.getBoundingClientRect();
      const px = (el: Element | null) => (el ? parseFloat(getComputedStyle(el).fontSize) : 0);
      const lineH = (el: Element | null) => (el ? parseFloat(getComputedStyle(el).lineHeight) : 0);
      // The baseline of an element's first line: a zero-height box sitting on it.
      const baseline = (el: Element) => {
        const mark = document.createElement('span');
        mark.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
        const line = el.querySelector('.pg-l') ?? el;
        line.prepend(mark);
        const y = mark.getBoundingClientRect().bottom;
        mark.remove();
        return y - sheet.top;
      };
      // The body's: the abstract above it is set smaller and further in, as the build printed it.
      const p = galley.querySelector('p:not(.pg-abs)');
      const h = galley.querySelector('h2');
      const rootStyle = (root as HTMLElement).style;
      return {
        body: px(p),
        bodyLine: lineH(p),
        h2: px(h),
        h2Family: h ? getComputedStyle(h).fontFamily : '',
        h2Weight: h ? getComputedStyle(h).fontWeight : '',
        // The text block's left edge: the body paragraph's box (the abstract above it is set in).
        left: (p ?? galley).getBoundingClientRect().left - sheet.left,
        firstBodyBaseline: p ? baseline(p) : null,
        firstHeadBaseline: h ? baseline(h) : null,
        bodyVar: rootStyle.getPropertyValue('--pg-size'),
        // (In the page indicator's details, off the page.)
        note: document.querySelector('.pg-details .pages-note:not([hidden])')?.textContent ?? null,
      };
    });
    const l = look!;
    const rows = {
      'body size (pt)': [drawn.body * PT, l.body.size],
      'body line step (pt)': [drawn.bodyLine * PT, l.leading.value],
      'text left (pt)': [drawn.left * PT, l.columns[0]!.left],
      ...(l.headings.section && drawn.h2
        ? { 'section size (pt)': [drawn.h2 * PT, l.headings.section.size] }
        : {}),
    } as Record<string, [number, number]>;
    console.log(
      `P18 ${name}: confidence ${l.confidence}, first body baseline ${
        drawn.firstBodyBaseline === null ? 'n/a' : (drawn.firstBodyBaseline * PT).toFixed(2)
      } pt (look: first baseline of page ${l.margins.topToFirstBaseline}), note: ${drawn.note}`,
    );
    for (const [what, [got, want]] of Object.entries(rows)) {
      console.log(
        `P18 ${name}: ${what}: page ${got.toFixed(2)}, PDF ${want.toFixed(2)}, diff ${(got - want).toFixed(3)}`,
      );
      // The body size is TeX's nominal size (11 pt), the PDF's 10.91: within 0.5 pt.
      expect(Math.abs(got - want), what).toBeLessThan(0.5);
    }
    if (drawn.h2) expect(Number(drawn.h2Weight)).toBeGreaterThanOrEqual(400);
    if (start === 'ieee') {
      expect(l.columns).toHaveLength(2);
      const [left, right] = l.columns;
      const crop = view.locator('[data-crop="maketitle"]');
      await expect(crop.getByRole('img', { name: /Second Author/ })).toBeVisible({
        timeout: 30_000,
      });
      const width = (right!.left + right!.width - left!.left) / PT;
      expect((await crop.boundingBox())!.width).toBeCloseTo(width, 0);
      expect((await crop.locator('canvas').boundingBox())!.width).toBeCloseTo(width, 0);
      await expect(view.getByText('\\title{Title of the Paper}', { exact: true })).toBeHidden();
      await expect(view.getByText(/\\author\{\\IEEEauthorblockN\{First Author\}/)).toBeHidden();
    }

    // The page beside the PDF's raster.
    mkdirSync(SHOTS, { recursive: true });
    await view.screenshot({ path: `${SHOTS}/${name}-pages.png` });
    await page.getByRole('button', { name: 'PDF', exact: true }).click();
    const canvas = page
      .getByRole('dialog', { name: 'Compiled PDF' })
      .locator('.pdf-page canvas')
      .first();
    await expect(canvas).toBeVisible({ timeout: 30_000 });
    await canvas.screenshot({ path: `${SHOTS}/${name}-pdf.png` });
  });
}
