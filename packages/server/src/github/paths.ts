// Which files of a linked repository are the paper's: one rule, used by a pull to decide what to
// read and by a push to decide what it may write or delete, so that the two always agree. A path
// the rule leaves out is never written, never deleted and never read: a pull keeps the paper's own
// copy, a push leaves GitHub's alone. Pure; nothing here reads a database or the network.
import { checkPath, leftOut, LIMITS, texName } from '../archive.ts';

/** A file's mode in a Git tree: 100644 a file, 100755 an executable one. */
const FILE_MODES = new Set(['100644', '100755']);
const MODE_REASON: Record<string, string> = {
  '120000': 'a symbolic link',
  '160000': 'a submodule',
};

/**
 * .git and .github, anywhere and in any case: Git's own data, and GitHub's workflows and settings.
 * Git refuses to check out .GIT or .Git as well, so a push that wrote one would break every clone.
 */
const gitOwn = (path: string) => path.split('/').some((p) => /^\.git(hub)?$/i.test(p));

/**
 * Why the file at `path` in the paper, `repo` in the repository, cannot be synced, or '' if it
 * can. The same for both directions: the import's own rules on names and types, the paper's rules
 * on names, plus Git's and GitHub's folders (looked for in the whole repository path, so a link
 * to the folder .github reaches nothing), composed Unicode, and the import's largest file.
 */
function unmanaged(repo: string, path: string, bytes: number): string {
  if (gitOwn(repo)) return 'it is in Git’s or GitHub’s own folder';
  if (path !== path.normalize('NFC')) return 'its name is not in composed Unicode (NFC)';
  const why = leftOut(path) || checkPath(path) || texName(path);
  if (why) return why;
  if (bytes > LIMITS.fileBytes) return 'it is over 50 MB';
  return '';
}

export type Placed = { path: string; reason: string };

/**
 * For a pull: one entry of a commit's tree, by its path in the repository. Null if the link does
 * not see it at all (outside the folder, or a folder itself); otherwise its path in the paper and
 * why it is left out ('' if it is the paper's).
 */
export function fromRepo(
  folder: string,
  entry: { path: string; mode: string; size?: number },
): Placed | null {
  if (entry.mode === '040000') return null;
  const prefix = folder ? `${folder}/` : '';
  if (!entry.path.startsWith(prefix)) return null;
  const path = entry.path.slice(prefix.length);
  if (!FILE_MODES.has(entry.mode)) return { path, reason: MODE_REASON[entry.mode] ?? 'not a file' };
  return { path, reason: unmanaged(entry.path, path, entry.size ?? 0) };
}

/** For a push: a file of the paper, by its path in the paper. Its path in the repository, and why it is not pushed ('' if it is). */
export function toRepo(folder: string, path: string, bytes: number): Placed {
  const repo = folder ? `${folder}/${path}` : path;
  return { path: repo, reason: unmanaged(repo, path, bytes) };
}

/** A Git LFS pointer stands for a file kept elsewhere; the file itself is not in the repository. */
const LFS = 'version https://git-lfs.github.com/spec/v1\n';

/** Why a file read from GitHub is left out by what is in it, or '' if it is not. */
export function unmanagedContent(bytes: Uint8Array): string {
  return bytes.length < 1024 && Buffer.from(bytes).toString('latin1').startsWith(LFS)
    ? 'a Git LFS pointer: the file itself is stored outside the repository'
    : '';
}
