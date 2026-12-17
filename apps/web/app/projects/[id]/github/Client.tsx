'use client';
// The GitHub page's island: the buttons, the link form, and a job watched while it is under way.
// What it shows is decided by the server (githubStatus, jobStatus); nothing here is trusted by it.
import type { GithubStatus, JobStatus, LinkableRepo } from '@paperweave/server';
import { useRouter } from 'next/navigation';
import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useId,
  useState,
  useSyncExternalStore,
} from 'react';
import { Button } from '../../../../components/ui/button';
import { Input } from '../../../../components/ui/input';
import { Label } from '../../../../components/ui/label';
import { NativeSelect, NativeSelectOption } from '../../../../components/ui/native-select';
import { confirmPublicGithub, githubJob, startGithub, unlinkGithub } from './actions';

const LIVE = ['authorizing', 'queued', 'running', 'waiting'];
const PUBLIC = 'Everything pushed will be visible to anyone on the internet.';

const nothing = () => () => {};
/** A time in the reader's own zone and words, once the page runs in their browser; the date until then. */
function When({ iso }: { iso: string }) {
  const here = useSyncExternalStore(
    nothing,
    () => true,
    () => false,
  );
  const date = new Date(iso);
  const today = here && date.toDateString() === new Date().toDateString();
  return (
    <time dateTime={iso} className="figures">
      {!here
        ? `on ${iso.slice(0, 10)}`
        : today
          ? `at ${date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`
          : `on ${date.toLocaleDateString(undefined, { dateStyle: 'medium' })}`}
    </time>
  );
}

/** A problem, said as a line of text with a rule at its left: no box, no tint. */
function Problem({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="sheet-text border-l-2 border-l-finding-line pl-3">
      {children}
    </p>
  );
}

const short = (sha: string) => sha.slice(0, 7);
// MESSAGE_MAX of the service (github/push.ts), which checks it again: this file runs in the browser.
const MESSAGE_MAX = 500;

export default function Client(props: {
  projectId: string;
  paperName: string;
  status: GithubStatus;
  /** The job to show: the one this person came back from GitHub for, or one under way. */
  job: JobStatus | null;
  /** Whether `job` is the one named in the address (the person's own trip), not just one under way. */
  mine: boolean;
  places: { web: string; install: string | null };
}) {
  const { projectId, status, places } = props;
  const router = useRouter();
  const [job, setJob] = useState(props.job);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [unlinking, setUnlinking] = useState(false);
  // The server's word replaces what was held here whenever the page is read again.
  useEffect(() => setJob(props.job), [props.job]);

  const live = !!job && LIVE.includes(job.state);
  const jobId = job?.id;
  useEffect(() => {
    if (!live || !jobId) return;
    let stopped = false;
    const timer = setInterval(async () => {
      const next = await githubJob(jobId).catch(() => null);
      if (stopped || !next) return;
      if ('error' in next) {
        setError(next.error);
        setJob(null);
        return;
      }
      setJob(next);
      if (LIVE.includes(next.state)) return;
      const merge = next.state === 'done' && next.kind !== 'push' && next.result?.merge;
      // Linked or pulled, with changes from GitHub to look at: straight to the merge. Otherwise the page as
      // it now stands (the list of repositories needs nothing read again).
      if (typeof merge === 'string' && merge.startsWith('/projects/'))
        window.location.assign(merge);
      else if (next.kind !== 'repos' || next.state === 'failed') router.refresh();
    }, 2000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [live, jobId, router]);

  async function start(
    kind: 'repos' | 'link' | 'pull' | 'push',
    params: Record<string, unknown> = {},
  ) {
    setBusy(true);
    setError(null);
    const started = await startGithub(projectId, kind, params).catch(() => ({
      error: 'That did not go through. Nothing changed. Try again.',
    }));
    if ('error' in started) {
      setError(started.error);
      setBusy(false);
      return;
    }
    // To GitHub and back; the page itself goes, since a form may only be sent to this site.
    if (started.url) window.location.assign(started.url);
    else {
      router.replace(`/projects/${projectId}/github?job=${started.job}`);
      setBusy(false);
    }
  }

  async function act(fn: () => Promise<{ ok: true } | { error: string }>) {
    setBusy(true);
    setError(null);
    const done = await fn().catch(() => ({ error: 'That did not go through. Try again.' }));
    setBusy(false);
    if ('error' in done) return setError(done.error);
    setUnlinking(false);
    router.replace(`/projects/${projectId}/github`);
    router.refresh();
  }

  const failed = job?.state === 'failed' && typeof job.result?.error === 'string';
  const repos =
    !status.linked && status.canLink && props.mine && job?.kind === 'repos' && job.state === 'done'
      ? ((job.result?.repos as LinkableRepo[] | undefined) ?? null)
      : null;

  // Pull and Push are for a paper whose link is in order, for those who may write and export it.
  const sync = status.linked && status.state === 'ok' && status.canSync && !live ? status : null;
  // What this person's own pull or push came to, said until the page is left.
  const finished =
    status.linked && props.mine && job?.state === 'done' && !('error' in (job.result ?? {}))
      ? job
      : null;

  return (
    <div className="flex flex-col gap-6">
      {/* How things stand, said once; read out when it changes. */}
      <div aria-live="polite" className="flex flex-col gap-3">
        {status.linked ? (
          <Standing status={status} places={places} />
        ) : (
          !repos && <Unlinked status={status} />
        )}
        {live && job && <p className="sheet-text">{running(job)}</p>}
        {finished && status.linked && (
          <Finished job={finished} repo={`${places.web}/${status.repo}`} />
        )}
      </div>
      {failed && <Problem>{job!.result!.error as string}</Problem>}
      {error && <Problem>{error}</Problem>}

      {!status.linked && status.canLink && !live && !repos && (
        <div className="flex flex-col items-start gap-2">
          <Button type="button" disabled={busy} onClick={() => start('repos')}>
            Link to GitHub
          </Button>
          <p className="sheet-note">GitHub will ask whether PaperWeave may act for you.</p>
        </div>
      )}
      {repos && !live && (
        <LinkForm
          repos={repos}
          more={job?.result?.more === true}
          login={typeof job?.result?.login === 'string' ? job.result.login : ''}
          install={places.install}
          busy={busy}
          onLink={(params) => start('link', params)}
        />
      )}

      {status.linked && status.state === 'public_unconfirmed' && status.canLink && !live && (
        <div>
          <Button
            type="button"
            disabled={busy}
            onClick={() => act(() => confirmPublicGithub(projectId))}
          >
            Confirm and go on syncing
          </Button>
        </div>
      )}

      {sync && (
        <div className="flex flex-col gap-5">
          {/* Changes waiting to be merged come first: nothing can be pushed past them. */}
          <div className="flex flex-wrap gap-2">
            {sync.waiting && (
              <Button asChild>
                <a href={sync.waiting.merge}>Review the changes</a>
              </Button>
            )}
            <Button type="button" variant="outline" disabled={busy} onClick={() => start('pull')}>
              Pull
            </Button>
          </div>
          {sync.synced && !sync.waiting && (
            <PushForm busy={busy} onPush={(message) => start('push', { message })} />
          )}
        </div>
      )}

      {status.linked && status.leftOut.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm">
            {status.leftOut.length === 1
              ? '1 file was left in the repository, untouched'
              : `${status.leftOut.length} files were left in the repository, untouched`}
          </summary>
          <ul className="mt-2 flex flex-col gap-1">
            {status.leftOut.map((f) => (
              <li key={f.path} className="sheet-note [overflow-wrap:anywhere]">
                <span className="text-foreground">{f.path}</span>: {f.reason}
              </li>
            ))}
          </ul>
        </details>
      )}

      {status.linked && status.canLink && !live && (
        <div className="mt-6">
          <hr className="rule-hair mb-4" />
          {unlinking ? (
            <div className="flex flex-col items-start gap-3">
              <p className="sheet-text">
                Unlink this paper from {status.repo}? The paper and the repository both stay as they
                are. Linking again later starts with a full comparison.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="destructive"
                  disabled={busy}
                  onClick={() => act(() => unlinkGithub(projectId))}
                >
                  Unlink
                </Button>
                <Button type="button" variant="outline" onClick={() => setUnlinking(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <Button
              type="button"
              variant="link"
              className="px-0"
              onClick={() => setUnlinking(true)}
            >
              Unlink from GitHub
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** What a job under way is doing, in one sentence. */
function running(job: JobStatus): ReactNode {
  if (job.state === 'waiting' && job.waitUntil)
    return (
      <>
        GitHub asked PaperWeave to wait, until <When iso={job.waitUntil} />. This continues by
        itself.
      </>
    );
  if (job.state === 'authorizing' || job.state === 'queued')
    return 'Waiting for GitHub sync to start.';
  const p = job.progress as {
    reading?: number;
    sending?: number;
    of?: number;
    checking?: boolean;
  } | null;
  if (p && typeof p.reading === 'number' && typeof p.of === 'number')
    return `Reading ${p.reading} of ${p.of} files from GitHub.`;
  if (p && typeof p.sending === 'number' && typeof p.of === 'number')
    return `Sending ${p.sending} of ${p.of} files to GitHub.`;
  if (p?.checking) return 'Checking what GitHub received.';
  return {
    repos: 'Asking GitHub which repositories you can push to.',
    link: 'Linking, and reading the files from GitHub.',
    pull: 'Reading from GitHub.',
    push: 'Sending to GitHub.',
  }[job.kind];
}

/** What a pull or a push that has ended came to, in one sentence. */
function Finished({ job, repo }: { job: JobStatus; repo: string }) {
  const r = job.result as {
    commit?: unknown;
    revision?: unknown;
    nothing?: unknown;
    upToDate?: unknown;
    notPushed?: unknown;
  } | null;
  const sha = typeof r?.commit === 'string' && /^[0-9a-f]{40}$/.test(r.commit) ? r.commit : null;
  if (job.kind === 'push') {
    // The paper's files that stayed behind, each with its reason: a push never sends them.
    const kept = (Array.isArray(r?.notPushed) ? r.notPushed : []).filter(
      (f): f is { path: string; reason: string } =>
        typeof f?.path === 'string' && typeof f?.reason === 'string',
    );
    const said = r?.nothing ? (
      <p className="sheet-text">Nothing to push.</p>
    ) : sha && typeof r?.revision === 'number' ? (
      <p className="sheet-text">
        Pushed revision <span className="figures">{r.revision}</span> as{' '}
        <a className="sheet-link figures" href={`${repo}/commit/${sha}`} rel="noreferrer">
          {short(sha)}
        </a>
        .
      </p>
    ) : null;
    if (!said) return null;
    return (
      <>
        {said}
        {kept.length > 0 && (
          <div>
            <p className="sheet-text">
              {kept.length === 1
                ? '1 file of the paper was not pushed:'
                : `${kept.length} files of the paper were not pushed:`}
            </p>
            <ul className="mt-1 flex flex-col gap-1">
              {kept.map((f) => (
                <li key={f.path} className="sheet-note [overflow-wrap:anywhere]">
                  <span className="text-foreground">{f.path}</span>: {f.reason}
                </li>
              ))}
            </ul>
          </div>
        )}
      </>
    );
  }
  if (job.kind === 'pull' && sha && r?.upToDate)
    return (
      <p className="sheet-text">
        Already in step with commit <span className="figures">{short(sha)}</span>.
      </p>
    );
  return null;
}

/** The push form: what changed, in the person's words. It becomes the commit's message. */
function PushForm(props: { busy: boolean; onPush(message: string): void }) {
  const id = useId();
  const [message, setMessage] = useState('');
  return (
    <form
      className="blanks flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        props.onPush(message);
      }}
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-message`}>What changed</Label>
        <Input
          id={`${id}-message`}
          required
          maxLength={MESSAGE_MAX}
          aria-describedby={`${id}-message-help`}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
        <p id={`${id}-message-help`} className="sheet-note">
          Your GitHub name and GitHub&rsquo;s private noreply address go into the commit. Your
          PaperWeave email never does.
        </p>
      </div>
      <div>
        <Button type="submit" disabled={props.busy}>
          Push
        </Button>
      </div>
    </form>
  );
}

function Unlinked({ status }: { status: GithubStatus }) {
  return (
    <p className="sheet-text">
      This paper is not linked to GitHub.{' '}
      {status.canLink
        ? 'Link it to a branch of a repository you can push to. Linking overwrites nothing: what is on GitHub arrives as changes for you to review.'
        : 'The owner can link it.'}
    </p>
  );
}

/** A linked paper: where it is linked to, and how the two stand, each in a sentence. */
function Standing({
  status,
  places,
}: {
  status: Extract<GithubStatus, { linked: true }>;
  places: { web: string; install: string | null };
}) {
  const repo = `${places.web}/${status.repo}`;
  const commit = (sha: string) => (
    <a className="sheet-link figures" href={`${repo}/commit/${sha}`} rel="noreferrer">
      {short(sha)}
    </a>
  );
  return (
    <>
      <p className="sheet-text [overflow-wrap:anywhere]">
        Linked to{' '}
        <a className="sheet-link" href={repo} rel="noreferrer">
          {status.repo}
        </a>
        , branch {status.branch}
        {status.folder && <>, folder {status.folder}</>}.
        {!status.private && ' The repository is public.'}
      </p>
      {status.state === 'reconnect' ? (
        <Problem>
          The PaperWeave app cannot reach {status.repo}.{' '}
          {places.install ? (
            <a className="sheet-link" href={places.install} rel="noreferrer">
              Install it on that repository again
            </a>
          ) : (
            'Install it on that repository again'
          )}
          , and syncing goes on from where it stopped.
        </Problem>
      ) : status.state === 'public_unconfirmed' ? (
        <Problem>
          {status.repo} is now public. {PUBLIC}{' '}
          {status.canLink
            ? 'Nothing is synced until you confirm.'
            : 'The owner must confirm before syncing.'}
        </Problem>
      ) : status.waiting ? (
        <p className="sheet-text">
          Changes from GitHub, commit {commit(status.waiting.commit)}, pulled by {status.waiting.by}{' '}
          <When iso={status.waiting.at} />, wait to be merged.
        </p>
      ) : status.synced ? (
        <p className="sheet-text">
          In step with commit {commit(status.synced.commit)},{' '}
          {status.synced.direction === 'push' ? 'pushed' : 'pulled'} by {status.synced.by}{' '}
          <When iso={status.synced.at} />.
        </p>
      ) : (
        <p className="sheet-text">
          Not yet in step: nothing from GitHub has been merged into the paper.
        </p>
      )}
    </>
  );
}

/** The link form: a repository the person can push to, a branch, and a folder if the paper is in one. */
function LinkForm(props: {
  repos: LinkableRepo[];
  more: boolean;
  login: string;
  install: string | null;
  busy: boolean;
  onLink(params: Record<string, unknown>): void;
}) {
  const { repos, install } = props;
  const id = useId();
  const [chosen, setChosen] = useState(repos[0]?.id ?? 0);
  const repo = repos.find((r) => r.id === chosen);
  // The branch follows the repository until the person types one.
  const [branch, setBranch] = useState<string | null>(null);
  const [folder, setFolder] = useState('');
  const [publicOk, setPublicOk] = useState(false);

  const add = install && (
    <a className="sheet-link" href={install} rel="noreferrer">
      {repos.length
        ? 'Add it to the PaperWeave app on GitHub'
        : 'Install the PaperWeave app on GitHub'}
    </a>
  );
  if (!repo)
    return (
      <p className="sheet-text">
        The PaperWeave app is not installed on any repository
        {props.login && <> that {props.login} can push to</>}. {add ?? 'Install it on GitHub'},
        choose the repository there, then come back and press Link to GitHub.
      </p>
    );

  const submit = (e: FormEvent) => {
    e.preventDefault();
    props.onLink({
      installationId: repo.installationId,
      repoId: repo.id,
      branch: branch ?? repo.defaultBranch,
      folder,
      publicOk: !repo.private && publicOk,
    });
  };
  return (
    <form onSubmit={submit} className="blanks flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-repo`}>Repository</Label>
        <NativeSelect
          id={`${id}-repo`}
          wrapperClassName="w-full"
          value={chosen}
          onChange={(e) => {
            setChosen(Number(e.target.value));
            setBranch(null);
            setPublicOk(false);
          }}
        >
          {repos.map((r) => (
            <NativeSelectOption key={r.id} value={r.id}>
              {r.fullName}
              {r.private ? '' : ' (public)'}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <p className="sheet-note">
          Only repositories you can push to are listed
          {props.more && ', and only the first 300 of them'}. Not here?{' '}
          {add ?? 'Add it to the PaperWeave app on GitHub'}, then press Link to GitHub again.
        </p>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-branch`}>Branch</Label>
        <Input
          id={`${id}-branch`}
          required
          maxLength={255}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          value={branch ?? repo.defaultBranch}
          onChange={(e) => setBranch(e.target.value)}
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-folder`}>Folder</Label>
        <Input
          id={`${id}-folder`}
          maxLength={255}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-describedby={`${id}-folder-help`}
          value={folder}
          onChange={(e) => setFolder(e.target.value)}
        />
        <p id={`${id}-folder-help`} className="sheet-note">
          Where the paper is in the repository, such as paper. Leave it empty if the paper is at the
          top.
        </p>
      </div>
      {!repo.private && (
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            required
            className="mt-0.5 size-4 accent-[var(--pw-ink)]"
            checked={publicOk}
            onChange={(e) => setPublicOk(e.target.checked)}
          />
          <span>
            {repo.fullName} is public. {PUBLIC}
          </span>
        </label>
      )}
      <div>
        <Button type="submit" disabled={props.busy}>
          Link
        </Button>
      </div>
    </form>
  );
}
