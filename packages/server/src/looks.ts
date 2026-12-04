// Pages: the look of a build, for the people on the paper. The worker makes it after the build
// (apps/workers pagesjobs.ts) and stores it gzipped; here it is found and read back.
import { gunzipSync } from 'node:zlib';
import { authorize } from './authz.ts';
import type { BlobStore } from './blobs.ts';
import type { Db } from './db.ts';
import { AppError } from './errors.ts';
import { id } from './projects.ts';

export type BuildLook =
  /** The look, as JSON: a `PaperLook` of @paperweave/latex. */
  | { state: 'ready'; json: string }
  /** Not made yet: asking again after a moment may answer. */
  | { state: 'pending' }
  /** There is none and will be none: the build failed, or the look failed or was skipped. */
  | { state: 'none' };

/**
 * The look of a build of a paper the user is on, with the same check as every output of a
 * build: someone who is not on the paper is told there is no such project.
 */
export async function buildLook(
  db: Db,
  store: BlobStore,
  userId: string,
  projectId: string,
  buildId: string,
): Promise<BuildLook> {
  await authorize(db, userId, id(projectId), 'project.read');
  const build = (
    await db.query(
      `select b.status, b.pdf_digest, b.look_state, b.look_digest,
         -- What the worker will still look at (its query in apps/workers pagesjobs.ts): the latest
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
  if (build.look_state === null) return { state: build.due ? 'pending' : 'none' };
  if (build.look_state !== 'ready' || !build.look_digest) return { state: 'none' };
  const bytes = await store.get(build.look_digest);
  if (!bytes) return { state: 'none' };
  return { state: 'ready', json: gunzipSync(bytes).toString('utf8') };
}
