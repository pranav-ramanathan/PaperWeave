// Pages: a web font of the font service (apps/workers fonts.ts, packages/server fonts.ts), by the
// hash of its bytes. A free font of TeX Live is the same for every paper and is kept for a year; a
// font a paper brought goes only to someone on that paper, and is asked for each time. Anything
// else, including a hash that is nothing, is the same "no such font". Behind the Pages switch
// (on unless PAGES=0).
//
// The address is the app's own, so the pages' policy (`font-src 'self'`, proxy.ts) allows it.
import { AppError, fontFile, pagesEnabled } from '@paperweave/server';
import { askedForEachTime, blobs, currentUser, db } from '../../../../lib/server';

type Params = { params: Promise<{ hash: string }> };

export async function GET(request: Request, { params }: Params) {
  if (!pagesEnabled()) return new Response('Not found', { status: 404 });
  const { hash } = await params;
  const headers = { 'content-type': 'font/woff2', 'x-content-type-options': 'nosniff' };
  try {
    // A free font needs no sign-in, so it is not looked up who is asking unless it is needed.
    const user = await currentUser();
    const file = await fontFile(db(), blobs(), user?.id ?? null, hash);
    // The bytes of a hash never change, and who may have a paper's own font can: asked each time.
    if (!file.shared) return askedForEachTime(request, file.bytes, headers);
    return new Response(file.bytes as BodyInit, {
      headers: { ...headers, 'cache-control': 'public, max-age=31536000, immutable' },
    });
  } catch (err) {
    if (err instanceof AppError)
      return Response.json(
        { error: err.message },
        { status: err.status, headers: { 'cache-control': 'no-store' } },
      );
    throw err;
  }
}
