// Pages, picture blocks behave like blocks (G1-F16). G1-F8 shows what M1 does not draw (theorems,
// proofs, a table, the title, the references) as pictures cut from the PDF, at the PDF's place.
// The second G1 run found that they look right but do not behave: a click selected the next
// environment, or put the caret in the heading below and saved what was typed there
// (`\section{XXMain result}`); the arrows skipped some pictures, stuck on another and stopped on an
// invisible `\end{lemma}`; nothing was said on arriving; Enter opened the LaTeX with the caret at
// its end, and the first ArrowDown left it; Escape after an edit dropped the keyboard to <body>; a
// proof edit with a trailing comment was refused; the status said "All edits saved" over an edit
// the box held; and under the default `tex` breaker a results sentence was hidden under a table.
//
// On fixtures/theorems (the mathematician's paper, trimmed) and a paper like the PI reviewer's (a
// `\textsc` macro in the paragraph right before a table). Since P32 the theorems and the proof of
// fixtures/theorems are drawn as text (pages-theorem.spec.ts): its pictures are the title (drawn
// in place, P20) and the table, and what was tried on the proof and the lemma is tried on the
// table. The arrows through the theorems never stop on their `\begin` or `\end`, which print
// nothing.
//
// - a click on the centre of each picture (and high and low on one, at two scroll positions)
//   selects that picture, outlined, and Enter opens its own `\begin`; a key typed on it changes
//   nothing and says how to edit it;
// - ArrowDown from the top, and ArrowUp from the end, stop once on each picture, in reading order,
//   and never where nothing is drawn; each arrival is said once;
// - Enter opens the LaTeX with the caret at its start, fully in view, its long lines wrapped;
//   arrows stay inside; Escape closes it and gives the keyboard back to the text after the block;
// - the exact bytes saved after each edit; a refused one says "1 edit not saved", never "All edits
//   saved";
// - no line of text is drawn under a picture.
//
// Waits are on what the page says it is doing (`data-look`, `data-settled`, `atRest`), and on the
// selection or the focus changing, never on a clock. Runs only where the web server was started
// with PAGES=1 (README.md, "Test slots").
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { lineMapNext } from '../../apps/workers/src/linemap';
import { blobStore } from '../../packages/server/src/blobs';
import { connect } from '../../packages/server/src/db';
import { atRest, person, run } from './helpers';
import { signInWithPaper } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;
const ROOT = `${VIEW} .pg-root`;
const STATUS = `${VIEW} .pg-status`;
const SAID = `${VIEW} .pg-said`;
const MINI = `${GALLEY} .pg-hard-wrap .pw-mini`;
const ARRIVED = ', picture from the PDF. Enter to edit its LaTeX.';

const THEOREMS = readFileSync(
  join(import.meta.dirname, '..', '..', 'fixtures', 'theorems', 'main.tex'),
  'utf8',
);

/**
 * The pictures of fixtures/theorems in reading order, and the name each is said by. (Until P32
 * its definition, lemma, proof, theorem, corollary and remark were pictures too.)
 */
const PICTURES: [env: string, name: string][] = [
  ['maketitle', 'Title'],
  ['table', 'Table 1'],
];

/**
 * A paper like the PI reviewer's: a macro set in small capitals (`\model{}`) in the paragraph just
 * before a table. Under the `tex` breaker its last line, the one with the numbers, was drawn under
 * the table's picture, and a click and Find landed in it unseen.
 */
const RESULTS = String.raw`\documentclass[11pt]{article}
\usepackage{amsmath}
\usepackage{booktabs}
\newcommand{\model}{\textsc{CellFormer}}
\title{Predicting Drug Response from Single-Cell Profiles}
\author{S. Student \and I. Solheim}
\date{}

\begin{document}
\maketitle

\section{Introduction}

Drug resistance is the main cause of treatment failure in solid tumours.
Single-cell sequencing makes rare resistant states visible, but most predictive
models still use bulk profiles. We ask whether a model trained on
single cells can predict response for patients it has never seen.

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

\bibliographystyle{plain}
\bibliography{refs}

\end{document}
`;

const REFS = String.raw`@article{holohan2013,
  author = {Holohan, C. and Van Schaeybroeck, S. and Longley, D. B. and Johnston, P. G.},
  title = {Cancer drug resistance: an evolving paradigm},
  journal = {Nature Reviews Cancer},
  year = {2013},
}
`;

type B = { id: string; status: string; stale: boolean };
const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;
const builds = async (page: Page) =>
  (await (await page.request.get(`/projects/${projectOf(page)}/builds`)).json()) as {
    latest: B | null;
  };

/** Run the worker's line-map job until it has nothing left to map (as the worker would). */
async function mapBuilds() {
  const pool = connect(
    process.env.DATABASE_URL ?? 'postgres://paperweave:paperweave@localhost:5432/paperweave',
  );
  try {
    const store = blobStore({
      S3_ENDPOINT: process.env.S3_ENDPOINT ?? 'http://localhost:8333',
      S3_BUCKET: process.env.S3_BUCKET ?? 'paperweave',
      S3_ACCESS_KEY: process.env.S3_ACCESS_KEY ?? 'dev',
      S3_SECRET_KEY: process.env.S3_SECRET_KEY ?? 'dev',
    });
    while (await lineMapNext(pool, store));
  } finally {
    await pool.end();
  }
}

/**
 * A person with `files` imported and open in Pages; the first build has succeeded, the worker has
 * mapped it, and the page is settled on it, drawn in the paper's own look, at rest, with every
 * picture painted.
 */
async function opened(
  browser: Parameters<typeof person>[0],
  who: string,
  files: { path: string; text: string }[],
  pictures = PICTURES.length,
) {
  const { page, email } = await person(browser, who);
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInWithPaper(page, email, `Pictures ${run}`, files);
  await expect(page.locator(GALLEY)).toBeVisible({ timeout: 30_000 });
  let build = '';
  await expect
    .poll(
      async () => {
        const b = (await builds(page)).latest;
        if (b?.status === 'succeeded' && !b.stale) build = b.id;
        return b?.status ?? 'waiting';
      },
      { message: 'the paper has built', timeout: 180_000, intervals: [500] },
    )
    .toBe('succeeded');
  await expect
    .poll(
      async () => {
        await mapBuilds();
        return (
          await page.request.get(`/projects/${projectOf(page)}/builds/${build}/lines`)
        ).status();
      },
      { message: 'the build has a line map', timeout: 60_000, intervals: [500] },
    )
    .toBe(200);
  await expect(page.locator(ROOT)).toHaveAttribute('data-settled', build, { timeout: 90_000 });
  await expect(page.locator(VIEW)).toHaveAttribute('data-look', 'final', { timeout: 90_000 });
  await atRest(page);
  await expect(page.locator(STATUS)).not.toHaveText(/^$|Building…|Not built yet/, {
    timeout: 90_000,
  });
  await expect
    .poll(
      () =>
        page
          .locator(`${GALLEY} .pg-hard-wrap[data-state="fresh"] canvas`)
          .evaluateAll(
            (cs) =>
              cs.filter((c) => (c as HTMLCanvasElement).width > 0 && c.getAttribute('aria-label'))
                .length,
          ),
      { message: 'every picture is painted', timeout: 60_000 },
    )
    .toBeGreaterThanOrEqual(pictures);
  return page;
}

/** The whole text of the file, from the source editor bound to it (under Pages too). */
const fileText = (page: Page) =>
  page.locator('.editor .source .cm-content').evaluate((content) => {
    type View = { state: { doc: { toString(): string } } };
    const view = (content as Element & { cmTile?: { root?: { view?: View } } }).cmTile?.root?.view;
    return view ? view.state.doc.toString() : null;
  });

/** The editor's save status (not Pages' own status chip). */
const saveStatus = (page: Page) =>
  page
    .getByRole('region', { name: /^Editor for/ })
    .locator('.editor-bar')
    .getByRole('status');

type Where = {
  /** The picture selected (its `data-crop`), or null. */
  picture: string | null;
  /** The start of the text of the block the caret is in, or null. */
  text: string | null;
  /** Where in that block the caret is: its text node's start and the offset in it. */
  caret: string;
  /** Whether what is selected (the picture, or the caret's line) is drawn on the screen. */
  drawn: boolean;
  /** What has the keyboard: the galley, the LaTeX field, or something else. */
  focus: 'galley' | 'field' | string;
  said: string;
};

/** Where the selection is, as a person sees it. */
const where = (page: Page): Promise<Where> =>
  page.evaluate(
    ({ galleySel, saidSel }) => {
      const galley = document.querySelector(galleySel)!;
      const sel = document.querySelector(`${galleySel} .pg-hard-wrap.ProseMirror-selectednode`);
      const seen = (el: Element | null) => {
        if (!el || el.closest('.pg-covered')) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
      };
      const active = document.activeElement;
      // A display formula arrowed into is open in its LaTeX (math.ts, `armed`): the arrows go
      // through its lines there and leave it from its first or last (mini-editor.ts).
      const formula = active?.matches('.pw-m-d > .pw-mini')
        ? (active as HTMLTextAreaElement)
        : null;
      const focus =
        active === galley
          ? 'galley'
          : formula
            ? 'formula'
            : active?.matches('.pw-mini')
              ? 'field'
              : `${active?.tagName.toLowerCase()}.${active?.className}`;
      const said = document.querySelector(saidSel)?.textContent ?? '';
      if (sel)
        return {
          picture: (sel as HTMLElement).dataset.crop ?? '',
          text: null,
          caret: '',
          drawn: seen(sel),
          focus,
          said,
        };
      const s = getSelection();
      const node = s?.focusNode;
      const el = node instanceof Element ? node : (node?.parentElement ?? null);
      if (!el || !galley.contains(el))
        return { picture: null, text: null, caret: '', drawn: false, focus, said };
      let block: Element | null = el;
      while (block && block.parentElement !== galley) block = block.parentElement;
      // The caret's own line: a collapsed range there.
      let drawn = seen(el);
      if (drawn && node && s) {
        const r = document.createRange();
        r.setStart(node, s.focusOffset);
        const rect = r.getClientRects()[0] ?? el.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.left + 1, rect.top + rect.height / 2);
        drawn = !!hit && !hit.closest('.pg-hard-wrap');
      }
      return {
        picture: null,
        text: (block?.textContent ?? '').trim().slice(0, 40),
        caret: formula
          ? `LaTeX@${formula.selectionStart}`
          : `${(node?.textContent ?? '').slice(0, 20)}@${s?.focusOffset ?? 0}`,
        drawn,
        focus,
        said,
      };
    },
    { galleySel: GALLEY, saidSel: SAID },
  );

const same = (a: Where, b: Where) =>
  a.picture === b.picture && a.text === b.text && a.caret === b.caret;

/**
 * Press `key` and wait until the selection has moved, or the page has said that the paper ends
 * there. Returns where it is then.
 */
async function press(page: Page, key: string, from: Where): Promise<Where> {
  await page.keyboard.press(key);
  let now = from;
  await expect
    .poll(
      async () => {
        now = await where(page);
        // Where it is, if it has not moved: what the failure shows.
        return !same(now, from) || /^(End|Start) of paper$/.test(now.said)
          ? 'moved'
          : JSON.stringify(now);
      },
      { message: `${key} moved the selection or reached an end` },
    )
    .toBe('moved');
  return now;
}

/** The picture of `env` (its first canvas; the reference list is drawn as its text, P52). */
const picture = (page: Page, env: string) =>
  page.locator(`${GALLEY} .pg-hard-wrap[data-crop="${env}"] :is(canvas, .pg-bib)`).first();

/** Click a picture at `frac` of its height (in the middle across), scrolled into view first. */
async function clickPicture(page: Page, env: string, frac = 0.5) {
  const c = picture(page, env);
  await c.scrollIntoViewIfNeeded();
  // Scrolled to, the pages near it are laid out again: clicked once that is done, as a person
  // would, not in the same frame.
  await atRest(page);
  const box = (await c.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * frac);
}

/**
 * The edit of `env` is built, its picture is the new build's, and the page is at rest on it (the
 * view can be drawn again in the paper's look as a build arrives: not while the next is clicked).
 */
async function redrawn(page: Page, env: string) {
  await expect(page.locator(`${GALLEY} .pg-hard-wrap[data-crop="${env}"]`)).toHaveAttribute(
    'data-state',
    'fresh',
    { timeout: 120_000 },
  );
  await atRest(page);
}

/** Select a picture by a click on it, and see that it is selected. */
async function select(page: Page, env: string) {
  await clickPicture(page, env);
  await expect.poll(async () => (await where(page)).picture, `${env} selected`).toBe(env);
}

/** Put the caret in the text, at the start of `words`, by a click on them. */
async function clickText(page: Page, words: string) {
  const at = await page.locator(GALLEY).evaluate((galley, words) => {
    const walk = document.createTreeWalker(galley, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const i = (n as Text).data.indexOf(words);
      if (i < 0 || (n.parentElement && n.parentElement.closest('.pg-hard-wrap'))) continue;
      (n.parentElement as HTMLElement).scrollIntoView({ block: 'center' });
      const r = document.createRange();
      r.setStart(n, i);
      r.setEnd(n, i + 1);
      const b = r.getBoundingClientRect();
      return { x: b.left + 1, y: b.top + b.height / 2 };
    }
    return null;
  }, words);
  expect(at, `"${words}" is drawn`).not.toBeNull();
  await page.mouse.click(at!.x, at!.y);
  await expect.poll(async () => (await where(page)).text ?? '').toContain(words.slice(0, 10));
}

/** Escape a string for a regular expression. */
const literally = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

type Box = { left: number; top: number; right: number; bottom: number };

/** The pictures' boxes and every line of text drawn in the galley (not a picture's own). */
const drawn = (page: Page) =>
  page.evaluate((galleySel) => {
    const galley = document.querySelector(galleySel)!;
    const box = (r: DOMRect) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
    const pictures = [...galley.querySelectorAll('.pg-hard-wrap canvas')]
      .map((c) => ({
        what: (c.closest('.pg-hard-wrap') as HTMLElement).dataset.crop ?? '',
        box: box(c.getBoundingClientRect()),
      }))
      .filter((p) => p.box.right > p.box.left && p.box.bottom > p.box.top);
    const text: { what: string; box: Box }[] = [];
    const walk = document.createTreeWalker(galley, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const t = n as Text;
      if (!t.data.trim() || t.parentElement?.closest('.pg-hard-wrap, .katex-mathml, .pg-covered'))
        continue;
      range.selectNodeContents(t);
      for (const r of range.getClientRects())
        if (r.width > 1 && r.height > 1)
          text.push({ what: t.data.trim().slice(0, 40), box: box(r) });
    }
    return { pictures, text };
  }, GALLEY);

/**
 * Every line of text a picture is drawn over: by more than a quarter of the line's own box (a text
 * node's box is its font's whole height, taller than its ink; the status counts an overlap the
 * same way, honest.ts OVERLAP_SHARE).
 */
async function covered(page: Page) {
  const { pictures, text } = await drawn(page);
  const found: string[] = [];
  for (const p of pictures)
    for (const t of text) {
      const w = Math.min(p.box.right, t.box.right) - Math.max(p.box.left, t.box.left);
      const h = Math.min(p.box.bottom, t.box.bottom) - Math.max(p.box.top, t.box.top);
      if (w > 1 && h > Math.max(1, 0.25 * (t.box.bottom - t.box.top)))
        found.push(`"${t.what}" is under the ${p.what} picture`);
    }
  return found;
}

/** What the status lists as not drawn as in the PDF ("Show which"), one part each. */
async function parts(page: Page) {
  const which = page.locator(`${VIEW} .pg-which`);
  if (!(await which.count()) || !(await which.isVisible())) return [];
  if ((await which.getAttribute('aria-expanded')) !== 'true') await which.click();
  return page.locator(`${VIEW} .pg-unlike li`).allTextContents();
}

/** What axe says about the pages, as a list of what is wrong. */
async function wrong(page: Page) {
  await atRest(page);
  const { violations } = await new AxeBuilder({ page })
    .include(VIEW)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  return violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join('; ')}`);
}

/** The open LaTeX field: its text, caret, whether it has the keyboard and is all in view. */
const field = (page: Page) =>
  page.locator(MINI).evaluate((el) => {
    const t = el as HTMLTextAreaElement;
    const r = t.getBoundingClientRect();
    // The box the field scrolls in: the pane of the pages.
    let top = 0;
    let bottom = innerHeight;
    for (let p = t.parentElement; p; p = p.parentElement) {
      const o = getComputedStyle(p).overflowY;
      if ((o === 'auto' || o === 'scroll') && p.scrollHeight > p.clientHeight) {
        const b = p.getBoundingClientRect();
        top = Math.max(top, b.top);
        bottom = Math.min(bottom, b.bottom);
      }
    }
    return {
      value: t.value,
      start: t.selectionStart,
      end: t.selectionEnd,
      focused: document.activeElement === t,
      inView: r.top >= top - 1 && r.bottom <= bottom + 1,
      wraps: t.scrollWidth <= t.clientWidth + 1,
    };
  });

test.describe('picture blocks behave like blocks (G1-F16)', () => {
  test('a click selects the picture it lands on; Enter opens its own LaTeX; a key typed on it says how to edit it', async ({
    browser,
  }) => {
    test.setTimeout(420_000);
    const page = await opened(browser, 'pages-pictures-click', [
      { path: 'main.tex', text: THEOREMS },
    ]);
    for (const [env, name] of PICTURES) {
      if (env === 'maketitle') {
        // The title is drawn as text where the PDF printed it (P20): a click on it puts the caret
        // there, and Escape gives the keyboard back to the text, the block selected.
        const title = page.getByRole('textbox', { name: 'Paper title' });
        await title.click();
        await expect(title).toBeFocused();
        await expect(title).toHaveText('Stability of the Ensemble Kalman Filter under Model Error');
        await title.press('Escape');
        await expect(page.locator(GALLEY)).toBeFocused();
        await expect.poll(async () => (await where(page)).picture).toBe(env);
        continue;
      }
      await clickPicture(page, env);
      await expect.poll(async () => (await where(page)).picture, `${env} selected`).toBe(env);
      const sel = page.locator(`${GALLEY} .pg-hard-wrap.ProseMirror-selectednode`);
      // Outlined, and named as what it is.
      await expect(sel.locator('.pg-hard')).toHaveCSS('outline-style', 'solid');
      await expect(sel).toHaveAttribute('role', 'group');
      await expect(sel).toHaveAttribute('aria-label', new RegExp(`^${literally(name)}\\b`));
      // A key typed on it changes nothing, and is not dropped silently: the page says how a
      // picture is edited, and that the key was not typed (G1-F25).
      await page.keyboard.type('XX');
      await expect(page.locator(SAID)).toHaveText(
        `Press Enter to edit ${name === 'Title' ? 'the title' : name}. Pictures are edited with Enter: nothing was typed.`,
      );
      expect((await where(page)).picture).toBe(env);
      // Enter opens this picture's own LaTeX, the caret at its start.
      await page.keyboard.press('Enter');
      await expect(page.locator(MINI)).toBeFocused();
      const f = await field(page);
      expect(f.value.split('\n')[0], `${env} opens its own LaTeX`).toMatch(
        new RegExp(`^\\\\begin\\{${env}\\}`),
      );
      expect([f.start, f.end], `${env} opens with the caret at its start`).toEqual([0, 0]);
      await page.keyboard.press('Escape');
      await expect(page.locator(MINI)).toHaveCount(0);
      await expect(page.locator(GALLEY)).toBeFocused();
    }
    // The table, high, in the middle and low, from two scroll positions: the hit is the picture
    // as drawn, whatever was clicked before and however the page is scrolled.
    for (const [frac, block] of [
      [0.2, 'start'],
      [0.65, 'end'],
      [0.9, 'center'],
    ] as const) {
      await clickText(page, 'Closing words');
      await picture(page, 'table').evaluate((c, block) => c.scrollIntoView({ block }), block);
      await atRest(page);
      const box = (await picture(page, 'table').boundingBox())!;
      await page.mouse.click(box.x + box.width / 2, box.y + box.height * frac);
      await expect.poll(async () => (await where(page)).picture, `at ${frac}`).toBe('table');
      await page.keyboard.type('XX');
      await expect(page.locator(SAID)).toHaveText(
        'Press Enter to edit Table 1. Pictures are edited with Enter: nothing was typed.',
      );
    }
    // Nothing typed went anywhere.
    expect(await fileText(page)).toBe(THEOREMS);
    expect(await covered(page)).toEqual([]);
    expect(await wrong(page)).toEqual([]);
  });

  test('the arrows stop once on each picture, in reading order, and say what each is', async ({
    browser,
  }) => {
    test.setTimeout(420_000);
    const page = await opened(browser, 'pages-pictures-arrows', [
      { path: 'main.tex', text: THEOREMS },
    ]);
    await clickText(page, 'Let the signal');
    await page.keyboard.press('ControlOrMeta+Home');
    let at = await where(page);
    at = await press(page, 'ArrowUp', at);
    // Down from the title to the end of the paper.
    const down: Where[] = [at];
    for (let i = 0; i < 80 && !/^End of paper$/.test(at.said); i++) {
      at = await press(page, 'ArrowDown', at);
      down.push(at);
    }
    const stops = (walk: Where[]) =>
      walk.filter((w, i) => w.picture && !(i > 0 && same(walk[i - 1]!, w))).map((w) => w.picture);
    expect(stops(down)).toEqual(PICTURES.map(([env]) => env));
    // Never a stop where nothing is drawn (a covered `\end`, a label), and the keyboard stays: in
    // the text, or in the LaTeX of the lemma's display formula, drawn since P32 and open while
    // the arrows go through its lines, as any display is.
    for (const w of down) {
      expect(w.drawn, JSON.stringify(w)).toBe(true);
      expect(['galley', 'formula'], JSON.stringify(w)).toContain(w.focus);
    }
    expect(down.some((w) => w.focus === 'formula' && w.said === 'Editing LaTeX of equation.')).toBe(
      true,
    );
    // Each arrival is said, once, by what the PDF prints there.
    for (const [env, name] of PICTURES) {
      const arrived = down.find((w) => w.picture === env)!;
      // The title is edited as text in place, not as LaTeX.
      if (env === 'maketitle') {
        expect(arrived.said, env).toBe('Paper title. Enter to edit it.');
        continue;
      }
      expect(arrived.said, env).toMatch(new RegExp(`^${literally(name)}\\b.*`));
      expect(arrived.said.endsWith(ARRIVED), arrived.said).toBe(true);
    }
    // And back up, from the end.
    const up: Where[] = [at];
    for (let i = 0; i < 80 && !/^Start of paper$/.test(at.said); i++) {
      at = await press(page, 'ArrowUp', at);
      up.push(at);
    }
    expect(stops(up)).toEqual(PICTURES.map(([env]) => env).reverse());
    for (const w of up) expect(w.drawn, JSON.stringify(w)).toBe(true);

    // Left and Right: from the start of the heading after the table onto it, on to the end of
    // the text before it, and back.
    await clickText(page, 'Main result');
    await page.keyboard.press('Home');
    at = await where(page);
    at = await press(page, 'ArrowLeft', at);
    expect(at.picture).toBe('table');
    at = await press(page, 'ArrowLeft', at);
    expect(at.text ?? '').toContain('The constants of the filter');
    at = await press(page, 'ArrowRight', at);
    expect(at.picture).toBe('table');
    at = await press(page, 'ArrowRight', at);
    expect(at.text ?? '').toContain('Main result');
    // Through the Proof and the Theorem, drawn as text since P32: down from the proof's lines into
    // the Theorem's first, up from the Corollary's first into the Theorem's last, never onto an
    // invisible `\end{proof}`, `\begin{theorem}`, `\end{theorem}` or `\begin{corollary}`.
    await clickText(page, 'Expand the square');
    at = await where(page);
    for (let i = 0; i < 6 && /^Proof\./.test(at.text ?? ''); i++)
      at = await press(page, 'ArrowDown', at);
    expect([at.picture, at.drawn]).toEqual([null, true]);
    expect(at.text ?? '').toMatch(/^Theorem 2\.2 \(Uniform bound\)\./);
    await clickText(page, 'Under the hypotheses');
    await page.keyboard.press('Home');
    at = await press(page, 'ArrowUp', await where(page));
    expect([at.picture, at.drawn]).toEqual([null, true]);
    expect(at.text ?? '').toMatch(/^Theorem 2\.2 \(Uniform bound\)\./);
    expect(await fileText(page)).toBe(THEOREMS);
    expect(await wrong(page)).toEqual([]);
  });

  test('Enter opens the LaTeX at its start, the arrows stay in it, Escape gives the keyboard back; the bytes saved are the ones typed', async ({
    browser,
  }) => {
    test.setTimeout(420_000);
    const page = await opened(browser, 'pages-pictures-edit', [
      { path: 'main.tex', text: THEOREMS },
    ]);
    // The LaTeX textarea uses the browser's native text navigation keys.
    const mac = await page.evaluate(() => navigator.platform.includes('Mac'));
    const documentStart = mac ? 'Meta+ArrowUp' : 'ControlOrMeta+Home';
    const documentEnd = mac ? 'Meta+ArrowDown' : 'ControlOrMeta+End';
    const lineStart = mac ? 'Meta+ArrowLeft' : 'Home';
    // The table, opened from the keyboard: the caret at the start, the field in view and wrapped,
    // and the bar names the environment and its label.
    await select(page, 'table');
    await page.keyboard.press('Enter');
    await expect(page.locator(MINI)).toBeFocused();
    await expect(page.locator(SAID)).toHaveText(/^Editing LaTeX of Table 1\b.*tab:constants/);
    let f = await field(page);
    expect([f.start, f.end]).toEqual([0, 0]);
    expect(f.inView).toBe(true);
    expect(f.wraps).toBe(true);
    // Arrows past either end stay in the field.
    for (const key of ['ArrowUp', 'ArrowLeft']) {
      await page.keyboard.press(key);
      f = await field(page);
      expect([f.focused, f.start], key).toEqual([true, 0]);
    }
    const rows = f.value.split('\n').length;
    for (let i = 0; i < rows + 2; i++) await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    f = await field(page);
    expect([f.focused, f.start]).toEqual([true, f.value.length]);
    // "Ensemble size & 40" becomes 41: the sixth line, seventeen characters in.
    await page.keyboard.press(documentStart);
    for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowDown');
    await page.keyboard.press(lineStart);
    for (let i = 0; i < 'Ensemble size & 4'.length; i++) await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.type('1');
    // While the field holds the edit, it is not saved, and the status says so: as an edit that
    // applies when the box is left, never as one that failed (G1-F29).
    await expect(saveStatus(page)).toHaveText(
      'Editing Table 1; changes apply when you leave the box.',
    );
    await page.keyboard.press('Escape');
    await expect(page.locator(MINI)).toHaveCount(0);
    await expect(page.locator(GALLEY)).toBeFocused();
    let want = THEOREMS.replace('Ensemble size & 40', 'Ensemble size & 41');
    await expect.poll(() => fileText(page)).toBe(want);
    // The keyboard is back in the text after the table, and what happened was said.
    expect((await where(page)).text ?? '').toContain('Main result');
    await expect(page.locator(SAID)).toHaveText(/^Table 1 saved\./);
    await expect(saveStatus(page)).toHaveText('All edits saved.', { timeout: 15_000 });
    // The edit is built, and the page settled on that build, before the next picture is clicked.
    await redrawn(page, 'table');

    // The table, with a brace that does not close: refused, held, never "All edits saved"; a
    // second Escape drops it and leaves the file as it was. (Until P32, the lemma's picture.)
    await select(page, 'table');
    await page.keyboard.press('Enter');
    await expect(page.locator(MINI)).toBeFocused();
    await page.keyboard.press(documentEnd);
    await page.keyboard.type('{');
    await page.keyboard.press('Escape');
    await expect(page.locator(`${GALLEY} .pg-hard-note`)).toHaveText(/cannot stand alone/);
    await expect(page.locator(MINI)).toBeFocused();
    await expect(saveStatus(page)).toHaveText(/^1 edit not saved/);
    expect(await fileText(page)).toBe(want);
    await page.keyboard.press('Escape');
    await expect(page.locator(MINI)).toHaveCount(0);
    await expect(page.locator(GALLEY)).toBeFocused();
    await expect(saveStatus(page)).toHaveText('All edits saved.', { timeout: 15_000 });
    expect(await fileText(page)).toBe(want);

    // The table again, with a trailing comment: valid LaTeX, saved as typed. (Until P32 this was
    // the proof's picture.)
    await select(page, 'table');
    await page.keyboard.press('Enter');
    await expect(page.locator(MINI)).toBeFocused();
    await page.keyboard.press(documentEnd);
    await page.keyboard.type(' % edited in pages');
    await page.keyboard.press('Escape');
    await expect(page.locator(MINI)).toHaveCount(0);
    await expect(page.locator(GALLEY)).toBeFocused();
    want = want.replace('\\end{table}', '\\end{table} % edited in pages');
    await expect.poll(() => fileText(page)).toBe(want);
    // What comes after the table is the heading: the keyboard is in it.
    expect((await where(page)).text ?? '').toContain('Main result');
    await redrawn(page, 'table');
    // The comment after the table is a block that prints nothing, and with it after them Chrome
    // holds a selected picture to be no selection: when the page is given the focus (as it is
    // before every key sent here) it puts a caret at the start of the page instead. That is never
    // taken for the person's: a key that does nothing leaves the table selected, whether the
    // screen is read at the key (the first after a press) or when the browser says the selection
    // changed (the second).
    await select(page, 'table');
    for (const read of ['at the key', 'when told']) {
      await page.keyboard.press('Shift');
      expect((await where(page)).picture, `Shift, read ${read}`).toBe('table');
    }
    expect(await fileText(page)).toBe(want);
    expect(await wrong(page)).toEqual([]);
  });

  test('no line of text is drawn under a picture: the results before the table are all in sight', async ({
    browser,
  }) => {
    test.setTimeout(420_000);
    const page = await opened(
      browser,
      'pages-pictures-results',
      [
        { path: 'main.tex', text: RESULTS },
        { path: 'refs.bib', text: REFS },
      ],
      2,
    );
    expect(await covered(page)).toEqual([]);
    // Where the text before the table runs on past the room the layout gave it, the table is set
    // lower, and the status says by how much (G1-F22: by its printed name, never vaguely).
    const lower = await page
      .locator(`${GALLEY} .pg-hard-wrap[data-crop="table"] figure`)
      .evaluate((f) => parseFloat(getComputedStyle(f).marginTop) || 0);
    if (lower > 0)
      expect(await parts(page)).toContainEqual(
        expect.stringMatching(/Table 1 is drawn \d+ pt lower than in the PDF/),
      );

    // The references: an edit with Escape gives the keyboard back to the text, not to the page.
    await select(page, 'bibliography');
    await page.keyboard.press('Enter');
    await expect(page.locator(MINI)).toBeFocused();
    const mac = await page.evaluate(() => navigator.platform.includes('Mac'));
    await page.keyboard.press(mac ? 'Meta+ArrowDown' : 'ControlOrMeta+End');
    await page.keyboard.type(' % refs.bib');
    await page.keyboard.press('Escape');
    await expect(page.locator(GALLEY)).toBeFocused();
    await expect
      .poll(() => fileText(page))
      .toBe(RESULTS.replace('\\bibliography{refs}', '\\bibliography{refs} % refs.bib'));
    await expect(page.locator(SAID)).toHaveText(/^References saved\./);
    expect(await wrong(page)).toEqual([]);
  });
});
