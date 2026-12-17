import type { Build, Revision } from '@paperweave/server';
import type { ReactNode } from 'react';
import Link from '../../../Go';

const day = (d: string) =>
  new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const clock = (d: string) => new Date(d).toISOString().slice(11, 16);

/**
 * One section of the page: its heading (the section's own <h2>), what it holds, and a line saying
 * what it is for, which the styles put under the heading, beside what it holds on a wide window.
 */
export function Part({ lede, children }: { lede?: string; children: ReactNode }) {
  return (
    <section className="ov-part">
      {children}
      {lede && <p className="ov-lede">{lede}</p>}
    </section>
  );
}

/** Rarely used controls, closed until asked for. */
export function Advanced({ children }: { children: ReactNode }) {
  return (
    <details className="ov-advanced">
      <summary>Advanced</summary>
      <p className="ov-lede">Giving the paper to someone else, and deleting it.</p>
      {children}
    </details>
  );
}

/** The paper at a glance: its last build, its newest revision, its people, its open review. */
export function Summary({
  id,
  build,
  change,
  people,
  review,
}: {
  id: string;
  build: Build | null;
  change: Revision | undefined;
  people: number;
  review: number;
}) {
  const built = !build
    ? 'Not built yet'
    : build.status === 'queued'
      ? 'Building now'
      : `${build.status === 'failed' ? 'Failed' : 'Built'} ${day(build.finishedAt ?? build.createdAt)}, ${clock(build.finishedAt ?? build.createdAt)}`;
  const words =
    change?.stat && change.stat.added + change.stat.removed > 0
      ? `+${change.stat.added} −${change.stat.removed} words`
      : change
        ? `Revision ${change.number}`
        : 'No revisions yet';
  return (
    <dl className="ov-summary" aria-label="This paper at a glance">
      <div>
        <dt>Last build</dt>
        <dd>{built}</dd>
      </div>
      <div>
        <dt>Last change</dt>
        <dd>
          {words}
          {change && (
            <small>
              {' '}
              <Link prefetch={false} href={`/projects/${id}/history`}>
                History
              </Link>
            </small>
          )}
        </dd>
      </div>
      <div>
        <dt>Collaborators</dt>
        <dd>{people}</dd>
      </div>
      <div>
        <dt>Open review items</dt>
        <dd>{review}</dd>
      </div>
    </dl>
  );
}
