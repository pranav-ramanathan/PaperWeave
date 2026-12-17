import { timingSafeEqual } from 'node:crypto';
import { reserveKeyCheck, saveKey } from '@paperweave/server';
import { type NextRequest, NextResponse } from 'next/server';
import { baseUrl, currentUser, db } from '../../../../../lib/server';
import { verifierCookie } from '../pkce';

export async function GET(request: NextRequest) {
  // This navigation comes from OpenRouter. Require the same signed-in user and PKCE cookie.
  const user = await currentUser();
  const cookie = verifierCookie();
  const [owner, verifier, expectedState] = request.cookies.get(cookie.name)?.value.split('.') ?? [];
  const state = request.nextUrl.searchParams.get('state');
  const code = request.nextUrl.searchParams.get('code');
  let connected = false;
  if (
    user &&
    owner === user.id &&
    verifier &&
    /^[\w-]{43}$/.test(verifier) &&
    expectedState &&
    /^[\w-]{43}$/.test(expectedState) &&
    state &&
    /^[\w-]{43}$/.test(state) &&
    timingSafeEqual(Buffer.from(expectedState), Buffer.from(state)) &&
    code &&
    code.length <= 2048
  ) {
    try {
      // The exchange sends OpenRouter whatever code the address carried: not without limit.
      await reserveKeyCheck(db(), user.id);
      const exchange = await fetch('https://openrouter.ai/api/v1/auth/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: 'S256' }),
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      if (exchange.ok) {
        const { key } = await exchange.json();
        await saveKey(db(), user.id, 'openrouter', key);
        connected = true;
      }
    } catch {
      // Neither the exchange response nor an error containing it can go to the browser.
    }
  }
  const response = NextResponse.redirect(
    new URL(`/projects?models=${connected ? 'connected' : 'error'}`, baseUrl()),
  );
  response.cookies.set({ ...cookie, value: '', maxAge: 0 });
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
}
