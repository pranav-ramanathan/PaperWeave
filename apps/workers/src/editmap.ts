import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import {
  decodeFile,
  type EditMap,
  type MarkBox,
  markProject,
  pageMatches,
  type ProjectPiece,
  readMarks,
} from '@paperweave/latex';
import { type BlobStore, TEXT_FILE, transaction } from '@paperweave/server';
import type pg from 'pg';
import { compile, PDF_BYTES, readOwn } from './compile.ts';

type Page = EditMap['pages'][string];
/** A page as read, with what decides whether the server's plain flip of a click is right. */
type ReadPage = Page & { rotate?: number; userUnit?: number };

/**
 * Join positions to decoded source offsets and keep only unchanged plain pages. A rotated or
 * scaled page (`/Rotate`, `/UserUnit`) is left out: the server turns a click into PDF space by a
 * flip only, which on such a page would reach a piece somewhere else.
 */
export function makeEditMap(
  boxes: MarkBox[],
  pieces: ProjectPiece[],
  plain: ReadPage[],
  marked: Page[],
): EditMap {
  const byId = new Map(pieces.map((piece) => [piece.id, piece]));
  const marks = boxes.map((box) => {
    const piece = byId.get(box.id);
    if (!piece) throw new Error('position has no source piece');
    return { ...box, file: piece.file, from: piece.from, to: piece.to };
  });
  const pages: EditMap['pages'] = {};
  plain.forEach((page, i) => {
    const upright = (page.rotate ?? 0) % 360 === 0 && (page.userUnit ?? 1) === 1;
    if (upright && marked[i] && pageMatches(page.items, marked[i].items))
      pages[i + 1] = { view: page.view, items: page.items };
  });
  return { v: 1, marks, pages };
}

async function pdfPages(bytes: Uint8Array): Promise<ReadPage[]> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({
    data: new Uint8Array(bytes),
    useSystemFonts: true,
    disableFontFace: true,
  });
  const doc = await task.promise;
  try {
    const pages: ReadPage[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      pages.push({
        view: page.view as Page['view'],
        rotate: page.rotate,
        userUnit: page.userUnit,
        items: (await page.getTextContent()).items
          .filter((item) => 'str' in item)
          .map(({ str, transform, width, height }) => ({ str, transform, width, height })),
      });
    }
    return pages;
  } finally {
    await task.destroy();
  }
}

/** The lowest-priority job: build a marker map for one project's latest successful build. */
export async function mapNext(
  pool: pg.Pool,
  store: BlobStore,
  image: string,
  // As long as a real build may run: the worker does one thing at a time, and a build asked for
  // while a map is made waits for it.
  seconds = 60,
): Promise<boolean> {
  if (process.env.PAPERWEAVE_PDF_EDIT !== '1') return false;
  // The image is the running worker's toolchain, already included in the build's cache key.
  void image;
  try {
    return await transaction(
      pool,
      async (db) => {
        const job = (
          await db.query(`select b.* from builds b
          where b.status = 'succeeded' and b.pdf_digest is not null
            and b.edit_map_state is null
            -- Only builds of the last day: when the switch goes on, dormant papers are not all
            -- given a marked build; they get a map with their next build.
            and b.finished_at > now() - interval '1 day'
            and not exists (select 1 from builds newer
              where newer.project_id = b.project_id and newer.status = 'succeeded'
                and (newer.finished_at, newer.created_at, newer.id) >
                    (b.finished_at, b.created_at, b.id))
          order by b.finished_at desc for update of b skip locked limit 1`)
        ).rows[0];
        if (!job) return false;
        const finish = (state: string, digest: string | null = null) =>
          db.query('update builds set edit_map_state = $2, edit_map_digest = $3 where id = $1', [
            job.id,
            state,
            digest,
          ]);
        let work: string | undefined;
        // Which step failed, as a fixed word: the log has to tell a TeX error from a missing blob
        // from Docker not answering, without the error's own message.
        let step = 'lookup';
        try {
          if (job.compiler !== 'pdflatex') {
            await finish('skipped');
            return true;
          }
          const hit = (
            await db.query(
              `select edit_map_digest from builds where cache_key = $1 and project_id = $2
             and edit_map_state = 'ready' limit 1`,
              [job.cache_key, job.project_id],
            )
          ).rows[0];
          if (hit) {
            await finish('ready', hit.edit_map_digest);
            return true;
          }
          const revision = (
            await db.query('select root, created_at from revisions where id = $1', [
              job.revision_id,
            ])
          ).rows[0];
          const files = (
            await db.query('select path, digest from revision_files where revision_id = $1', [
              job.revision_id,
            ])
          ).rows;
          step = 'files';
          work = mkdtempSync(join(tmpdir(), 'paperweave-editmap-'));
          const src = join(work, 'src');
          const out = join(work, 'out');
          const texts: Record<string, string> = {};
          for (const file of files) {
            const bytes = await store.get(file.digest);
            if (!bytes) throw new Error('missing revision blob');
            mkdirSync(dirname(join(src, file.path)), { recursive: true });
            writeFileSync(join(src, file.path), bytes);
            const decoded = TEXT_FILE.test(file.path) ? decodeFile(bytes) : null;
            if (decoded?.editable) texts[file.path] = decoded.text;
          }
          const marked = markProject(texts, revision.root);
          for (const [path, text] of Object.entries(marked.files)) {
            if (path.endsWith('.tex') && !marked.unmarked.includes(path))
              writeFileSync(join(src, path), text);
          }
          step = 'compile';
          const result = await compile(
            src,
            revision.root,
            out,
            seconds,
            'pdflatex',
            Math.floor(new Date(revision.created_at).getTime() / 1000),
            undefined,
          );
          if (!result.ok) throw new Error('marked compilation failed');
          step = 'marks';
          const boxes = readMarks(result.aux, marked.pieces);
          step = 'pdf';
          const plain = await store.get(job.pdf_digest);
          const pdf = result.pdf && readOwn(out, join(out, result.pdf), PDF_BYTES);
          if (!plain || !pdf) throw new Error('missing PDF');
          step = 'map';
          const map = makeEditMap(boxes, marked.pieces, await pdfPages(plain), await pdfPages(pdf));
          await finish('ready', await store.put(gzipSync(JSON.stringify(map))));
        } catch (err) {
          // Errors from TeX or PDF parsing can contain paper text; never log their messages.
          console.error(`edit map ${job.id} failed at ${step}: ${(err as Error).name}`);
          await finish('failed');
        } finally {
          if (work) rmSync(work, { recursive: true, force: true });
        }
        return true;
      },
      0,
    );
  } catch {
    console.error('edit map transaction failed');
    return false;
  }
}
