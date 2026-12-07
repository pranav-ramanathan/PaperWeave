// Pages, section numbers of an `article` paper (G1-F4): each numbered heading is drawn with its
// number, as the build prints it ("1", "2.1"), before a build (counted from the text) and after
// one (the build's own); a heading added renumbers the ones after it; and drawing writes nothing
// into the file. Read on `article-basic`. Runs only where the web server was started with PAGES=1
// (README.md, "Test slots").
import { expect, type Page, test } from '@playwright/test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pdfText } from '../../apps/workers/src/linemap';
import { readZip, writeZip } from '../../packages/server/src/archive';
import { person, run, showSource, signIn } from './helpers';
import { importZip } from './start';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;
const FIXTURE = join(import.meta.dirname, '..', '..', 'fixtures', 'article-basic');
const TITLES = ['Introduction', 'Method', 'Setup', 'Results'];

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;
const builds = async (page: Page) =>
  (await (await page.request.get(`/projects/${projectOf(page)}/builds`)).json()) as {
    latest: { id: string; status: string; stale?: boolean } | null;
    lastGood: { id: string } | null;
  };

type Head = {
  title: string;
  /** What the widget before the title says, and where it took it from. */
  number: string | null;
  from: string | null;
  /** The heading's drawn text, from its first character. */
  drawn: string;
  /** From the number's left edge to the title's, in CSS pixels, and the heading's font size. */
  gap: number | null;
  size: number;
  /** Characters of the heading a person could select as text (the number is not among them). */
  selectable: string;
};

/** Every heading as drawn, in the order of the page. */
const headings = (page: Page): Promise<Head[]> =>
  page.evaluate((galley) => {
    const hs = [...document.querySelectorAll(`${galley} :is(h2, h3, h4)`)] as HTMLElement[];
    return hs.map((h) => {
      const num = h.querySelector<HTMLElement>('.pg-hnum');
      const title = (h.textContent ?? '').slice(num?.textContent?.length ?? 0).trim();
      // The left edge of the first letter of the title.
      const texts: Text[] = [];
      const walk = (n: Node) => {
        if (n instanceof Text) texts.push(n);
        else if (!(n instanceof HTMLElement && n.classList.contains('pg-hnum')))
          n.childNodes.forEach(walk);
      };
      h.childNodes.forEach(walk);
      const first = texts.find((t) => t.data.trim());
      let left: number | null = null;
      if (first) {
        const r = document.createRange();
        r.setStart(first, first.data.search(/\S/));
        r.setEnd(first, first.data.search(/\S/) + 1);
        left = r.getBoundingClientRect().left;
      }
      const cs = getComputedStyle(h);
      return {
        title,
        number: num?.textContent ?? null,
        from: num?.dataset.from ?? null,
        drawn: h.textContent ?? '',
        gap: num && left !== null ? left - num.getBoundingClientRect().left : null,
        size: parseFloat(cs.fontSize),
        selectable: (num ? getComputedStyle(num).userSelect : '') === 'none' ? title : '',
      };
    });
  }, GALLEY);

/** The numbers the PDF prints before each heading title, from the text pdf.js reads. */
async function pdfNumbers(page: Page, build: string, titles: string[]) {
  const bytes = await (
    await page.request.get(`/projects/${projectOf(page)}/builds/${build}/pdf`)
  ).body();
  const lines: string[] = [];
  for (const p of await pdfText(new Uint8Array(bytes))) {
    const rows = new Map<number, { x: number; s: string }[]>();
    for (const it of p.items) {
      if (!it.str.trim()) continue;
      const y = Math.round(it.transform[5]);
      rows.set(y, [...(rows.get(y) ?? []), { x: it.transform[4], s: it.str }]);
    }
    for (const row of rows.values())
      lines.push(
        row
          .sort((a, b) => a.x - b.x)
          .map((r) => r.s)
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim(),
      );
  }
  const found: Record<string, string> = {};
  for (const title of titles) {
    const line = lines.find((l) => new RegExp(`^\\d+(\\.\\d+)* ${title}$`).test(l));
    if (line) found[title] = line.split(' ')[0];
  }
  return found;
}

/** The newest build that has succeeded, once there is one that is not `not`. */
async function lastGood(page: Page, not = '') {
  let id = '';
  await expect
    .poll(
      async () => {
        const b = await builds(page);
        id = b.lastGood?.id ?? '';
        return id !== '' && id !== not && b.latest?.status === 'succeeded' && !b.latest.stale;
      },
      { timeout: 240_000, intervals: [1000] },
    )
    .toBe(true);
  return id;
}

/** The saved text of main.tex, as the paper's export gives it. */
async function exported(page: Page): Promise<Buffer> {
  const res = await page.request.get(`/projects/${projectOf(page)}/export`);
  const { entries } = await readZip(new Uint8Array(await res.body()));
  return Buffer.from(entries.find((e) => e.path === 'main.tex')!.bytes);
}

test('article-basic: headings are drawn with their numbers, before and after a build, and drawing writes nothing', async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const { page, email } = await person(browser, 'pages-headings');
  await page.setViewportSize({ width: 1280, height: 1400 });
  // The build's numbers are held back until the test lets them through: the page before a build.
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route('**/projects/*/builds/*/labels', async (route) => {
    await held;
    await route.fallback();
  });
  await page.goto('/sign-in');
  await signIn(page, email);
  const files = ['main.tex', 'refs.bib'].map((path) => ({
    path,
    bytes: readFileSync(join(FIXTURE, path)),
  }));
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Headings ${run}.zip`);
  writeFileSync(zip, await writeZip(files));
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false', { timeout: 60_000 });
  const original = readFileSync(join(FIXTURE, 'main.tex'));

  // 1. Before a build: counted from the text. Each heading's drawn text starts with its number.
  await expect.poll(async () => (await headings(page)).length, { timeout: 30_000 }).toBe(4);
  let heads = await headings(page);
  expect(heads.map((h) => h.title)).toEqual(TITLES);
  expect(heads.map((h) => h.number)).toEqual(['1', '2', '2.1', '3']);
  expect(heads.map((h) => h.from)).toEqual(['count', 'count', 'count', 'count']);
  for (const h of heads) {
    expect(h.drawn.startsWith(h.number!), `"${h.title}" starts with its number`).toBe(true);
    // The class's spacing: a quad (one em) after the number. The title starts that far past the
    // number's own width (the number is set in a box of its width and the gap).
    expect(h.gap!, `"${h.title}": room for the number and a quad`).toBeGreaterThan(h.size);
    expect(h.gap!, `"${h.title}": and not much more`).toBeLessThan(h.size * 2.5);
    // The number is never selectable text.
    expect(h.selectable).toBe(h.title);
  }
  // The number is not in what a selection takes, and not in the file.
  await page.locator(`${GALLEY} h2`).first().click();
  await page.keyboard.press('ControlOrMeta+a');
  const copied = await page.evaluate(() => window.getSelection()?.toString() ?? '');
  expect(copied).not.toMatch(/(^|\n)\s*2\.1\s/);
  expect(Buffer.compare(await exported(page), original), 'the file is as imported').toBe(0);

  // 2. After a build: the build's numbers, which are the PDF's.
  release();
  const built = await lastGood(page);
  await expect
    .poll(async () => (await headings(page)).map((h) => h.from), { timeout: 60_000 })
    .toEqual(['build', 'build', 'count', 'build']);
  const pdf = await pdfNumbers(page, built, TITLES);
  expect(pdf).toEqual({ Introduction: '1', Method: '2', Setup: '2.1', Results: '3' });
  heads = await headings(page);
  for (const h of heads) {
    expect(h.number, `"${h.title}" is drawn with the PDF's number`).toBe(pdf[h.title]);
    expect(h.drawn.startsWith(pdf[h.title])).toBe(true);
  }
  expect(Buffer.compare(await exported(page), original), 'the file is as imported').toBe(0);

  // 3. A section added before another renumbers it, and the ones after it, at once. It is
  // written in Source by another tab of the same person (Pages has no way to make a heading yet),
  // and reaches this one through the sync connection, as a co-author's edit does.
  const other = await page.context().newPage();
  await other.goto(page.url());
  await showSource(other);
  const code = other.locator('.editor .cm-content');
  await code.locator('.cm-line').filter({ hasText: '\\section{Results}' }).click();
  await other.keyboard.press('Home');
  await other.keyboard.insertText('\\section{Inserted}\n\n');
  await expect
    .poll(async () => (await headings(page)).map((h) => `${h.number} ${h.title}`), {
      timeout: 15_000,
    })
    .toEqual(['1 Introduction', '2 Method', '2.1 Setup', '3 Inserted', '4 Results']);
  // Until a build says otherwise these are the count's: the build's were of other text.
  expect((await headings(page)).map((h) => h.from)).not.toContain('build');

  // The next build prints the same numbers, and the page then takes them from it.
  const after = await lastGood(page, built);
  await expect
    .poll(async () => (await headings(page)).map((h) => h.from), { timeout: 60_000 })
    .toContain('build');
  const next = await pdfNumbers(page, after, [...TITLES, 'Inserted']);
  expect(next).toEqual({
    Introduction: '1',
    Method: '2',
    Setup: '2.1',
    Inserted: '3',
    Results: '4',
  });
  for (const h of await headings(page)) expect(h.number, h.title).toBe(next[h.title]);

  // 4. Taking it away again renumbers them back, and the file is as it was imported.
  await code.click();
  await other.keyboard.press('ControlOrMeta+z');
  await expect
    .poll(async () => (await headings(page)).map((h) => `${h.number} ${h.title}`), {
      timeout: 15_000,
    })
    .toEqual(['1 Introduction', '2 Method', '2.1 Setup', '3 Results']);
  await expect
    .poll(async () => Buffer.compare(await exported(page), original), { timeout: 30_000 })
    .toBe(0);
});

test('a page drawn again in the paper\u2019s look does not take an older build\u2019s numbers for the text\u2019s', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-headings-redraw');
  await page.setViewportSize({ width: 1280, height: 1400 });
  // The paper's own look is held back: the page is drawn in the class's until the test lets it
  // through, and is then drawn again, a new view. And, from when the test says, this page hears
  // nothing more of the builds: what it knows of them is what it knew before the text changed
  // (as it is between two of its polls, five seconds apart when nothing is under way).
  let showLook = () => {};
  const look = new Promise<void>((r) => (showLook = r));
  await page.route('**/projects/*/builds/*/look', async (route) => {
    await look;
    await route.fallback();
  });
  let deaf = false;
  let hear = () => {};
  const heard = new Promise<void>((r) => (hear = r));
  await page.route(/\/projects\/[0-9a-f-]{36}\/builds$/, async (route) => {
    if (deaf && route.request().method() === 'GET') await heard;
    await route.fallback().catch(() => {});
  });
  await page.goto('/sign-in');
  await signIn(page, email);
  const files = ['main.tex', 'refs.bib'].map((path) => ({
    path,
    bytes: readFileSync(join(FIXTURE, path)),
  }));
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Redraw ${run}.zip`);
  writeFileSync(zip, await writeZip(files));
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false', { timeout: 60_000 });

  // The build's numbers, on the page as the class's look draws it.
  await lastGood(page);
  await expect
    .poll(async () => (await headings(page)).map((h) => h.from), { timeout: 60_000 })
    .toEqual(['build', 'build', 'count', 'build']);
  await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'pending');
  deaf = true;

  // A section is added from another tab. The page counts again: the build was of other text.
  const other = await page.context().newPage();
  await other.goto(page.url());
  await showSource(other);
  await other
    .locator('.editor .cm-content .cm-line')
    .filter({ hasText: '\\section{Results}' })
    .click();
  await other.keyboard.press('Home');
  await other.keyboard.insertText('\\section{Inserted}\n\n');
  const counted = ['1 Introduction', '2 Method', '2.1 Setup', '3 Inserted', '4 Results'];
  const drawn = async () => (await headings(page)).map((h) => `${h.number} ${h.title}`);
  await expect.poll(drawn, { timeout: 15_000 }).toEqual(counted);
  expect((await headings(page)).map((h) => h.from)).not.toContain('build');

  // The look arrives, and the page is drawn again: a new view, which has the numbers of the build
  // the page knows (the one before the section), not yet known to be behind. They are still of
  // the text they arrived to: "Results" is 4, counted, never the build's 3 beside "3 Inserted".
  await page.locator(GALLEY).evaluate((el) => el.setAttribute('data-was', ''));
  showLook();
  await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 60_000 });
  await expect(page.locator(`${GALLEY}[data-was]`), 'the page was drawn again').toHaveCount(0);
  await expect(page.locator(GALLEY)).toHaveCount(1);
  expect(await drawn()).toEqual(counted);
  expect((await headings(page)).map((h) => h.from)).not.toContain('build');

  // Hearing of the builds again, the page takes the next build's numbers, which are the PDF's.
  hear();
  await expect
    .poll(async () => (await headings(page)).map((h) => `${h.number} ${h.title} ${h.from}`), {
      timeout: 120_000,
    })
    .toEqual([
      '1 Introduction build',
      '2 Method build',
      '2.1 Setup count',
      '3 Inserted count',
      '4 Results build',
    ]);
});

// F18-NUMBERS: a build that lands while the person is in Source has no Pages view to read the
// text it arrived to. Pages opened after a section was added there read the text as it is then
// and took it for the build's: the build's number of "Results" (3) was drawn beside it, after a
// counted "3 Inserted", until the builds were next heard.
test('Pages opened after a build landed in Source pairs the build\u2019s numbers with their own headings', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const { page, email } = await person(browser, 'pages-headings-source');
  await page.setViewportSize({ width: 1280, height: 1400 });
  // The build's numbers are held back until the page is in Source. And, from when the test says,
  // this page hears nothing more of the builds (as between two of its polls, five seconds apart
  // when nothing is under way, or 1.7 s after the person stops typing).
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route('**/projects/*/builds/*/labels', async (route) => {
    await held;
    await route.fallback();
  });
  let deaf = false;
  let hear = () => {};
  const heard = new Promise<void>((r) => (hear = r));
  await page.route(/\/projects\/[0-9a-f-]{36}\/builds$/, async (route) => {
    if (deaf && route.request().method() === 'GET') await heard;
    await route.fallback().catch(() => {});
  });
  await page.goto('/sign-in');
  await signIn(page, email);
  const files = ['main.tex', 'refs.bib'].map((path) => ({
    path,
    bytes: readFileSync(join(FIXTURE, path)),
  }));
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `In Source ${run}.zip`);
  writeFileSync(zip, await writeZip(files));
  await importZip(page, zip);
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false', { timeout: 60_000 });

  // To Source; the build lands there, and its numbers arrive with no Pages view on screen.
  await showSource(page);
  await expect(page.locator(VIEW)).toHaveCount(0);
  const labels = page.waitForResponse(/\/projects\/[0-9a-f-]{36}\/builds\/[0-9a-f-]{36}\/labels$/, {
    timeout: 240_000,
  });
  release();
  await lastGood(page);
  expect((await labels).ok()).toBe(true);
  deaf = true;

  // A section is added in Source, and saved.
  const code = page.locator('.editor .cm-content');
  await code.locator('.cm-line').filter({ hasText: '\\section{Results}' }).click();
  await page.keyboard.press('Home');
  await page.keyboard.insertText('\\section{Inserted}\n\n');
  await expect
    .poll(async () => (await exported(page)).toString().includes('\\section{Inserted}'), {
      timeout: 30_000,
    })
    .toBe(true);

  // Back to Pages: the build was of the text before the section, so "Results" is 4, counted.
  await page.keyboard.press('ControlOrMeta+Shift+L');
  await expect(page.locator(VIEW)).toBeVisible();
  const drawn = async () =>
    (await headings(page)).map((h) => `${h.number} ${h.title} ${h.from}`).join(' | ');
  await expect
    .poll(async () => (await headings(page)).filter((h) => h.number).length, { timeout: 30_000 })
    .toBe(5);
  expect(await drawn()).toBe(
    [
      '1 Introduction count',
      '2 Method count',
      '2.1 Setup count',
      '3 Inserted count',
      '4 Results count',
    ].join(' | '),
  );

  // Hearing of the builds again, the page takes the next build's numbers, which are the PDF's.
  hear();
  await expect
    .poll(drawn, { timeout: 180_000 })
    .toBe(
      [
        '1 Introduction build',
        '2 Method build',
        '2.1 Setup count',
        '3 Inserted count',
        '4 Results build',
      ].join(' | '),
    );
});
