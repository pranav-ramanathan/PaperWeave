import { AppError, cleanName, deleteAccount } from '@paperweave/server';
import { auth, bounded, db, sameOrigin, seeOther } from '../../../lib/server';

export async function POST(request: Request) {
  if (!sameOrigin(request)) return new Response('Forbidden', { status: 403 });
  const { api } = auth();
  const headers = request.headers;
  const session = await api.getSession({ headers, query: { disableCookieCache: true } });
  if (!session) return seeOther('/sign-in?next=%2Faccount');
  const form = await (await bounded(request, 4096))?.formData().catch(() => null);
  const action = form?.get('action');
  const options = { headers, returnHeaders: true } as const;
  try {
    let result;
    if (action === 'rename') {
      const name = cleanName(form?.get('name'));
      if (!name) throw new AppError('invalid_input', 'Enter a display name.');
      result = await api.updateUser({ ...options, body: { name } });
    } else if (action === 'revoke') {
      result = await api.revokeSessions(options);
    } else if (action === 'delete') {
      await deleteAccount(db(), session.user.id, String(form?.get('email') ?? ''));
      result = await api.signOut(options);
    } else return new Response('Bad request', { status: 400 });

    const response = seeOther(action === 'rename' ? '/account?saved=1' : '/sign-in');
    for (const cookie of result.headers.getSetCookie())
      response.headers.append('set-cookie', cookie);
    if (action !== 'rename') response.headers.set('clear-site-data', '"cache"');
    return response;
  } catch (err) {
    if (!(err instanceof AppError)) throw err;
    // A project error can contain a private paper title. Keep it out of the URL.
    return seeOther(`/account?error=${err.code === 'invalid_input' ? action : 'retry'}`);
  }
}
