import type { Build, listMembers, Revision } from '@paperweave/server';
import type { ReactNode } from 'react';
import { ChevronRight } from '../../../../components/icon';
import { Mark } from '../../../../components/mark';
import { VersionMenu, type VersionChoice } from '../../../../components/version-menu';
import Link from '../../../Go';
import Once from '../../../Once';
import Result from '../../../Result';
import { renamePaperAction } from '../../actions';

type Members = Awaited<ReturnType<typeof listMembers>>;

/** The bar above the sheet: the mark and the word, the way back, and the version switcher. */
export function Header({
  versions,
}: {
  /** Only with versions turned on: the switcher's entries, and the address of main. */
  versions?: { choices: VersionChoice[]; paper: string; merge?: boolean };
}) {
  return (
    // The mark and the word are not a link here: a link before "All papers" would be a new
    // stop for the keyboard before the ones the page has.
    <header className="paper-bar">
      <span className="paper-brand">
        <Mark />
        PaperWeave
      </span>
      <nav aria-label="Where you are">
        <ol>
          <li>
            <ChevronRight aria-hidden="true" />
            <Link prefetch={false} href="/projects">
              All papers
            </Link>
          </li>
        </ol>
      </nav>
      {versions && (
        <div className="paper-versions">
          <VersionMenu
            choices={versions.choices}
            page=""
            paper={versions.paper}
            merge={versions.merge}
          />
        </div>
      )}
    </header>
  );
}

const AGO = new Intl.RelativeTimeFormat('en', { numeric: 'always' });

/** How long ago, in words, as the list of papers says it. */
function ago(iso: string): string {
  const minutes = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return AGO.format(-minutes, 'minute');
  if (minutes < 1440) return AGO.format(-Math.floor(minutes / 60), 'hour');
  if (minutes < 30 * 1440) return AGO.format(-Math.floor(minutes / 1440), 'day');
  return `on ${iso.slice(0, 10)}`;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The sheet's title page: the paper's name, whose it is and what the reader is on it, one sentence
 * that says where the paper stands, and the one thing the page is for, which is opening it.
 */
export function TitlePage({
  id,
  name,
  role,
  members,
  build,
  files,
  revision,
  threads,
  proposals,
  opening,
  children,
}: {
  id: string;
  name: string;
  role: string;
  members: Members;
  /** The newest build, if the paper has been built. */
  build: Build | null;
  files: number;
  /** The newest revision, if there is one. */
  revision: Revision | undefined;
  /** How many threads and proposed changes are open. */
  threads: number;
  proposals: number;
  /** The file the editor opens on; null when the paper has none it can open. */
  opening: string | null;
  /** The owner's form for renaming the paper. */
  children?: ReactNode;
}) {
  // The text is cut into the same pieces as before the page was split into sections
  // (the HTML keeps a marker between pieces), so it is kept as written.
  // prettier-ignore
  const who = (
    <span>
      You are{' '}
      {role === 'viewer' || role === 'reviewer'
        ? 'a'
        : role === 'owner'
          ? 'the'
          : 'an'}{' '}
      {role}
    </span>
  );
  const others = members.length - 1;
  const whose =
    role !== 'owner'
      ? `${members.find((m) => m.role === 'owner')?.email ?? 'Someone'}’s paper.`
      : others === 0
        ? 'Nobody else is on this paper yet.'
        : `Shared with ${count(others, 'other', 'others')}.`;
  const built = !build
    ? 'Not built yet.'
    : build.status === 'queued'
      ? 'Building now.'
      : build.status === 'failed'
        ? `The last build failed ${ago(build.finishedAt ?? build.createdAt)}.`
        : `Built ${ago(build.finishedAt ?? build.createdAt)}.`;
  const review = [
    threads > 0 && count(threads, 'open comment', 'open comments'),
    proposals > 0 && count(proposals, 'proposed change', 'proposed changes'),
  ].filter(Boolean);
  return (
    <header className="paper-title">
      <h1>{name}</h1>
      <p className="paper-whose">
        {whose} {who}.
      </p>
      <p className="paper-status">
        {built}{' '}
        {files === 0 ? (
          'No files yet.'
        ) : (
          <>
            <a href="#files">{count(files, 'file', 'files')}</a>
            {revision && (
              <>
                , last saved as <a href="#revisions">revision {revision.number}</a>
              </>
            )}
            .
          </>
        )}
        {review.length > 0 && (
          <>
            {' '}
            <a href="#review">{review.join(' and ')}</a>.
          </>
        )}
      </p>
      {(opening || children) && (
        <div className="paper-acts">
          {opening && (
            <Link prefetch={false} href={`/projects/${id}/files/${opening}`} className="paper-open">
              Open paper
            </Link>
          )}
          {children}
        </div>
      )}
    </header>
  );
}

/** The error a failed action sent back, if any. */
export function ErrorNotice({ error }: { error?: string }) {
  return <>{error && <Result alert>{error}</Result>}</>;
}

/** Shown after the paper was renamed. */
export function RenamedNotice({ renamed, name }: { renamed?: string; name: string }) {
  return <>{renamed && <Result>This paper is now called “{name}”.</Result>}</>;
}

/** The owner's form for renaming the paper. */
export function Rename({ id, name, owner }: { id: string; name: string; owner: boolean }) {
  return (
    <>
      {owner && (
        <details className="fold" suppressHydrationWarning>
          <summary>Rename this paper</summary>
          <form action={renamePaperAction.bind(null, id)} className="line">
            <label>
              New name for this paper
              <input name="name" defaultValue={name} required maxLength={200} />
            </label>
            <Once type="submit">Rename paper</Once>
          </form>
        </details>
      )}
    </>
  );
}
