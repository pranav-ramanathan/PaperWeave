import {
  AppError,
  withScope,
  can,
  importReport,
  languageSettings,
  listInvitations,
  listMembers,
  listProposals,
  listThreads,
  listVersions,
  sameFilesIn,
  modelProcessing,
} from '@paperweave/server';
import { rootDir } from '@paperweave/latex';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import Link from '../../../Go';
import { AppBar } from '../../../../components/app-bar';
import { AppBarMore } from '../../../../components/app-bar-more';
import { ExportMenu, InlineProjectTitle } from '../../../../components/export-menu';
import { FileSidebar } from '../../../../components/file-sidebar';
import { SettingsModal } from '../../../../components/settings-modal';
import { ShareModal } from '../../../../components/share-modal';
import { ThemeSwitch } from '../../../../components/theme-switch';
import { buttonVariants } from '../../../../components/ui/button';
import { VersionMenu } from '../../../../components/version-menu';
import { WorkspaceControls } from '../../../../components/workspace-shell';
import { blobs, db, filesOf, paperOf, requireUser } from '../../../../lib/server';
import { githubOn } from '../../../../lib/github';
import { switcherOf, versionsOn } from '../../../../lib/versions';
import BuildPane from './[fileId]/BuildPane';
import { Workspace } from './Workspace';

export const dynamic = 'force-dynamic';

/**
 * What the editor of a paper keeps while the person goes from file to file: the app bar (Menu,
 * the paper's title, Share, History, Review, Assistant), the file sidebar, the PDF and the
 * drawer. Read here once; a file's page (./[fileId]/page.tsx) reads only what its editor needs.
 */
async function FilesLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  // Back to the very file (and thread) after signing in, not only to the paper: the proxy
  // names the address asked for. Anything not under this paper's files is ignored.
  const asked = (await headers()).get('x-pathname') ?? '';
  const filesOfPaper = `/projects/${id}/files/`;
  const user = await requireUser(
    asked.startsWith(filesOfPaper) && !asked.includes('//') && asked.length <= 512
      ? asked
      : `/projects/${id}`,
  );
  const loaded = await Promise.all([
    paperOf(user.id, id),
    filesOf(user.id, id),
    importReport(db(), user.id, id),
    listMembers(db(), user.id, id),
    modelProcessing(db(), user.id, id),
    languageSettings(db(), user.id, id),
    listThreads(db(), blobs(), user.id, id),
    listProposals(db(), blobs(), user.id, id),
  ]).catch((err) => {
    if (err instanceof AppError && err.code !== 'permission_denied') notFound();
    throw err;
  });
  const [project, files, report, members, allowModel, language, threads, proposals] = loaded;
  const isOwner = project.role === 'owner';
  const canWrite = can(project.role, 'file.write');
  const invitations = isOwner ? await listInvitations(db(), user.id, id) : [];
  const reviewCount =
    threads.filter((t) => t.status === 'open').length +
    proposals.filter((p) => p.status === 'open').length;
  // The version switcher, only with versions on: each entry leads to that version's editor.
  // Each entry leads to the open file in that version when it has it (the same file by origin),
  // else to that version's editor; the menu picks the open file's entry as files are switched.
  let switcher: {
    choices: ReturnType<typeof switcherOf>;
    paper: string;
    sameFile: Record<string, Record<string, string>>;
  } | null = null;
  if (versionsOn()) {
    const [family, same] = await Promise.all([
      listVersions(db(), user.id, id),
      sameFilesIn(db(), user.id, id),
    ]);
    const mainId = family[0]?.paper ?? id;
    switcher = {
      choices: switcherOf(mainId, family, id),
      paper: mainId,
      sameFile: Object.fromEntries([...same].map(([f, m]) => [f, Object.fromEntries(m)])),
    };
  }
  const tree = files.map((f) => ({ id: f.id, path: f.path, readonly: f.readonly }));
  const root = project.root ?? report?.root ?? undefined;

  // Menu at the left, before the mark, as in Overleaf; the paper's title is the page's <h1>.
  const bar = (
    <div className="app-bar-row flex flex-wrap items-center gap-x-2 border-b bg-background pl-2">
      <ExportMenu
        projectId={id}
        canExport={canWrite}
        githubPaper={githubOn() ? (switcher?.paper ?? id) : null}
      />
      <AppBar
        home="/projects"
        className="min-w-0 flex-1 border-b-0 bg-transparent pl-2"
        crumbs={[
          {
            id: 'paper',
            heading: true,
            label: <InlineProjectTitle projectId={id} name={project.name} isOwner={isOwner} />,
          },
        ]}
        more={<AppBarMore historyHref={`/projects/${id}/history`} reviewCount={reviewCount} />}
        wide={
          <>
            <Link
              prefetch={false}
              href={`/projects/${id}/history`}
              className={buttonVariants({ variant: 'ghost', size: 'sm' })}
            >
              History
            </Link>
            <WorkspaceControls reviewCount={reviewCount} />
            {switcher && (
              <VersionMenu
                choices={switcher.choices}
                page=""
                paper={switcher.paper}
                sameFile={switcher.sameFile}
              />
            )}
          </>
        }
      >
        <ShareModal
          projectId={id}
          projectName={project.name}
          currentUserId={user.id}
          members={members}
          invitations={invitations}
          isOwner={isOwner}
        />
        <ThemeSwitch />
      </AppBar>
      <SettingsModal
        projectId={id}
        compiler={project.compiler}
        root={project.root}
        language={language?.language}
        allowModel={allowModel}
        files={tree}
        isOwner={isOwner}
        canWrite={canWrite}
        trigger={null}
      />
    </div>
  );

  return (
    <Workspace
      projectId={id}
      bar={bar}
      sidebar={
        <FileSidebar
          projectId={id}
          files={tree}
          root={root}
          canWrite={canWrite}
          userEmail={user.email}
        />
      }
      pdf={
        <BuildPane
          projectId={id}
          canBuild={can(project.role, 'build.run')}
          canReview={allowModel && can(project.role, 'proposal.create')}
          files={tree}
          rootDir={rootDir(root ?? '')}
        />
      }
      files={tree}
      reviewCount={reviewCount}
      canReview={allowModel}
      isOwner={isOwner}
      canWrite={canWrite}
    >
      {children}
    </Workspace>
  );
}

export default function Scoped(props: Parameters<typeof FilesLayout>[0]) {
  return withScope(() => FilesLayout(props));
}
