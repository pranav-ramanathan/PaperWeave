// The feel check (owner, 9 December: "I just want the editing of the pdf to feel like I am editing
// the actual pdf"): a paper is opened in Pages, and edited as a person edits it (a click into the
// text, the keyboard), each edit followed by its build. A recorder inside the page writes down
// every drawn line on every frame (scripts/pages/feel/record.ts): nothing is scrolled to look, and
// no picture is taken. The frames, the settled page against each build's PDF, the saved file and
// the build's line map give one number per criterion per paper (scripts/pages/feel/, the criteria
// in docs/pages-feel.md), each a count of things a person would see go wrong. They are held to
// tests/e2e/pages-feel.baseline.json: a number larger than the baseline's fails; a change that
// makes one smaller writes the smaller number there (each test prints its table, and writes its
// details to test-results/feel/<paper>.json).
//
// Papers: the article paper of pages-settle.spec.ts, and a two-column paper with ICML's lengths
// in our own words (fixtures/pages-feel/). FEEL_ICML_KIT names a folder holding the official ICML
// 2027 kit (example_paper.tex and its styles): its row runs only then. The kit is not in the repo,
// as it states no licence to redistribute it.
//
// At twice the usual pixel density (test.use below), as the owner's screen draws it: at 1, Chrome
// on Linux rounds every glyph's advance to a whole pixel, and lines drawn are wider or narrower
// than the same lines measured. Runs only where the web server was started with PAGES=1.
import { expect, type Page, type Route, test } from '@playwright/test';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pdfText } from '../../apps/workers/src/linemap';
import { frameFromLook, PX } from '../../apps/web/lib/pages/sheets.ts';
import { reportOf, type ServedLook as Served } from '../../apps/web/lib/pages/styles.ts';
import { blockHash, type LineMap } from '../../packages/latex/src/linemap.ts';
import type { PaperLook } from '../../packages/latex/src/look.ts';
import { readZip, writeZip } from '../../packages/server/src/archive';
import { type Held, nextAnswer, said } from '../../scripts/pages/feel/answers.ts';
import { agreement, type Agreement, type ServedLook } from '../../scripts/pages/feel/breaks.ts';
import {
  editedBlocks,
  type Geometry,
  geometryOnPage,
  landing,
  newParagraphGap,
  norm,
  typedBlocks,
  typing,
  type TypingEvidence,
  worst,
} from '../../scripts/pages/feel/frames.ts';
import { type Frame, installRecorder, type RecorderApi } from '../../scripts/pages/feel/record.ts';
import {
  BASE_PT,
  type Block,
  LEFT_PT,
  paragraphGap,
  pdfLines,
  type PdfLine,
  type Rect,
  type Rest,
  rest,
  RIGHT_PT,
} from '../../scripts/pages/feel/rest.ts';
import {
  type Baseline,
  better,
  type Criterion,
  fewer,
  kept,
  type Measured,
  table,
  worse,
  zero,
} from '../../scripts/pages/feel/score.ts';
import { atRest, choosePages, keysArrive, person, run, signIn, typingSaved } from './helpers';
import { importZip } from './start';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');
test.use({ deviceScaleFactor: 2, viewport: { width: 1400, height: 1500 } });
// One paper per test; the papers may run side by side.
test.describe.configure({ mode: 'parallel' });

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;
/** Between keys, as a quick typist. */
const DELAY = 30;

const HERE = import.meta.dirname;
const FIXTURES = join(HERE, '..', '..', 'fixtures', 'pages-feel');
const BASELINE = join(HERE, 'pages-feel.baseline.json');
const RESULTS = join(HERE, '..', '..', 'test-results', 'feel');

type File = { path: string; bytes: Uint8Array };
const folder = (dir: string, only?: string[]): File[] =>
  readdirSync(dir)
    .filter((f) => !only || only.includes(f))
    .map((f) => ({ path: f, bytes: readFileSync(join(dir, f)) }));

// ---------------------------------------------------------------------------------------------
// The edits, as a person makes them. Each returns the text the file should hold after it (null:
// whatever the editor holds, for undo).

type Ctx = {
  page: Page;
  want: string;
  note: (k: string, v: unknown) => void;
  typing: () => Promise<void>;
  /** A click that put the caret somewhere else than where the person clicked (11). */
  misplaced: (what: string) => void;
};
/** `typed: false`: not typing (undo), so the typing criteria (9 to 11) do not apply. */
type Edit = { name: string; act: (ctx: Ctx) => Promise<string | null>; typed?: false };

/** Insert `add` right after the unique `anchor` in the text. */
function insertAfter(text: string, anchor: string, add: string) {
  const i = text.indexOf(anchor);
  expect(i, `"${anchor}" in the source`).toBeGreaterThanOrEqual(0);
  expect(text.indexOf(anchor, i + 1), `"${anchor}" once in the source`).toBe(-1);
  return text.slice(0, i + anchor.length) + add + text.slice(i + anchor.length);
}

/**
 * Where a person would press: on `phrase` as drawn (spaces and line ends ignored), after its k-th
 * character that is not a space (k = its length: at its end; 0: at its start). Nothing is scrolled:
 * the phrase must be in the window, as it is where the edits are made.
 */
async function pointIn(page: Page, phrase: string, k: number, nth = 0) {
  const at = await page.evaluate(
    ({ GALLEY, phrase, k, nth }) => {
      const galley = document.querySelector(GALLEY)!;
      const gap = /[\s\u00ad\u200b\u2060]/;
      const want = phrase.replace(/[\s\u00ad\u200b\u2060]/g, '');
      const kk = phrase.slice(0, k).replace(/[\s\u00ad\u200b\u2060]/g, '').length;
      let seen = 0;
      for (const block of galley.children) {
        const chars: { node: Text; i: number }[] = [];
        let text = '';
        const walk = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, {
          acceptNode: (n) =>
            n.parentElement?.closest('.katex-mathml, .pg-probe')
              ? NodeFilter.FILTER_REJECT
              : NodeFilter.FILTER_ACCEPT,
        });
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          const t = n as Text;
          for (let i = 0; i < t.data.length; i++) {
            if (gap.test(t.data[i]!)) continue;
            chars.push({ node: t, i });
            text += t.data[i];
          }
        }
        for (let from = 0; ;) {
          const j = text.indexOf(want, from);
          if (j < 0) break;
          from = j + 1;
          if (seen++ < nth) continue;
          const ref = kk > 0 ? chars[j + kk - 1]! : chars[j]!;
          const range = document.createRange();
          range.setStart(ref.node, ref.i);
          range.setEnd(ref.node, ref.i + 1);
          const r = range.getBoundingClientRect();
          return {
            x: kk > 0 ? r.right - 0.6 : r.left + 0.6,
            y: r.top + r.height / 2,
            inWindow: r.top >= 0 && r.bottom <= innerHeight,
          };
        }
      }
      return null;
    },
    { GALLEY, phrase, k, nth },
  );
  expect(at, `"${phrase}" is drawn`).not.toBeNull();
  return at!;
}

/** Bring `phrase` well into the window (clear of the app's bars and notes at its edges), as a
 * person scrolls to it before the edit (not while it is recorded), and wait until the page has
 * stopped moving. */
async function reach(page: Page, phrase: string, nth = 0) {
  const at = await pointIn(page, phrase, 0, nth);
  if (at.y > 350 && at.y < 1150) return;
  await page.mouse.move(700, 750);
  await page.mouse.wheel(0, at.y - 700);
  // Where the paper ends, the page scrolls no further: as far as it goes.
  let last = at.y;
  await expect
    .poll(async () => {
      const y = (await pointIn(page, phrase, 0, nth)).y;
      const still = Math.abs(y - last) < 0.5 && Math.abs(y - at.y) > 0.5;
      last = y;
      return still;
    })
    .toBe(true);
  await atRest(page);
  expect(last, `"${phrase}" is in the window`).toBeGreaterThan(200);
  expect(last, `"${phrase}" is in the window`).toBeLessThan(1400);
}

/** A click on `phrase` after its k-th character; where it is a single click after some of it,
 * the caret must be there (and not on something drawn over the text). */
async function clickIn(
  page: Page,
  phrase: string,
  k: number,
  opts: { nth?: number; clicks?: number } = {},
) {
  const at = await pointIn(page, phrase, k, opts.nth ?? 0);
  const onText = await page.evaluate(
    ({ x, y, GALLEY }) => !!document.elementFromPoint(x, y)?.closest(GALLEY),
    { x: at.x, y: at.y, GALLEY },
  );
  expect(onText, `"${phrase}" is not under anything else where it is clicked`).toBe(true);
  await page.mouse.click(at.x, at.y, { clickCount: opts.clicks ?? 1 });
  if ((opts.clicks ?? 1) === 1 && k > 0) {
    const tail = phrase.slice(0, k).replace(/\s+/g, '').slice(-12);
    await expect
      .poll(
        async () =>
          ((await snapshot(page, 'caret')).caret?.before ?? '').replace(/\s+/g, '').endsWith(tail),
        {
          message: `the caret is after "${phrase.slice(0, k)}"`,
        },
      )
      .toBe(true);
  }
}

/** Type `text` a word at a time; `stop` after each word says whether to stop there. */
async function typeWords(ctx: Ctx, text: string, stop?: () => Promise<boolean>) {
  let typed = '';
  for (const w of text.match(/\s*\S+/g)!) {
    await keysArrive(ctx.page, w.length, () => ctx.page.keyboard.type(w, { delay: DELAY }));
    typed += w;
    if (stop && (await stop())) break;
  }
  return typed;
}

/** Until the page has drawn the same for half a second of frames (counted by the recorder, not
 * timed): what is still to arrive after "at rest" (a picture, the citations) has arrived. */
async function still(page: Page) {
  const ok = await page.evaluate(() =>
    (window as unknown as { __feel: RecorderApi }).__feel.still(30, 60 * 60),
  );
  expect(ok, 'the page stops moving').toBe(true);
}

const snapshot = (page: Page, label: string) =>
  page.evaluate((l) => (window as unknown as { __feel: RecorderApi }).__feel.snapshot(l), label);

/** Where the caret is: its sheet and column (left or right half of the sheet). */
async function caretPlace(page: Page) {
  const f = await snapshot(page, 'caret');
  return f.caret ? { sheet: f.caret.sheet, x: f.caret.x } : null;
}

/** Type at the end of `end` until the typed words are on another sheet or column (`next`), and
 * three words more; at most `words`. */
function flow(end: string, anchor: string, next: 'column' | 'page', words: string): Edit['act'] {
  return async (ctx) => {
    const { page } = ctx;
    await reach(page, end);
    await clickIn(page, end, end.length);
    const start = await caretPlace(page);
    ctx.note('caretAtStart', start);
    await ctx.typing();
    let after = -1;
    let n = 0;
    const typed = await typeWords(ctx, words, async () => {
      n++;
      const at = await caretPlace(page);
      if (
        after < 0 &&
        at &&
        start &&
        (next === 'page'
          ? at.sheet > start.sheet
          : at.sheet > start.sheet || (start.x < 306 && at.x > 306))
      )
        after = n;
      return after > 0 && n >= after + 3;
    });
    ctx.note('typedWordsCrossedAfter', after);
    expect(after, `the words typed after "${end}" reached the next ${next}`).toBeGreaterThan(0);
    return insertAfter(ctx.want, anchor, typed);
  };
}

const ANIMALS =
  ' Quokkas, narwhals, axolotls, pangolins, okapis, tapirs, wombats, kinkajous, capybaras, aardvarks, dugongs, gharials, tamarins, manatees, quolls, bilbies, numbats, potoroos, bandicoots, cassowaries, all listed so that the paragraph runs on.';
const RUN_ON =
  ' A sentence typed at the end of a paragraph near the foot of a column goes on for a while, so that it fills the rest of the line, then the next one, and the one after, until it runs over into the next column of the page, where the reader goes on reading it without a pause. Then another sentence follows it, just as long, and still the person goes on typing, line after line, until the words have gone past the foot of the column and on into the next one, and a little further.';

// For a paragraph further from its column's foot (the kit's edit 2, which RUN_ON does not take
// past it).
const RUN_ON_MORE =
  ' The paragraph keeps growing as the person writes, one clause after another, with no break and no new line, the way a long thought is written down in a first draft before anyone has cut it into shorter sentences. And it goes on: a list of the things the person meant to say, then the reasons for each of them, then a remark about the reasons, all in the same paragraph, until it is far longer than it should be.';

/** Words typed in at a place: on `drawn` (a phrase as drawn), after its first k characters. */
const typeAt =
  (drawn: string, anchor: string, words: string, k = drawn.length): Edit['act'] =>
  async (ctx) => {
    await reach(ctx.page, drawn);
    await clickIn(ctx.page, drawn, k);
    await ctx.typing();
    const t = await typeWords(ctx, words);
    return insertAfter(ctx.want, anchor, t);
  };

/** A span deleted: a click before `from`, a shift-click before `to`, Backspace. */
const deleteSpan =
  (from: string, to: string, srcFrom: string, srcTo: string): Edit['act'] =>
  async (ctx) => {
    const { page } = ctx;
    await reach(page, from);
    await clickIn(page, from, 0);
    const end = await pointIn(page, to, 0);
    await page.keyboard.down('Shift');
    await page.mouse.click(end.x, end.y);
    await page.keyboard.up('Shift');
    ctx.note('selected', await page.evaluate(() => getSelection()?.toString() ?? ''));
    await ctx.typing();
    await keysArrive(page, 1, () => page.keyboard.press('Backspace'));
    const i = ctx.want.indexOf(srcFrom);
    const j = ctx.want.indexOf(srcTo);
    expect(i).toBeGreaterThan(0);
    expect(j).toBeGreaterThan(i);
    return ctx.want.slice(0, i) + ctx.want.slice(j);
  };

/** Enter before `at`, a look, Backspace: the text as it was. The gap is measured in between. */
const splitJoin =
  (at: string): Edit['act'] =>
  async (ctx) => {
    const { page } = ctx;
    await reach(page, at);
    await clickIn(page, at, 0);
    await ctx.typing();
    await keysArrive(page, 1, () => page.keyboard.press('Enter'));
    await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false', { timeout: 60_000 });
    await atRest(page, { held: true });
    ctx.note('split', await snapshot(page, 'split'));
    await keysArrive(page, 1, () => page.keyboard.press('Backspace'));
    return ctx.want;
  };

/** A heading's word double-clicked and typed over. */
const retitle =
  (
    heading: string,
    word: string,
    to: string,
    srcFrom: string,
    srcTo: string,
    nth = 0,
  ): Edit['act'] =>
  async (ctx) => {
    const { page } = ctx;
    await reach(page, heading, nth);
    const at = await pointIn(page, heading, heading.indexOf(word) + word.length - 1, nth);
    await page.mouse.dblclick(at.x, at.y);
    ctx.note('selected', await page.evaluate(() => getSelection()?.toString() ?? ''));
    await ctx.typing();
    await keysArrive(page, to.length, () => page.keyboard.type(to, { delay: DELAY }));
    expect(ctx.want.split(srcFrom)).toHaveLength(2);
    return ctx.want.replace(srcFrom, srcTo);
  };

/** The title through its field: a click on its last word, all of it selected, typed over. */
const newTitle =
  (lastWord: string, title: string, command: string): Edit['act'] =>
  async (ctx) => {
    const { page } = ctx;
    await reach(page, lastWord);
    await clickIn(page, lastWord, lastWord.length);
    await page.keyboard.press('ControlOrMeta+Home');
    await page.keyboard.press('ControlOrMeta+Shift+End');
    ctx.note('selected', await page.evaluate(() => getSelection()?.toString() ?? ''));
    await ctx.typing();
    await typeWords(ctx, title);
    const src = ctx.want;
    const open = src.indexOf(`\\${command}{`) + command.length + 2;
    let depth = 1;
    let close = open;
    for (; close < src.length && depth; close++) {
      if (src[close] === '{') depth++;
      if (src[close] === '}') depth--;
    }
    return src.slice(0, open) + title + src.slice(close - 1);
  };

/** Typed after a citation, and after inline maths ("the first $8$"), each where the caret is. */
const citeAndMaths =
  (citeText: RegExp, citeNear: string, citeAnchor: string, mathAnchor: string): Edit['act'] =>
  async (ctx) => {
    const { page } = ctx;
    let want = ctx.want;
    const find = (what: 'cite' | 'math') =>
      page.evaluate(
        ({ GALLEY, what, re, flags }) => {
          const g = document.querySelector(GALLEY)!;
          const test = (s: string | null) => new RegExp(re, flags).test(s ?? '');
          const labels = new Map<HTMLElement, string>();
          if (what === 'cite') {
            const pieces = [...g.querySelectorAll<HTMLElement>('.pg-cite-head, .pw-cite')];
            for (const [i, cite] of pieces.entries()) {
              if (!cite.matches('.pw-cite')) continue;
              const head = pieces[i - 1];
              const tail = cite.textContent ?? '';
              const continued =
                cite.dataset.citationTail !== undefined &&
                head?.matches('.pg-cite-head') &&
                head.closest('.pg-galley > *') === cite.closest('.pg-galley > *');
              labels.set(cite, continued ? `${head.textContent} ${tail}` : tail);
            }
          }
          // Use the spoken key only for a pending citation drawn as an ellipsis.
          const hit =
            what === 'cite'
              ? ([...labels].find(([, text]) => test(text))?.[0] ??
                [...labels].find(
                  ([cite, text]) =>
                    cite.classList.contains('pw-c-pending') &&
                    ['…', '(…)', '[…]'].includes(text) &&
                    test(cite.getAttribute('aria-label')) &&
                    cite.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
                )?.[0])
              : [...g.querySelectorAll<HTMLElement>('.pw-m-i')].find((m) => {
                  const block = m.closest('.pg-galley > *');
                  if (!block) return false;
                  const pre = document.createRange();
                  pre.selectNodeContents(block);
                  pre.setEndBefore(m);
                  return /the first\s*$/.test(pre.toString());
                });
          if (!hit) return null;
          const text = labels.get(hit) ?? hit.textContent ?? '';
          if (
            what === 'cite' &&
            hit.dataset.citationText !== undefined &&
            (text !== hit.dataset.citationText || hit.textContent !== hit.dataset.citationTail)
          )
            throw new Error(
              `The two drawn citation pieces do not make ${hit.dataset.citationText}`,
            );
          // Where a person clicks to be right after it: the left edge of the next character drawn
          // (a citation or maths at a line's end goes on on the next line, so not its own box).
          const walk = document.createTreeWalker(g, NodeFilter.SHOW_TEXT);
          walk.currentNode = hit;
          // A space where the line wraps is drawn nowhere (no width): the next character is then
          // the first one of the next line.
          let next: DOMRect | null = null;
          const range = document.createRange();
          for (let n = walk.nextNode(); n && !next; n = walk.nextNode()) {
            if (hit.contains(n) || n.parentElement?.closest('.katex-mathml')) continue;
            const t = n as Text;
            for (let i = 0; i < t.data.length && !next; i++) {
              range.setStart(t, i);
              range.setEnd(t, i + 1);
              const c = range.getClientRects()[0];
              if (c && c.width > 0) next = c;
            }
          }
          const r = next ?? hit.getBoundingClientRect();
          const x = next ? r.left + 0.5 : r.right + 1;
          return {
            x,
            y: r.top + r.height / 2,
            top: r.top,
            bottom: r.bottom,
            text,
          };
        },
        { GALLEY, what, re: citeText.source, flags: citeText.flags },
      );
    const bare = (t: string) => t.replace(/[\s\u200b\u2060\u00ad]/g, '');
    for (const what of ['cite', 'math'] as const) {
      // Found once what was typed before it is laid out.
      await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false', {
        timeout: 60_000,
      });
      await atRest(page, { held: true });
      // In the window: far from it, a paragraph is drawn as its text alone (no citation atom).
      if (what === 'cite') await reach(page, citeNear);
      // And drawn: a citation typed next to may still be redrawn (its key, then its print), and
      // the lines after it move up or down a line.
      await still(page);
      let at = await find(what);
      ctx.note(`${what}Drawn`, at);
      expect(at, `the ${what === 'cite' ? 'citation' : 'maths'} is drawn`).not.toBeNull();
      if (!at) return want;
      if (at.top < 150 || at.bottom > 1350) {
        await page.mouse.move(700, 750);
        await page.mouse.wheel(0, at.y - 600);
        await expect.poll(async () => ((await find(what))?.top ?? -1) >= 0).toBe(true);
        await atRest(page);
        await still(page);
        at = (await find(what))!;
      }
      await page.mouse.click(at.x, at.y);
      // The caret should be right after it, as a person clicking there sees it. Where it is not,
      // that is counted (11), and the person types where the caret is (13 then counts the file).
      await still(page);
      const target = await snapshot(page, 'caret');
      const { caret } = target;
      ctx.note(`${what}Caret`, caret);
      if (what === 'math') ctx.note('secondTarget', target);
      const before = caret?.before ?? '';
      if (!bare(before).endsWith(bare(at.text).slice(-3)))
        ctx.misplaced(
          `a click right after the ${what === 'cite' ? 'citation' : 'maths'} "${at.text}" put the caret after "${before.slice(-24)}"`,
        );
      if (what === 'cite') await ctx.typing();
      const word = /[\s\u00a0]$/.test(before)
        ? `${what === 'cite' ? 'too' : 'whole'} `
        : ` ${what === 'cite' ? 'too' : 'whole'}`;
      await keysArrive(page, word.length, () => page.keyboard.type(word, { delay: DELAY }));
      want = insertAfter(
        want,
        what === 'cite' ? citeAnchor : mathAnchor,
        what === 'cite' ? ' too' : ' whole',
      );
    }
    return want;
  };

/** Undo four times. */
const undo: Edit['act'] = async (ctx) => {
  await ctx.typing();
  for (let i = 0; i < 4; i++)
    await keysArrive(ctx.page, 2, () => ctx.page.keyboard.press('ControlOrMeta+z'));
  return null;
};

type Paper = {
  name: string;
  root: string;
  files: () => File[];
  edits: Edit[];
};

const PAPERS: Paper[] = [
  {
    // The article paper of pages-settle.spec.ts (fixtures/pages-feel/article: its text as that
    // spec makes it). One column: the edits that need two columns, an abstract, a list, a title,
    // a citation or maths are not made.
    name: 'article',
    root: 'main.tex',
    files: () => folder(join(FIXTURES, 'article')),
    edits: [
      { name: '1', act: typeAt('And through table every', 'And through table every', ' almost') },
      { name: '2', act: flow('and ends with Plum.', 'and ends with Plum.', 'page', RUN_ON) },
      {
        name: '3',
        act: deleteSpan(
          'site its when when measured follow',
          'fresh below it from in its',
          'site its when when measured follow',
          'fresh below it from in its',
        ),
      },
      { name: '4', act: splitJoin('held run sample the when') },
      {
        name: '7',
        act: retitle('Part 2', 'Part', 'Section', '\\section{Part 2}', '\\section{Section 2}'),
      },
      { name: '10', act: undo, typed: false },
    ],
  },
  {
    // Two columns with ICML's lengths, in our own words (fixtures/pages-feel/twocol).
    name: 'twocol',
    root: 'main.tex',
    files: () => folder(join(FIXTURES, 'twocol')),
    edits: [
      {
        name: '1',
        act: typeAt(
          'Submissions to the workshop will be',
          'Submissions to the workshop will be',
          ' almost',
        ),
      },
      {
        name: '2',
        act: flow('the page never looks wrong.', 'the page never looks wrong.', 'column', RUN_ON),
      },
      {
        name: '2f1',
        act: flow(
          'is within half a point.',
          'Pictures count where their rectangle is within half a point.',
          'page',
          ANIMALS,
        ),
      },
      {
        name: '3',
        act: deleteSpan(
          'Most word processors',
          'Submissions that are not',
          'Most word processors',
          'Submissions that are',
        ),
      },
      { name: '4', act: splitJoin('Here is a short summary') },
      {
        name: '5',
        act: typeAt(
          'four to six sentences long.',
          'four to six sentences long.',
          ' Keep it brief and plain.',
        ),
      },
      {
        name: '6',
        act: typeAt(
          'only uses Type-1 fonts',
          'only uses Type-1 fonts',
          ' and embeds every one of them in the file',
        ),
      },
      {
        name: '7',
        act: retitle(
          'Preparing Papers',
          'Papers',
          'Manuscripts',
          '\\subsection{Preparing Papers}',
          '\\subsection{Preparing Manuscripts}',
        ),
      },
      { name: '8', act: newTitle('Two-Column Paper', 'Following the Printed Page', 'icmltitle') },
      {
        name: '9',
        act: citeAndMaths(
          /Marlow|marlow2019/,
          'follow earlier work',
          'earlier work \\citep{marlow2019}',
          'the first $8$',
        ),
      },
      { name: '10', act: undo, typed: false },
    ],
  },
  {
    // The parts of a conference paper that the two papers above lack and the owner's has, in our
    // own words (fixtures/pages-feel/parts, in twocol's style): notes at a column's foot, a figure
    // and a table at the top of the next column, theorems, a heading in small capitals, a web
    // address and inline code, a list indented 2em, and an appendix in one column. The CI's stand-in
    // for the owner's paper: a change that breaks these on it is seen here too.
    name: 'parts',
    root: 'main.tex',
    files: () => [
      ...folder(join(FIXTURES, 'parts')),
      ...folder(join(FIXTURES, 'twocol'), ['confstyle.sty']),
    ],
    edits: [
      // In the paragraph with the first note's mark.
      { name: '1', act: typeAt('Footnotes are', 'Footnotes are', ' almost') },
      // At the left column's foot, over the notes, until the words go on under the figure and
      // the table at the top of the right column.
      {
        name: '2',
        act: flow('the source that makes them.', 'the source that makes them.', 'column', RUN_ON),
      },
      // Enter in the paragraph that leads into the list, then Backspace.
      { name: '4', act: splitJoin('Here is what the rest') },
      // In a list item, set as ICML sets lists (indented 2em, the label 5pt from the text).
      {
        name: '6',
        act: typeAt('Figures and tables that float', 'Figures and tables that float', ' as a rule'),
      },
      // In a lemma, set in italic.
      {
        name: '11',
        act: typeAt(
          'If every line of a column is in place,',
          'If every line of a column is in place,',
          ' as the PDF has it,',
        ),
      },
      // In the appendix, in one column.
      {
        name: '12',
        act: typeAt('A person who types in it', 'A person who types in it', ' on any page'),
      },
      { name: '10', act: undo, typed: false },
    ],
  },
];

/** The official ICML 2027 kit, where FEEL_ICML_KIT names its folder (not in the repo: no licence). */
const KIT = process.env.FEEL_ICML_KIT;
if (KIT)
  PAPERS.push({
    name: 'icml2027-kit',
    root: 'example_paper.tex',
    files: () =>
      folder(KIT, [
        'algorithm.sty',
        'algorithmic.sty',
        'example_paper.bib',
        'example_paper.tex',
        'fancyhdr.sty',
        'icml2027.bst',
        'icml2027.sty',
        'icml_numpapers.pdf',
      ]),
    edits: [
      {
        name: '1',
        act: typeAt(
          'will be entirely electronic',
          'Submission to ICML 2027 will be',
          ' almost',
          'will be'.length,
        ),
      },
      {
        name: '2',
        act: flow(
          'header of the document themselves.',
          'the header of the document themselves.',
          'column',
          RUN_ON + RUN_ON_MORE,
        ),
      },
      {
        name: '2f1',
        act: flow(
          'always need this option.',
          "distributions don't always need this\noption.",
          'page',
          RUN_ON,
        ),
      },
      {
        name: '3',
        act: deleteSpan(
          'Most of the latest versions',
          'Submissions will not be accepted',
          'Most\nof the latest versions',
          'Submissions will not be accepted',
        ),
      },
      { name: '4', act: splitJoin('Here is a brief summary') },
      {
        name: '5',
        act: typeAt('sentences long.', '4--6 sentences long.', ' Keep it brief and plain.'),
      },
      {
        name: '6',
        act: typeAt(
          'only uses Type-1 fonts',
          'only uses Type-1 fonts',
          ' and embeds every one of them in the file',
        ),
      },
      {
        name: '7',
        act: retitle(
          'Submitting Papers',
          'Papers',
          'Manuscripts',
          '\\subsection{Submitting Papers}',
          '\\subsection{Submitting Manuscripts}',
        ),
      },
      {
        name: '8',
        act: newTitle('(ICML 2027)', 'Revisting the HP Protein Folding Problem', 'icmltitle'),
      },
      {
        name: '9',
        act: citeAndMaths(
          /langley/i,
          'in previous work',
          'previous work \\cite{langley00}',
          'the first $8$',
        ),
      },
      { name: '10', act: undo, typed: false },
    ],
  });

// ---------------------------------------------------------------------------------------------
// The builds.

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;
type Build = { id: string; status: string; stale: boolean };
type FeelLook = ServedLook & { look: Served & Partial<Pick<PaperLook, 'columnChanges'>> };
const latest = async (page: Page) =>
  (
    (await (await page.request.get(`/projects/${projectOf(page)}/builds`)).json()) as {
      latest: Build | null;
    }
  ).latest;

/** The build of the text as it is now, once done. */
async function built(page: Page): Promise<Build> {
  let last: Build | null = null;
  await expect
    .poll(
      async () => {
        last = await latest(page);
        if (!last) return 'no build';
        if (last.status === 'queued' || last.status === 'running') return 'building';
        return last.stale ? 'stale' : last.status;
      },
      {
        message: 'a build of the paper as it is now has finished',
        timeout: 10 * 60_000,
        intervals: [500],
      },
    )
    .toBe('succeeded');
  return last!;
}

/** What the build made that the page reads: its line map and look, once the worker has made them. */
async function layoutOf(page: Page, build: string) {
  const base = `/projects/${projectOf(page)}/builds/${build}`;
  let map: (LineMap & { rects?: Rect[] }) | null = null;
  let look: FeelLook | null = null;
  await expect
    .poll(
      async () => {
        const l = await page.request.get(`${base}/lines`);
        if (l.status() === 200) map = (await l.json()) as LineMap & { rects?: Rect[] };
        const k = await page.request.get(`${base}/look`);
        if (k.status() === 200) {
          const served = (await k.json()) as FeelLook['look'];
          look = { look: served, report: reportOf(served) };
        } else if (k.status() === 404) return 'no look';
        return map && look ? 'made' : 'making';
      },
      { message: 'the build’s line map and look are made', timeout: 120_000, intervals: [500] },
    )
    .toBe('made');
  return { map: map!, look: look! };
}

async function madeOf(page: Page, build: string) {
  const layout = await layoutOf(page, build);
  const pdf = await page.request.get(`/projects/${projectOf(page)}/builds/${build}/pdf`);
  expect(pdf.status()).toBe(200);
  return { ...layout, pdf: await pdfText(new Uint8Array(await pdf.body())) };
}

const editorText = (page: Page) =>
  page.locator('.editor .source .cm-content').evaluate((content) => {
    type View = { state: { doc: { toString(): string } } };
    const view = (content as Element & { cmTile?: { root?: { view?: View } } }).cmTile?.root?.view;
    return view ? view.state.doc.toString() : null;
  });

async function exported(page: Page, root: string) {
  const res = await page.request.get(`/projects/${projectOf(page)}/export`);
  expect(res.status()).toBe(200);
  const { entries } = await readZip(new Uint8Array(await res.body()));
  return Buffer.from(entries.find((e) => e.path === root)!.bytes).toString();
}

const geometryOf = (look: FeelLook, map: LineMap): Geometry & { block: Block } => {
  const L = look.look;
  const tex = (what: string) => look.report?.find((r) => r.what === what)?.tex ?? null;
  const leading = tex('line spacing (\\baselineskip)') ?? L.leading.value;
  const lineH = leading ?? 12;
  const first = L.margins.topToFirstBaseline ?? 72;
  // The normal-column limit comes from the view's layout, with the measured look present.
  const nominal =
    L.usable &&
    typeof L.margins.topToFirstBaseline === 'number' &&
    typeof L.textBlock.firstToLastBaseline === 'number' &&
    typeof L.textBlock.linesPerColumn === 'number' &&
    L.textBlock.linesPerColumn > 0 &&
    typeof leading === 'number' &&
    leading > 0
      ? frameFromLook(look)
      : null;
  return {
    columns: L.columns.map((c) => ({ left: c.left, right: c.right })),
    columnChanges: L.columnChanges ?? [],
    lineH,
    columnBaselines:
      nominal?.cols === 2
        ? { first, last: first + (nominal.colH - nominal.lineH) / PX }
        : undefined,
    paraGap: paragraphGap(
      map.blocks.filter((b) => b.confidence === 'exact'),
      lineH,
    ),
    block: {
      first,
      last: first + (L.textBlock.firstToLastBaseline ?? (L.textBlock.linesPerColumn ?? 40) * lineH),
    },
  };
};

/** Criterion 6 must compare the opening prose of the edited appendix page. */
function checkPartsAppendix(
  file: string,
  source: string,
  map: LineMap & { rects?: Rect[] },
  snap: Frame,
  lines: PdfLine[],
  geometry: Geometry & { block: Block },
  starts: Rest['starts'],
) {
  const lead = 'The appendix is set in a single column';
  const typed = 'on any page';
  const phrase = `A person who types in it ${typed}`;
  const from = source.indexOf(lead);
  expect(from, 'the appendix paragraph in the editor').toBeGreaterThanOrEqual(0);
  expect(source.indexOf(lead, from + 1), 'the appendix paragraph is unique').toBe(-1);
  const to = source.indexOf('\n\n', from);
  const edit = source.indexOf(phrase, from);
  expect(edit, 'the stock edit in the appendix paragraph').toBeGreaterThan(from);
  const editEnd = edit + phrase.length;
  expect(editEnd).toBeLessThan(to);
  expect(source.indexOf(phrase, edit + 1), 'the edited phrase is unique').toBe(-1);
  const blocks = map.blocks.filter((b) => b.file === file && b.from === from && b.to === to);
  expect(blocks, 'the exact source range in the settled build map').toHaveLength(1);
  const paragraph = blocks[0]!;
  expect(paragraph).toMatchObject({
    kind: 'para',
    confidence: 'exact',
    hash: blockHash(source.slice(from, to)),
  });
  const mapped = paragraph.lines.map((line, i) => ({
    ...line,
    from: i ? paragraph.lines[i - 1]!.next! : from,
  }));
  const sheets = [...new Set(mapped.map((line) => line.page))];
  expect(sheets, 'the mapped appendix prose is on one sheet').toHaveLength(1);
  const sheet = sheets[0]!;
  const editLine = mapped.findIndex(
    (line) => line.from <= editEnd - typed.length && editEnd <= line.to,
  );
  expect(editLine, 'the inserted words belong to a line after the opener').toBeGreaterThan(0);

  const matchLine = (index: number, name: string) => {
    const line = mapped[index]!;
    const text = norm(source.slice(line.from, line.to));
    const pdf = lines.filter((l) => l.page === sheet && norm(l.text) === text);
    const drawn = snap.rows.filter(
      (r) =>
        r.sheet === sheet && r.kind !== 'picture' && r.kind !== 'folio' && norm(r.text) === text,
    );
    expect(pdf, `${name} has one PDF line with the mapped source text`).toHaveLength(1);
    expect(drawn, `${name} has one drawn row with the mapped source text`).toHaveLength(1);
    const [p] = pdf;
    const [r] = drawn;
    expect(r!.kind, name).toBe('line');
    expect(Math.abs(p!.y - line.y), `${name} PDF baseline in the map`).toBeLessThanOrEqual(BASE_PT);
    expect(
      Math.abs(p!.left - line.x - (line.lead ?? 0)),
      `${name} PDF left edge in the map`,
    ).toBeLessThanOrEqual(LEFT_PT);
    expect(Math.abs(r!.base - p!.y), `${name} drawn baseline`).toBeLessThanOrEqual(BASE_PT);
    expect(Math.abs(r!.left - p!.left), `${name} drawn left edge`).toBeLessThanOrEqual(LEFT_PT);
    expect(Math.abs(r!.right - p!.right), `${name} drawn right edge`).toBeLessThanOrEqual(RIGHT_PT);
    return { pdf: p!, row: r! };
  };
  const opener = matchLine(0, 'appendix opener');
  const second = matchLine(1, 'second appendix line');
  const edited = matchLine(editLine, 'edited appendix line');
  expect(
    norm(opener.pdf.text).startsWith(norm(lead)),
    'the mapped opener starts the paragraph',
  ).toBe(true);
  expect(second.row.block).toBe(opener.row.block);
  expect(edited.row.block).toBe(opener.row.block);
  const narrowWidth = Math.max(...geometry.columns.map((c) => c.right - c.left));
  const wide = (l: { left: number; right: number }) => l.right - l.left > narrowWidth;
  expect([opener.pdf, opener.row, edited.pdf, edited.row].every(wide)).toBe(true);

  expect(
    geometry.columnChanges,
    'the build Look identifies the full-width appendix sheet',
  ).toContain(sheet);
  expect(geometryOnPage(geometry, sheet).columns).toHaveLength(1);
  expect(
    snap.sheets.some((page) => page < sheet && starts.ofByPage[page] === 2),
    'an earlier sheet has two C6 comparisons',
  ).toBe(true);
  expect(snap.rows.some((r) => r.kind === 'picture' && [sheet - 1, sheet].includes(r.sheet))).toBe(
    false,
  );
  const { block } = geometry;
  const body = lines.filter((l) => l.col === 0 && l.y >= block.first - 2 && l.y <= block.last + 2);
  expect(
    norm(body.find((l) => l.page === sheet - 1)?.text ?? ''),
    'the preceding sheet starts with the appendix heading',
  ).toBe(norm('A The Appendix in One Column'));
  expect(starts.ofByPage[sheet - 1]).toBe(1);
  const prose = body.filter((l) => l.page === sheet);
  expect(prose.slice(0, 2), 'the full-width PDF opens with the mapped prose').toEqual([
    opener.pdf,
    second.pdf,
  ]);
  expect(prose.filter((l) => l.text.length > 20 && wide(l)).length).toBeGreaterThanOrEqual(10);

  const prefix = `p${sheet} column 1 starts `;
  const onSheet = (what: string) => what.startsWith(prefix);
  expect(starts.ofByPage[sheet]).toBe(1);
  expect(starts.what.filter(onSheet)).toEqual([]);
  // Removing only the confirmed opener makes the independently matched second line take its place.
  const withoutOpener = { ...snap, rows: snap.rows.filter((row) => row !== opener.row) };
  const control = rest(withoutOpener, lines, geometry, block, map.rects ?? null).starts;
  const nextText = second.row.text.slice(0, 40);
  expect(
    snap.rows.filter((row) => row.sheet === sheet && row.text.slice(0, 40) === nextText),
  ).toEqual([second.row]);
  expect({ ...control, what: control.what.filter((what) => !onSheet(what)) }).toEqual({
    ...starts,
    n: starts.n + 1,
  });
  expect(control.what.filter(onSheet)).toEqual([
    `${prefix}"${nextText}", the PDF's "${opener.pdf.text.slice(0, 40)}"`,
  ]);
}

// ---------------------------------------------------------------------------------------------

for (const paper of PAPERS)
  test(`feels like editing the PDF: ${paper.name}`, async ({ browser }) => {
    test.setTimeout(paper.name.includes('kit') ? 60 * 60_000 : 20 * 60_000);
    const t0 = Date.now();
    // Run again (--repeat-each), each run's details are kept.
    const again = test.info().repeatEachIndex;
    const tag = again ? `${paper.name}-${again}` : paper.name;
    mkdirSync(RESULTS, { recursive: true });
    const details: Record<string, unknown> = { paper: paper.name };
    const scores = zero();
    const add = (c: Criterion, n: number, where: string, what: string[]) => {
      scores[c] += n;
      if (!n) return;
      // How many of them are on each page, and the first few of each page by name.
      ((details[`${c}`] ??= []) as unknown[]).push({ where, n, ...kept(what) });
    };

    const { page, email } = await person(browser, 'pages-feel');
    expect(await page.evaluate(() => devicePixelRatio)).toBe(2);
    await page.goto('/sign-in');
    await signIn(page, email);
    const zip = join(
      mkdtempSync(join(tmpdir(), 'paperweave-e2e-')),
      `Feel ${paper.name} ${run}.zip`,
    );
    writeFileSync(zip, await writeZip(paper.files()));
    await importZip(page, zip);
    await page.getByRole('link', { name: paper.root }).first().click();
    await expect(page.getByRole('region', { name: `Editor for ${paper.root}` })).toBeVisible({
      timeout: 60_000,
    });
    await choosePages(page);
    await expect(page.locator(GALLEY)).not.toBeEmpty({ timeout: 120_000 });
    let build = await built(page);
    await atRest(page);
    await page.evaluate(installRecorder);
    await still(page);
    let made = await madeOf(page, build.id);
    const initialGeometry = geometryOf(made.look, made.map);
    const byBuild = new Map([[build.id, initialGeometry]]);
    const g = { ...initialGeometry, byBuild };
    details.geometry = initialGeometry;

    // 16: the page's breaker against TeX's lines, over the first build's body paragraphs.
    const original = (await editorText(page))!;
    const agree: Agreement = agreement(original, paper.root, made.map.blocks, made.look);
    details.breaks = agree;
    if (process.env.FEEL_DEBUG)
      writeFileSync(
        join(RESULTS, `${tag}-build.json`),
        JSON.stringify({
          source: original,
          blocks: made.map.blocks,
          look: made.look.look,
          // The PDF's lines and pictures, to count a rest again from `start` in the details.
          pdf: made.pdf,
          rects: made.map.rects ?? null,
        }),
      );
    add(16, agree.paragraphs - agree.same, 'first build', agree.differ);
    // What the numbers are counted over: fewer than the baseline's fails (a number that falls
    // because less was measured is not an improvement).
    const measured: Measured = { 5: 0, 6: 0, 16: agree.paragraphs };
    const columnCoverage: {
      where: string;
      build: string;
      changes: number[];
      of: Record<number, number>;
    }[] = [];
    details.columnCoverage = columnCoverage;

    /** The page at rest against its build's PDF (5, 6, 8), and its frame counts (1-4, 7). */
    const atRestNow = async (where: string) => {
      const snap = await snapshot(page, where);
      expect(snap.marks.settled, `${where}: the page is settled on the scored build`).toBe(
        build.id,
      );
      expect(snap.marks.newest, `${where}: the newest build is the scored build`).toBe(build.id);
      const settledGeometry = byBuild.get(build.id)!;
      const lines = pdfLines(made.pdf, settledGeometry);
      const r = rest(snap, lines, settledGeometry, settledGeometry.block, made.map.rects ?? null);
      add(5, r.placed.n, where, r.placed.what);
      add(6, r.starts.n, where, r.starts.what);
      add(8, r.missing.n, where, r.missing.what);
      measured[5] += r.placed.of;
      measured[6] += r.starts.of;
      columnCoverage.push({
        where,
        build: build.id,
        changes: settledGeometry.columnChanges ?? [],
        of: r.starts.ofByPage,
      });
      return { snap, lines, starts: r.starts };
    };
    const moment = (where: string, frames: Frame[]) => {
      const w = worst(frames, g);
      for (const c of [1, 2, 3, 4, 7] as const) add(c, w[c].n, where, w[c].what);
    };
    const { snap: start } = await atRestNow('start');
    details.start = start;
    if (process.env.FEEL_DEBUG)
      details.debug = await page.evaluate((G) => {
        const g = document.querySelector(G)!;
        const out: string[] = [];
        for (const el of [...g.children].slice(0, 3)) out.push(el.outerHTML.slice(0, 2500));
        const fnl = document.querySelector('.pg-fnl');
        const feet = document.querySelector('.pg-feet');
        for (const e of [fnl, feet])
          if (e)
            out.push(
              e.outerHTML.slice(0, 600) +
                ' ' +
                JSON.stringify(e.getBoundingClientRect()) +
                ' ' +
                getComputedStyle(e).borderTop +
                ' ' +
                getComputedStyle(e).backgroundColor,
            );
        return out;
      }, GALLEY);
    moment('start', [start]);

    const label = (l: string) =>
      page.evaluate((l) => (window as unknown as { __feel: RecorderApi }).__feel.start(l), l);
    const frames: Record<string, Frame[]> = {};
    let want = original;
    let before = start;
    // What was seen so far is written down even when an edit fails (test-results/feel/).
    try {
      for (const edit of paper.edits) {
        const where = `edit ${edit.name}`;
        const notes: Record<string, unknown> = {};
        details[where] = notes;
        const began = Date.now();
        const took: Record<string, number> = {};
        const lap = (k: string) => (took[k] = Math.round((Date.now() - began) / 100) / 10);
        // Every request for a newer build's PDF, map, look or pictures is held until the build is
        // done and the page just before it lands is recorded. Then they are answered one at a time,
        // in a fixed order (answers.ts), with the page left to come to rest after each: as a slow
        // network would answer them, so what the page draws from one answer before the next is
        // seen every run. (A fast local server answers them in any order, and the page asks for
        // them in an order that changes from run to run.)
        const prev = build.id;
        const newer: string[] = [];
        const held: (Held & { id: string })[] = [];
        const waiting: (Held & { go: () => void })[] = [];
        const answered: string[] = [];
        let open = false;
        await page.route('**/projects/*/builds/*/**', async (route: Route) => {
          const req = route.request();
          const headers = req.headers();
          const pictures = 'x-feel-pictures' in headers;
          delete headers['x-feel-pictures'];
          const id = /\/builds\/([^/?]+)\//.exec(req.url())?.[1];
          if (id && id !== prev && !open) {
            if (!newer.includes(id)) newer.push(id);
            const what = new URL(req.url()).pathname.split('/').at(-1)!;
            const h = { build: newer.indexOf(id), what, pictures };
            held.push({ ...h, id });
            await new Promise<void>((go) => waiting.push({ ...h, go }));
          }
          await route.fallback({ headers });
        });
        /** Answers every request held, the page coming to rest after each. The picture feed asks
         * from its own poll: the newest build has not landed until it has asked for its map. */
        const answerAll = async (newest?: string) => {
          for (;;) {
            if (!waiting.length && newest && !held.some((h) => h.pictures && h.id === newest))
              await expect
                .poll(() => waiting.length, {
                  message: 'the picture feed asks for the new line map',
                  timeout: 30_000,
                })
                .toBeGreaterThan(0);
            const i = nextAnswer(waiting);
            if (i < 0) break;
            const [h] = waiting.splice(i, 1);
            answered.push(said(h));
            h.go();
            await still(page);
          }
          open = true;
        };
        await label('aim');
        const ctx: Ctx = {
          page,
          want,
          note: (k, v) => (notes[k] = v),
          // From a still page: what the click or the selection drew is not the keys' doing.
          typing: async () => {
            await still(page);
            await label('typing');
          },
          misplaced: (what) => add(11, 1, `${where}, a click`, [what]),
        };
        const intended = await edit.act(ctx);
        await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false', {
          timeout: 60_000,
        });
        await typingSaved(page);
        lap('typed');
        const inEditor = (await editorText(page))!;
        const target = intended ?? inEditor;
        if (inEditor !== target) notes.editor = { want: target.length, got: inEditor.length };
        // The build of the text as it is now. A new one is let through once the build pane has
        // heard of it, so the page has asked for its line map (and the map and look are made): the
        // landing is recorded from there.
        const next = await built(page);
        if (next.id !== prev) {
          made = await madeOf(page, next.id);
          byBuild.set(next.id, geometryOf(made.look, made.map));
          await expect
            .poll(() => held.some((h) => h.id === next.id && h.what === 'lines' && !h.pictures), {
              message: 'the page has asked for the new line map',
              timeout: 60_000,
            })
            .toBe(true);
          lap('built');
          await label('held');
          await page.waitForFunction(() =>
            document.getAnimations().every((a) => a.playState !== 'running'),
          );
          await still(page);
          await label('land');
          await answerAll(next.id);
          lap('answered');
          notes.asked = held.map(said);
          notes.answered = answered;
          await atRest(page);
          await page.waitForFunction(() =>
            document.getAnimations().every((a) => a.playState !== 'running'),
          );
          await still(page);
          build = next;
        } else {
          await answerAll();
          await still(page);
        }
        const all = (
          await page.evaluate(() => (window as unknown as { __feel: RecorderApi }).__feel.stop())
        ).frames;
        await page.unrouteAll({ behavior: 'ignoreErrors' });
        if (process.env.FEEL_DEBUG) frames[where] = all;
        const split = notes.split as Frame | undefined;
        const secondTarget = notes.secondTarget as Frame | undefined;
        if (secondTarget) notes.secondTarget = { t: secondTarget.t, caret: secondTarget.caret };
        // If a build between the held and settled builds drew rows, score them with its look.
        const observed = new Set(all.filter((f) => f.rows.length).map((f) => f.marks.settled));
        if (split?.rows.length) observed.add(split.marks.settled);
        if (secondTarget?.rows.length) observed.add(secondTarget.marks.settled);
        for (const id of observed) {
          if (!id || byBuild.has(id)) continue;
          const layout = await layoutOf(page, id);
          byBuild.set(id, geometryOf(layout.look, layout.map));
        }
        const aim = all.filter((f) => f.label === 'aim');
        const typed = all.filter((f) => f.label === 'typing');
        const heldFrames = all.filter((f) => f.label === 'held');
        const landed = all.filter((f) => f.label === 'land');
        notes.frames = {
          aim: aim.length,
          typing: typed.length,
          held: heldFrames.length,
          land: landed.length,
        };
        moment(`${where}, typing`, [...typed, ...heldFrames]);
        // Typing (not undo): from the frame before the first key.
        const restFrame = aim.at(-1) ?? typed[0];
        if (edit.typed !== false && restFrame && typed.length) {
          const evidence: TypingEvidence = {
            split: split && { t: split.t, caret: split.caret },
            secondTarget,
          };
          if (process.env.FEEL_DEBUG && (evidence.split || evidence.secondTarget))
            notes.typingEvidence = evidence;
          const t = typing(restFrame, typed, g, before, evidence);
          add(9, t.above.n, where, t.above.what);
          add(10, t.below.n, where, t.below.what);
          add(11, t.caret.n, where, t.caret.what);
        }
        if (split) {
          const off = newParagraphGap(split, g);
          notes.split = { gapOff: off };
          if (off === null || Math.abs(off) > 0.5)
            add(12, 1, where, [`the new paragraph's gap is ${off} pt from the paper's`]);
        }
        const { snap: settled, lines, starts } = await atRestNow(`${where}, at rest`);
        if (landed.length) {
          // Every frame of the landing that draws lines says which build they are drawn from.
          expect(
            landed.filter((f) => f.rows.length && !f.marks.settled).length,
            `${where}: frames of the landing without the build their lines are drawn from`,
          ).toBe(0);
          // Landing: from the last frame held.
          const heldLast = heldFrames.at(-1) ?? typed.at(-1) ?? restFrame!;
          // The blocks typed in (a paragraph the page broke anew below them is not one: 10 and 14
          // count it); for undo, every block it changed.
          const keys =
            edit.typed === false
              ? new Set<number>()
              : typedBlocks([...typed, ...heldFrames], aim.at(-1));
          const edited = keys.size ? keys : editedBlocks(before, heldLast);
          const l = landing(heldLast, [...landed, settled], edited, g);
          add(14, l.moved.n, where, l.moved.what);
          add(15, l.jumped.n, where, l.jumped.what);
          add(17, l.mixed.n, where, l.mixed.what);
          moment(`${where}, landing`, [...landed, settled]);
        } else moment(`${where}, at rest`, [settled]);
        before = settled;
        // 13: the saved file is exactly the edit.
        const saved = await exported(page, paper.root);
        if (saved !== target || inEditor !== target) {
          const got = saved !== target ? saved : inEditor;
          let i = 0;
          while (i < got.length && got[i] === target[i]) i++;
          add(13, 1, where, [
            `${saved !== target ? 'saved' : 'in the editor'}: ${JSON.stringify(got.slice(Math.max(0, i - 30), i + 30))}, the edit: ${JSON.stringify(target.slice(Math.max(0, i - 30), i + 30))}`,
          ]);
        }
        if (paper.name === 'parts' && edit.name === '12') {
          expect(inEditor, 'edit 12 editor source matches the intended edit').toBe(target);
          expect(saved, 'edit 12 exported source matches the intended edit').toBe(target);
          expect(build.id, 'edit 12 produced a new build').not.toBe(prev);
          expect(settled.marks.settled, 'edit 12 settled on the measured build').toBe(build.id);
          expect(settled.allSheets, 'edit 12 recorded all sheets at rest').toBe(true);
          checkPartsAppendix(
            paper.root,
            target,
            made.map,
            settled,
            lines,
            byBuild.get(build.id)!,
            starts,
          );
        }
        want = saved;
        lap('done');
        notes.seconds = took;
      }
    } finally {
      if (process.env.FEEL_DEBUG)
        writeFileSync(join(RESULTS, `${tag}-frames.json`), JSON.stringify(frames));
      details.geometryByBuild = Object.fromEntries(byBuild);
      details.seconds = Math.round((Date.now() - t0) / 1000);
      details.scores = scores;
      details.measured = measured;
      writeFileSync(join(RESULTS, `${tag}.json`), JSON.stringify(details, null, 1));
    }
    const base = JSON.parse(readFileSync(BASELINE, 'utf8')) as Baseline;
    console.log(table(paper.name, scores, base));
    console.log(`feel check, ${paper.name}: counted over ${JSON.stringify(measured)}`);
    const lower = better(paper.name, scores, base);
    if (lower.length)
      console.log(
        `feel check, ${paper.name}: lower than the baseline (write these into it):\n  ${lower.join('\n  ')}`,
      );
    expect(
      fewer(paper.name, measured, base),
      `${paper.name}: less measured than tests/e2e/pages-feel.baseline.json says`,
    ).toEqual([]);
    expect(
      worse(paper.name, scores, base),
      `${paper.name}: numbers worse than tests/e2e/pages-feel.baseline.json (details in test-results/feel/${tag}.json)`,
    ).toEqual([]);
  });
