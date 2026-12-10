// Needs Docker with the TeX image, and for the job the services in infra/compose.yaml.
// Run: SANDBOX=1 vitest run apps/workers/src/pagesjobs.sandbox.test.ts
//
// 1. The look fixtures of packages/latex (look.fixtures/) are what the worker reads from a fresh
//    build of each probe paper: the same text items, fonts and prelude line. LOOK_FIXTURES=write
//    writes them again instead.
// 2. The job: a build gets a look; a body edit reuses it; a preamble edit makes a new one.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { LOOK_VERSION, type PaperLook } from '@paperweave/latex';
import {
  appendUpdate,
  blobStore,
  buildLook,
  importZip,
  listFiles,
  loadUpdates,
  requestBuild,
  TEXT,
  writeZip,
} from '@paperweave/server';
import { expect, test, vi } from 'vitest';
import * as Y from 'yjs';
import { FIXTURES } from '../../../packages/latex/src/testutil.ts';
import { TEST_ENV, testDb } from '../../../packages/server/src/testing.ts';
import { buildNext, imageId } from './builder.ts';
import { compile } from './compile.ts';
import { lookPdf, pagesJobs } from './pagesjobs.ts';

const skip = process.env.SANDBOX !== '1';
const LOOKS = join(import.meta.dirname, '../../../packages/latex/src/look.fixtures');
const CORPUS = join(FIXTURES, '../research/pdf-edit/corpus2');
/** The date every fixture was built on, so \today and the PDF's dates are the same. */
const EPOCH = 1_764_720_000;

type Paper = { name: string; dir: string; root: string; bitmap?: boolean };
const PAPERS: Paper[] = [
  { name: 'ieee-multifile', dir: join(FIXTURES, 'ieee-multifile'), root: 'main.tex' },
  { name: 'ams-multifile', dir: join(FIXTURES, 'ams-multifile'), root: 'main.tex' },
  { name: 'article-basic', dir: join(FIXTURES, 'article-basic'), root: 'main.tex' },
  { name: 'lind-jepa', dir: join(CORPUS, 'lind-jepa'), root: 'arxiv.tex' },
  { name: 'copied-perturbed', dir: join(CORPUS, 'copied-perturbed'), root: 'main.tex' },
  { name: 'real-tikz', dir: join(FIXTURES, 'real-tikz'), root: 'main.tex' },
  // Bitmap fonts, as the probe's TikZ build had: an empty font map leaves pdfTeX no outline
  // font for any of the paper's fonts, so it embeds the bitmaps METAFONT makes.
  { name: 'real-tikz-bitmap', dir: join(FIXTURES, 'real-tikz'), root: 'main.tex', bitmap: true },
];

/** The fixture of one paper, made from a fresh build as the worker builds and reads it. */
async function fixture(p: Paper) {
  const src = mkdtempSync(join(tmpdir(), 'paperweave-look-src-'));
  const out = mkdtempSync(join(tmpdir(), 'paperweave-look-out-'));
  try {
    cpSync(p.dir, src, { recursive: true });
    if (p.bitmap) {
      const root = join(src, p.root);
      writeFileSync(
        root,
        '\\pdfmapfile{empty.map}\n' +
          readFileSync(root, 'utf8').replace(/\\usepackage\{lmodern\}\n?/, ''),
      );
      writeFileSync(join(src, 'empty.map'), '% no fonts\n');
    }
    const result = await compile(src, p.root, out, 300, 'pdflatex', EPOCH);
    if (!result.ok || !result.pdf) throw new Error(`${p.name} did not build`);
    const { pages, fonts } = await lookPdf(readFileSync(join(out, result.pdf)));
    const r3 = (x: number) => Number(x.toFixed(3));
    return {
      pages: pages.map((page) => ({
        width: page.width,
        height: page.height,
        rotate: page.rotate,
        items: page.items.map((i) => [i.str, r3(i.x), r3(i.y), r3(i.w), r3(i.size), i.font]),
      })),
      fonts,
      prelude: result.log.split('\n').find((l) => l.startsWith('PWLOOK1|')) ?? null,
    };
  } finally {
    rmSync(src, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
}

test.skipIf(skip).each(PAPERS)('the look fixture of $name is what the worker reads', async (p) => {
  const fresh = await fixture(p);
  const path = join(LOOKS, `${p.name}.json.gz`);
  if (process.env.LOOK_FIXTURES === 'write')
    writeFileSync(path, gzipSync(JSON.stringify(fresh), { level: 9 }));
  const kept = JSON.parse(gunzipSync(readFileSync(path)).toString('utf8'));
  expect(fresh).toEqual(kept);
  expect(fresh.prelude).toMatch(/^PWLOOK1\|.*\|PWEND$/);
  if (p.bitmap) expect(Object.values(fresh.fonts).every((f) => f.type === 'Type3')).toBe(true);
});

function files(dir: string, base = dir): { path: string; bytes: Buffer }[] {
  return readdirSync(dir)
    .sort()
    .flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory()
        ? files(path, base)
        : [{ path: relative(base, path), bytes: readFileSync(path) }];
    });
}

test.skipIf(skip)(
  'a build gets a look; a body edit reuses it; a preamble edit makes a new one',
  async () => {
    const t = await testDb();
    const store = blobStore(TEST_ENV);
    const image = imageId();
    try {
      const owner = await t.signIn('look-job@example.org');
      const zip = await writeZip(files(join(FIXTURES, 'ieee-multifile')));
      const [project] = await importZip(t.pool, store, owner.id, zip, 'Look');
      const main = (await listFiles(t.pool, owner.id, project.id)).find(
        (f) => f.path === 'main.tex',
      )!;
      /** Edit main.tex as a connected editor would: one update appended to its log. */
      const edit = async (change: (text: Y.Text, src: string) => void) => {
        const doc = new Y.Doc();
        for (const u of await loadUpdates(t.pool, store, main.id)) Y.applyUpdate(doc, u);
        const before = Y.encodeStateVector(doc);
        const text = doc.getText(TEXT);
        change(text, text.toString());
        await appendUpdate(t.pool, main.id, owner.id, Y.encodeStateAsUpdate(doc, before));
      };
      const build = async () => {
        const id = await requestBuild(t.pool, owner.id, project.id);
        expect(await buildNext(t.pool, store, image)).toBe(true);
        return id;
      };
      const row = async (id: string) =>
        (
          await t.pool.query(
            'select status, look_state, look_key, look_digest from builds where id = $1',
            [id],
          )
        ).rows[0];
      const look = async (id: string): Promise<PaperLook> => {
        const served = await buildLook(t.pool, store, owner.id, project.id, id);
        if (served.state !== 'ready') throw new Error(`no look: ${served.state}`);
        return JSON.parse(served.json);
      };

      // Pages off: nothing to do, and the look is still to come.
      vi.stubEnv('PAGES', '0');
      const first = await build();
      expect((await row(first)).status).toBe('succeeded');
      expect(await pagesJobs(t.pool, store)()).toBe(false);
      expect(await buildLook(t.pool, store, owner.id, project.id, first)).toEqual({
        state: 'pending',
      });
      // A wrong value stops the worker when it starts, with the reason.
      vi.stubEnv('PAGES', 'yes');
      expect(() => pagesJobs(t.pool, store)).toThrow('PAGES must be 1 or 0, not "yes"');

      vi.stubEnv('PAGES', '1');
      const next = pagesJobs(t.pool, store);
      const start = performance.now();
      expect(await next()).toBe(true);
      console.log(`look of ieee-multifile: ${Math.round(performance.now() - start)} ms`);
      const one = await row(first);
      expect(one.look_state).toBe('ready');
      const made = await look(first);
      expect(made).toMatchObject({
        v: LOOK_VERSION,
        confidence: 'high',
        reasons: [],
        usable: true,
      });
      expect(made.columns).toHaveLength(2);
      expect(made.tex?.hyphenpenalty).toBe(750);
      // Then the line map; then nothing.
      expect(await next()).toBe(true);
      expect(await next()).toBe(false);

      // A body edit: a new paragraph. Same key, the same stored look, the PDF not read again.
      await edit((text, src) =>
        text.insert(
          src.indexOf('\\end{document}'),
          'A paragraph added after the first build, long enough to take a line or two of the page.\n\n',
        ),
      );
      const second = await build();
      expect(second).not.toBe(first);
      expect(await next()).toBe(true);
      const two = await row(second);
      expect(two).toMatchObject({
        look_state: 'ready',
        look_key: one.look_key,
        look_digest: one.look_digest,
      });

      // A preamble edit: a wider indent. A new key and a new look, with TeX's new number.
      await edit((text, src) =>
        text.insert(src.indexOf('\\begin{document}'), '\\setlength{\\parindent}{20pt}\n'),
      );
      const third = await build();
      while (await next());
      const three = await row(third);
      expect(three.look_state).toBe('ready');
      expect(three.look_key).not.toBe(one.look_key);
      expect(three.look_digest).not.toBe(one.look_digest);
      const remade = await look(third);
      expect(remade.parIndent.value).toBeCloseTo(20 * (72 / 72.27), 2);
      expect(made.parIndent.value).toBeCloseTo(10 * (72 / 72.27), 2);
    } finally {
      vi.unstubAllEnvs();
      await t.close();
    }
  },
);
