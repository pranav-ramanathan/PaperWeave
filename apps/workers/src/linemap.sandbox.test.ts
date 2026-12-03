// Needs Docker with the TeX image, and for the job the services in infra/compose.yaml.
// Run: pnpm test:sandbox
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { BlockLines, LineMap } from '@paperweave/latex';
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
import { lineMapNext, makeLineMap } from './linemap.ts';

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

/** Build a paper of the corpus as the worker builds, and map it as the worker maps. */
async function mapPaper(p: Paper): Promise<LineMap> {
  const out = mkdtempSync(join(tmpdir(), 'paperweave-linemap-'));
  try {
    const result = await compile(p.dir, p.root, out, 300, 'pdflatex', EPOCH);
    if (!result.ok || !result.pdf || !result.synctex) throw new Error(`${p.name} did not build`);
    const pdf = readFileSync(join(out, result.pdf));
    const sync = readFileSync(join(out, result.synctex));
    return await makeLineMap(p.name, pdf, sync, files(p.dir));
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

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

    vi.stubEnv('PAPERWEAVE_PAGES', undefined);
    expect(await lineMapNext(t.pool, store)).toBe(false);
    expect(await buildLines(t.pool, store, owner.id, project.id, id)).toEqual({
      state: 'pending',
    });
    vi.stubEnv('PAPERWEAVE_PAGES', '1');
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
    // Nothing more to do; and the people on the paper are given it.
    expect(await lineMapNext(t.pool, store)).toBe(false);
    const served = await buildLines(t.pool, store, owner.id, project.id, id);
    expect(served.state === 'ready' && JSON.parse(served.json)).toEqual(map);
  } finally {
    vi.unstubAllEnvs();
    await t.close();
  }
});
