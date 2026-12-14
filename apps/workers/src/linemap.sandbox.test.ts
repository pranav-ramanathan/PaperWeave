// Needs Docker with the TeX image, and for the job the services in infra/compose.yaml.
// Run: pnpm test:sandbox
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { gunzipSync } from 'node:zlib';
import {
  type BlockLines,
  type BlockRect,
  DEFAULT_TRANSPARENT,
  type LineMap,
  parse,
  type Prelude,
} from '@paperweave/latex';
import {
  blobStore,
  buildLines,
  importZip,
  requestBuild,
  setCompiler,
  writeZip,
} from '@paperweave/server';
import { expect, test, vi } from 'vitest';
import { TEST_ENV, testDb } from '../../../packages/server/src/testing.ts';
import { buildNext, imageId } from './builder.ts';
import { compile } from './compile.ts';
import { type BuildMap, lineMapNext, makeLineMap } from './linemap.ts';

const REPO = join(import.meta.dirname, '../../..');
const SPIKE = join(REPO, 'research/pages/linemap');
const sandbox = process.env.SANDBOX !== '1';
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));

type Paper = { name: string; dir: string; root: string };
const PAPERS: Paper[] = read(join(REPO, 'research/pdf-edit/corpus2.json')).papers.map(
  (p: { dir: string; rootFile: string }) => ({
    name: p.dir.split('/').at(-1)!,
    dir: join(REPO, p.dir),
    root: relative(p.dir, p.rootFile),
  }),
);
// The day the spike built the papers: \today is the same as it was then.
const EPOCH = Date.UTC(2026, 11, 3) / 1000;

function files(dir: string, base = dir): Record<string, Uint8Array> {
  const out: Record<string, Uint8Array> = {};
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) Object.assign(out, files(path, base));
    else out[relative(base, path)] = readFileSync(path);
  }
  return out;
}

/** Build a paper as the worker builds, and map it as the worker maps. Each paper once. */
const built = new Map<string, Promise<{ map: BuildMap; prelude?: Prelude }>>();
function buildPaper(p: Paper) {
  let done = built.get(p.dir);
  if (!done) {
    done = (async () => {
      const out = mkdtempSync(join(tmpdir(), 'paperweave-linemap-'));
      try {
        const result = await compile(p.dir, p.root, out, 300, 'pdflatex', EPOCH);
        if (!result.ok || !result.pdf || !result.synctex)
          throw new Error(`${p.name} did not build`);
        const pdf = readFileSync(join(out, result.pdf));
        const sync = readFileSync(join(out, result.synctex));
        return { map: await makeLineMap(p.name, pdf, sync, files(p.dir)), prelude: result.prelude };
      } finally {
        rmSync(out, { recursive: true, force: true });
      }
    })();
    built.set(p.dir, done);
  }
  return done;
}
const mapPaper = async (p: Paper): Promise<LineMap> => (await buildPaper(p)).map;

/** A few at a time: each build has a core of its own. */
async function each<T, R>(list: T[], n: number, fn: (v: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(list.length);
  let next = 0;
  const run = async () => {
    while (next < list.length) {
      const i = next++;
      out[i] = await fn(list[i]);
    }
  };
  await Promise.all(Array.from({ length: n }, run));
  return out;
}

const key = (b: { file: string; from: number; to: number }) => `${b.file}:${b.from}:${b.to}`;
/**
 * Blocks exact since the spike that its marker check (`truth`) has checked, with their lines:
 * LINEMAP-FOOTNOTE's paragraphs with a footnote, and the bodies of a paper's own theorems (the file
 * says how they were checked).
 */
const CHECKED: { blocks: (BlockLines & { paper: string })[] } = read(
  join(SPIKE, 'truth', 'linemap-footnote.json'),
);
const same = (a: BlockLines['lines'][number], b: BlockLines['lines'][number]) =>
  a.page === b.page &&
  Math.abs(a.y - b.y) < 0.01 &&
  a.to === b.to &&
  a.next === b.next &&
  a.hyphen === b.hyphen;

test.skipIf(sandbox)(
  "the spike's papers: no wrong line end among exact blocks, and as many exact blocks",
  async () => {
    const maps = await each(PAPERS, 3, mapPaper);
    const rows: Record<string, unknown>[] = [];
    let blocks = 0;
    let exact = 0;
    let spikeExact = 0;
    for (const [i, p] of PAPERS.entries()) {
      const map = maps[i];
      const mine = new Map(map.blocks.map((b) => [key(b), b]));
      const spike: { blocks: BlockLines[]; summary: { exact: number } } = read(
        join(SPIKE, 'maps', `${p.name}.json`),
      );
      // 1. The lines checked by hand (80 a paper, 480 in all), each found right by its reader:
      // each must be in an exact block, and end where the reader saw it end.
      const sample: {
        rows: { id: string; block: [number, number]; line: number; file: string }[];
      } = read(join(SPIKE, 'sample', `${p.name}.json`));
      const labels: { id: string; to: number; next: number | null; verdict: string }[] = read(
        join(SPIKE, 'labels', `${p.name}.json`),
      ).labels;
      const verdict = new Map(labels.map((l) => [l.id, l]));
      let hand = 0;
      let handWrong = 0;
      let handLost = 0;
      for (const row of sample.rows) {
        const label = verdict.get(row.id)!;
        const b = mine.get(key({ file: row.file, from: row.block[0], to: row.block[1] }));
        hand++;
        if (b?.confidence !== 'exact') {
          handLost++;
          continue;
        }
        const line = b.lines[row.line];
        const agrees = line.to === label.to && line.next === label.next;
        if (agrees !== (label.verdict === 'right')) handWrong++;
      }
      // 2. Every line of a block exact in both is where the spike put it: the spike's lines were
      // checked against TeX's own marks (6,594 lines, none wrong).
      let checked = 0;
      let moved = 0;
      let unchecked = 0;
      const was = new Map(spike.blocks.map((b) => [key(b), b]));
      // Blocks proven since the spike, checked by its marker check on the rules that prove them.
      for (const b of CHECKED.blocks.filter((c) => c.paper === p.name))
        was.set(key(b), { ...b, confidence: 'exact' });
      for (const b of map.blocks) {
        if (b.confidence !== 'exact') continue;
        const old = was.get(key(b));
        if (old?.confidence !== 'exact') {
          unchecked++;
          continue;
        }
        for (const [j, l] of b.lines.entries()) {
          checked++;
          if (!old.lines[j] || !same(l, old.lines[j]) || b.lines.length !== old.lines.length)
            moved++;
        }
      }
      const n = map.blocks.filter((b) => b.confidence === 'exact').length;
      blocks += map.blocks.length;
      exact += n;
      spikeExact += spike.summary.exact;
      rows.push({
        paper: p.name,
        blocks: map.blocks.length,
        exact: n,
        spike: spike.summary.exact,
        hand,
        handWrong,
        handLost,
        checked,
        moved,
        unchecked,
      });
      expect({ paper: p.name, handWrong, handLost, moved }).toEqual({
        paper: p.name,
        handWrong: 0,
        handLost: 0,
        moved: 0,
      });
      // A block exact now that the spike did not call exact has had no check by TeX's marks.
      // Before allowing one, run the spike's `truth` command on the new rules (see its report).
      expect({ paper: p.name, unchecked }).toEqual({ paper: p.name, unchecked: 0 });
      expect(n).toBeGreaterThanOrEqual(spike.summary.exact);
    }
    console.table(rows);
    console.log(`exact ${exact} of ${blocks} blocks (${((100 * exact) / blocks).toFixed(1)}%)`);
    expect(exact).toBeGreaterThanOrEqual(spikeExact);
  },
);

test.skipIf(sandbox)('a build gets its line map within the time of the design', async () => {
  // A two-column paper of 28 pages, the nearest of the corpus to the design's 30.
  const paper = PAPERS.find((p) => p.name === 'copied-perturbed')!;
  const t = await testDb();
  const store = blobStore(TEST_ENV);
  try {
    const owner = await t.signIn('lines-job@example.org');
    const zip = await writeZip(
      Object.entries(files(paper.dir)).map(([path, bytes]) => ({
        path,
        bytes: Buffer.from(bytes),
      })),
    );
    const [project] = await importZip(t.pool, store, owner.id, zip, 'Line map');
    // Built as the corpus is: its class loads fontspec when it is not pdfLaTeX.
    await setCompiler(t.pool, owner.id, project.id, 'pdflatex');
    const id = await requestBuild(t.pool, owner.id, project.id);
    expect(await buildNext(t.pool, store, imageId())).toBe(true);
    const state = async () =>
      (
        await t.pool.query('select status, lines_state, lines_digest from builds where id = $1', [
          id,
        ])
      ).rows[0];
    expect((await state()).status).toBe('succeeded');

    vi.stubEnv('PAGES', '0');
    expect(await lineMapNext(t.pool, store)).toBe(false);
    expect(await buildLines(t.pool, store, owner.id, project.id, id)).toEqual({
      state: 'pending',
    });
    vi.stubEnv('PAGES', '1');
    const start = performance.now();
    expect(await lineMapNext(t.pool, store)).toBe(true);
    const ms = performance.now() - start;
    console.log(`line map of ${paper.name}: ${Math.round(ms)} ms after the PDF (target 1,500)`);
    // DESIGN 5: line map and look on the worker, 30 pages, 1.5 s; the test fails at 10 s.
    expect(ms).toBeLessThan(10_000);
    const row = await state();
    expect(row.lines_state).toBe('ready');
    const map: LineMap = JSON.parse(gunzipSync((await store.get(row.lines_digest))!).toString());
    expect(map.v).toBe(1);
    expect(map.pages).toHaveLength(28);
    expect(map.blocks.filter((b) => b.confidence === 'exact').length).toBeGreaterThanOrEqual(147);
    // The block rectangles are in the same blob (P10).
    expect(new Set((map as BuildMap).rects.map((r) => r.n)).size).toBe(39);
    // Nothing more to do; and the people on the paper are given it.
    expect(await lineMapNext(t.pool, store)).toBe(false);
    const served = await buildLines(t.pool, store, owner.id, project.id, id);
    expect(served.state === 'ready' && JSON.parse(served.json)).toEqual(map);
  } finally {
    vi.unstubAllEnvs();
    await t.close();
  }
});

// CITE-AUX (phd-student 6): her paper, as she had it at her last build. `\cite{larson2014}` stands
// in a paragraph with a footnote, and the PDF prints "[2]". LINEMAP-FOOTNOTE: the map proves that
// paragraph, on its own lines; the note's line at the foot of the page is not one of them.
test.skipIf(sandbox)(
  "phd-student's paper: the build keeps each key's label from its .aux, the map carries them, and the PDF is what compile() makes",
  async () => {
    const dir = join(REPO, 'tests/e2e/fixtures/phd-student');
    const t = await testDb();
    const store = blobStore(TEST_ENV);
    const out = mkdtempSync(join(tmpdir(), 'paperweave-cites-'));
    try {
      const owner = await t.signIn('lines-cites@example.org');
      const zip = await writeZip(
        Object.entries(files(dir)).map(([path, bytes]) => ({ path, bytes: Buffer.from(bytes) })),
      );
      const [project] = await importZip(t.pool, store, owner.id, zip, 'Vaccine uptake');
      const id = await requestBuild(t.pool, owner.id, project.id);
      expect(await buildNext(t.pool, store, imageId())).toBe(true);
      const row = async () =>
        (
          await t.pool.query(
            `select b.status, b.cites, b.labels, b.pdf_digest, b.synctex_digest, b.lines_digest,
               r.created_at from builds b join revisions r on r.id = b.revision_id where b.id = $1`,
            [id],
          )
        ).rows[0];
      const built = await row();
      expect(built.status).toBe('succeeded');
      // plain sorts the cited entries; lamport1978 is in refs.bib but not cited.
      expect(built.cites).toEqual({ knuth1984: '1', larson2014: '2' });

      // The map carries them.
      vi.stubEnv('PAGES', '1');
      expect(await lineMapNext(t.pool, store)).toBe(true);
      const map: BuildMap = JSON.parse(
        gunzipSync((await store.get((await row()).lines_digest))!).toString(),
      );
      expect(map.cites).toEqual({ knuth1984: '1', larson2014: '2' });
      const src = readFileSync(join(dir, 'main.tex'), 'utf8');
      const at = src.indexOf('\\cite{larson2014}');
      const block = map.blocks.find((b) => b.from <= at && at < b.to)!;
      // Its six lines as the PDF has them, each ending where TeX ended it (on main: `partial`,
      // "end of the block is not on its last line", as the note's line was taken for its last).
      expect(block).toMatchObject({ confidence: 'exact' });
      expect(block.why).toBeUndefined();
      const lines = block.lines.map((l, i) =>
        src.slice(i ? block.lines[i - 1].next! : block.from, l.to),
      );
      expect(lines).toEqual([
        'Rural parents travel far to reach a clinic, and many say the cost of a',
        'day off work matters more than the cost of the vaccine itself. A return trip',
        'costs \\$5 to \\$8 for most families, half a day of wages\\footnote{Based on the 2025 minimum wage in the study region.}. Earlier studies looked',
        "at \\symbol{34}access\\symbol{34} in cities \\cite{larson2014}; few asked nurses why parents don't come back for",
        'the second dose -- the dose that matters most. The plan: Section~\\ref{sec:method} and',
        'Section~\\ref{sec:results} hold.',
      ]);
      expect(block.lines.every((l) => l.page === 1 && l.y < 480)).toBe(true);
      // Her other two paragraphs with a footnote are proven too.
      for (const note of ['\\footnote{A pilot', '\\footnote{As reported']) {
        const i = src.indexOf(note);
        expect(map.blocks.find((b) => b.from <= i && i < b.to)?.confidence, note).toBe('exact');
      }

      // Reading the labels is done after TeX, from the .aux text the build already gathered for
      // `labels`: the PDF and SyncTeX the worker stored are, byte for byte, what compile() makes
      // of the same files at the same moment.
      const direct = await compile(
        dir,
        'main.tex',
        out,
        300,
        'pdflatex',
        Math.floor(new Date(built.created_at).getTime() / 1000),
      );
      expect(direct.cites).toEqual(built.cites);
      expect(direct.labels).toEqual(built.labels);
      const digest = (path: string) =>
        createHash('sha256')
          .update(readFileSync(join(out, path)))
          .digest('hex');
      expect(digest(direct.pdf!)).toBe(built.pdf_digest);
      expect(digest(direct.synctex!)).toBe(built.synctex_digest);
    } finally {
      vi.unstubAllEnvs();
      rmSync(out, { recursive: true, force: true });
      await t.close();
    }
  },
);

// CITE-AUX: a natbib paper (tests/e2e/fixtures/cite-natbib). The build keeps natbib's number, year
// and authors of each key from its .aux, the map carries them, and reading them changes nothing
// the build makes: the PDF and SyncTeX stored are those of a direct compile().
test.skipIf(sandbox)(
  "a natbib paper: the build keeps natbib's labels from its .aux, and the PDF is what compile() makes",
  async () => {
    const dir = join(REPO, 'tests/e2e/fixtures/cite-natbib');
    const t = await testDb();
    const store = blobStore(TEST_ENV);
    const out = mkdtempSync(join(tmpdir(), 'paperweave-natbib-'));
    try {
      const owner = await t.signIn('lines-natbib@example.org');
      const zip = await writeZip(
        Object.entries(files(dir)).map(([path, bytes]) => ({ path, bytes: Buffer.from(bytes) })),
      );
      const [project] = await importZip(t.pool, store, owner.id, zip, 'Cite natbib');
      const id = await requestBuild(t.pool, owner.id, project.id);
      expect(await buildNext(t.pool, store, imageId())).toBe(true);
      const row = async () =>
        (
          await t.pool.query(
            `select b.status, b.cites, b.pdf_digest, b.synctex_digest, b.lines_digest,
               r.created_at from builds b join revisions r on r.id = b.revision_id where b.id = $1`,
            [id],
          )
        ).rows[0];
      const built = await row();
      expect(built.status).toBe('succeeded');
      const cites = {
        knuth1984: { number: '1', year: '1984', short: 'Knuth' },
        lamport1978: { number: '2', year: '1978', short: 'Lamport' },
        larson2014: {
          number: '3',
          year: '2014',
          short: 'Larson et al.',
          long: 'Larson, Smith, and Jones',
        },
      };
      expect(built.cites).toEqual(cites);
      vi.stubEnv('PAGES', '1');
      expect(await lineMapNext(t.pool, store)).toBe(true);
      const map: BuildMap = JSON.parse(
        gunzipSync((await store.get((await row()).lines_digest))!).toString(),
      );
      expect(map.cites).toEqual(cites);
      const direct = await compile(
        dir,
        'main.tex',
        out,
        300,
        'pdflatex',
        Math.floor(new Date(built.created_at).getTime() / 1000),
      );
      expect(direct.cites).toEqual(cites);
      const digest = (path: string) =>
        createHash('sha256')
          .update(readFileSync(join(out, path)))
          .digest('hex');
      expect(digest(direct.pdf!)).toBe(built.pdf_digest);
      expect(digest(direct.synctex!)).toBe(built.synctex_digest);
    } finally {
      vi.unstubAllEnvs();
      rmSync(out, { recursive: true, force: true });
      await t.close();
    }
  },
);

// Block rectangles (P10): the TikZ and IEEE fixtures and the corpus papers.
const FIXTURES: (Paper & { columns: number })[] = [
  { name: 'real-tikz', dir: join(REPO, 'fixtures/real-tikz'), root: 'main.tex', columns: 1 },
  {
    name: 'ieee-multifile',
    dir: join(REPO, 'fixtures/ieee-multifile'),
    root: 'main.tex',
    columns: 2,
  },
  ...PAPERS.map((p) => ({
    ...p,
    columns: (
      read(join(REPO, 'research/pdf-edit/corpus2.json')).papers as {
        dir: string;
        columns: number;
      }[]
    ).find((q) => join(REPO, q.dir) === p.dir)!.columns,
  })),
];
/**
 * Hard blocks with no rectangle, and why. iclr-main's \maketitle is followed by \lhead{Preprint}
 * on the next line, which TeX reads before it sets the title and tags it with: that line is not
 * quiet, so the title is nobody's.
 */
const WITHOUT: Record<string, string[]> = { 'iclr-main': ['main.tex:maketitle'] };

/** The page's columns and body by TeX's own numbers (the prelude), in PDF points. */
function geometry(p: Prelude, columns: number, page: number) {
  const bp = (v = 0) => (v * 72) / 72.27;
  const side = p.twoside && page % 2 === 0 ? p.evensidemargin : p.oddsidemargin;
  const left = 72 + bp(p.hoffset) + bp(side);
  const width = bp(p.textwidth);
  const sep = bp(p.columnsep);
  const column = columns === 2 ? (width - sep) / 2 : width;
  const top = 72 + bp(p.voffset) + bp(p.topmargin) + bp(p.headheight) + bp(p.headsep);
  return {
    text: [left, left + width],
    columns:
      columns === 2
        ? [
            [left, left + column],
            [left + column + sep, left + width],
          ]
        : [[left, left + width]],
    top,
    bottom: top + bp(p.textheight),
  };
}

test.skipIf(sandbox)(
  'every float and raw block has a rectangle inside its column; none larger than the hand-checked ones',
  async () => {
    const hand: {
      rows: {
        paper: string;
        file: string;
        from: number;
        rects: Pick<BlockRect, 'page' | 'x' | 'y' | 'w' | 'h'>[];
      }[];
    } = read(join(REPO, 'research/pages/blockrects/hand.json'));
    const results = await each(FIXTURES, 3, buildPaper);
    const rows: Record<string, unknown>[] = [];
    const E = 0.6;
    for (const [i, p] of FIXTURES.entries()) {
      const { map, prelude } = results[i];
      if (!prelude) throw new Error(`${p.name} built without the prelude`);
      // The hard blocks, found here as the module finds them: environments the parser does not
      // look through, the title and the bibliography.
      const hard: string[] = [];
      for (const [path, bytes] of Object.entries(files(p.dir))) {
        if (!path.endsWith('.tex')) continue;
        for (const b of parse(new TextDecoder().decode(bytes)).blocks) {
          if (b.body.kind !== 'raw') continue;
          const { label } = b.body;
          const t = b.body.text.trimEnd();
          const env =
            t.startsWith('\\begin{') &&
            !DEFAULT_TRANSPARENT.has(label) &&
            t.endsWith(`\\end{${label}}`);
          if (env || ['maketitle', 'bibliography', 'printbibliography'].includes(label))
            hard.push(`${path}:${b.start}:${label}`);
        }
      }
      // Files the build never read are not in the paper.
      const read = new Set([...map.blocks.map((b) => b.file), ...map.rects.map((r) => r.file)]);
      const got = new Set(map.rects.map((r) => `${r.file}:${r.from}:${r.env}`));
      const missing = hard
        .filter((h) => !got.has(h))
        .map((h) => h.split(':'))
        .filter(([file]) => read.has(file) || file === p.root)
        .map(([file, , env]) => `${file}:${env}`);
      expect({ paper: p.name, missing }).toEqual({ paper: p.name, missing: WITHOUT[p.name] ?? [] });
      // Inside its column, or the text width for what spans the columns; inside the body.
      const outside = map.rects.filter((r) => {
        const g = geometry(prelude, p.columns, r.page);
        const within = ([a, b]: number[]) => r.x >= a - E && r.x + r.w <= b + E;
        const spans = /\*$/.test(r.env) || r.env === 'maketitle' || p.columns === 1;
        const across = r.fit === 'text' ? spans && within(g.text) : g.columns.some(within);
        return !across || r.y < g.top - E || r.y + r.h > g.bottom + E;
      });
      expect({ paper: p.name, outside }).toEqual({ paper: p.name, outside: [] });
      // No rectangle of a hand-checked block reaches outside what was checked.
      const checked = hand.rows.filter((h) => h.paper === p.name);
      let grown = 0;
      for (const h of checked) {
        const now = map.rects.filter((r) => r.file === h.file && r.from === h.from);
        expect(now.length, `${p.name} ${h.file}:${h.from}`).toBeGreaterThan(0);
        for (const r of now)
          if (
            !h.rects.some(
              (c) =>
                c.page === r.page &&
                r.x >= c.x - 0.5 &&
                r.y >= c.y - 0.5 &&
                r.x + r.w <= c.x + c.w + 0.5 &&
                r.y + r.h <= c.y + c.h + 0.5,
            )
          )
            grown++;
      }
      expect({ paper: p.name, grown }).toEqual({ paper: p.name, grown: 0 });
      rows.push({
        paper: p.name,
        hard: hard.filter((h) => read.has(h.split(':')[0])).length,
        blocks: new Set(map.rects.map((r) => r.n)).size,
        rects: map.rects.length,
        checked: checked.length,
      });
    }
    console.table(rows);
    expect(hand.rows).toHaveLength(60);
  },
);
