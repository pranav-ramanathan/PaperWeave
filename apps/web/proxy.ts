// Every page is sent with a policy saying which scripts may run on it: the ones this server put
// there for this request, marked with a number made up for it, and what they load. A script that
// got into a page some other way does not have the number and does not run.
import { type NextRequest, NextResponse } from 'next/server';

/** The policy for one request. Next.js reads the number from it and marks its own scripts. */
export function pagePolicy(nonce: string, sync: string, dev: boolean, store = '') {
  return [
    "default-src 'self'",
    // React needs eval in development only, to show server errors in the browser.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    // Style sheets are held to the number too: an injected one could read what is on the page
    // and send it away. Styles set on single elements are not, because the editors and the
    // maths renderer set them as they draw; those cannot select or send anything.
    // (In development the framework's own tools add style sheets without the number.)
    dev ? "style-src-elem 'self' 'unsafe-inline'" : `style-src-elem 'self' 'nonce-${nonce}'`,
    "style-src-attr 'unsafe-inline'",
    // For a browser that knows neither of the two above.
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob:${store ? ` ${store}` : ''}`,
    "font-src 'self' data:",
    // The app's own address, the sync server's, and the object store's: files are put there by
    // the browser, large PDFs are fetched from there, and so are large pictures (`img-src`
    // above). (`store` is empty if it is the app's own.)
    `connect-src 'self' ${sync}${store ? ` ${store}` : ''}`,
    // The PDF pages are drawn by a worker.
    "worker-src 'self' blob:",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}

export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const sync = new URL(process.env.SYNC_URL ?? 'ws://localhost:4100').origin;
  // Where the browser reaches the object store. Named only if it is not this site itself.
  const storeAt = new URL(
    process.env.S3_PUBLIC_ENDPOINT || process.env.S3_ENDPOINT || 'http://localhost:8333',
  );
  // With `S3_PATH_STYLE=false` the store is at the bucket's own name (`blobStore`).
  if (process.env.S3_PATH_STYLE === 'false' && process.env.S3_BUCKET)
    storeAt.hostname = `${process.env.S3_BUCKET}.${storeAt.hostname}`;
  const storeOrigin = storeAt.origin;
  const own = process.env.BETTER_AUTH_URL ? new URL(process.env.BETTER_AUTH_URL).origin : '';
  const policy = pagePolicy(
    nonce,
    sync,
    process.env.NODE_ENV === 'development',
    storeOrigin === own ? '' : storeOrigin,
  );
  // On the request, for the page being rendered to read; on the answer, for the browser.
  const headers = new Headers(request.headers);
  headers.set('Content-Security-Policy', policy);
  // The same number, where a page can read it to hand to its editors.
  headers.set('x-nonce', nonce);
  // The address asked for, for a layout to send someone back to after signing in (a layout is
  // not told which of its pages is open). Always set here, so a value sent by the browser is
  // replaced.
  headers.set('x-pathname', request.nextUrl.pathname + request.nextUrl.search);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('Content-Security-Policy', policy);
  return response;
}

export const config = {
  matcher: [
    {
      // Pages only. Not the API or the app's own files, which run nothing; and not a PDF or a
      // ZIP asked for by its address (/builds/…/pdf, /revisions/…/zip), which the browser's own
      // viewer shows; nor a file being uploaded, which the proxy would cut at 10 MB; nor a picture,
      // which has a policy of its own in next.config.ts. Those keep the plain policy there.
      source:
        '/((?!api/|_next/static|_next/image|favicon.ico|projects/[^/]+/(?:builds|revisions)/[^/]+/[^/]+$|projects/[^/]+/files$|projects/[^/]+/picture$|projects/[^/]+/charts/[^/]+/png$).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
