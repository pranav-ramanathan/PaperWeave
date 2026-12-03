// Pages: the line map of a build, for the people on the paper. The worker makes it after the
// build (apps/workers linemap.ts) and stores it gzipped; here it is found and read back.
import { gunzipSync } from 'node:zlib';
import { authorize } from './authz.ts';
import type { BlobStore } from './blobs.ts';
import type { Db } from './db.ts';
import { AppError } from './errors.ts';
import { id } from './projects.ts';

export type BuildLines =
  /** The map, as JSON: a `LineMap` of @paperweave/latex. */
  | { state: 'ready'; json: string }
  /** Not made yet: asking again after a moment may answer. */
  | { state: 'pending' }
  /** There is none and will be none: the build failed, had no SyncTeX, or the map failed. */
  | { state: 'none' };

/**
 * The line map of a build of a paper the user is on, with the same check as every output of a
 * build: someone who is not on the paper is told there is no such project.
 */
export async function buildLines(
  db: Db,
  store: BlobStore,
  userId: string,
  projectId: string,
  buildId: string,
): Promise<BuildLines> {
  await authorize(db, userId, id(projectId), 'project.read');
  const build = (
    await db.query(
      `select b.status, b.pdf_digest, b.lines_state, b.lines_digest,
         -- What the worker will still map (its query in apps/workers linemap.ts): the latest
         -- successful build of the paper, of the last day.
         b.finished_at > now() - interval '1 day' and not exists (select 1 from builds newer
           where newer.project_id = b.project_id and newer.status = 'succeeded'
             and (newer.finished_at, newer.created_at, newer.id) >
                 (b.finished_at, b.created_at, b.id)) as due
       from builds b where b.id = $1 and b.project_id = $2`,
      [id(buildId), projectId],
    )
  ).rows[0];
  if (!build) throw new AppError('not_found', 'No such build.');
  if (build.status === 'queued') return { state: 'pending' };
  if (build.status !== 'succeeded' || !build.pdf_digest) return { state: 'none' };
  if (build.lines_state === null) return { state: build.due ? 'pending' : 'none' };
  if (build.lines_state !== 'ready' || !build.lines_digest) return { state: 'none' };
  const bytes = await store.get(build.lines_digest);
  if (!bytes) return { state: 'none' };
  return { state: 'ready', json: gunzipSync(bytes).toString('utf8') };
}
