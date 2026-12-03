import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { type EditMap, lookup } from '@paperweave/latex';
import { blobStore, importZip, requestBuild, writeZip } from '@paperweave/server';
import { expect, test, vi } from 'vitest';
import { TEST_ENV, testDb } from '../../../packages/server/src/testing.ts';
import { buildNext, imageId } from './builder.ts';
import { mapNext } from './editmap.ts';

test.skipIf(process.env.SANDBOX !== '1')('builds and stores a usable math map', async () => {
  const t = await testDb();
  const store = blobStore(TEST_ENV);
  try {
    const owner = await t.signIn('map-owner@example.org');
    const root = join(process.cwd(), 'fixtures/article-basic');
    const files: { path: string; bytes: Buffer }[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else files.push({ path: relative(root, path), bytes: readFileSync(path) });
      }
    };
    walk(root);
    const [project] = await importZip(t.pool, store, owner.id, await writeZip(files), 'map-test');
    const id = await requestBuild(t.pool, owner.id, project.id);
    const image = imageId();
    expect(await buildNext(t.pool, store, image)).toBe(true);
    vi.stubEnv('PAPERWEAVE_PDF_EDIT', undefined);
    expect(await mapNext(t.pool, store, image)).toBe(false);
    vi.stubEnv('PAPERWEAVE_PDF_EDIT', '1');
    expect(await mapNext(t.pool, store, image)).toBe(true);
    const job = (
      await t.pool.query('select edit_map_state, edit_map_digest from builds where id = $1', [id])
    ).rows[0];
    expect(job.edit_map_state).toBe('ready');
    const bytes = await store.get(job.edit_map_digest);
    const map = JSON.parse(gunzipSync(bytes!).toString()) as EditMap;
    expect(Object.keys(map.pages).length).toBeGreaterThan(0);
    const math = map.marks.find((m) => m.kind === 'math' && map.pages[m.start.page]);
    expect(math).toBeDefined();
    const m = math!;
    expect(
      lookup(
        map.marks,
        m.start.page,
        (m.start.x + m.end.x) / 2,
        (m.start.y + m.end.y) / 2,
        map.pages[m.start.page].items,
      ),
    ).toEqual({
      file: m.file,
      from: m.from,
      to: m.to,
      kind: 'math',
    });
  } finally {
    vi.unstubAllEnvs();
    await t.close();
  }
});
