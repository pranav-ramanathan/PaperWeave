// A push: the paper, frozen as one of its own revisions, sent to the linked branch as one commit
// on top of the commit the paper is in step with. Only the files the managed-path rule calls the
// paper's are written or deleted; everything else in the repository is carried over untouched
// (`base_tree`). What GitHub stored is read back and compared before the commit is made, and the
// branch moves only forward (`force: false`), so nothing on GitHub is ever overwritten. The commit
// carries the pusher's GitHub name and GitHub's noreply address for them, never anything PaperWeave
// knows them by.
import { AppError } from '../errors.ts';
import { blob, cutRevision } from '../revisions.ts';
import type { GithubLink } from './access.ts';
import type { Repo, TreeChange } from './api.ts';
import { GitHubError } from './fetch.ts';
import { blobSha } from './gitobject.ts';
import { fromRepo } from './paths.ts';
import { type SyncContext, syncedCommit, waitingPull } from './pull.ts';
import { finishPush, type PushedNote, pushSet } from './pushed.ts';

export type PushResult = {
  commit: string;
  /** The number of the paper's revision the commit is of. */
  revision: number;
  pushed: number;
  deleted: number;
  notPushed: { path: string; reason: string }[];
  /** GitHub already had everything: no request that writes was made. */
  nothing?: true;
};
export type PushJob = {
  id: string;
  message: string;
  /** The pusher at GitHub: their name (or login) and noreply address go into the commit. */
  me: { id: number; login: string; name: string | null };
};

export const PUSHED_FROM = 'Pushed from PaperWeave.';
export const MESSAGE_MAX = 500;
/** Changes sent in one tree request; larger sets are chained, each tree built on the one before. */
const TREE_CHUNK = 100;
/** Text sent inside a tree request, in one request and for one file; larger files go as blobs. */
const INLINE_CHUNK_BYTES = 1024 * 1024;
const INLINE_FILE_BYTES = 256 * 1024;

const FILE_MODES = new Set(['100644', '100755']);

/** The commit message: the person's own words, one to 500 characters, as they typed them. */
export function pushMessage(raw: unknown): string {
  const message = typeof raw === 'string' ? raw.trim() : '';
  if (!message)
    throw new AppError('invalid_input', 'Say what changed: the commit needs a message.');
  if (message.length > MESSAGE_MAX)
    throw new AppError('invalid_input', `A message is at most ${MESSAGE_MAX} characters.`);
  return message;
}

/** The text of bytes that are valid UTF-8 and survive JSON as they are, or null. */
function inlineText(bytes: Uint8Array): string | null {
  if (bytes.length > INLINE_FILE_BYTES) return null;
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    return text.includes('\0') ? null : text;
  } catch {
    return null;
  }
}

type Change = { repo: string; mode: string; sha: string; digest: string };

/**
 * Push the paper to the linked branch. May be run again from its start after GitHub asked to wait:
 * the revision it froze and the commit it made are written on the job, and are used again rather
 * than made again.
 */
export async function push(
  ctx: SyncContext,
  link: GithubLink,
  repo: Repo,
  job: PushJob,
): Promise<PushResult> {
  const { pool, store, api } = ctx;
  const name = repo.full_name;
  const message = pushMessage(job.message);

  const readHead = () =>
    api.branchHead(name, link.branch).catch((err) => {
      if (err instanceof GitHubError && err.status === 409)
        throw new AppError('conflict', 'This repository is empty. Add a README on GitHub first.');
      if (err instanceof GitHubError && err.status === 404)
        throw new AppError('not_found', `${name} has no branch named ${link.branch}.`);
      throw err;
    });
  /** The branch is at a commit a push made: bring the GitHub version in step, and say what was pushed. */
  const finish = async (commit: string): Promise<PushResult | null> => {
    const done = await finishPush(pool, store, link, commit, ctx.userId);
    if (!done || done.job !== job.id) return null;
    return {
      commit,
      revision: done.number,
      pushed: done.pushed,
      deleted: done.deleted,
      notPushed: done.notPushed,
    };
  };

  const head = await readHead();
  // This job's own commit, already on the branch (it was run again after the branch moved, or
  // after all but the last word was done), or another push's that never finished: finished first
  // either way.
  const already = await finish(head);
  if (already) return already;

  if (await waitingPull(pool, link))
    throw new AppError(
      'conflict',
      'Changes from GitHub are waiting to be merged. Review or discard them, then push.',
    );
  const synced = await syncedCommit(pool, link);
  if (!synced)
    throw new AppError('conflict', 'This paper is not yet in step with GitHub. Pull first.');
  if (head !== synced)
    throw new AppError('conflict', 'GitHub has changes this paper does not have. Pull first.');

  // What this job wrote down on an earlier run: the revision it froze, and the commit it made.
  const mine = (
    await pool.query('select params, commit_pending from github_jobs where id = $1', [job.id])
  ).rows[0] as
    | { params: { revision?: { id: string; number: number } }; commit_pending: string | null }
    | undefined;
  let frozen = mine?.params?.revision;
  if (!frozen) {
    // The paper as it is now, as a revision of its own: what is typed after this is not pushed.
    frozen = await cutRevision(pool, store, ctx.userId, link.project_id);
    await pool.query(
      `update github_jobs set params = params || jsonb_build_object('revision', $2::jsonb)
       where id = $1`,
      [job.id, JSON.stringify(frozen)],
    );
  }
  const { managed, notPushed, paths } = await pushSet(pool, link, frozen.id);

  const base = await api.commit(name, head);
  const before = await api.tree(name, base.tree.sha);
  if (before.truncated)
    throw new AppError(
      'invalid_input',
      'Too large to push: GitHub cannot list all of this repository’s files at once.',
    );
  const remote = new Map(before.tree.map((e) => [e.path, e]));

  // Git's id for each of the paper's files: remembered from a pull or an earlier push, or worked out.
  const ids = new Map(
    (
      await pool.query('select digest, git_sha from github_blobs where digest = any($1::text[])', [
        managed.map((m) => m.digest),
      ])
    ).rows.map((r) => [r.digest as string, r.git_sha as string]),
  );
  const changes: Change[] = [];
  for (const f of managed) {
    const there = remote.get(f.repo);
    if (there && !FILE_MODES.has(there.mode)) {
      // A folder, a link or a submodule has that name on GitHub: it is left as it is.
      notPushed.push({
        path: f.path,
        reason: 'GitHub has something else by that name (a folder, a link or a submodule)',
      });
      continue;
    }
    let sha = ids.get(f.digest);
    if (!sha) {
      const bytes = await blob(store, f.digest);
      sha = blobSha(bytes);
      await pool.query(
        `insert into github_blobs (git_sha, digest, bytes) values ($1, $2, $3)
         on conflict (git_sha) do nothing`,
        [sha, f.digest, bytes.length],
      );
      ids.set(f.digest, sha);
    }
    // A file GitHub marks executable stays so.
    if (there?.sha !== sha)
      changes.push({ repo: f.repo, mode: there?.mode ?? '100644', sha, digest: f.digest });
  }
  // Gone from the paper, and the paper's on GitHub: deleted there. A file the last pull left where
  // it was (a Git LFS pointer) is not the paper's, and a path the paper still has a file at, of
  // whatever kind, is not gone.
  const leftThere = new Set(
    (
      (
        await pool.query(
          `select s.left_out from github_snapshots s join projects p on p.base_revision_id = s.revision_id
           where p.id = $1`,
          [link.mirror_id],
        )
      ).rows[0]?.left_out as { path: string }[] | undefined
    )?.map((l) => l.path),
  );
  const deletions: string[] = [];
  for (const entry of before.tree) {
    const placed = fromRepo(link.folder, entry);
    if (placed && !placed.reason && !paths.has(placed.path) && !leftThere.has(placed.path))
      deletions.push(entry.path);
  }

  if (!changes.length && !deletions.length)
    return {
      commit: head,
      revision: frozen.number,
      pushed: 0,
      deleted: 0,
      notPushed,
      nothing: true,
    };

  // The commit this job made on an earlier run, if it still fits: its parent is the head.
  let commit = mine?.commit_pending ?? null;
  if (commit) {
    const made = await api.commit(name, commit).catch((err) => {
      if (err instanceof GitHubError) return null;
      throw err;
    });
    if (made?.parents[0]?.sha !== head) commit = null;
  }
  if (!commit) {
    const tree = await send(ctx, job.id, name, base.tree.sha, changes, deletions);
    await ctx.progress({ checking: true });
    const checked = await check(ctx, name, tree, before.tree, changes, deletions);
    const person = {
      name: job.me.name?.trim() || job.me.login,
      email: `${job.me.id}+${job.me.login}@users.noreply.github.com`,
    };
    commit = await api.createCommit(name, {
      message: `${message}\n\n${PUSHED_FROM}`,
      tree: checked,
      parents: [head],
      author: person,
      committer: person,
    });
    // Written before the branch moves: if this stops right after, whoever comes next finds the
    // commit at the head of the branch and knows which revision of the paper it is.
    const note: PushedNote = {
      revision: frozen.id,
      number: frozen.number,
      tree: checked,
      pushed: changes.length,
      deleted: deletions.length,
    };
    await pool.query(
      `update github_jobs set commit_pending = $2::text,
         params = jsonb_set(params, '{commits}',
           coalesce(params->'commits', '{}') || jsonb_build_object($2::text, $3::jsonb))
       where id = $1`,
      [job.id, commit, JSON.stringify(note)],
    );
  }

  try {
    await api.updateRef(name, link.branch, commit);
  } catch (err) {
    if (!(err instanceof GitHubError) || ![403, 409, 422].includes(err.status)) throw err;
    if (/protected branch|rule violations|required status/i.test(err.githubMessage))
      throw new AppError(
        'permission_denied',
        `GitHub does not allow pushing straight to \`${link.branch}\` here.`,
      );
    // Refused, yet the branch may be where it was sent: an answer that was lost and tried again.
    const now = await readHead();
    if (now !== commit) {
      // Or where this same job sent it, run twice at once: that commit is the push.
      const other = await finish(now);
      if (other) return other;
      if (err.status === 403)
        throw new AppError(
          'permission_denied',
          `GitHub did not allow PaperWeave to update \`${link.branch}\`. Nothing was written.`,
        );
      throw new AppError(
        'conflict',
        'GitHub changed while pushing. Nothing was written. Pull first.',
      );
    }
  }
  const done = await finish(commit);
  if (!done) throw new Error('the pushed commit was not recorded');
  return done;
}

/** Send the changed files and the deletions as trees, each built on the one before, and return the last. */
async function send(
  ctx: SyncContext,
  jobId: string,
  name: string,
  baseTree: string,
  changes: Change[],
  deletions: string[],
): Promise<string> {
  const has = new Set(
    (await ctx.pool.query("select params->'sent' as sent from github_jobs where id = $1", [jobId]))
      .rows[0]?.sent as string[] | null,
  );
  let tree = baseTree;
  let chunk: TreeChange[] = [];
  let inline = 0;
  let sent = 0;
  const flush = async () => {
    if (!chunk.length) return;
    tree = (await ctx.api.createTree(name, tree, chunk)).sha;
    chunk = [];
    inline = 0;
  };
  // Deletions go first, and in a tree of their own when a file is going where a folder was or a
  // folder where a file was: GitHub cannot be told both in one request.
  for (const path of deletions) {
    chunk.push({ path, mode: '100644', type: 'blob', sha: null });
    if (chunk.length >= TREE_CHUNK) await flush();
  }
  const under = (a: string, b: string) => a.startsWith(`${b}/`);
  if (deletions.some((d) => changes.some((c) => under(c.repo, d) || under(d, c.repo))))
    await flush();
  for (const c of changes) {
    await ctx.progress({ sending: ++sent, of: changes.length });
    const bytes = await blob(ctx.store, c.digest);
    const text = inlineText(bytes);
    if (text === null) {
      // Not text GitHub can be handed as it is: sent as a blob of its own, byte for byte. Each is
      // written down once GitHub has it, so that a push GitHub tells to wait does not send them
      // all again when it goes on: with hundreds of pictures it would never get past the limit.
      if (!has.has(c.sha)) {
        await ctx.api.createBlob(name, bytes);
        await ctx.pool.query(
          `update github_jobs
           set params = jsonb_set(params, '{sent}', coalesce(params->'sent', '[]') || to_jsonb($2::text))
           where id = $1`,
          [jobId, c.sha],
        );
      }
      chunk.push({ path: c.repo, mode: c.mode, type: 'blob', sha: c.sha });
    } else {
      if (inline + bytes.length > INLINE_CHUNK_BYTES) await flush();
      inline += bytes.length;
      chunk.push({ path: c.repo, mode: c.mode, type: 'blob', content: text });
    }
    if (chunk.length >= TREE_CHUNK) await flush();
  }
  await flush();
  return tree;
}

/**
 * Read back what GitHub stored and hold it to what was sent: every written file with the id worked
 * out here, every deleted one gone, and everything else exactly as it was. Text GitHub stored
 * differently (it may change line endings) is sent again as bytes. Returns the tree to commit.
 * Nothing anyone can see has changed yet, so a difference stops the push with nothing done.
 */
async function check(
  ctx: SyncContext,
  name: string,
  tree: string,
  before: { path: string; mode: string; type: string; sha: string }[],
  changes: Change[],
  deletions: string[],
): Promise<string> {
  const want = new Map(
    before.filter((e) => e.type !== 'tree').map((e) => [e.path, `${e.mode} ${e.sha}`]),
  );
  for (const path of deletions) want.delete(path);
  for (const c of changes) want.set(c.repo, `${c.mode} ${c.sha}`);
  for (let round = 0; ; round++) {
    const now = await ctx.api.tree(name, tree);
    const got = new Map(
      now.tree.filter((e) => e.type !== 'tree').map((e) => [e.path, `${e.mode} ${e.sha}`]),
    );
    const drifted = changes.filter((c) => got.get(c.repo) !== want.get(c.repo));
    const rest =
      !now.truncated &&
      got.size === want.size &&
      [...want].every(
        ([path, entry]) => got.get(path) === entry || drifted.some((c) => c.repo === path),
      );
    if (rest && !drifted.length) return tree;
    if (!rest || round > 0)
      throw new AppError(
        'conflict',
        'GitHub did not store the files as they were sent. Nothing was written. Try again.',
      );
    const again: TreeChange[] = [];
    for (const c of drifted) {
      await ctx.api.createBlob(name, await blob(ctx.store, c.digest));
      again.push({ path: c.repo, mode: c.mode, type: 'blob', sha: c.sha });
    }
    for (let i = 0; i < again.length; i += TREE_CHUNK)
      tree = (await ctx.api.createTree(name, tree, again.slice(i, i + TREE_CHUNK))).sha;
  }
}
