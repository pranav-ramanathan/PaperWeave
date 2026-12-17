import {
  AppError,
  bblInRevision,
  withScope,
  can,
  type Finding,
  byCause,
  type Placed,
  heldInRevisions,
  heldLine,
  submissionChecks,
  unusedInRevision,
} from '@paperweave/server';
import Again from '../../../Again';
import Result from '../../../Result';
import Link from '../../../Go';
import Once from '../../../Once';
import { notFound } from 'next/navigation';
import { blobs, db, forTitle, paperOf, requireUser } from '../../../../lib/server';
import { buildNowAction } from '../../actions';
import { AppBar } from '../../../../components/app-bar';
import { KitProvider } from '../../../../components/kit';
import { buttonVariants } from '../../../../components/ui/button';

export const dynamic = 'force-dynamic';

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** The checks, in the order a referee reads them, each named for what it looks at. */
const CHECKS: [Finding['kind'], string][] = [
  ['root', 'A root file to build'],
  ['file', 'The files the paper reads'],
  ['label', 'Labels and references'],
  ['citation', 'Citations and the bibliography'],
  ['chart', 'Charts'],
  ['review', 'Comments and proposed changes'],
  ['build', 'The build'],
  ['compiler', 'What LaTeX reported'],
];

/** Everything known to be wrong with the paper, and its files once nothing is. */
async function Submit({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { id } = await params;
  const { error } = await searchParams;
  const user = await requireUser(`/projects/${id}/submit`);
  const [project, checks] = await Promise.all([
    paperOf(user.id, id),
    submissionChecks(db(), blobs(), user.id, id),
  ]).catch((err) => {
    if (err instanceof AppError && err.code === 'not_found') notFound();
    throw err;
  });
  const of = (level: Finding['level']) => checks.findings.filter((f) => f.level === level);
  // One place, as the editor opens it.
  const where = (p: Placed['places'][number]) =>
    p.fileId ? (
      // The editor goes to a line it is given.
      <Link
        prefetch={false}
        href={`/projects/${id}/files/${p.fileId}${p.line ? `?line=${p.line}` : ''}`}
        className="sheet-link"
      >
        {p.path}
        {p.line ? `, line ${p.line}` : ''}
      </Link>
    ) : (
      <>
        <code>{p.path}</code>
        {p.line ? `, line ${p.line}` : ''}
      </>
    );
  const list = (found: Finding[]) => (
    <ul className="report">
      {byCause(found).map((f, i) => (
        <li key={i}>
          {f.message}{' '}
          {f.places.length > 1 ? (
            <>
              {f.places.slice(0, 5).map((p, j) => (
                <span key={j}>
                  {j > 0 && ', '}
                  {where(p)}
                </span>
              ))}
              {f.places.length > 5 && ` and ${f.places.length - 5} more places.`}
            </>
          ) : f.fileId || f.path ? (
            where({ fileId: f.fileId, path: f.path, line: f.line })
          ) : (
            f.chartId && (
              <Link
                prefetch={false}
                href={`/projects/${id}/charts/${f.chartId}`}
                className="sheet-link"
              >
                See the chart
              </Link>
            )
          )}
        </li>
      ))}
    </ul>
  );
  const held =
    checks.ready && checks.revisionId
      ? heldLine(
          (await heldInRevisions(db(), user.id, id, [checks.revisionId])).get(checks.revisionId) ??
            [],
        )
      : null;
  // The ZIP of only the files the paper uses differs from the plain one when it leaves a file
  // out or holds the .bbl the build read.
  const anyUnused =
    checks.ready && checks.revisionId
      ? (await unusedInRevision(db(), user.id, id, checks.revisionId)).length > 0 ||
        (await bblInRevision(db(), user.id, id, checks.revisionId)) !== null
      : false;
  const revision = `/projects/${id}/revisions/${checks.revisionId}`;
  // A check's line: what it looks at, leaders, and its result in small capitals; under it, what
  // it found. A check with both problems and warnings has a line under each heading.
  const lines = (level: Finding['level']) =>
    CHECKS.map(([kind, label]) => {
      const found = of(level).filter((f) => f.kind === kind);
      if (!found.length) return null;
      return (
        <div key={kind} className="check">
          <p className="check-line">
            <span className="sheet-entry">{label}</span>
            <span className="leaders" aria-hidden="true" />
            <span className={`check-result caps figures is-${level}`}>
              {plural(byCause(found).length, level)}
            </span>
          </p>
          {list(found)}
        </div>
      );
    });
  // The compiler's account is of the last build: while the build itself is in question (none yet,
  // one under way, the text changed since), it has not passed anything.
  const unread = of('problem').some((f) => f.kind === 'build');
  const passing = CHECKS.filter(([kind]) => !checks.findings.some((f) => f.kind === kind));
  const exporter = can(project.role, 'project.export');
  const builder = can(project.role, 'build.run') && !checks.building;
  return (
    // `page` keeps the "Problem: " that functional.css puts before an alert.
    <main data-ui="next" className="page check-page">
      <KitProvider>
        {/* While a build runs, look again every two seconds. */}
        {checks.building && <Again />}
        <div className="desk">
          <AppBar home="/projects" className="desk-bar">
            <Link
              prefetch={false}
              href={`/projects/${id}`}
              className={buttonVariants({ variant: 'ghost', size: 'sm' })}
            >
              Back to the paper
            </Link>
          </AppBar>
          <div className="sheet check-sheet">
            <header className="check-head">
              {/* The heading names the paper for those who hear it; the eye has it under the title. */}
              <h1 className="sheet-title">
                Check <span className="sr-only">{project.name} </span>before submitting
              </h1>
              <p className="sheet-of" aria-hidden="true">
                {project.name}
              </p>
            </header>
            {error && (
              <div className="check-said">
                <Result alert>{error}</Result>
              </div>
            )}
            {checks.ready && (
              <p role="status" className="check-verdict sheet-text">
                Nothing stands in the way. The ZIP and the PDF below are of the same revision.
              </p>
            )}
            <div className="check-list">
              {!checks.ready && (
                <section aria-labelledby="check-problems">
                  <h2 id="check-problems" className="sheet-section">
                    To put right
                  </h2>
                  {lines('problem')}
                </section>
              )}
              {of('warning').length > 0 && (
                <section aria-labelledby="check-warnings">
                  <h2 id="check-warnings" className="sheet-subsection">
                    Worth a look
                  </h2>
                  {lines('warning')}
                </section>
              )}
              {passing.length > 0 && (
                <div className="check-passing">
                  {passing.map(([kind, label]) => (
                    <p key={kind} className="check-line">
                      <span className="sheet-entry">{label}</span>
                      <span className="leaders" aria-hidden="true" />
                      {kind === 'compiler' && unread ? (
                        <span className="check-result caps">waits for the build</span>
                      ) : (
                        <span className="check-result caps is-ok">passes</span>
                      )}
                    </p>
                  ))}
                </div>
              )}
            </div>
            <div className="check-foot">
              {checks.ready &&
                (exporter ? (
                  <>
                    <a href={`${revision}/zip`} className={buttonVariants()}>
                      Download the ZIP
                    </a>
                    <a href={`${revision}/pdf`} className="sheet-link">
                      Download the PDF
                    </a>
                    <a href={`${revision}/zip?manifest`} className="sheet-link">
                      Download the ZIP with build details
                    </a>
                    {anyUnused && (
                      <a href={`${revision}/zip?used`} className="sheet-link">
                        Download the ZIP of only the files the paper uses
                      </a>
                    )}
                  </>
                ) : (
                  <a href={`${revision}/pdf`} className={buttonVariants()}>
                    Download the PDF
                  </a>
                ))}
              {builder && (
                <form action={buildNowAction.bind(null, id)}>
                  {/* The sheet's one filled button until there is something to download. */}
                  <Once type="submit" variant={checks.ready ? 'outline' : 'default'}>
                    Build the paper and check again
                  </Once>
                </form>
              )}
            </div>
            {exporter && held && <p className="check-held sheet-note">{held}</p>}
          </div>
        </div>
      </KitProvider>
    </main>
  );
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const project = await forTitle((userId) => paperOf(userId, id));
  return { title: `Check before submitting${project ? ` · ${project.name}` : ''}` };
}

// What this page reads about the paper, it reads once.
export default function Scoped(props: Parameters<typeof Submit>[0]) {
  return withScope(() => Submit(props));
}
