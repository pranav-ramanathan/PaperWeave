import { AppError, diffRevisions } from '@paperweave/server';
import Link from '../../../../../../Go';
import { FileDiffs } from '../../../../../../../components/file-diffs';
import { notFound } from 'next/navigation';
import { blobs, db, requireUser } from '../../../../../../../lib/server';
import { AppBar } from '../../../../../../../components/app-bar';
import { KitProvider } from '../../../../../../../components/kit';
import { buttonVariants } from '../../../../../../../components/ui/button';

export const dynamic = 'force-dynamic';

// Only the two numbers in the address, which say nothing the address does not: the paper's name
// would cost a read of its own.
export async function generateMetadata({
  params,
}: {
  params: Promise<{ rev: string; other: string }>;
}) {
  const { rev, other } = await params;
  const n = (s: string) => (/^\d{1,9}$/.test(s) ? s : '?');
  return { title: `Revision ${n(other)} to revision ${n(rev)}` };
}

export default async function Diff({
  params,
}: {
  params: Promise<{ id: string; rev: string; other: string }>;
}) {
  const { id, rev, other } = await params;
  const user = await requireUser(`/projects/${id}/revisions/${rev}/diff/${other}`);
  const diff = await diffRevisions(db(), blobs(), user.id, id, other, rev).catch((err) => {
    if (err instanceof AppError && err.code === 'not_found') notFound();
    throw err;
  });
  // The changes on a sheet of their own, set as on the history page (app/next/history.css).
  return (
    // `page` keeps the "Problem: " that functional.css puts before an alert.
    <main data-ui="next" className="page revisions">
      <KitProvider>
        <div className="desk">
          <AppBar home="/projects" className="desk-bar">
            <Link
              prefetch={false}
              href={`/projects/${id}`}
              className={buttonVariants({ variant: 'ghost', size: 'sm' })}
            >
              Paper overview
            </Link>
          </AppBar>
          <div className="sheet sheet-wide">
            <h1 className="sheet-title figures">
              Revision {diff.from} to revision {diff.to}
            </h1>
            <div className="revisions-files">
              {diff.files.length === 0 && (
                <p className="sheet-text">Nothing differs between these two revisions.</p>
              )}
              <FileDiffs id={id} diff={diff} other={other} rev={rev} />
            </div>
          </div>
        </div>
      </KitProvider>
    </main>
  );
}
