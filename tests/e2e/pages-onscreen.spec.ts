// Pages: the caret stays on screen (G1-F28, from the third persona run: pi-reviewer F3 and N5,
// overleaf-power NF3 and NF7, keyboard-sr F4 and F6). Each test measures where the caret, or the
// place it went to, is drawn in the window, against the band the text shows in: the pane (or the
// window) less every bar stuck over it.
//
// - Settling: the line being typed keeps its height in the window while the build lands and the
//   page is settled on it, under `tex` and under first fit (Results moved between pages 1 and 2,
//   and the line with it by 404 px), and through a co-author's edit above it.
// - Focus coming back (the PDF overlay, a picture's LaTeX, Find, a dialog, "Skip to the text")
//   brings the caret into view below the bars, at 100 % and at 400 % (a 320 by 200 window).
// - What the page says fades after a few seconds, and its live region keeps the words.
// - The toolbar and the status strip stay below the app bar as the paper scrolls; the editor
//   opens at its top.
// - The outline moves Pages: the heading a third of the way down, the caret at its start. In
//   Source the outline and an error's link put their line a third of the way down, not last.
// - Page Down and Page Up move one screen and say the page when it changes.
//
// Runs only where the web server was started with PAGES=1 (README.md, "Test slots").
import { type Browser, expect, type Page, test } from '@playwright/test';
import { atRest, person, pointAfter, run, showSource } from './helpers';
import { signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');
test.use({ viewport: { width: 1280, height: 800 } });

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley.ProseMirror`;
const ROOT = `${VIEW} .pg-root`;
const SAID = `${VIEW} .pg-said`;

/** The pi-reviewer's paper (g1-run3): two pages; Results starts near the top of page 2. */
const MAIN = String.raw`\documentclass[11pt]{article}
\usepackage[utf8]{inputenc}
\usepackage{amsmath}
\usepackage{booktabs}
\newcommand{\model}{\textsc{CellFormer}}
\title{Predicting Drug Response from Single-Cell Profiles}
\author{S. Student \and I. Solheim}
\date{}

\begin{document}
\maketitle

\begin{abstract}
Predicting how tumour cells respond to a drug remains difficult because bulk
measurements average away rare resistant populations. We present \model{}, a
transformer trained on 1.2 million single-cell expression profiles. On held-out
patients, \model{} reaches an AUROC of 0.87, compared with 0.79 for the best
baseline. Our results suggest that resistance is associated with a small
population of stem-like cells in mice.
\end{abstract}

\section{Introduction}
\label{sec:intro}

Drug resistance is the main cause of treatment failure in solid tumours~\cite{holohan2013}.
Single-cell sequencing makes rare resistant states visible, but most predictive
models still use bulk profiles~\cite{iorio2016}. We ask whether a model trained on
single cells can predict response for patients it has never seen.

Our contributions are:
\begin{itemize}
  \item a model, \model{}, that scores each cell and pools the scores per patient;
  \item an evaluation on 214 patients across 6 tumour types (Section~\ref{sec:results});
  \item an analysis of which cell states drive the prediction.
\end{itemize}

\section{Method}
\label{sec:method}

Each patient $i$ contributes cells $x_{i1}, \dots, x_{in_i}$. The model assigns a
score $f(x_{ij})$ to every cell and pools them:
\begin{equation}
  \label{eq:pool}
  \hat{y}_i = \sigma\Big(\frac{1}{n_i} \sum_{j=1}^{n_i} f(x_{ij})\Big).
\end{equation}
We train with a learning rate of $3 \times 10^{-4}$ for 40 epochs.

\section{Results}
\label{sec:results}

Table~\ref{tab:auroc} reports the area under the ROC curve on held-out patients.
\model{} reaches 0.87, which is higher than every baseline, and the gain is
largest for lung tumours, where the AUROC rises from 0.74 to 0.85.

\begin{table}[h]
  \centering
  \begin{tabular}{lrr}
    \toprule
    Model & AUROC & 95\% CI \\
    \midrule
    Bulk ridge & 0.71 & 0.66--0.76 \\
    Bulk MLP & 0.79 & 0.75--0.83 \\
    \model{} & 0.87 & 0.84--0.90 \\
    \bottomrule
  \end{tabular}
  \caption{AUROC on 214 held-out patients.}
  \label{tab:auroc}
\end{table}

Removing the stem-like population lowers the AUROC to 0.80, which suggests that
these cells carry most of the signal. We did not test this in human tissue.

\section{Discussion}

The model does not explain why stem-like cells resist treatment. Future work
should test the effect in patient-derived organoids.

\bibliographystyle{plain}
\bibliography{refs}

\end{document}
`;
const BIB = String.raw`@article{holohan2013,
  author = {Holohan, Caitriona and Van Schaeybroeck, Sandra and Longley, Daniel B. and Johnston, Patrick G.},
  title = {Cancer drug resistance: an evolving paradigm},
  journal = {Nature Reviews Cancer},
  year = {2013}, volume = {13}, pages = {714--726}
}
@article{iorio2016,
  author = {Iorio, Francesco and others},
  title = {A Landscape of Pharmacogenomic Interactions in Cancer},
  journal = {Cell},
  year = {2016}, volume = {166}, pages = {740--754}
}
`;

/** Sign in, import the paper (`main`), and open it in Pages, drawn in its own look and at rest. */
async function open(
  browser: Browser,
  who: string,
  {
    breaker,
    main = MAIN,
    built = true,
  }: { breaker?: 'tex' | 'first-fit'; main?: string; built?: boolean } = {},
) {
  const { page, email } = await person(browser, who);
  if (breaker)
    await page.addInitScript((b) => localStorage.setItem('pw:pages:breaker', b), breaker);
  await signInWithPaper(page, email, `${who} ${run}`, [
    { path: 'main.tex', text: main },
    { path: 'refs.bib', text: BIB },
  ]);
  await expect(page.locator(GALLEY)).toBeVisible({ timeout: 60_000 });
  // (A paper that does not build has no look of its own to wait for.)
  if (built) {
    await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 180_000 });
    await atRest(page);
  }
  return page;
}

/**
 * Where the caret (or the box selected) is drawn, and the band of the window the text is shown in:
 * the box that scrolls it (the editor's pane in a wide window, else the window), less every bar
 * stuck over its top. A bar counts where it is stuck (`position: sticky`, at the top of the band).
 */
const onScreen = (page: Page) =>
  page.evaluate(() => {
    const sel = getSelection()!;
    let r: { top: number; bottom: number } | null = null;
    const box = document.querySelector('.pg-galley .ProseMirror-selectednode');
    const whole = !!box;
    if (box) r = box.getBoundingClientRect();
    else if (sel.rangeCount) {
      const range = sel.getRangeAt(0).cloneRange();
      range.collapse(false);
      const rect = range.getClientRects()[0] ?? range.getBoundingClientRect();
      if (rect && rect.height) r = rect;
      else {
        const node = sel.focusNode;
        const el = node instanceof Element ? node : node?.parentElement;
        if (el) r = el.getBoundingClientRect();
      }
    }
    const pane = document.querySelector<HTMLElement>('section[aria-label^="Editor for"]')!;
    const css = getComputedStyle(pane);
    const own = /(auto|scroll)/.test(css.overflowY) && pane.scrollHeight > pane.clientHeight + 1;
    const frame = own ? pane.getBoundingClientRect() : { top: 0, bottom: innerHeight };
    let top = Math.max(0, frame.top);
    const bottom = Math.min(innerHeight, frame.bottom);
    const bars: string[] = [];
    for (const el of document.querySelectorAll('.editor-bar, .toolbar, .editor-find, .pages-bar')) {
      if (getComputedStyle(el).position !== 'sticky' || !pane.contains(el)) continue;
      const b = el.getBoundingClientRect();
      if (b.height && b.top <= top + 1 && b.bottom > top) {
        top = b.bottom;
        bars.push(el.className);
      }
    }
    return {
      caret: r && { top: Math.round(r.top), bottom: Math.round(r.bottom) },
      /** A box is selected whole (a picture): it is in sight when part of it is. */
      whole,
      top: Math.round(top),
      bottom: Math.round(bottom),
      bars,
      scrolled: own ? pane.scrollTop : scrollY,
    };
  });

/** The caret is drawn in the band the text shows in, below every bar stuck over it. */
async function caretInSight(page: Page, what: string) {
  await expect
    .poll(
      async () => {
        const s = await onScreen(page);
        const ok =
          !!s.caret &&
          (s.whole
            ? s.caret.bottom > s.top && s.caret.top < s.bottom
            : s.caret.top >= s.top - 1 && s.caret.bottom <= s.bottom + 1);
        return ok ? 'in sight' : JSON.stringify(s);
      },
      { message: `${what}: the caret is in sight, below the bars`, timeout: 5_000 },
    )
    .toBe('in sight');
}

/** Scroll the text so far up that the caret is far below what is shown. */
const toTheTop = (page: Page) =>
  page.evaluate(() => {
    const pane = document.querySelector<HTMLElement>('section[aria-label^="Editor for"]')!;
    pane.scrollTo({ top: 0, behavior: 'instant' });
    scrollTo({ top: 0, behavior: 'instant' });
  });

/** The text before the caret in its block, and whether the text has the keyboard. */
const where = (page: Page) =>
  page.evaluate((galley) => {
    const text = document.querySelector(galley);
    const sel = getSelection()!;
    const el = (n: Node | null) => (n instanceof Element ? n : (n?.parentElement ?? null));
    const block = el(sel.focusNode)?.closest('p, h2, h3, li');
    let before = '';
    if (block && sel.focusNode && text?.contains(block)) {
      const range = document.createRange();
      range.setStart(block, 0);
      range.setEnd(sel.focusNode, sel.focusOffset);
      before = range.toString();
    }
    return {
      focused: document.activeElement === text,
      collapsed: sel.isCollapsed,
      tag: block?.tagName.toLowerCase() ?? null,
      block: block?.textContent ?? '',
      before,
    };
  }, GALLEY);

/**
 * Bring the paragraph with `words` to the middle of the screen, and wait for the page to be at rest
 * there: a page scrolled to is laid out again a frame later (far.ts), and its lines can move.
 * Pressed before that, a press measured on a word could land beside it (as pages-pictures clicks
 * a picture: scrolled to, at rest, then pressed). Seen once in 5 in CI, #480.
 */
async function toWords(page: Page, words: string) {
  await page.locator(GALLEY).evaluate((g, words) => {
    const p = [...g.querySelectorAll('p, h2, li')].find((x) => x.textContent?.includes(words));
    p?.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, words);
  await atRest(page);
}

/** A click just after `word`, with the text's keyboard and the caret there. */
async function clickAfter(page: Page, word: string) {
  await toWords(page, word);
  const at = await pointAfter(page, GALLEY, word);
  await page.mouse.click(at.x, at.y);
  await expect.poll(async () => (await where(page)).before.endsWith(word)).toBe(true);
}

// ------------------------------------------------------------------------------- Settling

/** The line height of the paragraph with these words in it. */
const lineHeight = (page: Page, words: string) =>
  page.locator(GALLEY).evaluate((g, words) => {
    const p = [...g.querySelectorAll('p')].find((x) => x.textContent?.includes(words))!;
    return Number.parseFloat(getComputedStyle(p).lineHeight) || 16;
  }, words);

/**
 * Record where the caret is drawn in every frame from now on (`stop` gives the list): its top,
 * and the build the page is settled on.
 */
async function watchCaret(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { caretFrames: [number, string][]; caretWatch: boolean };
    w.caretFrames = [];
    w.caretWatch = true;
    const tick = () => {
      if (!w.caretWatch) return;
      const sel = getSelection()!;
      if (sel.rangeCount) {
        const range = sel.getRangeAt(0).cloneRange();
        range.collapse(false);
        const r = range.getClientRects()[0];
        const root = document.querySelector<HTMLElement>('.pg-root');
        const bar = document.querySelector<HTMLElement>('.pages-bar')?.offsetHeight ?? 0;
        if (r) w.caretFrames.push([r.top, `${root?.dataset.settled ?? ''} bar ${bar}`]);
      }
      requestAnimationFrame(tick);
    };
    tick();
  });
  return async () =>
    page.evaluate(() => {
      const w = window as unknown as { caretFrames: [number, string][]; caretWatch: boolean };
      w.caretWatch = false;
      return w.caretFrames;
    });
}

/**
 * The page is settled on a build newer than `was` that is the newest there is, and at rest: the
 * build that read what was typed has landed. (The caret's paragraph has been left alone for longer
 * than the settler holds a paragraph back by then: a build takes seconds.)
 */
async function settledAfter(page: Page, was: string) {
  await expect
    .poll(
      () =>
        page.evaluate(
          ([root, was]) => {
            const r = document.querySelector<HTMLElement>(root)!;
            const settled = r.dataset.settled ?? '';
            if (!settled || settled === was) return 'not settled on a new build yet';
            return r.dataset.newest === settled ? 'settled' : 'a newer build is to come';
          },
          [ROOT, was] as const,
        ),
      { timeout: 180_000, intervals: [250] },
    )
    .toBe('settled');
  await atRest(page);
}

for (const breaker of ['tex', 'first-fit'] as const)
  test(`the line being typed keeps its height in the window as the build settles (${breaker})`, async ({
    browser,
  }) => {
    test.setTimeout(420_000);
    const page = await open(browser, `pages-onscreen-settle-${breaker}`, { breaker });
    await expect(page.locator(ROOT)).toHaveAttribute('data-breaker', breaker);
    const lineH = await lineHeight(page, 'reaches 0.87');
    const was = (await page.locator(ROOT).getAttribute('data-settled')) ?? '';
    // A click after the words, and typing at once, as the reviewer did; the caret's place in the
    // window from the first frame after the click on.
    await toWords(page, 'reaches 0.87');
    const at = await pointAfter(page, GALLEY, 'reaches 0.87');
    await page.mouse.click(at.x, at.y);
    const stop = await watchCaret(page);
    await page.keyboard.type(' (n = 214)', { delay: 80 });
    await settledAfter(page, was);
    const frames = await stop();
    const tops = frames.map(([top]) => top);
    const start = tops[0];
    const furthest = Math.max(...tops.map((t) => Math.abs(t - start)));
    console.log(
      `pages-onscreen settle (${breaker}): ${JSON.stringify({ start, frames: frames.length, furthestPx: Math.round(furthest), lineH, last: Math.round(tops.at(-1)! - start) })}`,
    );
    // Within the line's own height in every frame (a word wrapped by the key moves it by a line;
    // a page moved under it moved it by 404 px).
    expect(furthest).toBeLessThan(lineH * 1.5);
    await caretInSight(page, 'settled');
  });

test("a co-author's edit above the caret leaves the caret's line where it was", async ({
  browser,
}) => {
  test.setTimeout(420_000);
  const page = await open(browser, 'pages-onscreen-coauthor');
  // Find puts the caret on the Results line even if repagination moves the words during setup.
  const words = 'reaches 0.87';
  await page.getByRole('button', { name: 'Find and replace', exact: true }).click();
  const find = page.getByRole('search', { name: 'Find and replace in the text' });
  await find.getByRole('searchbox', { name: 'Find' }).fill(words);
  await expect(find).toContainText('1 of 1');
  await page.keyboard.press('Escape');
  await expect(find).toBeHidden();
  await page.keyboard.press('ArrowRight');
  await expect
    .poll(() => where(page))
    .toMatchObject({
      focused: true,
      collapsed: true,
      before: expect.stringMatching(/reaches 0\.87$/),
    });
  await toWords(page, words);
  const lineH = await lineHeight(page, 'reaches 0.87');
  const start = (await onScreen(page)).caret!.top;
  // The co-author: the same paper in another window, in Source, adding to the abstract.
  const other = await page.context().newPage();
  await other.goto(page.url());
  await showSource(other);
  const code = other.locator('.editor .cm-content');
  await expect(code).toContainText('population of stem-like cells in mice.');
  const at = await pointAfter(other, '.editor .cm-content', 'stem-like cells in mice.');
  await other.mouse.click(at.x, at.y);
  const stop = await watchCaret(page);
  const added =
    ' The same population was found again in a second cohort of patients, and in both cohorts it was the population that the model ranked first for resistance to every drug that was tested.';
  await other.keyboard.type(added);
  await expect(page.locator(GALLEY)).toContainText('ranked first for resistance', {
    timeout: 30_000,
  });
  await atRest(page);
  const frames = await stop();
  const furthest = Math.max(...frames.map(([top]) => Math.abs(top - start)));
  const moves = frames.filter(
    (f, i) => i && (f[0] !== frames[i - 1][0] || f[1] !== frames[i - 1][1]),
  );
  console.log(
    `pages-onscreen co-author: ${JSON.stringify({ start, frames: frames.length, furthestPx: Math.round(furthest), moves })}`,
  );
  // Within the line's own height (the abstract grew by three lines above it).
  expect(furthest).toBeLessThan(lineH * 1.5);
  await other.close();
});

// ------------------------------------------------------------------------------- Focus returning

/** Each way the keyboard leaves the text and comes back to its caret. */
const RETURNS: [string, (page: Page) => Promise<void>][] = [
  [
    'the PDF overlay',
    async (page) => {
      const pdf = page.getByRole('dialog', { name: 'Compiled PDF' });
      await page
        .getByRole('group', { name: 'Compiled PDF' })
        .getByRole('button', { name: 'PDF', exact: true })
        .click();
      await expect(pdf).toBeVisible();
      await toTheTop(page);
      await page.keyboard.press('Escape');
      await expect(pdf).toBeHidden();
    },
  ],
  [
    'Find',
    async (page) => {
      await toTheTop(page);
      await page.keyboard.press('ControlOrMeta+F');
      const find = page.getByRole('search', { name: 'Find and replace in the text' });
      await expect(find.getByRole('searchbox', { name: 'Find' })).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(find).toBeHidden();
    },
  ],
  [
    'a dialog',
    async (page) => {
      await toTheTop(page);
      await page.keyboard.press('ControlOrMeta+Shift+E');
      const box = page.getByRole('dialog', { name: 'Insert an equation' });
      await expect(box).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(box).toBeHidden();
    },
  ],
  [
    '"Skip to the text"',
    async (page) => {
      await toTheTop(page);
      const skip = page.getByRole('link', { name: 'Skip to the text' });
      await skip.focus();
      await page.keyboard.press('Enter');
    },
  ],
];

for (const [zoom, viewport] of [
  ['100 %', { width: 1280, height: 800 }],
  ['400 %', { width: 320, height: 200 }],
] as const)
  test.describe(`at ${zoom}`, () => {
    test.use({ viewport });

    test('every return of the keyboard to the text brings the caret into sight, below the bars', async ({
      browser,
    }) => {
      test.setTimeout(420_000);
      const page = await open(browser, `pages-onscreen-returns-${viewport.width}`);
      for (const [what, leave] of RETURNS) {
        // The caret at the end of the text, the paper's last line (page 2).
        await page.locator(GALLEY).focus();
        await page.keyboard.press('ControlOrMeta+End');
        await expect
          .poll(async () => (await where(page)).before.endsWith('patient-derived organoids.'))
          .toBe(true);
        await leave(page);
        await expect
          .poll(
            async () => {
              const w = await where(page);
              return w.focused && w.before.endsWith('patient-derived organoids.');
            },
            { message: `after ${what}, the keyboard is back at the caret` },
          )
          .toBe(true);
        await caretInSight(page, `after ${what}`);
      }

      // A picture's LaTeX: opened, the line after it put just under the bars, then Escape.
      const table = page.locator(`${GALLEY} .pg-hard-wrap[aria-label^="Table"]`).first();
      await table.scrollIntoViewIfNeeded();
      await table.click();
      await page.keyboard.press('Enter');
      const field = page.getByRole('textbox', { name: /LaTeX of/ });
      await expect(field).toBeFocused();
      await page.evaluate(() => {
        const p = [...document.querySelectorAll('.pg-galley p')].find((x) =>
          x.textContent?.includes('Removing the stem-like'),
        )!;
        const pane = document.querySelector<HTMLElement>('section[aria-label^="Editor for"]')!;
        const own =
          getComputedStyle(pane).overflowY === 'auto' && pane.scrollHeight > pane.clientHeight;
        const frameTop = own ? pane.getBoundingClientRect().top : 0;
        const by = p.getBoundingClientRect().top - frameTop - 6;
        if (own) pane.scrollBy({ top: by, behavior: 'instant' });
        else scrollBy({ top: by, behavior: 'instant' });
      });
      await page.keyboard.press('Escape');
      await expect(field).toBeHidden();
      await caretInSight(page, "after a picture's LaTeX");
    });
  });

// ------------------------------------------------------------------------------- What is said

test('what the page says fades after a few seconds, and its live region keeps the words', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const page = await open(browser, 'pages-onscreen-said');
  await page.locator(GALLEY).focus();
  await page.keyboard.press('ControlOrMeta+End');
  await page.locator(SAID).evaluate((el) => void (el.textContent = ''));
  const said = page.locator(SAID);
  // Down past the last line (and the bibliography's box) is the end of the paper, and says so.
  for (let presses = 0; (await said.textContent()) !== 'End of paper'; presses++) {
    expect(presses, 'Down reaches the end of the paper').toBeLessThan(6);
    await page.keyboard.press('ArrowDown');
  }
  await expect(said).toHaveCSS('opacity', '1');
  // Gone from the screen within a few seconds; still the words of the live region.
  await expect(said).toHaveCSS('opacity', '0', { timeout: 8_000 });
  await expect(said).toHaveText('End of paper');
  await expect(said).toHaveAttribute('aria-live', 'polite');
  // Said again: on screen again.
  await page.keyboard.press('ArrowDown');
  await expect(said).toHaveCSS('opacity', '1');
});

// ------------------------------------------------------------------------------- The toolbar

test('the editor opens at its top, and the toolbar and status strip stay below the app bar as the paper scrolls', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const page = await open(browser, 'pages-onscreen-toolbar');
  const pane = page.getByRole('region', { name: /^Editor for/ });
  expect(await pane.evaluate((p) => p.scrollTop)).toBe(0);
  const header = await page.locator('header').first().boundingBox();
  // Down to the end of the paper, then the tools are still there to be pressed.
  await pane.evaluate((p) => p.scrollTo({ top: p.scrollHeight, behavior: 'instant' }));
  expect(await pane.evaluate((p) => p.scrollTop)).toBeGreaterThan(500);
  for (const [what, locator] of [
    ['the status strip', page.locator('.editor-bar').first()],
    ['the toolbar', page.getByRole('toolbar', { name: 'Editor tools' })],
    ['Citation', page.getByRole('button', { name: 'Citation', exact: true })],
  ] as const) {
    const box = (await locator.boundingBox())!;
    expect(box.y, `${what} is below the app bar`).toBeGreaterThanOrEqual(
      header!.y + header!.height - 1,
    );
    expect(box.y + box.height, `${what} is on screen`).toBeLessThan(300);
  }
  // Pressed there, where it is: the button is what is under the pointer.
  const citation = (await page
    .getByRole('button', { name: 'Citation', exact: true })
    .boundingBox())!;
  const under = await page.evaluate(
    ([x, y]) =>
      document.elementFromPoint(x, y)?.closest('button')?.getAttribute('aria-label') ??
      document.elementFromPoint(x, y)?.closest('button')?.textContent,
    [citation.x + citation.width / 2, citation.y + citation.height / 2] as const,
  );
  expect(under).toContain('Citation');
  // And the text scrolled to its end is not under the bars: the paper's last line is in sight.
  await clickAfter(page, 'patient-derived organoids.');
  await caretInSight(page, 'at the end of the paper');
});

// ------------------------------------------------------------------------------- The outline

/** The outline's entry for a heading. */
const outline = (page: Page, title: string) =>
  page
    .getByRole('region', { name: 'Document outline' })
    .getByRole('button', { name: new RegExp(`^${title}`) });

/** Where an element's top is in the band the text shows in, as a share of the band (0 at its top). */
const shareDown = (page: Page, el: { top: number }) =>
  onScreen(page).then((s) => (el.top - s.top) / (s.bottom - s.top));

test('the outline moves Pages: the heading a third of the way down, the caret at its start', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const page = await open(browser, 'pages-onscreen-outline');
  // (Headings with a screen of the paper after them: the last can go no higher than the end.)
  for (const title of ['Results', 'Method', 'Introduction']) {
    await toTheTop(page);
    await outline(page, title).click();
    await expect
      .poll(
        async () => {
          const w = await where(page);
          return (
            w.focused && w.tag === 'h2' && w.block.includes(title) && /^[\d.\s]*$/.test(w.before)
          );
        },
        { message: `after "${title}" in the outline, the caret is at the start of its heading` },
      )
      .toBe(true);
    const heading = (await page.locator(`${GALLEY} h2`).filter({ hasText: title }).boundingBox())!;
    const share = await shareDown(page, { top: heading.y });
    console.log(`pages-onscreen outline ${title}: ${JSON.stringify({ share })}`);
    expect(share, `"${title}" is in the top third`).toBeGreaterThanOrEqual(0);
    expect(share, `"${title}" is in the top third`).toBeLessThan(0.4);
  }
});

/**
 * In Source, the editor has scrolled to the place a jump asked for, and is still: it was at its top
 * (each jump here goes below the first screen), and its scroll has not changed over two frames.
 * CodeMirror scrolls in its next measure, a frame after the jump, and again if the lines it
 * brings in are taller than it guessed: read before then, the line was still below the editor
 * (CI, #480: shares of 1.5 to 1.9 in 3 of 5 runs).
 */
const sourceStill = (page: Page) =>
  expect
    .poll(
      () =>
        page.evaluate(async () => {
          const scroller = document.querySelector<HTMLElement>('.editor .cm-scroller')!;
          const frame = () => new Promise((done) => requestAnimationFrame(done));
          const was = scroller.scrollTop;
          await frame();
          await frame();
          return was > 0 && scroller.scrollTop === was;
        }),
      { message: 'the editor has scrolled to the place and is still' },
    )
    .toBe(true);

/** In Source: where a line of the file is drawn in the editor's scroller, as a share of it. */
const sourceShare = (page: Page, text: string) =>
  page.evaluate((text) => {
    const scroller = document.querySelector<HTMLElement>('.editor .cm-scroller')!;
    const line = [...scroller.querySelectorAll('.cm-line')].find((l) => l.textContent === text);
    if (!line) return null;
    const box = scroller.getBoundingClientRect();
    return (line.getBoundingClientRect().top - box.top) / box.height;
  }, text);

test("in Source, the outline and an error's link put their line a third of the way down", async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const broken = MAIN.replace('for 40 epochs.', 'for 40 epochs. \\nosuchmacro');
  const page = await open(browser, 'pages-onscreen-source', { main: broken, built: false });
  await showSource(page);
  await expect(page.locator('.editor .cm-content')).toBeVisible();
  const scroller = page.locator('.editor .cm-scroller');
  for (const title of ['Results', 'Method']) {
    await scroller.evaluate((s) => s.scrollTo({ top: 0, behavior: 'instant' }));
    await outline(page, title).click();
    await sourceStill(page);
    const share = (await sourceShare(page, `\\section{${title}}`))!;
    console.log(`pages-onscreen source outline ${title}: ${JSON.stringify({ share })}`);
    expect(share).toBeGreaterThan(0.15);
    expect(share).toBeLessThan(0.45);
  }
  // The build's error, by its link.
  const errors = page.locator('.build').getByRole('list', { name: 'Build errors' });
  const place = errors.getByRole('button', { name: /^main\.tex:\d+/ });
  await expect(place).toBeVisible({ timeout: 120_000 });
  await scroller.evaluate((s) => s.scrollTo({ top: 0, behavior: 'instant' }));
  await place.click();
  await sourceStill(page);
  const errorLine =
    'We train with a learning rate of $3 \\times 10^{-4}$ for 40 epochs. \\nosuchmacro';
  const share = (await sourceShare(page, errorLine))!;
  console.log(`pages-onscreen source error link: ${JSON.stringify({ share })}`);
  expect(share).toBeGreaterThan(0.15);
  expect(share).toBeLessThan(0.45);
});

// ------------------------------------------------------------------------------- Page Down

test('Page Down and Page Up move one screen and say the page when it changes', async ({
  browser,
}) => {
  test.setTimeout(300_000);
  const page = await open(browser, 'pages-onscreen-pagedown');
  page.on('console', (m) => m.text().startsWith('ZZ') && console.log(m.text()));
  console.log('ZZTABLE', await page.locator(VIEW).evaluate((v) =>
    [...v.querySelectorAll<HTMLElement>('[data-crop]')].map((el) => {
      const c = el.querySelector('canvas');
      return `${el.dataset.crop} state=${el.dataset.state} h=${el.getBoundingClientRect().height.toFixed(1)} canvas=${c ? c.getBoundingClientRect().height.toFixed(1) + '/' + c.dataset.named : 'none'}`;
    }).join(' ; ')));
  console.log('ZZSHEETS', await page.locator(VIEW).evaluate((v) =>
    [...v.querySelectorAll('.pg-sheet')].map((sh) => {
      const r = sh.getBoundingClientRect();
      const lines = [...v.querySelectorAll<HTMLElement>('.pg-galley [data-line]')].filter((l) => { const b = l.getBoundingClientRect(); return b.height > 0 && b.top >= r.top && b.bottom <= r.bottom; });
      return `${lines.length} lines, first "${lines[0]?.innerText.slice(0, 20)}", last "${lines.at(-1)?.innerText.slice(0, 20)}"`;
    }).join(' || ')));
  const which = page.getByRole('button', { name: 'Show which' });
  if (await which.count()) {
    await which.first().click();
    await page.waitForTimeout(300);
    console.log('ZZWHICH', await page.locator(VIEW).innerText().then((t) => t.split('\n').filter((l) => /Page \d+:/.test(l)).join(' | ')));
    await page.keyboard.press('Escape');
  }
  await page.locator(GALLEY).focus();
  await page.keyboard.press('ControlOrMeta+Home');
  await expect.poll(async () => (await where(page)).focused).toBe(true);
  const pages = await page.locator(`${VIEW} .pg-sheet`).count();
  expect(pages).toBeGreaterThan(1);
  /**
   * Press `key` in the page, and read in the same task how far the view scrolled, against the
   * band the text was shown in. Read at once, so that what the key did is all that is read: a page
   * laid out afresh as it comes into view moves what is below it a moment later, and the view
   * follows that to keep the eye still.
   */
  const pressed = (key: 'PageDown' | 'PageUp') =>
    page.evaluate(
      ([galley, key]) => {
        const pane = document.querySelector<HTMLElement>('section[aria-label^="Editor for"]')!;
        let top = pane.getBoundingClientRect().top;
        for (const el of document.querySelectorAll('.editor-bar, .toolbar, .pages-bar')) {
          const b = el.getBoundingClientRect();
          if (getComputedStyle(el).position === 'sticky' && b.top <= top + 1) top = b.bottom;
        }
        const bottom = Math.min(innerHeight, pane.getBoundingClientRect().bottom);
        const sight = bottom - top;
        const caretAt = () => {
          const range = getSelection()!.getRangeAt(0).cloneRange();
          range.collapse(false);
          const r = range.getClientRects()[0];
          return r ? (r.top + r.bottom) / 2 : NaN;
        };
        const y = caretAt();
        // Half a line: a line at the caret's height is at it, whichever way its middle is.
        const r2 = 10;
        const was = pane.scrollTop;
        const text = document.querySelector(galley)!;
        text.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
        // How far the caret's new line is from the height the caret was at, and how far the
        // first line of text in sight at that height or past it, the way the page went, is:
        // where the caret was there may be none (the room between two sheets, a picture).
        const dir = key === 'PageDown' ? 1 : -1;
        const lines = [...document.querySelectorAll<HTMLElement>('.pg-galley [data-line]')]
          .map((el) => el.getBoundingClientRect())
          .filter((r) => r.height > 0 && r.top >= top && r.bottom <= bottom)
          .map((r) => (r.top + r.bottom) / 2 - y)
          .filter((d) => dir * d >= -r2);
        const nearest = Math.min(...lines.map((d) => Math.abs(d)));
        return {
          sight,
          moved: Math.abs(pane.scrollTop - was),
          off: Math.abs(caretAt() - y),
          nearest,
        };
      },
      [GALLEY, key] as const,
    );
  /** Press `key`: one screen, the caret in sight after it; what the page said. */
  const press = async (key: 'PageDown' | 'PageUp') => {
    const before = await onScreen(page);
    await page.locator(SAID).evaluate((el) => void (el.textContent = ''));
    const { sight, moved, off, nearest } = await pressed(key);
    await caretInSight(page, `after ${key}`);
    const after = await onScreen(page);
    const said = (await page.locator(SAID).textContent()) ?? '';
    const caretMoved = Math.abs(after.caret!.top - before.caret!.top);
    console.log(
      `pages-onscreen ${key}: ${JSON.stringify({ sight, moved, off, nearest, caretMoved, said })}`,
    );
    // About one screen, never more: what was at the screen's foot is still in sight.
    expect(moved, `${key} moves no more than a screen`).toBeLessThanOrEqual(sight);
    return { caretMoved, sight, moved, off, nearest, said };
  };
  // From the title on, a screen at a time: the caret goes to the first line drawn at the height it
  // was at or past it (where it was may be the room between two sheets, or a picture: then the
  // text after it), and the new page is said when it comes.
  /**
   * The caret went to the first line drawn at the height it was at or past it, the way the page
   * went (to half a line): no line of text was passed over between.
   */
  const kept = (p: { off: number; nearest: number }) =>
    expect(p.off, 'the caret is on the first line at or past where it was').toBeLessThanOrEqual(
      p.nearest + 10,
    );
  let last = await onScreen(page);
  let down = await press('PageDown');
  expect(down.moved).toBeGreaterThan(down.sight * 0.8);
  kept(down);
  for (let presses = 1; down.said !== `Page 2 of ${pages}`; presses++) {
    expect(presses, 'Page Down reaches page 2, and says so').toBeLessThan(4);
    last = await onScreen(page);
    down = await press('PageDown');
    expect(down.moved).toBeGreaterThan(down.sight * 0.8);
    kept(down);
  }
  // And back up: Page Up takes back what Page Down did, the caret where it was on the screen, and
  // page 1 is said when it comes.
  let up = await press('PageUp');
  const back = await onScreen(page);
  expect(Math.abs(back.caret!.top - last.caret!.top), 'Page Up comes back').toBeLessThan(3);
  for (let presses = 1; up.said !== `Page 1 of ${pages}`; presses++) {
    expect(presses, 'Page Up reaches page 1, and says so').toBeLessThan(4);
    up = await press('PageUp');
    kept(up);
  }
});
