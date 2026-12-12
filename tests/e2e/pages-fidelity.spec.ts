// Pages fidelity (P45, DESIGN 5 "Fidelity is budgeted too"): the page Pages draws against the PDF
// the build made of the same text, per fixture and per line-breaking policy, before the build's
// line map is applied ("live", the page as its own breaker sets it while typing) and after
// ("settled"). Writes docs/pages-fidelity.md (and test-results/pages-fidelity.json). Runs only
// where the web server was started with PAGES=1 (README.md, "Test slots").
//
// What is read, and from where:
// - The PDF's side: the build's line map (the blocks it proves, `exact`, with each line's page,
//   baseline and box) and the text pdf.js reads on each of those lines, from the build's own PDF.
// - The page's side: every character of every paragraph and list item as drawn, grouped into the
//   lines it is drawn on; each line's text, the hyphen drawn after it, the sheet it is on and its
//   baseline and left edge on that sheet, in points. Nothing is read from the view's own state:
//   only what the reader sees.
// The comparison and the report are scripts/pages/fidelity.ts.
//
// Nothing here asserts a DESIGN 5 budget but one: G1's gate (P45's verify). On `article-basic`,
// every pinned page is within 0.5 pt of the PDF at every line; the last test fails if one drifts.
import { type Browser, expect, type Page, test } from '@playwright/test';
import {
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { lineMapNext, pdfText } from '../../apps/workers/src/linemap';
import type { LineMap } from '../../packages/latex/src/linemap.ts';
import { writeZip } from '../../packages/server/src/archive';
import { blobStore } from '../../packages/server/src/blobs';
import { connect } from '../../packages/server/src/db';
import {
  type Drawn,
  measure,
  type NotYet,
  type Pdf,
  readPdfLine,
  type PdfBlock,
  report,
  type Row,
  type Session,
  TOLERANCE_PT,
} from '../../scripts/pages/fidelity';
import { importPaper, OVERVIEW, person, run, signInWithCookie } from './helpers';
import * as prettier from 'prettier';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');
// One worker holds every result, so that one report has them all.
test.describe.configure({ mode: 'serial' });

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;
const ROOT = `${VIEW} .pg-root`;
const POLICIES = ['tex', 'first-fit'] as const;
type Policy = (typeof POLICIES)[number];

const REPO = join(import.meta.dirname, '..', '..');

// ------------------------------------------------------------------ Fixtures

/** Every file of a fixture folder, as an archive's entries. */
function folder(dir: string) {
  const out: { path: string; bytes: Buffer }[] = [];
  const walk = (at: string) => {
    for (const name of readdirSync(at)) {
      const p = join(at, name);
      if (statSync(p).isDirectory()) walk(p);
      else out.push({ path: relative(dir, p), bytes: readFileSync(p) });
    }
  };
  walk(dir);
  return out;
}

const WORDS = (
  'the measured latency of every replica improves when acknowledgements are batched and the ' +
  'persistence layer writes sequentially although concurrent writers occasionally contend for ' +
  'the same document region so that the merge procedure must reconcile interleaved insertions ' +
  'whose positions were computed against different versions of the shared sequence while the ' +
  'broadcast channel guarantees ordering only within a single connection and therefore clients ' +
  'reconnecting after an interruption replay their unacknowledged operations deterministically'
).split(' ');

const MARKS = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot'];

/** Prose of `n` words from a seed, the same every run. */
function words(seed: number, n: number) {
  let s = seed >>> 0;
  const out: string[] = [];
  for (let i = 0; i < n; i++)
    out.push(WORDS[Math.floor(((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32) * WORDS.length)]);
  return `${out.join(' ')}.`;
}

/**
 * A longer single-file `article` (about six pages): prose with emphasis, headings and a list, so
 * that line ends, hyphenation and page breaks are measured on more than `article-basic` has.
 * The same text every run.
 */
function articleLong() {
  let s = 20261204;
  const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const para = (n: number) => {
    const out: string[] = [];
    for (let i = 0; i < n; i++) out.push(WORDS[Math.floor(rnd() * WORDS.length)]);
    out[0] = out[0][0].toUpperCase() + out[0].slice(1);
    const k = 3 + Math.floor(rnd() * (n - 6));
    out[k] = `\\emph{${out[k]} ${out[k + 1]}}`;
    out.splice(k + 1, 1);
    return `${out.join(' ')}.`;
  };
  const parts = ['\\documentclass[11pt]{article}', '\\begin{document}', ''];
  for (let sec = 1; sec <= 6; sec++) {
    parts.push(`\\section{Part ${sec}}`, '');
    for (let p = 0; p < 5; p++) {
      const text = para(60 + Math.floor(rnd() * 90));
      // The second paragraph of each section ends with a word of its own, for the session to
      // type at.
      parts.push(p === 1 ? text.replace(/\.$/, ` ${MARKS[sec - 1]}.`) : text, '');
    }
    if (sec % 2 === 0)
      parts.push(
        '\\begin{itemize}',
        `  \\item ${para(25)}`,
        `  \\item ${para(18)}`,
        '\\end{itemize}',
        '',
      );
  }
  parts.push('\\end{document}', '');
  return [{ path: 'main.tex', bytes: Buffer.from(parts.join('\n')) }];
}

/**
 * The fixtures measured: `article` papers of one file, M1's case (DESIGN 6). `footnoted`: how many
 * paragraphs have a footnote, each of which the line map must prove (LINEMAP-FOOTNOTE).
 */
const FIXTURES: {
  name: string;
  files: () => { path: string; bytes: Buffer }[];
  gate?: true;
  footnoted?: number;
}[] = [
  { name: 'article-basic', files: () => folder(join(REPO, 'fixtures/article-basic')), gate: true },
  { name: 'article-long (generated)', files: articleLong },
  { name: 'real-tikz', files: () => folder(join(REPO, 'fixtures/real-tikz')) },
  // The third G1 run's phd-student, as she had it: three paragraphs with a footnote, a citation in
  // one of them, a table, a figure and two displays.
  {
    name: 'phd-student',
    files: () => folder(join(REPO, 'tests/e2e/fixtures/phd-student')),
    footnoted: 3,
  },
];

/** Those not measured yet, and why (each would measure something Pages does not draw yet). */
const NOT_YET: NotYet[] = [
  {
    fixture: 'ieee-multifile, pages-perf (P43, IEEEtran)',
    why: 'two columns are M2 (P15b): the paginator lays out one column, so lines, pages and baselines would be measured against a layout Pages does not attempt yet.',
  },
  {
    fixture: 'real-acm (acmart), ams-multifile (amsart)',
    why: 'acmart is two columns with `microtype` (M2, M4); ams-multifile is several files (M3, D3).',
  },
  {
    fixture: 'real-natbib, real-biblatex-subfiles, real-xelatex',
    why: 'several files (M3, D3); real-xelatex is also XeLaTeX (M4).',
  },
  {
    fixture: 'real-elsevier, real-llncs',
    why: 'one file and one column, but classes other than `article` are M4; to be added there.',
  },
];

// ------------------------------------------------------------------ The server's side

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;
type B = { id: string; status: string; revisionId: string | null; stale: boolean };
type Builds = { latest: B | null; lastGood: B | null };
const builds = async (page: Page) =>
  (await (await page.request.get(`/projects/${projectOf(page)}/builds`)).json()) as Builds;

/** Run the worker's line-map job until it has nothing left to map (as pages-settle.spec does). */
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

/** The build after `after` (or the first), once it has succeeded. */
async function nextBuild(page: Page, after: string | null) {
  let id = '';
  await expect
    .poll(
      async () => {
        const b = await builds(page);
        if (!b.latest || b.latest.id === after) return 'waiting for a build';
        if (b.latest.status !== 'succeeded') return b.latest.status;
        id = b.latest.id;
        return 'succeeded';
      },
      { timeout: 180_000, intervals: [500] },
    )
    .toBe('succeeded');
  return id;
}

/** A build's line map, once the worker's job has made it. */
async function mapOf(page: Page, build: string) {
  const url = `/projects/${projectOf(page)}/builds/${build}/lines`;
  await expect
    .poll(
      async () => {
        await mapBuilds();
        return (await page.request.get(url)).status();
      },
      { message: 'the build has a line map', timeout: 60_000, intervals: [500] },
    )
    .toBe(200);
  return (await (await page.request.get(url)).json()) as LineMap;
}

/** The PDF's side: its `exact` blocks, each line with its text, page, baseline and left edge. */
async function pdfOf(page: Page, build: string, map: LineMap): Promise<Pdf> {
  const bytes = await (
    await page.request.get(`/projects/${projectOf(page)}/builds/${build}/pdf`)
  ).body();
  const pages = await pdfText(new Uint8Array(bytes));
  const blocks: PdfBlock[] = map.blocks
    .filter((b) => b.confidence === 'exact' && b.lines.length)
    .map((b) => ({
      lines: b.lines.map((l) => readPdfLine(pages[l.page - 1]!, l)),
    }));
  return { pages: pages.length, blocks, mapBlocks: map.blocks.length };
}

// ------------------------------------------------------------------ The page's side

/**
 * What the page hears of a build's line map: `held`, that it is not made yet (202); `rects`, the
 * map with its blocks taken out, so that the hard blocks get their pictures (their rectangles come
 * in the same answer) and no paragraph is pinned: the page as typed in, with everything else the
 * build gives; `open`, the map as it is.
 */
type Gate = { mode: 'held' | 'rects' | 'open' };
const gates = new WeakMap<Page, Gate>();
async function gateLines(page: Page) {
  const gate: Gate = { mode: 'held' };
  gates.set(page, gate);
  await page.route('**/projects/*/builds/*/lines', async (route) => {
    if (gate.mode === 'open') return route.fallback();
    if (gate.mode === 'held') return route.fulfill({ status: 202, json: { pending: true } });
    const res = await route.fetch();
    if (res.status() !== 200) return route.fulfill({ response: res });
    const map = (await res.json()) as LineMap;
    return route.fulfill({ response: res, json: { ...map, blocks: [] } });
  });
}

/** Every text block as drawn: its lines' text, hyphen, sheet, baseline and left edge (points). */
const drawn = (page: Page): Promise<Drawn> =>
  page.evaluate(
    ({ galley, root }) => {
      const PT = 72 / 96;
      const sheets = [...document.querySelectorAll(`${root} .pg-sheet`)].map((s) =>
        s.getBoundingClientRect(),
      );
      // How far below the top of a character's box its baseline is, per font: measured on a
      // probe set in the same font (a character's box is the font's ascent above the baseline),
      // hinted or not as it is drawn (a command the build printed is drawn unhinted, BOX-FIT, and
      // its ascent is then not a whole pixel).
      const below = new Map<string, number>();
      const baselineBelow = (el: Element) => {
        const cs = getComputedStyle(el);
        const key = `${cs.fontStyle}|${cs.fontWeight}|${cs.fontSize}|${cs.fontFamily}|${cs.textRendering}`;
        const known = below.get(key);
        if (known !== undefined) return known;
        const box = document.createElement('div');
        box.style.cssText = 'position:absolute;left:0;top:0;white-space:nowrap;visibility:hidden';
        const span = document.createElement('span');
        Object.assign(span.style, {
          fontStyle: cs.fontStyle,
          fontWeight: cs.fontWeight,
          fontSize: cs.fontSize,
          fontFamily: cs.fontFamily,
          textRendering: cs.textRendering,
        });
        span.textContent = 'H';
        const mark = document.createElement('span');
        mark.style.cssText = 'display:inline-block;width:0;height:0';
        span.append(mark);
        box.append(span);
        document.body.append(box);
        const r = document.createRange();
        r.selectNodeContents(span.firstChild!);
        const v = mark.getBoundingClientRect().bottom - r.getClientRects()[0].top;
        box.remove();
        below.set(key, v);
        return v;
      };
      const range = document.createRange();
      const lineH = parseFloat(
        getComputedStyle(document.querySelector(root)!).getPropertyValue('--pg-line'),
      );
      const blocks = [...document.querySelectorAll(`${galley} p, ${galley} li`)].map((el) => {
        type L = {
          text: string;
          hyphen: boolean;
          mid: number;
          x: number;
          y: number;
          /** The baseline is a formula's, guessed: the first letter set in text gives it. */
          guessed: boolean;
        };
        const lines: L[] = [];
        /** One thing drawn: a letter, or a whole formula; on the row it is on, or a new row. */
        const put = (text: string, r: DOMRect, y: number | null) => {
          const mid = (r.top + r.bottom) / 2;
          const last = lines.at(-1);
          if (last && Math.abs(mid - last.mid) < lineH / 2) {
            last.text += text;
            if (last.guessed && y !== null) [last.y, last.guessed] = [y, false];
            return;
          }
          lines.push({
            text,
            hyphen: false,
            mid,
            x: r.left,
            y: y ?? r.bottom - 0.25 * lineH,
            guessed: y === null,
          });
        };
        const visit = (n: Node) => {
          if (n.nodeType === 1) {
            const e = n as Element;
            if (e.classList.contains('pg-hy')) {
              const r = e.getBoundingClientRect();
              const last = lines.at(-1);
              if (last && Math.abs((r.top + r.bottom) / 2 - last.mid) < lineH / 2)
                last.hyphen = true;
              return;
            }
            // A formula as KaTeX draws it: what is seen is its HTML (the MathML beside it is
            // for screen readers, drawn nowhere), and it is one thing on one row.
            if (e.classList.contains('katex')) {
              const html = e.querySelector('.katex-html');
              const r = html?.getBoundingClientRect();
              const text = (html?.textContent ?? '').replace(/[\s\u200b-\u200d\u2061-\u2064]/g, '');
              if (r && text) put(text, r, null);
              return;
            }
            if (e.getAttribute('aria-hidden') === 'true' && !e.classList.contains('pg-hy-next'))
              return;
            for (const c of e.childNodes) visit(c);
            return;
          }
          if (n.nodeType !== 3) return;
          const t = n as Text;
          const s = t.data;
          for (let i = 0; i < s.length; i++) {
            if (/[\s\u200b]/.test(s[i])) {
              if (lines.length) lines.at(-1)!.text += ' ';
              continue;
            }
            range.setStart(t, i);
            range.setEnd(t, i + 1);
            const r = range.getClientRects()[0];
            if (!r || (!r.width && !r.height)) continue;
            put(s[i], r, r.top + baselineBelow(t.parentElement!));
          }
        };
        for (const c of el.childNodes) visit(c);
        return {
          pinned: !!el.closest('[data-pinned]'),
          lines: lines.map((l) => {
            const at = sheets.findIndex((s) => l.y >= s.top && l.y <= s.bottom);
            const s = sheets[at];
            return {
              text: l.text.trim(),
              hyphen: l.hyphen,
              page: at >= 0 ? at + 1 : null,
              x: s ? (l.x - s.left) * PT : 0,
              y: s ? (l.y - s.top) * PT : 0,
            };
          }),
        };
      });
      return { pages: sheets.length, blocks: blocks.filter((b) => b.lines.length) };
    },
    { galley: GALLEY, root: ROOT },
  );

/** The fonts Chromium actually draws a paragraph and its emphasis in (by the DevTools protocol). */
async function fontsDrawn(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument', { depth: -1 });
    const used = async (selector: string) => {
      const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
      if (!nodeId) return '–';
      const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
      return fonts.map((f) => `${f.postScriptName || f.familyName} (${f.glyphCount})`).join(', ');
    };
    return {
      body: await used(`${GALLEY} p.pg-b`),
      emphasis: await used(`${GALLEY} p em`),
    };
  } finally {
    await cdp.detach();
  }
}

/** The page is laid out, its fonts loaded, nothing pending and nothing moving. */
async function still(page: Page) {
  await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false', { timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready.then(() => null));
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => a.playState !== 'running'),
  );
  // Blocks off the screen are not laid out by the browser (`content-visibility: auto`): every one
  // is, for the measure. Their heights are fixed by the layout, so nothing moves.
  // (A constructed style sheet: the page's policy refuses a style element without its nonce.)
  await page.evaluate(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('.pg-b { content-visibility: visible !important; }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
}

/** The hard blocks' states (picture or source) have not changed for a few of their feed's asks. */
async function hardStill(page: Page) {
  let last = '';
  let since = Date.now();
  await expect
    .poll(
      async () => {
        const now = (
          await page
            .locator(`${GALLEY} .pg-hard-wrap`)
            .evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.state).join(','))
        ).toString();
        if (now !== last) [last, since] = [now, Date.now()];
        return Date.now() - since > 4000;
      },
      { message: 'the hard blocks are drawn', timeout: 60_000, intervals: [500] },
    )
    .toBe(true);
}

/**
 * Open the paper's file in Pages with a policy on, settled on `build` either without its line
 * ends (`rects`: live) or with them (`open`: settled).
 */
async function openWith(
  page: Page,
  editor: string,
  policy: Policy,
  build: string,
  mode: 'rects' | 'open',
) {
  gates.get(page)!.mode = mode;
  await page.goto(`${editor}?breaker=${policy}`);
  await expect(page.locator(ROOT)).toHaveAttribute('data-breaker', policy, { timeout: 30_000 });
  await expect(page.locator(ROOT)).toHaveAttribute('data-settled', build, { timeout: 30_000 });
  await hardStill(page);
  await still(page);
}

/** Let the map through and wait until the page has settled on the build. */
async function settle(page: Page, build: string) {
  gates.get(page)!.mode = 'open';
  await expect(page.locator(ROOT)).toHaveAttribute('data-settled', build, { timeout: 30_000 });
  await hardStill(page);
  await still(page);
}

/** A person, signed in, with the paper of these files imported; its main file's address. */
async function openPaper(browser: Browser, who: string, files: { path: string; bytes: Buffer }[]) {
  // One address a test: sign-in links are limited per address.
  const { page, email } = await person(browser, `pages-fidelity-${slug(who)}`);
  // Tall enough for a whole sheet under the app bar, for the screenshots.
  await page.setViewportSize({ width: 1280, height: 1400 });
  await gateLines(page);
  await signInWithCookie(page, email);
  const zip = join(mkdtempSync(join(tmpdir(), 'paperweave-e2e-')), `Fidelity ${run}.zip`);
  writeFileSync(zip, await writeZip(files));
  await importPaper(page, zip, 'overview');
  await page.waitForURL(OVERVIEW, { timeout: 60_000 });
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.getByRole('link', { name: 'main.tex' }).first().click();
  await expect(page.getByRole('region', { name: 'Editor for main.tex' })).toBeVisible();
  return { page, editor: page.url().split('?')[0] };
}

// ------------------------------------------------------------------ The suite

const rows: Row[] = [];

const slug = (name: string) => name.replace(/\W+/g, '-').replace(/-$/, '');

/** What each measure was made from, kept beside the report to look at (test-results/). */
function keep(fixture: string, policy: string, phase: string, pdf: Pdf, page: Drawn) {
  const dir = join(REPO, 'test-results/pages-fidelity');
  mkdirSync(dir, { recursive: true });
  const name = `${slug(fixture)}.${policy}.${phase}.json`;
  writeFileSync(join(dir, name), JSON.stringify({ pdf, page }, null, 1));
}
const sessions: Session[] = [];
const fonts: Record<string, { body: string; emphasis: string }> = {};

test.afterAll(async () => {
  if (!rows.length) return;
  const notes: string[] = [];
  const at = (fixture: string, policy: string, phase: string) =>
    rows.find((r) => r.fixture === fixture && r.policy === policy && r.phase === phase)?.m;
  for (const f of FIXTURES)
    for (const p of POLICIES) {
      const live = at(f.name, p, 'live');
      if (live && live.paragraphs && live.paragraphsEqual / live.paragraphs < 0.85)
        notes.push(
          `${f.name}, ${p}: ${live.paragraphsEqual} of ${live.paragraphs} paragraphs typed in equal TeX's (budget 85%).`,
        );
      const settled = at(f.name, p, 'settled');
      if (settled && settled.pinnedPages > settled.pinnedPagesWithin) {
        const worst = settled.pinnedPageDetail.flatMap((d) => (d.worst === null ? [] : [d.worst]));
        const off = settled.pinnedPageDetail.filter((d) => !d.complete).length;
        notes.push(
          `${f.name}, ${p}: ${settled.pinnedPages - settled.pinnedPagesWithin} of ${settled.pinnedPages} pinned pages are not within ${TOLERANCE_PT} pt` +
            (worst.length ? ` (worst line ${Math.max(...worst).toFixed(1)} pt off)` : '') +
            (off
              ? `; on ${off} of them a pinned line is not drawn as TeX's or not on its page`
              : '') +
            ". Pinning sets TeX's line ends; where a line stands on the page is still the paginator's (the look's baseline skip and heading spaces), not TeX's baselines from the line map.",
        );
      }
      if (settled?.wrapped)
        notes.push(
          `${f.name}, ${p}: ${settled.wrapped} of ${settled.pinned} pinned blocks are drawn on more rows than TeX's lines: a line set on TeX's ends is wider on the page than the column, and wraps.`,
        );
      if (settled?.latexLines)
        notes.push(
          `${f.name}, ${p}: ${settled.latexLines} drawn lines show LaTeX source (citations, references, macros) where the PDF prints the result.`,
        );
      if (settled && settled.pinned < settled.found)
        notes.push(
          `${f.name}, ${p}: ${settled.found - settled.pinned} of ${settled.found} proven blocks found on the page were not pinned after settling.`,
        );
    }
  for (const s of sessions) {
    const right = s.steps.filter((x) => x.drawn === x.pdf).length;
    if (right < 0.9 * s.steps.length)
      notes.push(
        `${s.fixture}, ${s.policy}: the page count was right before ${right} of ${s.steps.length} builds (budget 90%).`,
      );
  }
  const text = report({
    when: new Date().toISOString().slice(0, 10),
    rows,
    sessions,
    fonts,
    notYet: NOT_YET,
    notes,
  });
  // Only a complete set of fidelity measurements should replace the checked-in report.
  if (
    rows.length === FIXTURES.length * POLICIES.length * 2 &&
    sessions.length === POLICIES.length
  ) {
    const doc = join(REPO, 'docs/pages-fidelity.md');
    const options = await prettier.resolveConfig(doc);
    writeFileSync(doc, await prettier.format(text, { ...options, filepath: doc }));
  }
  mkdirSync(join(REPO, 'test-results'), { recursive: true });
  writeFileSync(
    join(REPO, 'test-results/pages-fidelity.json'),
    JSON.stringify({ rows, sessions, fonts }, null, 2),
  );
  console.log(text);
});

for (const fixture of FIXTURES) {
  const title = `fidelity: ${fixture.name}, both policies, live and settled`;
  // The gate's fixture on every pull request; the others, and the sessions, in the full run.
  test(title, { tag: fixture.gate ? [] : ['@extended'] }, async ({ browser }) => {
    test.setTimeout(480_000);
    const { page, editor } = await openPaper(browser, fixture.name, fixture.files());
    const build = await nextBuild(page, null);
    const map = await mapOf(page, build);
    const pdf = await pdfOf(page, build, map);
    // The PDF's side is there to compare with: blocks proven, lines read on them.
    expect(pdf.blocks.length, 'the line map proves some blocks').toBeGreaterThan(0);
    // Every paragraph with a footnote is proven, on its own lines: the note's at the foot of the
    // page are not among them (so it is measured, and pinned, below as any other block).
    if (fixture.footnoted) {
      const src = fixture
        .files()
        .find((f) => f.path === 'main.tex')!
        .bytes.toString('utf8');
      const noted = map.blocks.filter((b) => src.slice(b.from, b.to).includes('\\footnote{'));
      expect(
        noted.map((b) => b.confidence),
        'paragraphs with a footnote are exact',
      ).toEqual(Array(fixture.footnoted).fill('exact'));
    }
    expect(pdf.blocks.every((b) => b.lines.every((l) => l.text))).toBe(true);
    for (const policy of POLICIES) {
      await openWith(page, editor, policy, build, 'rects');
      fonts[fixture.name] ??= await fontsDrawn(page);
      const liveDrawn = await drawn(page);
      keep(fixture.name, policy, 'live', pdf, liveDrawn);
      const live = measure(pdf, liveDrawn);
      rows.push({ fixture: fixture.name, policy, phase: 'live', m: live });
      await openWith(page, editor, policy, build, 'open');
      const settledDrawn = await drawn(page);
      // The first sheets as settled, to look at beside the PDF (test-results/).
      for (let i = 0; i < Math.min(2, settledDrawn.pages); i++)
        await page
          .locator(`${ROOT} .pg-sheet`)
          .nth(i)
          .screenshot({
            path: join(
              REPO,
              `test-results/pages-fidelity/${slug(fixture.name)}.${policy}.p${i + 1}.png`,
            ),
          });
      keep(fixture.name, policy, 'settled', pdf, settledDrawn);
      const settled = measure(pdf, settledDrawn);
      rows.push({ fixture: fixture.name, policy, phase: 'settled', m: settled });
      console.log(
        `pages fidelity ${fixture.name} ${policy}: ${JSON.stringify({ live: { ...live, pinnedPageDetail: undefined }, settled: { ...settled, pinnedPageDetail: settled.pinnedPageDetail } })}`,
      );
      // The measure found the page's blocks: what it reports is about this page.
      expect(live.found, 'the proven blocks are found on the page').toBe(pdf.blocks.length);
      // Settled, every block the build saw is pinned (on TeX's line ends: whether it is drawn
      // on them is what the measure says).
      expect(settled.pinned).toBe(settled.found);
      // A paper with footnotes, its footnoted paragraphs pinned too: every pinned page within
      // 0.5 pt at every line (the row of a line with a footnote's mark was 1.5 pt taller).
      if (fixture.footnoted)
        expect(
          settled.pinnedPageDetail.map((d) => d.complete && d.worst! <= TOLERANCE_PT),
          `${fixture.name}: every pinned page within ${TOLERANCE_PT} pt (${policy})`,
        ).toEqual(settled.pinnedPageDetail.map(() => true));
    }
  });
}

/**
 * A replayed session (DESIGN 5, "page count right before the build"): edits typed into the page,
 * each followed by the build it causes. Just before each build's map is let through, the sheets
 * the page draws are counted against the pages of that build's PDF.
 */
const SESSION: { at: string; edit: string; keys: (page: Page) => Promise<void> }[] = [
  { at: 'Alpha.', edit: '+12 words', keys: (p) => p.keyboard.type(` ${words(1, 12)}`) },
  { at: 'Bravo.', edit: '+40 words', keys: (p) => p.keyboard.type(` ${words(2, 40)}`) },
  {
    at: 'Charlie.',
    edit: 'new paragraph, 80 words',
    keys: async (p) => {
      await p.keyboard.press('Enter');
      await p.keyboard.type(words(3, 80));
    },
  },
  {
    at: 'Delta.',
    edit: '−150 characters',
    keys: async (p) => {
      for (let i = 0; i < 150; i++) await p.keyboard.press('Backspace');
    },
  },
  { at: 'Echo.', edit: '+25 words', keys: (p) => p.keyboard.type(` ${words(5, 25)}`) },
  {
    at: 'Foxtrot.',
    edit: 'new paragraph, 120 words',
    keys: async (p) => {
      await p.keyboard.press('Enter');
      await p.keyboard.type(words(6, 120));
    },
  },
  {
    at: 'Alpha.',
    edit: '−60 characters',
    keys: async (p) => {
      for (let i = 0; i < 60; i++) await p.keyboard.press('Backspace');
    },
  },
  { at: 'Bravo.', edit: '+70 words', keys: (p) => p.keyboard.type(` ${words(8, 70)}`) },
];

/**
 * Put the caret just after a word, as a click there would, but through the selection: a click is
 * refused where lines drawn over each other leave the word under another line (a defect this suite
 * reports; it is not the session's to trip over).
 */
async function caretAfter(page: Page, word: string) {
  await page.evaluate(
    ({ galley, word }) => {
      const root = document.querySelector<HTMLElement>(galley)!;
      root.focus();
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const at = (n as Text).data.indexOf(word);
        if (at < 0) continue;
        (n.parentElement as HTMLElement).scrollIntoView({ block: 'center' });
        const r = document.createRange();
        r.setStart(n, at + word.length);
        r.collapse(true);
        const sel = document.getSelection()!;
        sel.removeAllRanges();
        sel.addRange(r);
        return;
      }
      throw new Error(`"${word}" is not on the page`);
    },
    { galley: GALLEY, word },
  );
  // The editor has taken the selection: the caret's block is the word's.
  await expect
    .poll(() =>
      page.evaluate((w) => {
        const sel = document.getSelection()!;
        return sel.anchorNode?.textContent?.includes(w) ?? false;
      }, word),
    )
    .toBe(true);
  await page.waitForTimeout(100);
}

/** The newest build, once it has succeeded and read the text as it is now. */
async function freshBuild(page: Page, after: string) {
  let id = '';
  await expect
    .poll(
      async () => {
        const b = await builds(page);
        if (!b.latest || b.latest.id === after) return 'waiting for a build';
        if (b.latest.status !== 'succeeded') return b.latest.status;
        if (b.latest.stale) return 'stale';
        id = b.latest.id;
        return 'succeeded';
      },
      { timeout: 180_000, intervals: [500] },
    )
    .toBe('succeeded');
  return id;
}

for (const policy of POLICIES) {
  const title = `session: page count right before each build, article-long, ${policy}`;
  test(title, { tag: '@extended' }, async ({ browser }) => {
    test.setTimeout(900_000);
    const { page, editor } = await openPaper(browser, `session ${policy}`, articleLong());
    let build = await nextBuild(page, null);
    await mapOf(page, build);
    await openWith(page, editor, policy, build, 'open');
    const steps: Session['steps'] = [];
    for (const step of SESSION) {
      gates.get(page)!.mode = 'held';
      await caretAfter(page, step.at);
      await step.keys(page);
      build = await freshBuild(page, build);
      // The page as it is when the build lands: laid out, its map not yet applied.
      await expect(page.locator(VIEW)).toHaveAttribute('data-pending', 'false');
      const drawnPages = await page.locator(`${ROOT} .pg-sheet`).count();
      const bytes = await (
        await page.request.get(`/projects/${projectOf(page)}/builds/${build}/pdf`)
      ).body();
      const pdfPages = (await pdfText(new Uint8Array(bytes))).length;
      steps.push({ edit: step.edit, drawn: drawnPages, pdf: pdfPages });
      await mapOf(page, build);
      await settle(page, build);
    }
    sessions.push({ fixture: 'article-long (generated)', policy, steps });
    console.log(`pages fidelity session ${policy}: ${JSON.stringify(steps)}`);
    expect(steps).toHaveLength(SESSION.length);
  });
}

test('gate: every pinned page of article-basic is within 0.5 pt of the PDF at every line', () => {
  const gate = FIXTURES.find((f) => f.gate)!.name;
  for (const policy of POLICIES) {
    const m = rows.find(
      (r) => r.fixture === gate && r.policy === policy && r.phase === 'settled',
    )?.m;
    expect(m, `${gate} was measured with ${policy}`).toBeDefined();
    expect(m!.pinnedPages, `${gate} has pinned pages (${policy})`).toBeGreaterThan(0);
    for (const p of m!.pinnedPageDetail) {
      expect(
        p.complete,
        `page ${p.page}: every pinned line equal and on its page (${policy})`,
      ).toBe(true);
      expect(p.worst!, `page ${p.page}: worst error in points (${policy})`).toBeLessThanOrEqual(
        TOLERANCE_PT,
      );
    }
  }
});
