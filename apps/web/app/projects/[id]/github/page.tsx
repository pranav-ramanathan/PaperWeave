import { AppError, githubStatus, type JobStatus, jobStatus } from '@paperweave/server';
import { notFound } from 'next/navigation';
import { AppBar } from '../../../../components/app-bar';
import { KitProvider } from '../../../../components/kit';
import { ThemeSwitch } from '../../../../components/theme-switch';
import { OverlayRoot } from '../../../../components/ui/overlay-root';
import { githubOn, githubPlaces } from '../../../../lib/github';
import { db, forTitle, paperOf, requireUser } from '../../../../lib/server';
import Client from './Client';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  if (!githubOn()) return { title: 'Not found' };
  const { id } = await params;
  const paper = await forTitle((userId) => paperOf(userId, id));
  return { title: paper ? `GitHub: ${paper.name}` : 'GitHub' };
}

/**
 * The paper's GitHub page: whether the paper is linked to a repository and how the two stand, and
 * for the owner, linking and unlinking. One sheet, server-rendered; the island (Client.tsx) runs
 * the buttons (Pull and Push among them) and watches a job while it is under way. With GitHub sync
 * off this page does not exist.
 */
export default async function GithubPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ job?: string }>;
}) {
  if (!githubOn()) notFound();
  const { id } = await params;
  const { job: jobId } = await searchParams;
  const user = await requireUser(`/projects/${id}/github`);
  const found = await Promise.all([
    paperOf(user.id, id),
    githubStatus(db(), user.id, id),
    // A version is never linked, only its paper: there is no such page for one.
    db().query('select parent_id from projects where id = $1', [id]),
  ]).catch((err) => {
    if (err instanceof AppError && err.code === 'not_found') notFound();
    throw err;
  });
  const [paper, status, { rows }] = found;
  if (rows[0]?.parent_id) notFound();
  // The job the browser came back from GitHub for, if it is this paper's and this person may see
  // it; otherwise only a job that is under way now (whoever started it).
  let job: JobStatus | null = null;
  if (jobId && /^[0-9a-f-]{36}$/i.test(jobId))
    job = await jobStatus(db(), user.id, jobId).catch((err) => {
      if (err instanceof AppError) return null;
      throw err;
    });
  const mine = job !== null;
  if (!job && status.job && ['queued', 'running', 'waiting'].includes(status.job.state))
    job = status.job;
  // Someone else's list of repositories is not this person's to read.
  if (job?.kind === 'repos' && !status.canLink) job = { ...job, result: {} };

  return (
    // `page` keeps the "Problem: " that functional.css puts before an alert.
    <main data-ui="next" className="page">
      <KitProvider>
        <OverlayRoot>
          {/* flow-root: the sheet's foot margin stays on the desk when the sheet is taller than the window. */}
          <div className="desk flow-root">
            <AppBar
              home="/projects"
              className="desk-bar"
              crumbs={[
                { id: 'paper', label: paper.name, href: `/projects/${id}` },
                { id: 'github', label: 'GitHub' },
              ]}
            >
              <ThemeSwitch />
            </AppBar>
            <div className="sheet sheet-narrow">
              <h1 className="sheet-title">GitHub</h1>
              <hr className="rule-heavy mt-5 mb-6" />
              <Client
                projectId={id}
                paperName={paper.name}
                status={{ ...status, job: null }}
                job={job}
                mine={mine}
                places={githubPlaces()}
              />
            </div>
          </div>
        </OverlayRoot>
      </KitProvider>
    </main>
  );
}
