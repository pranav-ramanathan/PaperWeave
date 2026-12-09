// The acceptance check of Pages (owner, 8 December: "a decent working product for any paper; slow
// is fine"). For every paper of research/pdf-edit/corpus2 and a small ICML-style paper, one test
// each:
//
// - the paper is imported as a ZIP of its folder and opens on its root file: in Pages, or in
//   Source saying why ("Opened in Source: …"), when the switch is then pressed (Mod+Shift+L) and
//   the rest is checked in Pages all the same;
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
// Sections with no run of plain words outside maths and environments are listed, not typed in.
//
// Slow by design: a paper's two builds and a click per section. Runs only where the web server
// was started with PAGES=1 (README.md, "Test slots").
import { expect, type Page, test } from '@playwright/test';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readZip } from '../../packages/server/src/archive';
import { atRest, keysArrive, person, run, signIn, typingSaved } from './helpers';
import {
  difference,
  type File,
  folderFiles,
  inserted,
  plan,
  split,
  type Spot,
} from './pages-accept';
import { importZip, zipOf } from './review-kit';

test.skip(process.env.PAGES !== '1', 'needs the web server started with PAGES=1');

const VIEW = '[data-testid="pages-view"]';
const GALLEY = `${VIEW} .pg-galley:not(.pg-probe)`;
const STATUS = `${VIEW} .pg-status`;
const TYPED = ' ok';

const HERE = import.meta.dirname;
const CORPUS = join(HERE, '..', '..', 'research', 'pdf-edit', 'corpus2');
const RESULTS = join(HERE, '..', '..', 'test-results');

type Paper = {
  name: string;
  dir: string;
  root: string;
  kind: string;
  missing?: string;
  /** The files, where they are not the folder's as they are. */
  files?: () => File[];
  /** Its reference list is drawn as the PDF's text: each run of it is checked to be in sight. */
  refs?: boolean;
};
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
    kind: 'article twocolumn, an algorithm \\input in the body',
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
  },
  {
    name: 'icml',
    dir: join(HERE, '..', '..', 'fixtures', 'pages-accept', 'icml'),
    root: 'main.tex',
    kind: 'article, two columns by \\twocolumn[…] as ICML does (no icml2026.sty)',
  },
];

/**
 * The real ICML 2026 kit (media.icml.cc/Conferences/ICML2026/Styles/icml2026.zip), unzipped, when
 * ACCEPT_ICML_KIT names its folder. It is not in the repo: the kit states no licence for
 * icml2026.sty, example_paper.tex or the algorithm styles, so it is fetched, not checked in. Only
 * the files its build needs are uploaded (example_paper.pdf is the kit's own output).
 */
const KIT = process.env.ACCEPT_ICML_KIT;
const KIT_FILES = [
  'algorithm.sty',
  'algorithmic.sty',
  'example_paper.bib',
  'example_paper.tex',
  'fancyhdr.sty',
  'icml2026.bst',
  'icml2026.sty',
  'icml_numpapers.pdf',
];
const kit = () => folderFiles(KIT!).filter((f) => KIT_FILES.includes(f.path));
/**
 * The owner's ICML 2027 kit (the same files, for 2027), when ACCEPT_ICML2027_KIT names its folder;
 * not in the repo, for the same reason. Its new "AI Use Statement" puts the references whole on
 * page 6, so they are drawn as text, not as a picture (ICML-REFS: they were drawn blank).
 */
const KIT2027 = process.env.ACCEPT_ICML2027_KIT;
const KIT2027_FILES = KIT_FILES.map((f) => f.replace('icml2026', 'icml2027'));
if (KIT2027)
  PAPERS.push({
    name: 'icml2027',
    dir: KIT2027,
    root: 'example_paper.tex',
    kind: 'the owner’s icml2027.sty example paper, as shipped',
    files: () => folderFiles(KIT2027).filter((f) => KIT2027_FILES.includes(f.path)),
    refs: true,
  });
if (KIT)
  PAPERS.push(
    {
      name: 'icml2026',
      dir: KIT,
      root: 'example_paper.tex',
      kind: 'the real icml2026.sty example paper, as shipped',
      files: kit,
    },
    {
      name: 'icml2026-split',
      dir: KIT,
      root: 'example_paper.tex',
      kind: 'the real icml2026.sty example paper, each section in a sections/*.tex \\input file',
      files: () => split(kit(), 'example_paper.tex'),
    },
  );

type Row = {
  paper: string;
  kind: string;
  expectedFailure: string | null;
  /** "Pages", or "Source: <why>" where the paper opened in Source first, or "" if neither. */
  opensIn: string;
  sections: number;
  edited: number;
  notReached: string[];
  noPlainProse: string[];
  /** Build output the import sets aside by design: a .bbl beside a .bib (packages/server archive.ts). */
  setAside: string[];
  /** Where the reference list is drawn as text: its runs not in its box when scrolled to. */
  refsUnseen: string[];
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

/**
 * Where the caret goes after a phrase shown once on the page: the end of its last word, measured
 * on that word alone (a phrase can run over a line's end, and its box is then both lines), centred
 * on the screen and still for two frames, with the galley's own text under the point. Then
 * clicked, and the selection read back: the caret is in the page's text just after the phrase.
 * Measured and clicked again if the text moved between the two.
 */
async function caretAfter(page: Page, phrase: string) {
  const last = phrase.length - phrase.lastIndexOf(' ') - 1;
  const place = () =>
    page.locator(GALLEY).evaluate(
      async (g, [p, last]) => {
        const nodes: Text[] = [];
        const walk = document.createTreeWalker(g, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) nodes.push(n as Text);
        const text = nodes.map((n) => n.data).join('');
        const end = text.indexOf(p as string) + (p as string).length;
        /** The text node and offset at a place in the joined text (the end of a node, at its end). */
        const at = (i: number) => {
          let seen = 0;
          for (const n of nodes) {
            if (i <= seen + n.data.length) return { n, o: i - seen };
            seen += n.data.length;
          }
          return null;
        };
        const a = at(end - (last as number) + 1);
        const b = at(end);
        if (!a || !b) return null;
        const range = document.createRange();
        range.setStart(a.n, a.o - 1);
        range.setEnd(b.n, b.o);
        a.n.parentElement!.scrollIntoView({ block: 'center' });
        const box = () => {
          const rs = range.getClientRects();
          const r = rs[rs.length - 1];
          return r ? { x: r.right - 1, y: r.top + r.height / 2 } : null;
        };
        const before = box();
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const now = box();
        if (!before || !now || before.x !== now.x || before.y !== now.y) return null;
        const under = document.elementFromPoint(now.x, now.y);
        const host = b.n.parentElement!;
        if (!under || !(host.contains(under) || under.contains(b.n))) return null;
        return { ...now, end };
      },
      [phrase, last] as const,
    );
  /** Where the selection's focus is in the galley's joined text. */
  const caret = () =>
    page.locator(GALLEY).evaluate((g) => {
      const s = getSelection();
      if (!s?.focusNode || !g.contains(s.focusNode)) return -1;
      const range = document.createRange();
      range.setStart(g, 0);
      range.setEnd(s.focusNode, s.focusOffset);
      return range.toString().length;
    });
  for (let attempt = 1; attempt <= 5; attempt++) {
    let at: Awaited<ReturnType<typeof place>> = null;
    await expect
      .poll(async () => (at = await place()) !== null, {
        message: `"${phrase}" on the page, still, with nothing over its end`,
        timeout: 15_000,
      })
      .toBe(true);
    await page.mouse.click(at!.x, at!.y);
    if ((await caret()) === at!.end) return;
  }
  throw new Error(`the caret could not be put after "${phrase}" on the page`);
}

// @extended: about 25 minutes in all on a loaded 4-core machine, so ordinary pull requests leave it
// out of pages-part (ci.yml); it runs on main, nightly, manual and ci:full runs, and in repeat
// when this spec changes.
test.describe('Pages acceptance: any paper', () => {
  for (const paper of PAPERS) {
    test(paper.name, { tag: '@extended' }, async ({ browser }) => {
      if (paper.missing) test.fail(true, paper.missing);
      // Two builds of a long paper on a loaded machine, and a click per section.
      test.setTimeout(30 * 60_000);
      const started = Date.now();
      const files = paper.files ? paper.files() : folderFiles(paper.dir);
      const original = new Map(files.map((f) => [f.path, f.bytes]));
      const sections = plan(files, paper.root);
      const row: Row = {
        paper: paper.name,
        kind: paper.kind,
        expectedFailure: paper.missing ?? null,
        opensIn: '',
        sections: sections.length,
        edited: 0,
        notReached: [],
        noPlainProse: sections.filter((s) => !s.spots.length).map((s) => s.title),
        setAside: [],
        refsUnseen: [],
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
        // Pages, or Source saying why (a paper Pages cannot lay out yet): then Pages by hand.
        const why = page.getByText(/^Opened in Source: /);
        await expect(page.locator(GALLEY).or(why).first()).toBeVisible({ timeout: 120_000 });
        if (await why.isVisible()) {
          row.opensIn = `Source: ${(await why.textContent())!.replace(/^Opened in Source: /, '')}`;
          await page.keyboard.press('ControlOrMeta+Shift+KeyL');
        } else row.opensIn = 'Pages';
        await expect(page.locator(GALLEY)).not.toBeEmpty({ timeout: 120_000 });

        // The first build lands and the page settles on it before the first click.
        await built(page);
        await atRest(page);

        // The reference list drawn as the PDF's text: scrolled to, every run of it is in its box,
        // which cuts off what is outside it (the 2027 paper's were drawn 5800 px below it).
        if (paper.refs) {
          const refs = page.locator(`${GALLEY} .pg-hard-wrap[data-crop="bibliography"]`);
          await expect(refs.locator('.pg-bib-item').first()).toBeAttached({ timeout: 60_000 });
          await refs.scrollIntoViewIfNeeded();
          const unseen = () =>
            refs.evaluate((wrap) => {
              const box = wrap.getBoundingClientRect();
              return [...wrap.querySelectorAll<HTMLElement>('.pg-bib-run')]
                .filter((run) => {
                  const r = run.getBoundingClientRect();
                  const mid = (r.top + r.bottom) / 2;
                  return !(r.height > 0 && mid > box.top && mid < box.bottom);
                })
                .map((run) => run.textContent ?? '');
            });
          await expect
            .poll(unseen, { message: 'the reference list in sight', timeout: 10_000 })
            .toEqual([])
            .catch(() => {});
          row.refsUnseen = await unseen();
        }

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
          await caretAfter(page, spot.phrase);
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
        // readZip sets a .bbl beside a .bib apart (`bbl`): it is in the export all the same.
        const { entries, bbl } = await readZip(new Uint8Array(await res.body()));
        const saved = new Map([...entries, ...bbl].map((e) => [e.path, Buffer.from(e.bytes)]));
        for (const [path, bytes] of original) {
          const want = inserted(
            bytes,
            typed.filter((t) => t.file === path).map((t) => t.offset),
            TYPED,
          );
          const got = saved.get(path);
          if (!got && /\.bbl$/i.test(path) && files.some((f) => /\.bib$/i.test(f.path)))
            row.setAside.push(path);
          else if (!got) row.aDiffs.push(`${path}: missing from the export`);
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
      expect
        .soft(row.refsUnseen, 'every run of the reference list is in its box, in sight')
        .toEqual([]);
    });
  }
});
