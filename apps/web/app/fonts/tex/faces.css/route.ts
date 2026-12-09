// Pages: the `@font-face` rules of the shared fonts (the font service's copies of TeX's fonts,
// made by the worker when it starts: apps/workers fontwarm.ts), for the page to draw and measure
// in. Without them the page drew in whatever Latin Modern the machine had installed, or in the
// app's own serif where it had none.
//
// Only the standard faces are declared (STANDARD_TEX_FONTS), so no two share a family, weight and
// style. They are free fonts, so no sign-in is asked for. Until every one of them is stored (a
// worker still making them), the answer is not kept by the browser; once they all are, for an
// hour: the fonts of a name never change once stored. Behind the Pages switch (on unless PAGES=0).
import { createHash } from 'node:crypto';
import { fontFaceCss, pagesEnabled, sharedFonts, standardTexFonts } from '@paperweave/server';
import { db } from '../../../../lib/server';

/** How long a complete answer is kept, in seconds. */
const KEEP_S = 3600;

export async function GET(request: Request) {
  if (!pagesEnabled()) return new Response('Not found', { status: 404 });
  const names = standardTexFonts();
  const fonts = await sharedFonts(db(), names);
  const css = fontFaceCss(fonts);
  const etag = `"${createHash('sha256').update(css).digest('hex').slice(0, 32)}"`;
  const headers = {
    'content-type': 'text/css; charset=utf-8',
    'x-content-type-options': 'nosniff',
    'cache-control':
      fonts.length === names.length ? `public, max-age=${KEEP_S}` : 'no-cache, must-revalidate',
    etag,
  };
  if (request.headers.get('if-none-match') === etag)
    return new Response(null, { status: 304, headers });
  return new Response(css, { headers });
}
