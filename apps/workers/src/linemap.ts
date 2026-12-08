// Pages: the line map of a build (DESIGN 4.5), made by the worker after the build succeeded, as
// the edit map is (editmap.ts). Reads what the build stored (its PDF and SyncTeX) and the
// revision's source files, runs lineMap() of @paperweave/latex, and stores the map gzipped
// beside the build. No second build: the map needs nothing TeX has not already written down.
// The same blob carries the block rectangles (DESIGN 4.6, blockRects()): where each block the
// page view cannot draw sits on the pages, from the same SyncTeX. And the label of each citation
// key, which the builder read from the build's .aux (`builds.cites`, CITE-AUX): the page draws a
// citation the map cannot prove with it (apps/web lib/pages/printed.ts `citedByLabel`). natbib's
// number, year and authors where natbib wrote them; and the numbered headings of the build's
// table of contents (`builds.toc`), which the page draws an unlabelled heading's number from.
//
// Behind PAGES=1, like everything of Pages on the server.
import { gunzipSync, gzipSync } from 'node:zlib';
import {
  blockRects,
  type BlockRect,
  decodeFile,
  lineMap,
  type LineMap,
  type LineMapPage,
  type NatCite,
  parseSyncTeX,
  texText,
  type TocEntry,
} from '@paperweave/latex';
import { type BlobStore, type Db, pagesEnabled, TEXT_FILE, transaction } from '@paperweave/server';
import type pg from 'pg';

/** The text of every page of a PDF, as pdf.js reads it. */
export async function pdfText(bytes: Uint8Array): Promise<LineMapPage[]> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({
    data: new Uint8Array(bytes),
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0,
  });
  const doc = await task.promise;
  try {
    const pages: LineMapPage[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      pages.push({
        view: page.view,
        items: (await page.getTextContent()).items
          .filter((item) => 'str' in item)
          .map(({ str, transform, width, height }) => ({ str, transform, width, height })),
      });
      page.cleanup();
    }
    return pages;
  } finally {
    await task.destroy();
  }
}

/**
 * What is stored for a build: its line map, its block rectangles, and from its .aux the label of
 * each citation key and the numbered headings of its table of contents (each absent for a build
 * made before it was read; `toc` also where the build wrote several .aux files).
 */
export type BuildMap = LineMap & {
  rects: BlockRect[];
  cites?: Record<string, string | NatCite>;
  toc?: TocEntry[];
};

/**
 * The line map of one stored build: its PDF, its SyncTeX (gzipped, as the builder stores it) and
 * the source files of its revision, by path. Files that are not text are left out.
 */
export async function makeLineMap(
  revision: string,
  pdf: Uint8Array,
  synctexGz: Uint8Array,
  files: Record<string, Uint8Array>,
): Promise<BuildMap> {
  const texts: Record<string, string> = {};
  for (const [path, bytes] of Object.entries(files)) {
    const decoded = TEXT_FILE.test(path) ? decodeFile(bytes) : null;
    if (decoded?.editable) texts[path] = decoded.text;
  }
  const synctex = texText(gunzipSync(synctexGz));
  const sync = parseSyncTeX(synctex);
  const map = lineMap({ revision, sync, pages: await pdfText(pdf), texts });
  return { ...map, rects: blockRects({ sync, synctex, texts }) };
}

/** The line map of one build, read from the store and the database, or why there is none. */
async function mapBuild(db: Db, store: BlobStore, job: Record<string, string>) {
  const pdf = await store.get(job.pdf_digest);
  const sync = await store.get(job.synctex_digest);
  if (!pdf || !sync) throw new Error('missing build output');
  const files: Record<string, Uint8Array> = {};
  for (const file of (
    await db.query('select path, digest from revision_files where revision_id = $1', [
      job.revision_id,
    ])
  ).rows) {
    const bytes = await store.get(file.digest);
    if (!bytes) throw new Error('missing revision blob');
    files[file.path] = bytes;
  }
  return makeLineMap(job.revision_id, pdf, sync, files);
}

/**
 * A job after each build: the line map of one project's latest successful build. Returns whether
 * there was one to do. Runs when nothing else waits, as the edit map does.
 */
export async function lineMapNext(pool: pg.Pool, store: BlobStore): Promise<boolean> {
  if (!pagesEnabled()) return false;
  try {
    return await transaction(
      pool,
      async (db) => {
        const job = (
          await db.query(`select b.* from builds b
          where b.status = 'succeeded' and b.pdf_digest is not null
            and b.lines_state is null
            -- Only builds of the last day: when the switch goes on, dormant papers are not all
            -- mapped at once; they get a map with their next build.
            and b.finished_at > now() - interval '1 day'
            and not exists (select 1 from builds newer
              where newer.project_id = b.project_id and newer.status = 'succeeded'
                and (newer.finished_at, newer.created_at, newer.id) >
                    (b.finished_at, b.created_at, b.id))
          order by b.finished_at desc for update of b skip locked limit 1`)
        ).rows[0];
        if (!job) return false;
        const finish = (state: string, digest: string | null = null) =>
          db.query('update builds set lines_state = $2, lines_digest = $3 where id = $1', [
            job.id,
            state,
            digest,
          ]);
        // Which step failed, as a fixed word: never the error's own message, which can hold
        // the paper's text.
        let step = 'lookup';
        try {
          if (!job.synctex_digest || !job.revision_id) {
            await finish('skipped');
            return true;
          }
          // The same revision built again (a cached build): the same map. Not one made before
          // the build's citation labels and headings were read: its blob has none.
          const hit = (
            await db.query(
              `select lines_digest from builds where project_id = $1 and revision_id = $2
               and pdf_digest = $3 and synctex_digest = $4 and lines_state = 'ready'
               and cites is not distinct from $5::jsonb and toc is not distinct from $6::jsonb
               limit 1`,
              [
                job.project_id,
                job.revision_id,
                job.pdf_digest,
                job.synctex_digest,
                job.cites == null ? null : JSON.stringify(job.cites),
                job.toc == null ? null : JSON.stringify(job.toc),
              ],
            )
          ).rows[0];
          if (hit) {
            await finish('ready', hit.lines_digest);
            return true;
          }
          step = 'map';
          const map: BuildMap = await mapBuild(db, store, job);
          if (job.cites) map.cites = job.cites;
          if (job.toc) map.toc = job.toc;
          step = 'store';
          await finish('ready', await store.put(gzipSync(JSON.stringify(map))));
        } catch (err) {
          console.error(`line map ${job.id} failed at ${step}: ${(err as Error).name}`);
          await finish('failed');
        }
        return true;
      },
      0,
    );
  } catch {
    console.error('line map transaction failed');
    return false;
  }
}
