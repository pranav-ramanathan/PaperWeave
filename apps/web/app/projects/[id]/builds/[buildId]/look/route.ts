// Pages: the look of a build, the paper's page, columns, type and TeX's numbers (DESIGN 4.4), as
// JSON. 200 with the look; 202 while the worker is still making it; 404 when there is none, or
// the build is not of a paper the person is on. Behind the Pages switch (on unless PAGES=0),
// the same switch as the worker that makes the looks.
import { AppError, buildLook, pagesEnabled } from '@paperweave/server';
import { askedForEachTime, blobs, currentUser, db } from '../../../../../../lib/server';

type Params = { params: Promise<{ id: string; buildId: string }> };
const NONE = 'This build has no look.';

export async function GET(request: Request, { params }: Params) {
  if (!pagesEnabled()) return new Response('Not found', { status: 404 });
  const user = await currentUser();
  if (!user) return Response.json({ error: 'Sign in first.' }, { status: 401 });
  const { id, buildId } = await params;
  try {
    const look = await buildLook(db(), blobs(), user.id, id, buildId);
    if (look.state === 'pending')
      return Response.json(
        { pending: true },
        { status: 202, headers: { 'cache-control': 'no-store' } },
      );
    if (look.state === 'none')
      return Response.json(
        { error: NONE },
        { status: 404, headers: { 'cache-control': 'no-store' } },
      );
    // The look of a build never changes, but who may read it can: asked for each time.
    return askedForEachTime(request, look.json, { 'content-type': 'application/json' });
  } catch (err) {
    if (err instanceof AppError)
      return Response.json({ error: err.message }, { status: err.status });
    throw err;
  }
}
