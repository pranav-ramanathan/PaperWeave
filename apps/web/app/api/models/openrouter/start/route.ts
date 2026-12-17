import { createHash, randomBytes } from 'node:crypto';
import { NextResponse } from 'next/server';
import { baseUrl, currentUser, notCrossSite } from '../../../../../lib/server';
import { verifierCookie } from '../pkce';

export async function GET(request: Request) {
  if (!notCrossSite(request)) return new Response('Forbidden', { status: 403 });
  const user = await currentUser();
  if (!user) return Response.json({ message: 'Sign in first.' }, { status: 401 });

  const verifier = randomBytes(32).toString('base64url');
  const state = randomBytes(32).toString('base64url');
  const url = new URL('https://openrouter.ai/auth');
  url.searchParams.set('state', state);
  url.searchParams.set('callback_url', new URL('/api/models/openrouter/callback', baseUrl()).href);
  url.searchParams.set('code_challenge', createHash('sha256').update(verifier).digest('base64url'));
  url.searchParams.set('code_challenge_method', 'S256');
  const response = NextResponse.redirect(url);
  response.cookies.set({
    ...verifierCookie(),
    value: `${user.id}.${verifier}.${state}`,
    maxAge: 600,
  });
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
