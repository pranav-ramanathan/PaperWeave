// The acceptance check of Pages (owner, 8 December: "a decent working product for any paper; slow
// is fine"). For every paper of research/pdf-edit/corpus2 and a small ICML-style paper, one test
// each:
//
// - the paper is imported as a ZIP of its folder and opens in Pages, on its root file;
// - once its first build has landed, in every `\section` the caret is put after a phrase of the
//   first prose sentence (tests/e2e/pages-accept.ts finds it in the source) and " ok" is typed;
// - (a) every saved file, as the paper's export gives it, is its original bytes with exactly
//   those insertions at the offsets the source says, and nothing else changed;
// - (b) the build of the edited paper succeeds.
//
// Each test prints its row (JSON) and writes it to test-results/accept/<paper>.json; all rows so
// far are gathered in test-results/accept.json. A paper Pages cannot handle yet is not hidden: its
// test is marked to fail, with the missing piece named, so it turns red ("expected to fail")
// when that piece lands, and the mark comes off. Every check of (a) holds for every paper.
//
// Slow by design: a paper's two builds and a click per section. Runs only where the web server
// was started with PAGES=1 (README.md, "Test slots").
import { expect, type Page, test } from '@playwright/test';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readZip } from '../../packages/server/src/archive';
import { atRest, clickAfter, keysArrive, person, run, signIn, typingSaved } from './helpers';
import { difference, folderFiles, inserted, plan, type Spot } from './pages-accept';
import { importZip, zipOf } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;
const STATUS = `${VIEW} .pg-status`;
const TYPED = ' ok';

const HERE = import.meta.dirname;
const CORPUS = join(HERE, '..', '..', 'research', 'pdf-edit', 'corpus2');
const RESULTS = join(HERE, '..', '..', 'test-results');

const P36 = 'multi-file: sections in \\input files are not drawn or edited in Pages (P36)';
const P15B = 'two columns: Pages lays out one column only (P15b)';

type Paper = { name: string; dir: string; root: string; kind: string; missing?: string };
const PAPERS: Paper[] = [
  {
    name: 'amortized-evidence',
    dir: join(CORPUS, 'amortized-evidence'),
    root: 'manuscript.tex',
    kind: 'amsart',
  },
  {
    name: 'copied-perturbed',
    dir: join(CORPUS, 'copied-perturbed'),
    root: 'main.tex',
    kind: 'acmart sigconf, two columns, sections in \\input files',
    missing: P36,
  },
  {
    name: 'iclr-main',
    dir: join(CORPUS, 'iclr-main'),
    root: 'main.tex',
    kind: 'article (ICLR style)',
  },
  {
    name: 'lind-jepa',
    dir: join(CORPUS, 'lind-jepa'),
    root: 'arxiv.tex',
    kind: 'article twocolumn, \\input in the body',
    missing: P15B,
  },
  {
    name: 'adenkf',
    dir: join(CORPUS, 'heldout', 'adenkf'),
    root: 'main.tex',
    kind: 'siamonline, \\input in the preamble',
  },
  {
    name: 'dawn-thermal',
    dir: join(CORPUS, 'heldout', 'dawn-thermal'),
    root: 'main.tex',
    kind: 'article twocolumn (CVPR style)',
    missing: P15B,
  },
  {
    name: 'icml',
    dir: join(HERE, '..', '..', 'fixtures', 'pages-accept', 'icml'),
    root: 'main.tex',
    kind: 'article twocolumn, ICML parts (no icml2026.sty)',
    missing: P15B,
  },
];

type Row = {
  paper: string;
  kind: string;
  expectedFailure: string | null;
  opened: boolean;
  sections: number;
  edited: number;
  notReached: string[];
  noPlainProse: string[];
  a: 'exact' | 'differs' | 'not checked';
  aDiffs: string[];
  b: string;
  status: string;
  seconds: number;
};

/** The row in test-results/accept/<paper>.json, and every row so far in test-results/accept.json. */
function record(row: Row) {
  console.log(JSON.stringify(row));
  const dir = join(RESULTS, 'accept');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${row.paper}.json`), JSON.stringify(row, null, 2));
  const rows = readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as Row);
  writeFileSync(join(RESULTS, 'accept.json'), JSON.stringify(rows, null, 2));
}

const projectOf = (page: Page) => /\/projects\/([0-9a-f-]{36})\//.exec(page.url())![1]!;

type Build = {
  id: string;
  status: string;
  stale: boolean;
  timedOut: boolean;
  diagnostics: { message?: string; file?: string; line?: number; severity?: string }[];
};
const latest = async (page: Page) =>
  (
    (await (await page.request.get(`/projects/${projectOf(page)}/builds`)).json()) as {
      latest: Build | null;
    }
  ).latest;

/** The newest build has finished, and it read the paper as it is now. */
async function built(page: Page): Promise<Build> {
  let last: Build | null = null;
  await expect
    .poll(
      async () => {
        last = await latest(page);
        if (!last) return 'no build';
        if (last.status === 'queued') return 'building';
        return last.stale ? 'stale' : 'done';
      },
      {
        message: 'a build of the paper as it is now has finished',
        timeout: 10 * 60_000,
        intervals: [1000],
      },
    )
    .toBe('done');
  return last!;
}

const said = (b: Build) => {
  if (b.status === 'succeeded') return 'succeeded';
  const e = b.diagnostics.find((d) => d.severity === 'error') ?? b.diagnostics[0];
  return `${b.status}${b.timedOut ? ' (timed out)' : ''}${e ? `: ${e.file ?? ''}${e.line ? `:${e.line}` : ''} ${e.message ?? ''}` : ''}`;
};

/** The text of the open file, as the editor bound to it holds it (hidden under Pages). */
const editorText = (page: Page) =>
  page.locator('.editor .source .cm-content').evaluate((content) => {
    type View = { state: { doc: { toString(): string } } };
    const view = (content as Element & { cmTile?: { root?: { view?: View } } }).cmTile?.root?.view;
    return view ? view.state.doc.toString() : null;
  });

/** How often a phrase is shown on the page. */
const shown = (page: Page, phrase: string) =>
  page.locator(GALLEY).evaluate((g, p) => (g.textContent ?? '').split(p).length - 1, phrase);

test.describe('Pages acceptance: any paper', () => {
  for (const paper of PAPERS) {
    test(paper.name, async ({ browser }) => {
      if (paper.missing) test.fail(true, paper.missing);
      // Two builds of a long paper on a loaded machine, and a click per section.
      test.setTimeout(30 * 60_000);
      const started = Date.now();
      const files = folderFiles(paper.dir);
      const original = new Map(files.map((f) => [f.path, f.bytes]));
      const sections = plan(files, paper.root);
      const row: Row = {
        paper: paper.name,
        kind: paper.kind,
        expectedFailure: paper.missing ?? null,
        opened: false,
        sections: sections.length,
        edited: 0,
        notReached: [],
        noPlainProse: sections.filter((s) => !s.spots.length).map((s) => s.title),
        a: 'not checked',
        aDiffs: [],
        b: 'not built',
        status: '',
        seconds: 0,
      };
      try {
        const { page, email } = await person(browser, `accept-${paper.name}`);
        await page.setViewportSize({ width: 1280, height: 900 });
        await page.goto('/sign-in');
        await signIn(page, email);
        await importZip(
          page,
          await zipOf(
            `Accept ${paper.name} ${run}`,
            files.map((f) => ({ path: f.path, text: f.bytes })),
          ),
        );
        await expect(page.getByRole('region', { name: /^Editor for/ })).toHaveAccessibleName(
          `Editor for ${paper.root}`,
        );
        await expect(page.locator(GALLEY)).not.toBeEmpty({ timeout: 120_000 });
        row.opened = true;

        // The first build lands and the page settles on it before the first click.
        await built(page);
        await atRest(page);

        // Each section: the first of its phrases shown once on the page, " ok" typed after it.
        const typed: Spot[] = [];
        for (const section of sections) {
          if (!section.spots.length) continue;
          let spot: Spot | undefined;
          for (const s of section.spots)
            if ((await shown(page, s.phrase)) === 1) {
              spot = s;
              break;
            }
          if (!spot) {
            row.notReached.push(`${section.title} (${section.file})`);
            continue;
          }
          await clickAfter(page, GALLEY, spot.phrase);
          await keysArrive(page, TYPED.length, () => page.keyboard.type(TYPED));
          typed.push(spot);
          row.edited++;
          if (spot.file !== paper.root) continue;
          // The key went where the caret was put: the open file is the original with every word
          // typed so far, each after its phrase. Else the rest would only pile up on the miss.
          const want = inserted(
            original.get(paper.root)!,
            typed.filter((t) => t.file === paper.root).map((t) => t.offset),
            TYPED,
          ).toString();
          const ok = await expect
            .poll(() => editorText(page), { timeout: 15_000 })
            .toBe(want)
            .then(() => true)
            .catch(() => false);
          if (!ok) {
            row.aDiffs.push(
              `after typing in "${section.title}" after "${spot.phrase}": ${difference(want, (await editorText(page)) ?? '')}`,
            );
            break;
          }
        }
        await typingSaved(page);

        // (a) The saved files: the original bytes, with exactly the words typed.
        const res = await page.request.get(`/projects/${projectOf(page)}/export`);
        expect(res.status()).toBe(200);
        const { entries } = await readZip(new Uint8Array(await res.body()));
        const saved = new Map(entries.map((e) => [e.path, Buffer.from(e.bytes)]));
        for (const [path, bytes] of original) {
          const want = inserted(
            bytes,
            typed.filter((t) => t.file === path).map((t) => t.offset),
            TYPED,
          );
          const got = saved.get(path);
          if (!got) row.aDiffs.push(`${path}: missing from the export`);
          else if (!got.equals(want))
            row.aDiffs.push(`${path}: ${difference(want.toString(), got.toString())}`);
        }
        for (const path of saved.keys())
          if (!original.has(path)) row.aDiffs.push(`${path}: in the export, not in the paper`);
        row.a = row.aDiffs.length ? 'differs' : 'exact';

        // (b) The edited paper builds.
        const asked = await page.request.post(`/projects/${projectOf(page)}/builds`, {
          headers: { origin: new URL(page.url()).origin },
        });
        expect(asked.status()).toBe(200);
        row.b = said(await built(page));
        await atRest(page);
        row.status = ((await page.locator(STATUS).textContent()) ?? '').trim();
      } finally {
        row.seconds = Math.round((Date.now() - started) / 1000);
        record(row);
      }
      expect
        .soft(row.aDiffs, '(a) the saved files are the originals with the typed words')
        .toEqual([]);
      expect.soft(row.b, '(b) the edited paper builds').toBe('succeeded');
      expect.soft(row.notReached, 'every section with prose was reached on the page').toEqual([]);
    });
  }
});
