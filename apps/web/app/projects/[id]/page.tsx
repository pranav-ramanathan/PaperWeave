import { AppError, withScope } from '@paperweave/server';
import { notFound, redirect } from 'next/navigation';
import { filesOf, forTitle, paperOf, requireUser } from '../../../lib/server';
import { openingFile } from './sections/opening';

export const dynamic = 'force-dynamic';

/**
 * The paper's address opens its editor, on the root file, as Overleaf does. The paper's full
 * page (files, labels, bibliography, data, review, language, assistance, revisions, people) is
 * at /projects/[id]/overview, and that is where this address goes instead when the paper has no
 * file the editor can open, or when it is asked with a query: the flows that report back with
 * `?error=`, `?added=`, `?before=` and the like were written for that page, and still land on it.
 */
async function Project({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    for (const v of Array.isArray(value) ? value : value === undefined ? [] : [value]) {
      query.append(key, v);
    }
  }
  const asked = query.toString();
  const overview = `/projects/${id}/overview${asked ? `?${asked}` : ''}`;
  const user = await requireUser(asked ? overview : `/projects/${id}`);
  if (asked) redirect(overview);
  const [project, files] = await Promise.all([paperOf(user.id, id), filesOf(user.id, id)]).catch(
    (err) => {
      // Not a member, or no such paper: the two look the same from outside.
      if (err instanceof AppError && err.code === 'not_found') notFound();
      throw err;
    },
  );
  const opening = openingFile(files, project.root);
  redirect(opening ? `/projects/${id}/files/${opening}` : overview);
}

/** The paper's name, for the moment before the redirect. */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const project = await forTitle((userId) => paperOf(userId, id));
  return { title: project?.name ?? 'Paper' };
}

export default function Scoped(props: Parameters<typeof Project>[0]) {
  return withScope(() => Project(props));
}
