// Where GitHub sends the browser back after the person has let PaperWeave act for them. The code
// in the address is worth nothing here: this process has no client secret. It is checked against
// the job this person started, and handed to `gitsync` with the PKCE verifier from the cookie, in
// a notification only (packages/server/src/github/jobs.ts). Nothing of it is stored or logged.
import { abandon, AppError, handOff } from '@paperweave/server';
import { githubOn, takeVerifier } from '../../../../lib/github';
import { baseUrl, currentSession, db } from '../../../../lib/server';

export const dynamic = 'force-dynamic';

const PRIVATE = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' };
const say = (status: number, text: string) =>
  new Response(text, {
    status,
    headers: { ...PRIVATE, 'content-type': 'text/plain; charset=utf-8' },
  });

export async function GET(request: Request) {
  if (!githubOn()) return say(404, 'Not found.');
  // Not from the cookie cache: a sign-in that has ended starts no job.
  const signedIn = await currentSession({ fresh: true });
  if (!signedIn) return say(401, 'Sign in to PaperWeave first, then try again.');
  const query = new URL(request.url).searchParams;
  const state = query.get('state') ?? '';
  const code = query.get('code') ?? '';
  const verifier = await takeVerifier(state);
  try {
    // GitHub's redirect is a navigation from another site, so where it came from proves nothing;
    // what makes the request this person's own is the state, known only to their browser. With
    // no code, the person said no at GitHub (or GitHub reports an error): the job ends.
    const job = code
      ? await handOff(db(), signedIn.user.id, { state, code, verifier })
      : await abandon(db(), signedIn.user.id, state);
    return new Response(null, {
      status: 303,
      headers: {
        ...PRIVATE,
        location: `${baseUrl()}/projects/${job.projectId}/github?job=${job.id}`,
      },
    });
  } catch (err) {
    if (err instanceof AppError) return say(err.code === 'not_found' ? 400 : 409, err.message);
    throw err;
  }
}
