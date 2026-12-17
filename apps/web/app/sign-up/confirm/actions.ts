'use server';

import { cookiesToSet } from '@paperweave/server';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { auth, safePath } from '../../../lib/server';

/**
 * The button on the confirm page. Only this, a POST that a mail scanner does not make, confirms
 * the address and starts a session. A link that is expired or not the service's own confirms
 * nothing, and the sign-in page says how to get on.
 */
export async function confirmEmailAction(form: FormData) {
  const to = safePath(form.get('next'));
  let went = '/sign-in?said=unconfirmed';
  try {
    const verified = await auth().api.verifyEmail({
      query: { token: String(form.get('token') ?? '') },
      headers: await headers(),
      returnHeaders: true,
    });
    const set = cookiesToSet(verified.headers);
    const store = await cookies();
    for (const { name, value, options } of set) store.set(name, value, options);
    // An address confirmed before (the link pressed twice) starts no session: sign in as usual.
    went = set.length ? to : `/sign-in?said=confirmed&next=${encodeURIComponent(to)}`;
  } catch {
    // Said on the sign-in page.
  }
  // Outside the try: a redirect is thrown, and must not be taken for a failure.
  redirect(went);
}
