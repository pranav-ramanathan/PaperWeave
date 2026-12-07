// The paper's bibliography entries and the citation command it uses, for the editor: to say
// what a citation is, to flag one with no entry, to choose one to insert, and to open its record.
import { AppError, citationReport, withScope } from '@paperweave/server';
import { blobs, currentUser, db } from '../../../../lib/server';

async function read(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return Response.json({ error: 'Sign in first.' }, { status: 401 });
  try {
    const { entries, command } = await citationReport(db(), blobs(), user.id, (await params).id);
    return Response.json(
      {
        // Where each entry's record is (its file and line), for a reference list's entries to
        // open it (Pages, P52).
        entries: entries.map(({ key, description, path, fileId, line }) => ({
          key,
          description,
          path,
          fileId,
          line,
        })),
        command,
      },
      { headers: { 'cache-control': 'no-store' } },
    );
  } catch (err) {
    if (err instanceof AppError)
      return Response.json({ error: err.message }, { status: err.status });
    throw err;
  }
}

// Everything this reads about the paper is asked for once.
export const GET: typeof read = (request, context) => withScope(() => read(request, context));
