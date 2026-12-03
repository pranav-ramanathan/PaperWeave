// Edit in the PDF. GET ?page=<n>&x=<pt>&y=<pt> (the page's top-left space at scale 1) gives the
// \cite or formula under that place, as it stands in its file now, or why not. POST
// {fileId, key, page, x, y, expected, replacement, propose?, reason?} looks it up again and
// edits (or proposes) it.
// Behind PAPERWEAVE_PDF_EDIT=1, the same switch as the worker that makes the edit maps.
import { AppError, editPiece, pieceAt } from '@paperweave/server';
import {
  askedForEachTime,
  blobs,
  currentUser,
  db,
  readJson,
  sameOrigin,
} from '../../../../../../lib/server';

type Params = { params: Promise<{ id: string; buildId: string }> };
const enabled = () => process.env.PAPERWEAVE_PDF_EDIT === '1';
const failed = (err: unknown) => {
  if (err instanceof AppError) return Response.json({ error: err.message }, { status: err.status });
  throw err;
};

export async function GET(request: Request, { params }: Params) {
  if (!enabled()) return new Response('Not found', { status: 404 });
  const user = await currentUser();
  if (!user) return Response.json({ error: 'Sign in first.' }, { status: 401 });
  const { id, buildId } = await params;
  const q = new URL(request.url).searchParams;
  const n = (name: string) => Number(q.get(name) ?? NaN);
  try {
    const found = await pieceAt(db(), blobs(), user.id, id, buildId, n('page'), n('x'), n('y'));
    return askedForEachTime(request, JSON.stringify(found), { 'content-type': 'application/json' });
  } catch (err) {
    return failed(err);
  }
}

export async function POST(request: Request, { params }: Params) {
  if (!enabled()) return new Response('Not found', { status: 404 });
  if (!sameOrigin(request)) return new Response('Forbidden', { status: 403 });
  const user = await currentUser();
  if (!user) return Response.json({ error: 'Sign in first.' }, { status: 401 });
  try {
    const input = await readJson(request);
    if (!input || typeof input !== 'object')
      throw new AppError('invalid_input', 'That edit cannot be applied: it is not an edit.');
    const { fileId, ...edit } = input as { fileId?: unknown };
    const { id, buildId } = await params;
    const done = await editPiece(db(), blobs(), user.id, id, buildId, String(fileId), edit);
    return Response.json(done, {
      status: done.result === 'conflict' ? 409 : 200,
      headers: { 'cache-control': 'no-store' },
    });
  } catch (err) {
    return failed(err);
  }
}
