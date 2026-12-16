// Pages' trust invariants, checked after every step of a random session (G1-INV). The driver of
// tests/e2e/pages-invariants.spec.ts: the steps, how each is done on the page, the model of the
// saved file each one should leave, the checks, and the shrinking of a failing session.
//
// Three G1 runs held the gate on new cases of the same three failures, each in a state nobody had
// tested: text saved in the wrong place, text hidden under a picture, and "Matches the PDF" over a
// page that differs. Each fix closed one case. Here the testers' search is a seeded random walk
// over what they did (typing prose and LaTeX at a person's speed, keys next to formulas, opening
// and breaking a formula, pictures, the toolbar's inserts, undo and redo, a co-author in Source,
// a build made to fail), and after every step:
//
// 1. The saved file (the paper's export, once it holds what the editor holds) is the model's:
//    exactly, where the step's effect is known to the byte (`exact`); otherwise every byte before
//    and after the block the step acts in is unchanged, what was typed is there once, and
//    nothing typed as LaTeX is escaped (`region`).
// 2. No row of text is under a picture (`covered`, from pages-drawn.ts), once the page has laid
//    out what it has.
// 3. "Matches the PDF" is never said while the fidelity suite's measures (scripts/pages/
//    fidelity.ts) find a difference between the page and the PDF it is settled on.
// 4. The caret stays put: after a window or a box is closed it is in the text where it was, End
//    never leaves it inside a word, and a double click selects the word pressed on.
// 5. One key deletes at most one character, or what was selected.
//
// A failing session is shrunk (`shrink`): the steps after the failing one are dropped, then
// chunks of the rest, each try on a fresh paper, while the same invariant still fails.
import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { lineMapNext, pdfText } from '../../apps/workers/src/linemap';
import type { LineMap } from '../../packages/latex/src/linemap.ts';
import { readZip } from '../../packages/server/src/archive';
import { blobStore } from '../../packages/server/src/blobs';
import { connect } from '../../packages/server/src/db';
import { bytesOfLog, readLogs } from '../../packages/server/src/sync';
import {
  compareBlock,
  type Drawn as FidelityDrawn,
  matchBlocks,
  measure,
  type Measures,
  type Pdf,
  readPdfLine,
  TOLERANCE_PT,
} from '../../scripts/pages/fidelity';
import { atRest, PAGES_SAID, PAGES_STATUS, person, pointAfter, run, showSource } from './helpers';
import { covered, drawn } from './pages-drawn';
import { inviteAndJoin, signInWithPaper } from './review-kit';

export const VIEW = '[data-testid="pages-view"]';
export const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;
const ROOT = `${VIEW} .pg-root`;
const STATUS = PAGES_STATUS;
/** What the page says to the person (PagesView.ts): a key refused, an atom selected or deleted. */
const SAID = PAGES_SAID;
/** The toolbar's line of news (FileEditor.tsx `Note`): a tool refused. */
const NOTE = '[role="toolbar"][aria-label="Editor tools"] .note';
const SOURCE = '.editor .source .cm-content';

// ------------------------------------------------------------------ The paper

const HERE = join(import.meta.dirname, 'fixtures', 'invariants');
const MAIN = readFileSync(join(HERE, 'main.tex'), 'utf8');
const BIB = readFileSync(join(HERE, 'refs.bib'), 'utf8');
/**
 * The papers a session starts from: one-column `article`, two pages, a table and a figure. In
 * `top` the table comes after the third paragraph, and the PDF floats it to the top of page 1,
 * above "1 Introduction"; in `inline` it comes before "3 Results", and the PDF puts it on page 2.
 */
export type Paper = 'top' | 'inline';
const TABLE_AT = /\n\\begin\{table\}[\s\S]*?\\end\{table\}\n/;
const FIGURE_AT = /\n\\begin\{figure\}[\s\S]*?\\end\{figure\}\n/;
/** The paragraph of Results the floats of `inline` follow. */
const TERN = 'for most families.\n';
export const PAPERS: Record<Paper, string> = {
  top: MAIN,
  inline: MAIN.replace(TABLE_AT, '')
    .replace(FIGURE_AT, '')
    .replace(TERN, `${TERN}${TABLE_AT.exec(MAIN)![0]}${FIGURE_AT.exec(MAIN)![0]}`),
};
/** The paper of a seed: odd seeds `top`, even seeds `inline`. */
export const paperOf = (seed: number): Paper => (seed % 2 ? 'top' : 'inline');
/** Words that are each once in the paper, in its paragraphs: where clicks land. */
export const ANCHORS = ['Kestrel', 'Heron', 'Plover', 'Wren', 'Osprey', 'Swift', 'Tern', 'Gannet'];
/** Anchors just after an inline formula with a brace in it (`$\bar{x} = 0.7$ Heron`). */
export const AFTER_FORMULA = ['Heron', 'Wren'];

// ------------------------------------------------------------------ Steps

export type Key = 'Enter' | 'Backspace' | 'Delete' | 'ArrowLeft' | 'ArrowRight' | 'Home' | 'End';
export type Chunk =
  | 'prose'
  | 'dollars'
  | 'integral'
  | 'sum'
  | 'cite'
  | 'ref'
  | 'emph'
  | 'tilde'
  | 'percent'
  | 'itemize'
  | 'unknown'
  | 'alpha';
export type Insert = 'Equation' | 'Citation' | 'Table' | 'Footnote';

/** One thing a person does. Pure data: a session is a list of these, printed as it is. */
export type Step =
  | { k: 'click'; anchor: string }
  | { k: 'double'; anchor: string }
  | { k: 'type'; chunk: Chunk; delay: number }
  | { k: 'key'; key: Key; n: number }
  | { k: 'formula'; anchor: string }
  | { k: 'formulaEdit'; how: 'valid' | 'break' }
  | { k: 'leave'; how: 'click' | 'Escape'; anchor: string }
  | { k: 'picture'; env: 'table' | 'figure'; then: 'Enter-Escape' | 'Escape' | 'none' }
  | { k: 'insert'; what: Insert; via: 'toolbar' | 'shortcut'; cancel?: 'Escape' | 'Cancel' }
  | { k: 'undo' }
  | { k: 'undoRedo' }
  | { k: 'coauthor'; anchor: string }
  | { k: 'breakBuild'; anchor: string }
  | { k: 'fixBuild' }
  | { k: 'burst'; typed: number; back: number; delay: number }
  | { k: 'rest' };

/** A step in words, for the report. */
export function describe(s: Step): string {
  switch (s.k) {
    case 'click':
      return `click just after "${s.anchor}"`;
    case 'double':
      return `double-click "${s.anchor}" (it is selected), then click just after it`;
    case 'type':
      return `type ${JSON.stringify(
        typed(s.chunk, 0)
          .keys.map((p) => (typeof p === 'string' ? p : `<${p.press}>`))
          .join('')
          .replace(/(?<=zq|\{)0/g, 'N'),
      )} at ${s.delay} ms a key`;
    case 'key':
      return `press ${s.key}${s.n > 1 ? ` ×${s.n}` : ''}`;
    case 'formula':
      return `open the formula before "${s.anchor}" (click after it, ← into the formula)`;
    case 'formulaEdit':
      return s.how === 'valid'
        ? 'in the formula: End, type "+1"'
        : 'in the formula: delete its last "}"';
    case 'leave':
      return s.how === 'click'
        ? `leave the formula by a click after "${s.anchor}"`
        : 'leave the formula by Escape';
    case 'picture':
      return `click the ${s.env}'s picture${s.then === 'none' ? '' : `, then ${s.then.replace('-', ', ')}`}`;
    case 'insert':
      return `${s.cancel ? 'open and cancel' : 'insert'} ${s.what} from the ${s.via}${s.cancel ? ` (${s.cancel})` : ''}`;
    case 'undo':
      return 'undo (Mod+Z)';
    case 'undoRedo':
      return 'undo, then redo (Mod+Z, Mod+Shift+Z)';
    case 'coauthor':
      return `co-author in Source types " zqN co" after "${s.anchor}"`;
    case 'breakBuild':
      return `co-author in Source types a stray "}" after "${s.anchor}" (the build fails)`;
    case 'fixBuild':
      return 'co-author deletes the stray "}" (the build passes)';
    case 'burst':
      return `type ${JSON.stringify(BURST(0, s.typed))} then Backspace ×${s.back}, all at ${s.delay} ms a key`;
    case 'rest':
      return 'wait until the page is at rest (built and settled)';
  }
}

/** mulberry32: the same seed gives the same session. */
export function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A session of `length` steps from `seed`. Made from an abstract state (is a formula open, is the
 * build broken), so that each step is one a person could take there; a step that cannot be taken
 * when it runs (its word was deleted, say) is skipped and said.
 */
export function generate(seed: number, length: number): Step[] {
  const rnd = random(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
  const weighted = <T extends string>(w: Record<T, number>): T => {
    const total = Object.values<number>(w).reduce((a, b) => a + b, 0);
    let r = rnd() * total;
    for (const [k, v] of Object.entries<number>(w)) if ((r -= v) < 0) return k as T;
    return Object.keys(w)[0] as T;
  };
  const steps: Step[] = [{ k: 'click', anchor: pick(ANCHORS) }];
  // Every third click of a session is a double click first (CLICK-CARET): by count, not by a
  // draw, so that a seed's session is otherwise what it was before there was such a step.
  let clicks = 0;
  let formula: 'closed' | 'open' | 'edited' | 'broken' = 'closed';
  let broken = false;
  while (steps.length < length) {
    if (formula !== 'closed') {
      const what = weighted({
        edit: formula === 'open' ? 5 : 0,
        click: 4,
        Escape: 3,
        insert: formula === 'open' ? 1 : 0,
      });
      if (what === 'edit') {
        const how = rnd() < 0.6 ? 'break' : 'valid';
        steps.push({ k: 'formulaEdit', how });
        formula = how === 'break' ? 'broken' : 'edited';
      } else if (what === 'insert') {
        steps.push({
          k: 'insert',
          what: pick(['Equation', 'Citation', 'Table', 'Footnote'] as const),
          via: pick(['toolbar', 'shortcut'] as const),
        });
        formula = 'closed';
      } else {
        steps.push({ k: 'leave', how: what, anchor: pick(ANCHORS) });
        // A broken formula is not let go by Escape: a click comes next.
        if (what === 'click' || formula !== 'broken') formula = 'closed';
        else {
          steps.push({ k: 'leave', how: 'click', anchor: pick(ANCHORS) });
          formula = 'closed';
        }
      }
      continue;
    }
    const what = weighted({
      click: 18,
      type: 26,
      key: 20,
      formula: 7,
      picture: 5,
      insert: 8,
      cancel: 4,
      undo: 2,
      undoRedo: 4,
      coauthor: 4,
      burst: 6,
      build: 2,
      rest: 2,
    });
    switch (what) {
      case 'click':
        steps.push({ k: ++clicks % 3 ? 'click' : 'double', anchor: pick(ANCHORS) });
        break;
      case 'type':
        steps.push({
          k: 'type',
          chunk: pick([
            'prose',
            'prose',
            'prose',
            'dollars',
            'integral',
            'sum',
            'cite',
            'ref',
            'emph',
            'tilde',
            'percent',
            'itemize',
            'unknown',
            'alpha',
          ] as const),
          delay: pick([50, 50, 120, 300] as const),
        });
        break;
      case 'key': {
        const key = pick([
          'Enter',
          'Backspace',
          'Backspace',
          'Delete',
          'ArrowLeft',
          'ArrowRight',
          'Home',
          'End',
        ] as const);
        const n =
          key === 'Enter' || key === 'Home' || key === 'End' ? 1 : 1 + Math.floor(rnd() * 4);
        steps.push({ k: 'key', key, n });
        break;
      }
      case 'formula':
        steps.push({ k: 'formula', anchor: pick(AFTER_FORMULA) });
        formula = 'open';
        break;
      case 'picture':
        steps.push({
          k: 'picture',
          env: pick(['table', 'figure'] as const),
          then: pick(['Enter-Escape', 'Enter-Escape', 'Escape', 'none'] as const),
        });
        break;
      case 'insert':
        steps.push({
          k: 'insert',
          what: pick(['Equation', 'Citation', 'Table', 'Footnote'] as const),
          via: pick(['toolbar', 'shortcut'] as const),
        });
        break;
      case 'cancel':
        steps.push({
          k: 'insert',
          what: pick(['Equation', 'Citation', 'Table', 'Footnote'] as const),
          via: pick(['toolbar', 'shortcut'] as const),
          cancel: pick(['Escape', 'Cancel'] as const),
        });
        break;
      case 'undo':
        steps.push({ k: 'undo' });
        break;
      case 'undoRedo':
        steps.push({ k: 'undoRedo' });
        break;
      case 'coauthor':
        steps.push({ k: 'coauthor', anchor: pick(ANCHORS) });
        break;
      case 'build':
        if (broken) steps.push({ k: 'fixBuild' }, { k: 'rest' });
        else steps.push({ k: 'breakBuild', anchor: pick(ANCHORS) });
        broken = !broken;
        break;
      case 'rest':
        steps.push({ k: 'rest' });
        break;
      case 'burst': {
        // 10 to 20 keys in quick turn: a run of letters, then a run of Backspaces.
        const typed = 6 + Math.floor(rnd() * 9);
        const back = Math.max(4, Math.min(typed, 10 + Math.floor(rnd() * 11) - typed));
        steps.push({ k: 'burst', typed, back, delay: pick([20, 30, 50] as const) });
        break;
      }
    }
  }
  if (formula !== 'closed') steps.push({ k: 'leave', how: 'click', anchor: pick(ANCHORS) });
  if (broken) steps.push({ k: 'fixBuild' });
  steps.push({ k: 'rest' });
  return steps;
}

// ------------------------------------------------------------------ What typing saves

/** What a burst types: its number, then the first `n` letters of a phrase. */
export const BURST = (z: number, n: number) =>
  ` zq${z || 'N'}${' Overall, we plainly see more'.slice(0, n)}`;

/** A key press inside typed text (Escape puts a list away). */
type Press = { press: string };

/**
 * What a chunk types (with `n`, a number of its own, in it) and the bytes it should save: as
 * typed, except where the page makes something else of it and says so (G1-F20, G1-F24, as
 * pages-typed-latex.spec.ts holds them).
 */
export function typed(chunk: Chunk, n: number): { keys: (string | Press)[]; saved: string } {
  const z = `zq${n}`;
  switch (chunk) {
    case 'prose':
      return same(` and ${z} then`);
    case 'dollars':
      return same(` has $x_{${n}} \\le y$ ok`);
    case 'integral':
      return same(` with $a = \\int g_{${n}}$ ok`);
    case 'sum':
      return same(` by $\\sum_{k=0}^{${n}} a_k$ ok`);
    case 'cite':
      return same(` see~\\cite{knuth1984} ${z}`);
    case 'ref':
      return same(` in~\\ref{sec:intro} ${z}`);
    case 'emph':
      return same(` is \\emph{${z}} and`);
    case 'tilde':
      return same(` a~${z}`);
    case 'percent':
      return { keys: [` by ${n}% ${z}`], saved: ` by ${n}\\% ${z}` };
    case 'itemize':
      return {
        keys: [' next. \\begin{itemize}', { press: 'Escape' }, ` ${z}`],
        saved: ` next. \\textbackslash{}begin\\{itemize\\} ${z}`,
      };
    case 'unknown':
      return { keys: [` with \\foo ${z}`], saved: ` with \\textbackslash{}foo ${z}` };
    case 'alpha':
      return { keys: [` for \\alpha ${z}`], saved: ` for $\\alpha$ ${z}` };
  }
}
const same = (s: string) => ({ keys: [s], saved: s });

/** Escapes the page writes for text typed as text: counted before and after every step. */
const ESCAPES = [
  '\\textbackslash{}',
  '\\$',
  '\\_',
  '\\{',
  '\\}',
  '\\textasciicircum{}',
  '\\textasciitilde{}',
];

/**
 * What undo may bring back: LaTeX the page had made a formula or a command of is given back as
 * the text typed, escaped (G1-F24: undo after a typed formula gives back the text as typed).
 */
const UNDONE: Record<string, number> = Object.fromEntries(ESCAPES.map((e) => [e, Infinity]));

const count = (text: string, s: string) => (s ? text.split(s).length - 1 : 0);

// ------------------------------------------------------------------ The model

/** Where the caret is in the source, if known: an offset, or "a new paragraph will start at". */
type Caret = { at: number } | { newPara: number } | null;

/** Keep the kind of caret when another writer changes the source before it. */
function rebaseCaret(caret: Caret, at: number, delta: number): Caret {
  if (!caret) return null;
  const offset = 'at' in caret ? caret.at : caret.newPara;
  if (offset === at) return null;
  if (offset < at) return caret;
  return 'at' in caret ? { at: offset + delta } : { newPara: offset + delta };
}

/**
 * What the saved file should be after a step. `exact`: one of these texts. `region`: the text
 * before `from` and after `to` unchanged, and each counted string there `delta` more times.
 */
type Expect =
  | { exact: string[] }
  | { region: [number, number]; counts: Record<string, number>; why: string; maxDelete?: number };

/** A failed invariant: which, and what was seen. */
export type Invariant =
  'saved file' | 'page' | 'covered' | 'matches' | 'caret' | 'one key' | 'build' | 'step';
export class Broken extends Error {
  readonly invariant: Invariant;
  constructor(invariant: Invariant, message: string) {
    super(`${invariant}: ${message}`);
    this.invariant = invariant;
  }
}

const PLAIN = /[A-Za-z0-9 ,.;:]/;
/** The start and end of the block (paragraph, environment) that holds `at`. */
function blockOf(text: string, at: number): [number, number] {
  const s = text.lastIndexOf('\n\n', Math.max(0, at - 1));
  const e = text.indexOf('\n\n', at);
  return [s < 0 ? 0 : s + 2, e < 0 ? text.length : e];
}
/** The blocks around `at`: its own and one on each side. */
function around(text: string, at: number): [number, number] {
  const [s, e] = blockOf(text, at);
  return [blockOf(text, Math.max(0, s - 3))[0], blockOf(text, Math.min(text.length, e + 2))[1]];
}

/** A short unified diff of two texts, by line, for a report. */
export function diff(want: string, got: string): string {
  const a = want.split('\n');
  const b = got.split('\n');
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  let j = 0;
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  return [
    `@@ line ${i + 1}`,
    ...a.slice(Math.max(0, i - 1), i).map((l) => `  ${l}`),
    ...a.slice(i, a.length - j).map((l) => `- ${l}`),
    ...b.slice(i, b.length - j).map((l) => `+ ${l}`),
    ...a.slice(a.length - j, a.length - j + 1).map((l) => `  ${l}`),
  ].join('\n');
}

// ------------------------------------------------------------------ The page

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;

/** The saved text of main.tex, as the paper's export gives it. */
async function exported(page: Page): Promise<string> {
  const res = await page.request.get(`/projects/${projectOf(page)}/export`);
  expect(res.status()).toBe(200);
  const { entries } = await readZip(new Uint8Array(await res.body()));
  return Buffer.from(entries.find((e) => e.path === 'main.tex')!.bytes).toString();
}

type CM = {
  state: { doc: { toString(): string; length: number } };
  dispatch(tr: { selection: { anchor: number; head?: number } }): void;
  focus(): void;
};
const DATABASE =
  process.env.DATABASE_URL ?? 'postgres://paperweave:paperweave@localhost:5432/paperweave';
/**
 * main.tex as the database holds it: what is saved for good, and what the export zips. Asked
 * while waiting for a save (each export cuts a revision and reads the file store); the export
 * itself is read at rest and at the end of every step that waited on this.
 */
async function savedText(pool: ReturnType<typeof connect>, page: Page) {
  const fileId = /\/files\/([0-9a-f-]{36})/.exec(page.url())![1]!;
  const log = (await readLogs(pool, [fileId])).get(fileId);
  return log ? new TextDecoder().decode(bytesOfLog({ eol: 'lf', bom: false }, log)) : null;
}

/** The text the page's editor holds (the source editor bound to the file, hidden under Pages). */
const held = (page: Page) =>
  page.locator(SOURCE).evaluate((content) => {
    const view = (content as Element & { cmTile?: { root?: { view?: CM } } }).cmTile?.root?.view;
    return view ? view.state.doc.toString() : null;
  });

type B = { id: string; status: string; stale: boolean };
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
 * Where the caret is, as the reader sees it: the text of its paragraph before and after it (what
 * is drawn and read: not hyphens the page adds, not the MathML beside a formula), and whether a
 * picture or a formula's box has the keyboard.
 */
const caretSeen = (page: Page) =>
  page.evaluate((galley) => {
    const g = document.querySelector(galley);
    const active = document.activeElement;
    const box =
      active && active !== g
        ? (active.getAttribute('aria-label') ??
          (active as HTMLInputElement).labels?.[0]?.textContent ??
          active.closest('dialog, [role="dialog"]')?.getAttribute('aria-label') ??
          active.tagName.toLowerCase())
        : null;
    const selectedNode = !!g?.querySelector('.ProseMirror-selectednode');
    // A picture (a block of LaTeX drawn from the PDF) is selected: there is no caret.
    const selectedPicture = !!g?.querySelector(':scope > .pg-hard-wrap.ProseMirror-selectednode');
    const sel = getSelection();
    const inText = !!(g && active === g && sel?.focusNode && g.contains(sel.focusNode));
    if (!inText || !sel?.isCollapsed)
      return {
        inText,
        collapsed: !!sel?.isCollapsed,
        box,
        selectedNode,
        selectedPicture,
        before: '',
        after: '',
        block: '',
        tag: '',
      };
    const node = sel.focusNode!;
    const block = (node instanceof Element ? node : node.parentElement)!.closest(
      'p, h2, h3, h4, li',
    );
    if (!block)
      return {
        inText,
        collapsed: true,
        box,
        selectedNode,
        selectedPicture,
        before: '',
        after: '',
        block: '',
        tag: '',
      };
    const skip = (n: Node) =>
      !!n.parentElement?.closest('.pg-hy, .katex-mathml, [aria-hidden="true"]:not(.pg-hy-next)');
    let before = '';
    let after = '';
    let past = false;
    // The caret between children of an element (at a paragraph's start, beside a footnote's mark
    // or a formula) is before the child at its offset, and so before all the text from that
    // child on. Read by where each text is in the document, not by whether the child itself has
    // text: beside a mark that has none to read (a footnote's "1" is skipped below; the editor's
    // own separator is an image), every word of the paragraph was counted as before the caret,
    // and a caret drawn at the paragraph's start was read as one at its end (G1-INV, INV-5).
    const child = node.nodeType === 1 ? (node as Element).childNodes[sel.focusOffset] : undefined;
    const fromChild = (t: Node) =>
      child
        ? child === t ||
          child.contains(t) ||
          !!(child.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING)
        : // After the element's last child: what comes after the element itself.
          !node.contains(t) &&
          !!(node.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING);
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      if (node.nodeType === 1 && !past && fromChild(t)) past = true;
      if (skip(t)) {
        if (t === node) past = true;
        continue;
      }
      const s = (t as Text).data;
      if (t === node) {
        before += s.slice(0, sel.focusOffset);
        after += s.slice(sel.focusOffset);
        past = true;
      } else if (past) after += s;
      else before += s;
    }
    const clean = (s: string) => s.replace(/[\u200b\u2060\u00ad]/g, '');
    return {
      inText,
      collapsed: true,
      box,
      // The browser can put the caret in text before ProseMirror clears a picture's marker.
      selectedNode: selectedNode && !selectedPicture,
      selectedPicture: false,
      before: clean(before),
      after: clean(after),
      block: clean(before + after),
      tag: block.tagName.toLowerCase(),
    };
  }, GALLEY);
type Seen = Awaited<ReturnType<typeof caretSeen>>;

/** The text as the reader sees it, for finding: a single line break is a space. */
const flat = (text: string) => text.replace(/(?<!\n)\n(?!\n)/g, ' ');

/**
 * The caret's offset in the source, from the text around it as drawn: the plain letters on each
 * side, found once in the source, with plain text on both sides of the place (else no answer:
 * at a formula's or a command's edge the source offset is not the reader's to say).
 */
function placeOf(text: string, seen: Seen): number | null {
  if (!seen.inText || !seen.collapsed) return null;
  const b = /[A-Za-z0-9 ,.;:]*$/.exec(seen.before)![0].slice(-24);
  const a = /^[A-Za-z0-9 ,.;:]*/.exec(seen.after)![0].slice(0, 24);
  if (b.trim().length + a.trim().length < 6) return null;
  const f = flat(text);
  const at = f.indexOf(b + a);
  if (at < 0 || f.indexOf(b + a, at + 1) >= 0) return null;
  // A paragraph's start: the source has a blank line (or a leading space after one) before it.
  if (!b && seen.before) return null;
  const c = at + b.length;
  const left = text[c - 1];
  const right = text[c];
  const okLeft = c === 0 || (left !== undefined && (PLAIN.test(left) || left === '\n'));
  const okRight = right === undefined || PLAIN.test(right) || right === '\n';
  return okLeft && okRight ? c : null;
}

/** The source block of the paragraph the caret is in, by a plain run of its text found once. */
function blockSeen(text: string, seen: Seen): [number, number] | null {
  const f = flat(text);
  for (const run of seen.block.split(/[^A-Za-z0-9 ,.;:]+/).sort((x, y) => y.length - x.length)) {
    if (run.length < 12) return null;
    for (let i = 0; i + 12 <= run.length; i += 6) {
      const probe = run.slice(i, i + 12);
      const at = f.indexOf(probe);
      if (at >= 0 && f.indexOf(probe, at + 1) < 0) return blockOf(text, at);
    }
  }
  return null;
}

// ------------------------------------------------------------------ The fidelity measure

/** The PDF's side of the measure: the `exact` blocks of a build's line map, with their text. */
async function pdfSide(page: Page, build: string): Promise<Pdf> {
  const base = `/projects/${projectOf(page)}/builds/${build}`;
  const map = (await (await page.request.get(`${base}/lines`)).json()) as LineMap;
  const pages = await pdfText(new Uint8Array(await (await page.request.get(`${base}/pdf`)).body()));
  return {
    pages: pages.length,
    mapBlocks: map.blocks.length,
    blocks: map.blocks
      .filter((b) => b.confidence === 'exact' && b.lines.length)
      .map((b) => ({
        lines: b.lines.map((l) => readPdfLine(pages[l.page - 1]!, l)),
      })),
  };
}

/**
 * The page's side of the measure: every paragraph and list item as drawn, line by line, with its
 * sheet, baseline and left edge in points. The same reading as pages-fidelity.spec.ts `drawn`
 * (kept beside it here: a spec file cannot be imported without running its tests).
 */
const pageSide = (page: Page): Promise<FidelityDrawn> =>
  page.evaluate(
    ({ galley, root }) => {
      const PT = 72 / 96;
      const sheets = [...document.querySelectorAll(`${root} .pg-sheet`)].map((s) =>
        s.getBoundingClientRect(),
      );
      // Hinted or not as the character is drawn (a command the build printed is drawn unhinted,
      // BOX-FIT, and its ascent is then not a whole pixel).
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
        const v = mark.getBoundingClientRect().bottom - r.getClientRects()[0]!.top;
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
          guessed: boolean;
        };
        const lines: L[] = [];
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
            if (/[\s\u200b]/.test(s[i]!)) {
              if (lines.length) lines.at(-1)!.text += ' ';
              continue;
            }
            range.setStart(t, i);
            range.setEnd(t, i + 1);
            const r = range.getClientRects()[0];
            if (!r || (!r.width && !r.height)) continue;
            put(s[i]!, r, r.top + baselineBelow(t.parentElement!));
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

/** The differences the fidelity measures find, in words (none: the page is the PDF). */
export function differences(m: Measures): string[] {
  const out: string[] = [];
  if (m.found < m.exact)
    out.push(
      `${m.exact - m.found} of the PDF's ${m.exact} proven paragraphs are not found on the page`,
    );
  if (m.linesEqual < m.lines)
    out.push(`${m.lines - m.linesEqual} of ${m.lines} lines are not the PDF's`);
  if (m.pages !== m.pdfPages) out.push(`${m.pages} sheets drawn, the PDF has ${m.pdfPages} pages`);
  if (m.wrapped) out.push(`${m.wrapped} pinned paragraphs wrap onto more lines than TeX made`);
  if ((m.dyMax ?? 0) > TOLERANCE_PT || (m.dxMax ?? 0) > TOLERANCE_PT)
    out.push(
      `a pinned line is ${Math.max(m.dyMax ?? 0, m.dxMax ?? 0).toFixed(2)} pt from the PDF's`,
    );
  return out;
}

/** The pinned line drawn furthest from the PDF's place, as the measure aligns them, in words. */
export function worstLine(pdf: Pdf, page: FidelityDrawn): string {
  let worst = { err: 0, said: '' };
  const match = matchBlocks(pdf.blocks, page.blocks);
  pdf.blocks.forEach((block, b) => {
    const drawn = match[b]! >= 0 ? page.blocks[match[b]!] : null;
    if (!drawn?.pinned) return;
    compareBlock(block, drawn).reproduced.forEach((j, i) => {
      const r = j >= 0 ? drawn.lines[j] : null;
      const l = block.lines[i]!;
      if (!r || r.page !== l.page) return;
      const err = Math.max(Math.abs(r.y - l.y), Math.abs(r.x - l.x));
      if (err > worst.err)
        worst = {
          err,
          said: `“${l.text.slice(0, 50)}” on page ${l.page}: drawn at x ${r.x.toFixed(1)}, baseline ${r.y.toFixed(1)} pt; the PDF has x ${l.x.toFixed(1)}, ${l.y.toFixed(1)} pt`,
        };
    });
  });
  return worst.said;
}

// ------------------------------------------------------------------ A session

/** Two people's windows and the paper: what a session runs on. */
type Coauthor = { page: Page; context: BrowserContext };

/** How each step went, for the log. */
export type Done = { step: Step; said: string; skipped?: string };

/**
 * One session on a fresh paper: the person in Pages, a co-author in Source once one is needed.
 * `step` does a step and checks every invariant after it; a broken one throws `Broken`.
 */
export class Session {
  model = '';
  caret: Caret = null;
  /** The formula whose box is open: its `$…$` in the model, and the draft in the box. */
  formula: { start: number; end: number; latex: string; draft: string } | null = null;
  /** The span of the model any step has changed, for undo. */
  touched: [number, number] | null = null;
  coauthor: Coauthor | null = null;
  /** The stray brace the co-author typed, where it is. */
  stray: number | null = null;
  /** The word the stray brace was typed after. */
  strayAfter = '';
  /** The build of the last good page, before the stray brace. */
  lastBuild = '';
  n = 0;
  /** The paper as imported. */
  imported = '';
  pool = connect(DATABASE);
  lastAnchor = '';
  lastPress: { x: number; y: number } | null = null;
  pdfs = new Map<string, Pdf>();
  log: Done[] = [];

  readonly browser: Browser;
  readonly page: Page;
  readonly name: string;
  constructor(browser: Browser, page: Page, name: string) {
    this.browser = browser;
    this.page = page;
    this.name = name;
  }

  /** Sign in, import the paper, and wait until it is built and settled. */
  static async open(browser: Browser, name: string, paper: Paper) {
    const { page, email } = await person(browser, name);
    await page.setViewportSize({ width: 1280, height: 900 });
    await signInWithPaper(page, email, `${name} ${run}`, [
      { path: 'main.tex', text: PAPERS[paper] },
      { path: 'refs.bib', text: BIB },
    ]);
    const s = new Session(browser, page, name);
    // INVARIANTS_THROTTLE=4: the page's CPU four times slower (DevTools' throttling), as a
    // loaded machine is: two agents saw keys of a quick run lost under load.
    const rate = Number(process.env.INVARIANTS_THROTTLE) || 1;
    if (rate > 1)
      await (
        await page.context().newCDPSession(page)
      ).send('Emulation.setCPUThrottlingRate', {
        rate,
      });
    await expect(page.locator(GALLEY)).toContainText('Gannet', { timeout: 60_000 });
    await s.rest();
    s.model = await exported(page);
    s.imported = s.model;
    expect(s.model, 'the paper is imported as it is').toBe(PAPERS[paper]);
    return s;
  }

  async close() {
    await this.pool.end().catch(() => {});
    // The windows are closed; their contexts are helpers.ts `person`'s to close (with its routes).
    await this.coauthor?.page.close().catch(() => {});
    await this.page.close().catch(() => {});
  }

  /** Built, mapped and settled, with nothing left to lay out. */
  async rest() {
    await expect
      .poll(
        async () => {
          const b = (await builds(this.page)).latest;
          if (b?.status === 'succeeded' && !b.stale) await mapBuilds();
          if (b?.stale) return 'a build of an older text';
          return b?.status === 'succeeded' || b?.status === 'failed'
            ? 'built'
            : (b?.status ?? 'none');
        },
        { message: 'the paper has built', timeout: 180_000, intervals: [500] },
      )
      .toBe('built');
    await atRest(this.page);
    await this.page.evaluate(() => document.fonts.ready.then(() => null));
    // Nothing but the co-author's stray brace makes the build fail: what the page wrote is LaTeX.
    const b = (await builds(this.page)).latest;
    if (b?.status === 'failed' && this.stray === null) {
      const log = await (
        await this.page.request.get(`/projects/${projectOf(this.page)}/builds/${b.id}/log`)
      ).text();
      const error = log.split('\n').findIndex((l) => l.startsWith('!'));
      // The line TeX names (`l.74`, or "after line 74"), to show the saved file there.
      const line = Number(
        /(?:^l\.|line )(\d+)/m.exec(log.split('\n').slice(error).join('\n'))?.[1] ?? 0,
      );
      throw new Broken(
        'build',
        `the build of the saved file failed, and nothing the person did should make it fail:\n${log
          .split('\n')
          .slice(Math.max(0, error), error + 4)
          .join('\n')}\nThe saved file there:\n${this.model
          .split('\n')
          .slice(Math.max(0, line - 6), line + 1)
          .map((l, i) => `${String(Math.max(1, line - 5) + i).padStart(4)}  ${l}`)
          .join('\n')}\nThe lines the session wrote or changed:\n${this.model
          .split('\n')
          .map((l, i) => `${String(i + 1).padStart(4)}  ${l}`)
          .filter((l) => !this.imported.split('\n').includes(l.slice(6)))
          .join('\n')}`,
      );
    }
    // The status has caught up with the build (its pictures, look and printed text too).
    await expect(this.page.locator(STATUS))
      .not.toHaveText(/^(Building…|Built\. Matching the page to the PDF…)?$/, { timeout: 90_000 })
      .catch(() => {});
  }

  // -------------------------------------------------------------- Steps

  /** Do a step, then check every invariant. */
  async step(s: Step) {
    const before = this.model;
    const said = describe(s);
    const skipped = await this.do(s);
    if (before !== this.model) this.touch(before, this.model);
    const done: Done = { step: s, said, ...(skipped ? { skipped } : {}) };
    this.log.push(done);
    if (skipped) return;
    await this.pictures(said);
    const words = await this.honest(said);
    if (s.k === 'rest' || s.k === 'breakBuild' || s.k === 'fixBuild')
      done.said += ` [the status: "${words}"]`;
  }

  /** Grow the span changed so far by the change from `a` to `b`. */
  private touch(a: string, b: string) {
    let i = 0;
    while (i < a.length && i < b.length && a[i] === b[i]) i++;
    let j = 0;
    while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
    const end = b.length - j;
    if (!this.touched) this.touched = [i, end];
    else {
      const [lo, hi] = this.touched;
      // What was after the change moves with it.
      const shift = b.length - a.length;
      this.touched = [Math.min(lo, i), Math.max(hi >= a.length - j ? hi + shift : hi, end)];
    }
  }

  private async do(s: Step): Promise<string | void> {
    const page = this.page;
    switch (s.k) {
      case 'click':
        return this.click(s.anchor);
      case 'double':
        return this.double(s.anchor);
      case 'type':
        return this.type(s.chunk, s.delay);
      case 'key':
        return this.key(s.key, s.n);
      case 'formula':
        return this.openFormula(s.anchor);
      case 'formulaEdit':
        return this.editFormula(s.how);
      case 'leave':
        return this.leave(s.how, s.anchor);
      case 'picture':
        return this.picture(s.env, s.then);
      case 'insert':
        return this.insert(s.what, s.via, s.cancel);
      case 'undo': {
        if (!this.touched) return 'nothing has changed yet';
        {
          const held = await this.held();
          if (held) return held;
        }
        await page.keyboard.press('ControlOrMeta+z');
        await this.saved({
          region: around2(this.model, this.touched),
          counts: UNDONE,
          why: 'undo',
        });
        this.caret = await this.caretNow(null);
        return;
      }
      case 'undoRedo': {
        if (!this.touched) return 'nothing has changed yet';
        {
          const held = await this.held();
          if (held) return held;
        }
        const was = this.model;
        await page.keyboard.press('ControlOrMeta+z');
        await this.saved({
          region: around2(this.model, this.touched),
          counts: UNDONE,
          why: 'undo',
        });
        await page.keyboard.press('ControlOrMeta+Shift+z');
        await this.saved({ exact: [was] }, 'redo after undo gives back the file as it was');
        this.caret = await this.caretNow(null);
        return;
      }
      case 'coauthor':
        return this.coType(s.anchor, ` zq${++this.n} co`);
      case 'burst':
        return this.burst(s.typed, s.back, s.delay);
      case 'breakBuild':
        return this.breakBuild(s.anchor);
      case 'fixBuild':
        return this.fixBuild();
      case 'rest':
        if (this.formula) return 'a formula is open';
        await this.rest();
        // The paper's export (Download) is the file as saved.
        if ((await exported(page)) !== this.model)
          throw new Broken(
            'saved file',
            `at rest, the export is not the saved file:\n${diff(this.model, await exported(page))}`,
          );
        await this.pictures('at rest');
        await this.honest('at rest', true);
        return;
    }
  }

  /**
   * Why Ctrl+Z is not the text's to take, if it is not: a box has the keyboard (a picture's LaTeX,
   * opened by Enter on the picture a Delete before it selected; a formula's), and the keys are
   * the box's. As the steps that type say (`type`, `key`, `burst`, `insert`): skipped, in words.
   */
  private async held() {
    const seen = await caretSeen(this.page);
    return seen.box ? `the box "${seen.box}" has the keyboard` : undefined;
  }

  /** The caret from what is drawn, or `fallback`. */
  private async caretNow(fallback: Caret): Promise<Caret> {
    const seen = await caretSeen(this.page);
    const at = placeOf(this.model, seen);
    return at === null ? fallback : { at };
  }

  /** A press in damaged LaTeX selects the frozen source block. */
  private async clickedFrozen(anchor: string): Promise<boolean> {
    const selected = this.page
      .locator(`${GALLEY} .pw-frozen.ProseMirror-selectednode`)
      .filter({ hasText: anchor });
    if (!(await selected.isVisible())) return false;
    await expect(this.page.getByRole('button', { name: 'Source', exact: true })).toBeVisible();
    await this.saved({ exact: [this.model] }, 'clicking invalid LaTeX leaves its source intact');
    this.caret = null;
    return true;
  }

  /**
   * A double click on a word: the word pressed on is selected, whatever was typed just before
   * (CLICK-CARET: the first press took the caret out of the paragraph typed in, its lines were
   * broken again inside the click, and the second press selected a word a line below). Then a
   * click just after it, so that the next step finds a caret, as after `click`.
   */
  async double(anchor: string) {
    const at = this.model.indexOf(anchor);
    if (at < 0 || this.model.indexOf(anchor, at + 1) >= 0)
      return `"${anchor}" is not in the text once`;
    const edge = /[\s.,;:]/;
    if (
      !edge.test(this.model[at - 1] ?? '\n') ||
      !edge.test(this.model[at + anchor.length] ?? '\n')
    )
      return `"${anchor}" is not a word of its own`;
    const page = this.page;
    const whole = await page.evaluate(
      ([sel, w]) => {
        const walker = document.createTreeWalker(
          document.querySelector(sel!)!,
          NodeFilter.SHOW_TEXT,
        );
        for (let n = walker.nextNode(); n; n = walker.nextNode())
          if (n.textContent!.includes(w!)) return true;
        return false;
      },
      [GALLEY, anchor],
    );
    if (!whole) return `"${anchor}" is drawn in two parts (across a line end)`;
    const p = await pointAfter(page, GALLEY, anchor, 'middle');
    // Away from the last press first, as `click` does: a third press on one spot is a triple click.
    if (this.lastPress && Math.hypot(p.x - this.lastPress.x, p.y - this.lastPress.y) < 10) {
      const start = await page.evaluate(({ x, y }) => {
        const block = document.elementFromPoint(x, y)?.closest('p');
        const first = block && document.createTreeWalker(block, NodeFilter.SHOW_TEXT).nextNode();
        if (!first) return null;
        const range = document.createRange();
        range.setStart(first, 0);
        range.setEnd(first, 1);
        const r = range.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }, p);
      if (start) await page.mouse.click(start.x, start.y);
      await page.mouse.move(p.x, p.y);
    }
    await page.mouse.down();
    await page.mouse.up();
    // The page has heard of the first press and drawn what it made of it: two frames.
    await page.evaluate(
      () => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))),
    );
    await page.mouse.down({ clickCount: 2 });
    await page.mouse.up({ clickCount: 2 });
    this.lastPress = p;
    const selected = (await page.evaluate(() => getSelection()!.toString())).trim();
    if (selected !== anchor) {
      if (this.stray !== null && (await this.clickedFrozen(anchor))) return;
      throw new Broken(
        'caret',
        `a double click on "${anchor}" selected ${JSON.stringify(selected.slice(0, 60))}`,
      );
    }
    return this.click(anchor);
  }

  async click(anchor: string) {
    this.lastAnchor = anchor;
    const at = this.model.indexOf(anchor);
    if (at < 0 || this.model.indexOf(anchor, at + 1) >= 0)
      return `"${anchor}" is not in the text once`;
    if (
      !PLAIN.test(this.model[at + anchor.length] ?? '') &&
      this.model[at + anchor.length] !== '\n'
    )
      return `"${anchor}" is not followed by plain text`;
    const p = await pointAfter(this.page, GALLEY, anchor);
    // Two presses on one spot in quick turn are a double click (ProseMirror: within 10 px and
    // 500 ms): a press on the paragraph's first letter first, as a person's next click would be.
    if (this.lastPress && Math.hypot(p.x - this.lastPress.x, p.y - this.lastPress.y) < 10) {
      const start = await this.page.evaluate(({ x, y }) => {
        const block = document.elementFromPoint(x, y)?.closest('p');
        const first = block && document.createTreeWalker(block, NodeFilter.SHOW_TEXT).nextNode();
        if (!first) return null;
        const range = document.createRange();
        range.setStart(first, 0);
        range.setEnd(first, 1);
        const r = range.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }, p);
      if (start) await this.page.mouse.click(start.x, start.y);
    }
    await this.page.mouse.click(p.x, p.y);
    this.lastPress = p;
    await this.leftFormula('a click');
    if (this.stray !== null && (await this.clickedFrozen(anchor))) return;
    const now = this.model.indexOf(anchor);
    await expect
      .poll(async () => (await caretSeen(this.page)).before.endsWith(anchor), { timeout: 5000 })
      .toBe(true)
      .catch(async () => {
        const seen = await caretSeen(this.page);
        throw new Broken(
          'caret',
          `a click just after "${anchor}" put the ${seen.collapsed ? 'caret' : 'selection'} ${seen.inText ? `at "…${seen.before.slice(-24)}|${seen.after.slice(0, 24)}…"` : `out of the text (${seen.box ?? 'nothing focused'})`}`,
        );
      });
    this.caret = { at: now + anchor.length };
  }

  /** After a click or Escape left a formula: the model of what that should have saved. */
  private async leftFormula(how: string) {
    const f = this.formula;
    if (!f) return;
    const open = (await caretSeen(this.page)).box === 'LaTeX of formula';
    if (open) return; // Still open (an invalid draft refused by Escape): nothing is saved yet.
    this.formula = null;
    if (valid(f.draft) && f.draft !== f.latex) {
      const want = this.model.slice(0, f.start) + `$${f.draft}$` + this.model.slice(f.end);
      await this.saved({ exact: [want] }, `a valid formula edit is saved when left by ${how}`);
    } else {
      // A draft that is not valid LaTeX is never written (G1-F19, G1-F25): the formula stays.
      await this.saved(
        { exact: [this.model] },
        `a formula left with an invalid draft by ${how} is not saved`,
      );
    }
  }

  async type(chunk: Chunk, delay: number) {
    const seen = await caretSeen(this.page);
    if (seen.box) return `the box "${seen.box}" has the keyboard`;
    if (!seen.inText && !seen.selectedNode) return 'the keyboard is not in the text';
    const n = ++this.n;
    const { keys, saved } = typed(chunk, n);
    for (const k of keys)
      if (typeof k === 'string') await this.page.keyboard.type(k, { delay });
      else await this.page.keyboard.press(k.press);
    // On a selected picture there is no caret: what is typed is refused, and the page says so
    // (G1-F16, G1-INV). Nothing of it is in the file, and nothing else changed.
    if (seen.selectedPicture) return this.refusedOnPicture('keys typed on a selected picture');
    const counts = this.counts(saved);
    const c = this.caret;
    if (c && 'at' in c && !seen.selectedNode) {
      const at = c.at;
      const plain = this.model.slice(0, at) + saved + this.model.slice(at);
      const trimmed = this.model.slice(0, at) + saved.replace(/^ /, '') + this.model.slice(at);
      const was = this.model.length;
      await this.saved({ exact: [plain, trimmed] }, 'typed text is saved at the caret, as typed');
      this.caret = { at: at + this.model.length - was };
    } else if (c && 'newPara' in c) {
      const at = c.newPara;
      const text = saved.replace(/^ /, '');
      const want = this.model.slice(0, at) + `\n\n${text}` + this.model.slice(at);
      const alt = this.model.slice(0, at) + `\n\n${text}\n` + this.model.slice(at);
      await this.saved(
        { exact: [want, alt] },
        'typed text starts the new paragraph after the insert',
      );
      this.caret = { at: at + 2 + text.length };
    } else {
      const block = blockSeen(this.model, seen) ?? [0, this.model.length];
      await this.saved({
        region: widen(this.model, block),
        counts,
        why: 'typed text is saved where the caret is',
      });
      this.caret = await this.caretNow(null);
    }
  }

  /**
   * Keys were pressed with a picture selected (letters, and the Backspaces that take them back):
   * the page said that nothing was typed, the picture is still there and still selected, and the
   * file is as it was.
   */
  private async refusedOnPicture(what: string) {
    const said = (await this.page.locator(SAID).textContent()) ?? '';
    if (
      !/^(Press Enter to edit .+\. Pictures are edited with Enter: nothing was typed\.|Nothing was typed on .+, so Backspace deleted nothing\. Pictures are edited with Enter\.)$/.test(
        said,
      )
    )
      throw new Broken(
        'saved file',
        `${what} are refused, but the page did not say so: it says "${said}"`,
      );
    await this.saved({ exact: [this.model] }, `${what} change nothing`);
    if (!(await caretSeen(this.page)).selectedPicture)
      throw new Broken('caret', `after ${what} the picture is not selected any more`);
    this.caret = null;
  }

  /**
   * A burst: letters, then Backspaces, 20 to 50 ms a key (two agents saw keys of such a run not
   * applied under load). The page's text and the saved file must both be the model, within a
   * generous wait.
   */
  async burst(typed: number, back: number, delay: number) {
    const seen = await caretSeen(this.page);
    if (seen.box) return `the box "${seen.box}" has the keyboard`;
    if (!seen.inText) return 'the keyboard is not in the text';
    const n = ++this.n;
    const text = BURST(n, typed);
    const kept = text.slice(0, text.length - back);
    await this.page.keyboard.type(text, { delay });
    for (let i = 0; i < back; i++) await this.page.keyboard.press('Backspace', { delay });
    // On a selected picture: the letters are refused, and so are the Backspaces that take them
    // back (never more of them than letters). Seed 6: they deleted the figure, the table before
    // it and the end of the paragraph before that.
    if (seen.selectedPicture)
      return this.refusedOnPicture('a burst of keys and Backspaces on a selected picture');
    const c = this.caret;
    if (c && 'at' in c) {
      const at = c.at;
      const want = this.model.slice(0, at) + kept + this.model.slice(at);
      await this.saved({ exact: [want] }, 'a burst of keys is saved as typed', 30_000);
      this.caret = { at: at + kept.length };
    } else {
      const block = blockSeen(this.model, seen) ?? [0, this.model.length];
      await this.saved(
        {
          region: widen(this.model, block),
          counts: { [`zq${n}`]: 1 },
          why: 'a burst of keys is saved where the caret is',
        },
        '',
        30_000,
      );
      this.caret = await this.caretNow(null);
    }
    // The page shows what was kept, just before the caret.
    const now = await caretSeen(this.page);
    const norm = (t: string) => t.replace(/\s+/g, ' ').trimEnd();
    if (!norm(now.before).endsWith(norm(kept).trim().slice(-12)))
      throw new Broken(
        'page',
        `after a burst the page shows "…${now.before.slice(-30)}|" before the caret; the model has "…${kept.slice(-12)}" there`,
      );
  }

  /** The strings typed text adds (and the escapes it does not), each by how many. */
  private counts(saved: string): Record<string, number> {
    const out: Record<string, number> = {};
    for (const w of saved.match(/zq\d+|x_\{\d+\}|g_\{\d+\}|\^\{\d+\}/g) ?? []) out[w] = 1;
    for (const e of ESCAPES) out[e] = count(saved, e);
    return out;
  }

  async key(key: Key, n: number) {
    const seen = await caretSeen(this.page);
    if (seen.box) return `the box "${seen.box}" has the keyboard`;
    if (!seen.inText && !seen.selectedNode) return 'the keyboard is not in the text';
    for (let i = 0; i < n; i++) {
      const c = this.caret && 'at' in this.caret ? this.caret.at : null;
      const now = i ? await caretSeen(this.page) : seen;
      const m = this.model;
      await this.page.keyboard.press(key);
      if (key === 'Enter') {
        // (In a heading, Enter opens a paragraph above it at its start, and elsewhere in it may do
        // nothing: not modelled to the byte.)
        if (
          c !== null &&
          !now.selectedNode &&
          now.tag === 'p' &&
          (!now.before.trim() || !now.after.trim())
        ) {
          // At a paragraph's start or end, Enter opens a paragraph before or after it, which is
          // not in the paper until something is typed in it: the file is as it was.
          await this.saved(
            { exact: [m] },
            'Enter at the start or end of a paragraph opens a paragraph and leaves the file as it is',
          );
          this.caret = null;
        } else if (c !== null && !now.selectedNode && now.tag === 'p') {
          await this.saved(
            { exact: [m.slice(0, c) + '\n\n' + m.slice(c)] },
            'Enter splits the paragraph at the caret',
          );
          let at = c + 2;
          while (this.model[at] === ' ') at++;
          this.caret = { at };
        } else {
          const block = blockSeen(m, now) ?? [0, m.length];
          await this.saved({
            region: widen(m, block),
            counts: {},
            why: 'Enter acts where the caret is',
            maxDelete: now.selectedNode ? undefined : 0,
          });
          this.caret = await this.caretNow(null);
        }
      } else if (key === 'Backspace' || key === 'Delete') {
        const back = key === 'Backspace';
        // Beside an atom (a formula, a footnote, a picture) the first press selects it and says
        // so, and deletes nothing (G1-F25 for formulas; G1-INV for every atom).
        if (!now.selectedNode && (await caretSeen(this.page)).selectedNode) {
          const said = (await this.page.locator(SAID).textContent()) ?? '';
          if (!new RegExp(` selected; ${key} again to delete it\\.$`).test(said))
            throw new Broken(
              'one key',
              `${key} selected what is beside the caret and the page did not say so: it says "${said}"`,
            );
          await this.saved({ exact: [m] }, `${key} beside an atom selects it and deletes nothing`);
          this.caret = null;
          continue;
        }
        const ch = c === null ? undefined : m[back ? c - 1 : c];
        if (c !== null && !now.selectedNode && ch !== undefined && PLAIN.test(ch) && ch !== ' ') {
          const want = back ? m.slice(0, c - 1) + m.slice(c) : m.slice(0, c) + m.slice(c + 1);
          await this.saved(
            { exact: [want] },
            `${key} deletes the character ${back ? 'before' : 'after'} the caret`,
          );
          this.caret = { at: back ? c - 1 : c };
        } else {
          const block = c !== null ? around(m, c) : (blockSeen(m, now) ?? [0, m.length]);
          await this.saved({
            region: widen(m, block),
            counts: {},
            why: `${key} acts next to the caret`,
            // One key deletes a character (or the blank line between two paragraphs, or a
            // character's escape), or what was selected: never a formula or a picture unselected.
            maxDelete: now.selectedNode || !now.collapsed ? undefined : 3,
          });
          // A whole atom that went (a formula, a footnote, a picture: it was selected) is said.
          const lost = deleted(m, this.model);
          if (now.selectedNode && lost.length > 3) {
            const said = (await this.page.locator(SAID).textContent()) ?? '';
            if (!/ deleted\. Undo brings it back\.$/.test(said))
              throw new Broken(
                'one key',
                `${key} deleted ${JSON.stringify(lost.slice(0, 60))} and the page did not say so: it says "${said}"`,
              );
          }
          this.caret = await this.caretNow(null);
        }
      } else {
        // A move: the file is as it was; where the caret went is read from the page.
        await this.saved({ exact: [m] }, `${key} moves the caret and changes nothing`);
        const was = this.caret;
        this.caret = await this.caretNow(null);
        if (key === 'ArrowLeft' && was && 'at' in was && this.caret === null) {
          // Into a formula's box: ← from just after it opens it (G1-F17).
          if ((await caretSeen(this.page)).box === 'LaTeX of formula') {
            // The caret was just after it.
            this.caret = was;
            return this.formulaOpened('ArrowLeft');
          }
        }
        if (key === 'End') await this.wholeWord();
      }
    }
  }

  /** After End, the caret is not inside a word (keyboard-sr: End on a hyphenated line split it). */
  private async wholeWord() {
    const seen = await caretSeen(this.page);
    if (!seen.inText || !seen.collapsed) return;
    if (/[A-Za-z]$/.test(seen.before) && /^[A-Za-z]/.test(seen.after))
      throw new Broken(
        'caret',
        `End left the caret inside a word: "…${seen.before.slice(-20)}|${seen.after.slice(0, 20)}…"`,
      );
  }

  /** A formula's box was opened (by ← from just after it): which formula, and its LaTeX. */
  private async formulaOpened(how: string) {
    const field = this.page.getByRole('textbox', { name: 'LaTeX of formula' });
    const shown = await field.inputValue();
    const at = this.caret && 'at' in this.caret ? this.caret.at : -1;
    if (at > 0 && this.model[at - 1] === '$') {
      // The formula that ends just before the caret: its LaTeX as saved, and in the box either
      // that or the draft kept beside it when it was left with an edit refused (G1-F25: parked).
      const start = this.model.lastIndexOf('$', at - 2);
      const latex = this.model.slice(start + 1, at - 1);
      this.formula = { start, end: at, latex, draft: shown };
      this.caret = null;
      return;
    }
    // Else the `$…$` in the model that holds this LaTeX, once.
    const end = this.model.indexOf(`$${shown}$`);
    if (end < 0 || this.model.indexOf(`$${shown}$`, end + 1) >= 0)
      throw new Broken(
        'step',
        `${how} opened a formula with "${shown}", not one the saved file has once`,
      );
    this.formula = { start: end, end: end + shown.length + 2, latex: shown, draft: shown };
    this.caret = null;
  }

  async openFormula(anchor: string) {
    const skip = await this.click(anchor);
    if (skip) return skip;
    if (!this.caret || !('at' in this.caret)) return `"${anchor}" has no text caret`;
    const at = this.caret.at - anchor.length;
    // Back over the plain text between the formula and the word, then ← into the formula.
    let k = at;
    while (k > 0 && PLAIN.test(this.model[k - 1]!)) k--;
    if (this.model[k - 1] !== '$') return `no formula just before "${anchor}"`;
    for (let i = 0; i < anchor.length + (at - k); i++) await this.page.keyboard.press('ArrowLeft');
    // The caret is just after the formula, before the plain text and the word.
    const tail = flat(this.model.slice(k, at + anchor.length));
    const seen = await caretSeen(this.page);
    if (
      !seen.inText ||
      (!seen.after.startsWith(tail.replace(/^ /, '')) && !seen.after.startsWith(tail))
    )
      throw new Broken(
        'caret',
        `← ×${anchor.length + (at - k)} from just after "${anchor}" should be just after the formula, before "${tail}"; it is ${seen.inText ? `at "…${seen.before.slice(-24)}|${seen.after.slice(0, 24)}…"` : seen.selectedNode ? 'on a picture' : `out of the text (${seen.box ?? 'nothing focused'})`}`,
      );
    this.caret = { at: k };
    await this.page.keyboard.press('ArrowLeft');
    const field = this.page.getByRole('textbox', { name: 'LaTeX of formula' });
    await expect(field, '← from just after a formula opens it').toBeFocused({ timeout: 5000 });
    await this.formulaOpened('←');
  }

  async editFormula(how: 'valid' | 'break') {
    const f = this.formula;
    if (!f) return 'no formula is open';
    const field = this.page.getByRole('textbox', { name: 'LaTeX of formula' });
    if (!(await field.evaluate((e) => e === document.activeElement)))
      return 'the formula box does not have the keyboard';
    await this.page.keyboard.press('End');
    if (how === 'valid') {
      await this.page.keyboard.type('+1', { delay: 80 });
      f.draft += '+1';
    } else {
      const brace = f.draft.lastIndexOf('}');
      if (brace < 0) {
        await this.page.keyboard.type('^{', { delay: 80 });
        f.draft += '^{';
      } else {
        for (let i = 0; i < f.draft.length - brace - 1; i++)
          await this.page.keyboard.press('ArrowLeft');
        await this.page.keyboard.press('Backspace');
        f.draft = f.draft.slice(0, brace) + f.draft.slice(brace + 1);
      }
    }
    await expect(field, 'the box holds the draft as typed').toHaveValue(f.draft);
  }

  async leave(how: 'click' | 'Escape', anchor: string) {
    if (!this.formula) return how === 'click' ? this.click(anchor) : 'no formula is open';
    if (how === 'click') return this.click(anchor);
    await this.page.keyboard.press('Escape');
    // Escape closes the box, or keeps it open with an invalid draft and says why.
    await expect(this.page.getByRole('textbox', { name: 'LaTeX of formula' }))
      .toBeHidden({ timeout: 3000 })
      .catch(() => {});
    const f = this.formula;
    await this.leftFormula('Escape');
    if (!this.formula && valid(f.draft)) {
      // Escape keeps a valid edit, and the caret is just after the formula.
      this.caret = { at: f.start + f.draft.length + 2 };
    } else this.caret = await this.caretNow(null);
  }

  async picture(env: 'table' | 'figure', then: 'Enter-Escape' | 'Escape' | 'none') {
    const pic = this.page.locator(`${GALLEY} > [data-crop="${env}"] canvas.pg-hard-crop`).first();
    if (!(await pic.count())) return `no ${env} picture is drawn`;
    await pic.scrollIntoViewIfNeeded();
    const box = (await pic.boundingBox())!;
    await this.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await this.leftFormula('a click on a picture');
    await expect(
      this.page.locator(`${GALLEY} > .ProseMirror-selectednode[data-crop="${env}"]`),
      `a click on the ${env}'s picture selects it`,
    ).toHaveCount(1);
    if (then !== 'none') {
      // A second click on a picture a click selected opens its LaTeX, as Enter does (G1-F16):
      // then it is open already, and an Enter would be typed into it.
      const opened = await this.page
        .getByRole('textbox', { name: /^LaTeX of (Table|Figure)/ })
        .count();
      if (then === 'Enter-Escape') {
        if (!opened) await this.page.keyboard.press('Enter');
        await expect(
          this.page.getByRole('textbox', { name: /^LaTeX of (Table|Figure)/ }),
        ).toBeFocused();
      }
      await this.page.keyboard.press('Escape');
      await expect(
        this.page.getByRole('textbox', { name: /^LaTeX of (Table|Figure)/ }),
      ).toHaveCount(0);
      // Escape gives the keyboard back to the text (G1-F16, G1-F17).
      await expect
        .poll(async () => (await caretSeen(this.page)).inText, {
          message: 'the keyboard is back in the text',
          timeout: 5000,
        })
        .toBe(true)
        .catch(() => {
          throw new Broken(
            'caret',
            `after ${then.replace('-', ', ')} on the ${env}'s picture the keyboard is not in the text`,
          );
        });
    }
    await this.saved(
      { exact: [this.model] },
      `a click${then === 'none' ? '' : `, ${then}`} on a picture changes nothing`,
    );
    this.caret = await this.caretNow(null);
  }

  async insert(what: Insert, via: 'toolbar' | 'shortcut', cancel?: 'Escape' | 'Cancel') {
    const page = this.page;
    const seen = await caretSeen(page);
    const inFormula = seen.box === 'LaTeX of formula';
    if (seen.box && !inFormula) return `the box "${seen.box}" has the keyboard`;
    if (!seen.inText && !inFormula && !seen.selectedNode) return 'the keyboard is not in the text';
    const selectedCitation =
      what === 'Citation' && seen.selectedNode
        ? await page
            .locator(`${GALLEY} .pw-cite.ProseMirror-selectednode`)
            .evaluateAll((nodes) => (nodes.length === 1 ? nodes[0]!.getAttribute('title') : null))
        : null;
    const title = {
      Equation: 'Insert an equation',
      Citation: 'Insert a citation',
      Table: 'Insert a table',
      Footnote: 'Insert a footnote',
    }[what];
    const keys = {
      Equation: ['ControlOrMeta+Shift+E', 'Alt+='],
      Citation: ['ControlOrMeta+Alt+K', 'Alt+c'],
      Table: ['ControlOrMeta+Alt+T'],
      Footnote: ['ControlOrMeta+Alt+F'],
    }[what];
    if (via === 'toolbar') {
      const button = page
        .getByRole('toolbar', { name: 'Editor tools' })
        .getByRole('button', { name: what, exact: true });
      await button.scrollIntoViewIfNeeded();
      const at = (await button.boundingBox())!;
      await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
    } else await page.keyboard.press(keys[this.n % keys.length]!);
    const box = page.getByRole('dialog', { name: title });
    const opened = await box
      .waitFor({ state: 'visible', timeout: 5000 })
      .then(() => true)
      .catch(() => false);
    const f = this.formula;
    if (seen.selectedPicture) {
      // A selected picture has no caret, so no place for an insert: refused, as typed keys are,
      // and the toolbar says how (G1-INV: a footnote went in at the start of the paragraph after
      // the figure, where no caret was drawn).
      if (opened)
        throw new Broken(
          'saved file',
          `${what} was offered with a picture selected, where no caret is drawn`,
        );
      await expect(
        page.locator(NOTE),
        `${what} on a selected picture is refused in words`,
      ).toHaveText('Put the caret in the text where it should go, then try again.');
      await this.saved({ exact: [this.model] }, `${what} refused changes nothing`);
      return;
    }
    if (!opened) {
      // Refused (and said): nothing changes.
      await this.saved({ exact: [this.model] }, `${what} refused changes nothing`);
      if (f && !inFormula) this.formula = null;
      return;
    }
    if (cancel) {
      if (cancel === 'Escape') await page.keyboard.press('Escape');
      else await box.getByRole('button', { name: 'Cancel' }).click();
      await expect(box).toBeHidden();
      await this.saved({ exact: [this.model] }, `${what} cancelled changes nothing`);
      // The caret is back in the text where it was (G1-F17, G1-F25).
      if (seen.inText) {
        const now = await caretSeen(page);
        if (!now.inText || now.before !== seen.before || now.after !== seen.after)
          throw new Broken(
            'caret',
            `after ${what} cancelled by ${cancel} the caret is ${now.inText ? `at "…${now.before.slice(-24)}|${now.after.slice(0, 24)}…"` : `not in the text (${now.box ?? 'no box'})`}, it was at "…${seen.before.slice(-24)}|${seen.after.slice(0, 24)}…"`,
          );
      }
      return;
    }
    const n = ++this.n;
    let text: string;
    let isBlock = false;
    if (what === 'Equation') {
      await expect(box.getByLabel('In the line')).toBeChecked();
      await box.getByLabel('LaTeX').fill(`q_{${n}}`);
      await box.getByRole('button', { name: 'Insert' }).click();
      text = `$q_{${n}}$`;
    } else if (what === 'Citation') {
      await box.getByLabel(/^Find an entry/).fill('knuth');
      await expect(box.getByRole('option')).toHaveText([/^knuth1984: /]);
      await page.keyboard.press('Enter');
      text = '\\cite{knuth1984}';
    } else if (what === 'Footnote') {
      await box.getByLabel('Text').fill(`note zq${n}`);
      await page.keyboard.press('Enter');
      text = `\\footnote{note zq${n}}`;
    } else {
      await box.getByLabel('Caption').fill(`Tally zq${n}.`);
      await box.getByRole('button', { name: 'Insert' }).click();
      isBlock = true;
      text = TABLE(n);
    }
    await expect(box).toBeHidden({ timeout: 10_000 });
    const m = this.model;
    // An insert over a selected citation replaces it. Choosing that same citation keeps its bytes.
    if (selectedCitation === text) {
      await expect(page.locator(NOTE)).toHaveText('Citation inserted.');
      await this.saved(
        { exact: [m] },
        'replacing the selected citation with itself changes nothing',
      );
      this.caret = await this.caretNow(null);
      return;
    }
    const c = this.caret && 'at' in this.caret && !f && !seen.selectedNode ? this.caret.at : null;
    if (c !== null) {
      if (isBlock) {
        const [, end] = blockOf(m, c);
        await this.saved(
          { exact: [m.slice(0, end) + `\n\n${text}` + m.slice(end)] },
          `the ${what} goes in after the caret's paragraph`,
        );
        this.caret = { newPara: end + 2 + text.length };
      } else {
        await this.saved(
          { exact: [m.slice(0, c) + text + m.slice(c)] },
          `the ${what} goes in at the caret`,
        );
        this.caret = { at: c + text.length };
      }
    } else {
      // From an open formula (it goes in after that formula, G1-F25) or an unknown caret: in the
      // blocks around it.
      const block = f ? around(m, f.start) : (blockSeen(m, seen) ?? [0, m.length]);
      await this.saved({
        region: widen(m, block),
        counts: { [text]: 1 },
        why: `the ${what} goes in where the caret is`,
      });
      this.formula = null;
      this.caret = await this.caretNow(null);
    }
    // A table never goes inside something left open: the block before it closes every brace it
    // opens (a table put in with the caret in a heading went inside `\section{…}`, and the build failed).
    const at = this.model.indexOf(text);
    const [from] = blockOf(this.model, Math.max(0, at - (isBlock ? 3 : 0)));
    const head = this.model
      .slice(from, isBlock ? Math.max(from, at - 2) : at)
      .replace(/\$[^$]*\$/g, '');
    if (isBlock && !valid(head))
      throw new Broken(
        'saved file',
        `the ${what} went in inside an open brace: “${head.slice(-60)}” before it`,
      );
  }

  // -------------------------------------------------------------- The co-author

  private async other(): Promise<Coauthor> {
    if (this.coauthor) return this.coauthor;
    const b = await person(this.browser, `${this.name}-co`);
    await b.page.setViewportSize({ width: 1280, height: 900 });
    const back = this.page.url();
    await inviteAndJoin(this.page, b.page, b.email, 'editor');
    await this.page.goto(back);
    await expect(this.page.locator(GALLEY)).toContainText('Gannet', { timeout: 60_000 });
    await this.page.evaluate(() => document.fonts.ready.then(() => null));
    // The reopened page first draws a citation as its key and redraws the line when the build's
    // printed label arrives; a click measured before that lands on the wrong word.
    await atRest(this.page);
    this.caret = null;
    this.formula = null;
    // The page was opened again: the caret is put back after the word last clicked.
    for (const anchor of [this.lastAnchor, ...ANCHORS])
      if (anchor && !(await this.click(anchor))) break;
    await showSource(b.page);
    await expect(b.page.locator(SOURCE)).toContainText('Gannet');
    this.coauthor = { page: b.page, context: b.page.context() };
    return this.coauthor;
  }

  /** The co-author's caret in Source just after `at` characters. */
  private async coCaret(at: number) {
    const b = (await this.other()).page;
    await b.locator(SOURCE).evaluate((content, at) => {
      const view = (content as Element & { cmTile?: { root?: { view?: CM } } }).cmTile!.root!.view!;
      view.focus();
      view.dispatch({ selection: { anchor: at } });
    }, at);
    return b;
  }

  /** What the co-author does reaches the person's saved file and page. */
  private async coSaved(want: string, what: string) {
    await this.saved({ exact: [want] }, what);
  }

  async coType(anchor: string, text: string) {
    const at = this.model.indexOf(anchor);
    if (at < 0 || this.model.indexOf(anchor, at + 1) >= 0)
      return `"${anchor}" is not in the text once`;
    const opened = !this.coauthor;
    const b = await this.coCaret(at + anchor.length);
    if (opened) await this.saved({ exact: [this.model] }, 'the co-author joining changes nothing');
    const where = at + anchor.length;
    await b.keyboard.type(text, { delay: 40 });
    await this.coSaved(
      this.model.slice(0, where) + text + this.model.slice(where),
      "the co-author's typing is saved where it was typed",
    );
    await expect(this.page.locator(GALLEY), "the co-author's words reach the page").toContainText(
      text.trim(),
      { timeout: 15_000 },
    );
    this.caret = opened ? null : rebaseCaret(this.caret, where, text.length);
  }

  async breakBuild(anchor: string) {
    if (this.stray !== null) return 'the build is broken already';
    const last = (await builds(this.page)).latest;
    const skip = await this.coType(anchor, '}');
    if (skip) return skip;
    this.stray = this.model.indexOf(`${anchor}}`) + anchor.length;
    this.strayAfter = anchor;
    await expect
      .poll(
        async () => {
          const b = (await builds(this.page)).latest;
          return b && b.id !== last?.id && !b.stale ? b.status : 'waiting';
        },
        { message: 'the build of the stray brace fails', timeout: 180_000, intervals: [500] },
      )
      .toBe('failed');
    this.lastBuild = last?.id ?? '';
    await expect(this.page.locator(STATUS)).toHaveText(this.failedWords(), {
      timeout: 60_000,
    });
    await expect(this.page.locator(VIEW)).toHaveAttribute('data-pending', 'false', {
      timeout: 30_000,
    });
  }

  /**
   * What the status says of the build the stray brace broke: its first error, TeX's, at the line
   * the brace is on in the text as it is now (G1-F31: a failed build names its first error).
   */
  failedWords() {
    const at = this.model.indexOf(`${this.strayAfter}}`) + this.strayAfter.length;
    const line = this.model.slice(0, at).split('\n').length;
    return `The last build failed: Too many }'s (main.tex, line ${line}).`;
  }

  async fixBuild() {
    if (this.stray === null) return 'the build is not broken';
    // Where it is now: just after the word it was typed after (the text may have moved since).
    const word = this.model.indexOf(`${this.strayAfter}}`);
    const at = word < 0 ? -1 : word + this.strayAfter.length;
    if (at < 0) return 'the stray brace is no longer just after its word';
    const b = await this.coCaret(at + 1);
    await b.keyboard.press('Backspace');
    this.stray = null;
    await this.coSaved(
      this.model.slice(0, at) + this.model.slice(at + 1),
      'the stray brace deleted is saved',
    );
    this.caret = rebaseCaret(this.caret, at, -1);
  }

  // -------------------------------------------------------------- Checks

  /** After a broken invariant, to go on: the file as saved is the model, the caret unknown. */
  async resync() {
    if ((await caretSeen(this.page)).box) await this.page.keyboard.press('Escape');
    await this.page.keyboard.press('Escape');
    this.formula = null;
    this.caret = null;
    await expect
      .poll(async () => (await savedText(this.pool, this.page)) === (await held(this.page)), {
        timeout: 20_000,
      })
      .toBe(true)
      .catch(() => {});
    this.model = (await savedText(this.pool, this.page)) ?? this.model;
  }

  /**
   * Invariant 1 (and 5): the saved file is what the step should have left. Waits until the
   * export holds what the editor holds and that meets `want`, or says why it does not.
   */
  async saved(want: Expect, what = '', timeout?: number) {
    let last = '';
    let editorHeld: string | null = '';
    let why = 'what is saved is not what the editor holds yet';
    const ok = await expect
      .poll(
        async () => {
          const [file, editor] = await Promise.all([
            savedText(this.pool, this.page),
            held(this.page),
          ]);
          if (file === null) return (why = 'nothing is saved yet');
          last = file;
          editorHeld = editor;
          if (file !== editor) return (why = 'what is saved is not what the editor holds yet');
          return (why = this.meets(file, want));
        },
        { timeout: timeout ?? ('exact' in want ? 12_000 : 8_000), intervals: [250, 500, 1000] },
      )
      .toBe('')
      .then(() => true)
      .catch(() => false);
    if (!ok) {
      const kind = why.startsWith('one key') ? 'one key' : 'saved file';
      throw new Broken(
        kind,
        `${what || ('why' in want ? want.why : '')}: ${why}\n${'exact' in want ? diff(want.exact[0]!, last) : diff(this.model, last)}${
          editorHeld !== last && editorHeld !== null
            ? `\nThe editor holds${'exact' in want && want.exact.includes(editorHeld) ? ' the model' : ''}:\n${diff(last, editorHeld)}`
            : ''
        }`,
      );
    }
    this.model = last;
  }

  /** '' if `file` meets `want`, else why not. */
  private meets(file: string, want: Expect): string {
    if ('exact' in want) return want.exact.includes(file) ? '' : 'the saved file is not the model';
    const m = this.model;
    const [from, to] = want.region;
    if (!file.startsWith(m.slice(0, from)))
      return `a byte before the block acted in changed (at ${firstDiff(m, file)})`;
    if (!file.endsWith(m.slice(to)))
      return `a byte after the block acted in changed (${m.length - to} bytes after it)`;
    for (const e of ESCAPES) {
      const d = count(file, e) - count(m, e);
      if (d > (want.counts[e] ?? 0)) return `${d} new "${e}": LaTeX typed was escaped`;
    }
    for (const [s, d] of Object.entries(want.counts)) {
      if (ESCAPES.includes(s)) continue;
      const got = count(file, s) - count(m, s);
      if (got !== d)
        return `"${s}" is in the file ${count(file, s)} times, ${count(m, s) + d} expected`;
    }
    if (want.maxDelete !== undefined) {
      const lost = deleted(m, file);
      if (lost.length > want.maxDelete)
        return `one key deleted ${lost.length} bytes that were not selected: ${JSON.stringify(lost.slice(0, 80))}`;
    }
    return '';
  }

  /** Invariant 2: once the page has laid out what it has, no row of text is under a picture. */
  async pictures(when: string) {
    const settled = await this.page
      .locator(VIEW)
      .evaluate((v) => v.getAttribute('data-pending') === 'false')
      .catch(() => false);
    if (!settled) {
      const ok = await expect(this.page.locator(VIEW))
        .toHaveAttribute('data-pending', 'false', { timeout: 10_000 })
        .then(() => true)
        .catch(() => false);
      if (!ok) return;
    }
    const things = await drawn(this.page);
    const under = covered(things);
    if (under.length) {
      // The first row hidden, in the window, for the picture taken of the failure.
      const row = things.find((t) => t.kind === 'row' && t.text === under[0]!.row)!;
      await this.page.evaluate(
        ({ view, sheet, top }) => {
          const el = document.querySelector(`${view} .pg-sheet[data-page="${sheet}"]`);
          el?.scrollIntoView({ block: 'start' });
          scrollBy(0, (top * 96) / 72 - 200);
          for (let e = el?.parentElement; e; e = e.parentElement)
            if (
              e.scrollHeight > e.clientHeight &&
              /(auto|scroll)/.test(getComputedStyle(e).overflowY)
            )
              e.scrollTop += (top * 96) / 72 - 200;
        },
        { view: VIEW, sheet: row.sheet, top: row.top },
      );
      throw new Broken(
        'covered',
        `after "${when}": ${under.map((c) => `page ${c.sheet}: “${c.row.slice(0, 60)}” is under the ${c.picture} picture by ${c.over.toFixed(1)} pt`).join('; ')}`,
      );
    }
  }

  /** Invariant 3: "Matches the PDF" only where the fidelity measures find no difference. */
  async honest(when: string, atRest = false): Promise<string> {
    const words =
      (await this.page
        .locator(STATUS)
        .textContent()
        .catch(() => '')) ?? '';
    if (!words.startsWith('Matches the PDF')) {
      if (atRest && this.stray !== null)
        await expect(this.page.locator(STATUS), 'a failed build is said').toHaveText(
          this.failedWords(),
        );
      return words;
    }
    const build = (await this.page.locator(ROOT).getAttribute('data-settled')) ?? '';
    if (!build)
      throw new Broken('matches', `after "${when}": "Matches the PDF" with no build settled on`);
    const latest = (await builds(this.page)).latest;
    const held = await exported(this.page);
    const problems: string[] = [];
    if (latest?.id !== build)
      problems.push(`the page is settled on ${build}, the latest build is ${latest?.id}`);
    if (latest?.status !== 'succeeded') problems.push(`the latest build ${latest?.status}`);
    if (held !== this.model) problems.push('the saved file is not the text on the page');
    if (!this.pdfs.has(build)) {
      await mapBuilds();
      this.pdfs.set(build, await pdfSide(this.page, build));
    }
    const side = await pageSide(this.page);
    const m = measure(this.pdfs.get(build)!, side);
    problems.push(...differences(m));
    if (m.found < m.exact) {
      // Which: the paragraphs of the PDF that no drawn block was matched to, by their first line.
      const pdf = this.pdfs.get(build)!;
      const match = matchBlocks(pdf.blocks, side.blocks);
      const lost = pdf.blocks.filter((_, b) => match[b]! < 0).map((b) => b.lines[0]!);
      problems.push(
        `not found: ${lost.map((l) => `“${l.text.slice(0, 50)}” (page ${l.page})`).join(', ')}`,
      );
    }
    if ((m.dyMax ?? 0) > TOLERANCE_PT || (m.dxMax ?? 0) > TOLERANCE_PT)
      problems.push(`the furthest: ${worstLine(this.pdfs.get(build)!, side)}`);
    const under = covered(await drawn(this.page));
    if (under.length) problems.push(`${under.length} rows of text under a picture`);
    // Said again after the measure: a status that changed meanwhile was not a claim.
    const still = (await this.page.locator(STATUS).textContent()) ?? '';
    if (problems.length && still.startsWith('Matches the PDF'))
      throw new Broken(
        'matches',
        `after "${when}" the status says "Matches the PDF", but ${problems.join('; ')}`,
      );
    return still;
  }
}

/** The blocks around `block`: one more on each side (a key at a block's edge acts on both). */
function widen(text: string, [s, e]: [number, number]): [number, number] {
  return [blockOf(text, Math.max(0, s - 3))[0], blockOf(text, Math.min(text.length, e + 2))[1]];
}
/** The blocks of the span changed so far, widened. */
const around2 = (text: string, [lo, hi]: [number, number]): [number, number] =>
  widen(text, [
    blockOf(text, Math.min(lo, text.length))[0],
    blockOf(text, Math.min(hi, text.length))[1],
  ]);

const firstDiff = (a: string, b: string) => {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return `offset ${i}: ${JSON.stringify(a.slice(i, i + 30))} became ${JSON.stringify(b.slice(i, i + 30))}`;
};

/** The bytes of `a` that are not in `b`, where `b` is `a` with one stretch replaced. */
function deleted(a: string, b: string) {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  let j = 0;
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  return a.slice(i, a.length - j);
}

/** Whether a formula's LaTeX is whole: its braces balance and it does not end in `^` or `_`. */
function valid(latex: string) {
  let depth = 0;
  for (let i = 0; i < latex.length; i++) {
    if (latex[i] === '\\') i++;
    else if (latex[i] === '{') depth++;
    else if (latex[i] === '}' && --depth < 0) return false;
  }
  return depth === 0 && !/[\^_]$/.test(latex);
}

/** The table the Table window inserts with the caption "Tally zqN." (Tools.tsx FloatBox). */
export const TABLE = (n: number) =>
  [
    '\\begin{table}[t]',
    '  \\centering',
    `  \\caption{Tally zq${n}.}`,
    `  \\label{tab:tally-zq${n}}`,
    '  \\begin{tabular}{lll}',
    '    \\hline',
    '    Column 1 & Column 2 & Column 3 \\\\',
    '    \\hline',
    '     &  &  \\\\',
    '     &  &  \\\\',
    '    \\hline',
    '  \\end{tabular}',
    '\\end{table}',
  ].join('\n');

// ------------------------------------------------------------------ Running and shrinking

/** A broken invariant: at which step, which, and what was seen. */
export type Found = { at: number; invariant: Invariant; message: string };
export type Outcome =
  { ok: true; log: Done[]; more: Found[] } | ({ ok: false; log: Done[]; more: Found[] } & Found);

/**
 * Run `steps` on a fresh paper; stop at the first broken invariant, or (`goOn`, to look for more
 * than one) take the file as it is saved as the model from there and go on.
 */
export async function runSteps(
  browser: Browser,
  name: string,
  paper: Paper,
  steps: Step[],
  goOn = false,
  /** Look only for this invariant: others broken on the way are gone on from. */
  only?: Invariant,
): Promise<Outcome> {
  const s = await Session.open(browser, name, paper);
  const found: Found[] = [];
  try {
    for (let i = 0; i < steps.length; i++) {
      try {
        await s.step(steps[i]!);
      } catch (err) {
        const e =
          err instanceof Broken
            ? err
            : new Broken('step', (err as Error).message.split('\n').slice(0, 12).join('\n'));
        if (s.log.length === i) s.log.push({ step: steps[i]!, said: describe(steps[i]!) });
        if (only && e.invariant !== only) {
          await s.resync();
          continue;
        }
        await s.page
          .screenshot({ path: `test-results/invariants-${name}-${found.length}.png` })
          .catch(() => {});
        // (Going on, the same failure seen again at a later step is said once.)
        const first = e.message.split('\n')[0]!.replace(/^.*?: (?=page|one key|the saved)/, '');
        if (!found.some((f) => f.message.split('\n')[0]!.includes(first)))
          found.push({ at: i, invariant: e.invariant, message: e.message });
        if (!goOn) break;
        await s.resync();
      }
    }
    const [first, ...more] = found;
    return first ? { ok: false, ...first, log: s.log, more } : { ok: true, log: s.log, more };
  } finally {
    await s.close();
  }
}

/**
 * The shortest session found, within `tries` fresh papers, that still breaks `invariant`: the
 * steps up to the failing one, then without chunks of them (halves, quarters, … single steps).
 */
export async function shrink(
  browser: Browser,
  name: string,
  paper: Paper,
  steps: Step[],
  invariant: Invariant,
  tries: number,
  say: (line: string) => void,
  only?: Invariant,
): Promise<{ steps: Step[]; message: string }> {
  let best: Step[];
  let message: string;
  let n = 2;
  let attempt = 0;
  // First, the session as it failed, again: a failure it does not repeat is said, not shrunk.
  const again = await runSteps(browser, `${name}-s0`, paper, steps, false, only);
  say(`shrink try 0: the ${steps.length} steps again: ${again.ok ? 'passes' : again.invariant}`);
  if (again.ok || again.invariant !== invariant)
    return { steps, message: 'not repeated when the same steps were run again on a fresh paper' };
  message = again.message;
  best = steps.slice(0, again.at + 1).filter((_, k) => !again.log[k]?.skipped);
  while (best.length > 1 && attempt < tries) {
    const size = Math.ceil(best.length / n);
    let shrunk = false;
    for (let i = 0; i < best.length && attempt < tries; i += size) {
      // The first click stays: every session starts with the caret placed.
      const candidate = [
        best[0]!,
        ...best.slice(1).filter((_, k) => k + 1 < i || k + 1 >= i + size),
      ];
      if (candidate.length >= best.length) continue;
      attempt++;
      const out = await runSteps(browser, `${name}-s${attempt}`, paper, candidate, false, only);
      say(`shrink try ${attempt}: ${candidate.length} steps: ${out.ok ? 'passes' : out.invariant}`);
      if (!out.ok && out.invariant === invariant) {
        // Steps that were skipped did nothing: they are not part of the reproduction.
        best = candidate.slice(0, out.at + 1).filter((_, k) => !out.log[k]?.skipped);
        message = out.message;
        n = Math.max(n - 1, 2);
        shrunk = true;
        break;
      }
    }
    if (!shrunk) {
      if (size <= 1) break;
      n = Math.min(best.length, n * 2);
    }
  }
  return { steps: best, message };
}

/** A session as the report prints it: numbered steps, and the JSON to replay it. */
export function printed(seed: number, paper: Paper, steps: Step[]) {
  return [
    `seed ${seed}, paper "${paper}", ${steps.length} steps:`,
    ...steps.map((s, i) => `  ${String(i + 1).padStart(2)}. ${describe(s)}`),
    `replay: INVARIANTS_PAPER=${paper} INVARIANTS_REPLAY='${JSON.stringify(steps)}'`,
  ].join('\n');
}
