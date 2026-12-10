import {
  AppError,
  withScope,
  can,
  importReport,
  listMembers,
  modelProcessing,
  openFile,
  paperMacroRegistry,
  paperProse,
  paperTextMacros,
  rootText,
} from '@paperweave/server';
import { notFound } from 'next/navigation';
import { blobs, db, filesOf, forTitle, paperOf, requireUser } from '../../../../../lib/server';
import { pagesEnabled } from '../../../../../lib/pages';
import { sourceFirst } from '../../../../../lib/pages/opens';
import FileEditor from './FileEditor';

export const dynamic = 'force-dynamic';

/**
 * One file of the paper, in the editor. The frame around it (the app bar, the file sidebar, the
 * PDF and the drawer) is ../layout.tsx, which stays as the person goes from file to file; this
 * page reads only what the editor of this file needs.
 */
async function FilePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; fileId: string }>;
  searchParams: Promise<{ thread?: string }>;
}) {
  const { id, fileId } = await params;
  const { thread } = await searchParams;
  // The thread an email's link names comes through sign-in with the rest of the address.
  const named = typeof thread === 'string' && /^[0-9a-f-]{36}$/i.test(thread) ? thread : null;
  const user = await requireUser(
    `/projects/${id}/files/${fileId}${named ? `?thread=${named}` : ''}`,
  );
  const loaded = await Promise.all([
    paperOf(user.id, id),
    openFile(db(), user.id, fileId),
    importReport(db(), user.id, id),
    paperMacroRegistry(db(), blobs(), user.id, id),
    paperProse(db(), blobs(), user.id, id),
    paperTextMacros(db(), blobs(), user.id, id),
    listMembers(db(), user.id, id),
    modelProcessing(db(), user.id, id),
    pagesEnabled() ? rootText(db(), blobs(), user.id, id) : null,
  ]).catch((err) => {
    if (err instanceof AppError && err.code !== 'permission_denied') notFound();
    throw err;
  });
  const [project, file, report, registry, prose, words, members, canReview, root] = loaded;
  // A file ID from another paper must not open under this paper's address.
  if (file.projectId !== project.id) notFound();
  return (
    <FileEditor
      key={fileId}
      projectId={id}
      fileId={fileId}
      visual={/\.(tex|ltx)$/i.test(file.path)}
      pages={pagesEnabled()}
      macros={registry.macros}
      opaqueMacros={registry.opaque}
      prose={prose}
      words={words}
      sourceOnly={!!report?.files.find((f) => f.path === file.path)?.sourceOnly}
      sourceFirst={root === null ? null : sourceFirst(root)}
      path={file.path}
      canWrite={file.canWrite}
      role={project.role}
      root={project.root}
      canComment={can(project.role, 'comment.write')}
      canReview={canReview}
      members={members
        .filter((m) => m.userId !== user.id)
        .map((m) => ({ userId: m.userId, email: m.email }))}
      user={user.email}
      syncUrl={process.env.SYNC_URL ?? 'ws://localhost:4100'}
    />
  );
}

// What this page reads about the paper, it reads once.
/** The file's path and the paper's name; a file that is not in this paper is not found. */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string; fileId: string }>;
}) {
  const { id, fileId } = await params;
  const found = await forTitle(async (userId) => {
    const [project, files] = await Promise.all([paperOf(userId, id), filesOf(userId, id)]);
    return { project, file: files.find((f) => f.id === fileId) };
  });
  if (!found) return { title: 'File' };
  if (!found.file) notFound();
  return { title: `${found.file.path} · ${found.project.name}` };
}

export default function Scoped(props: Parameters<typeof FilePage>[0]) {
  return withScope(() => FilePage(props));
}
