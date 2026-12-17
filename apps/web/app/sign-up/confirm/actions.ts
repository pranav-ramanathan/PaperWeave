'use server';

import { confirmSignUp, cookiesToSet } from '@paperweave/server';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { auth, db, safePath } from '../../../lib/server';

/**
 * The button on the confirm page. Only this, a POST that a mail scanner does not make, confirms
 * the address and starts a session, and only with the password chosen at sign-up: the link alone
 * would let the owner of an address confirm an account that someone else made with it. A wrong
 * password confirms nothing and is said on the page. A link that is expired or not the service's
 * own confirms nothing, and the sign-in page says how to get on.
 */
export async function confirmEmailAction(form: FormData) {
  const to = safePath(form.get('next'));
  const token = String(form.get('token') ?? '');
  let went = '/sign-in?said=unconfirmed';
  try {
    const answer = await confirmSignUp(
      auth(),
      db(),
      token,
      String(form.get('password') ?? ''),
      await headers(),
    );
    if (answer === 'wrong' || answer === 'held')
      went = `/sign-up/confirm?${new URLSearchParams({ token, next: to, said: answer })}`;
    else if (answer !== 'invalid') {
      const set = cookiesToSet(answer);
      const store = await cookies();
      for (const { name, value, options } of set) store.set(name, value, options);
      // An address confirmed before (the link used twice) starts no session: sign in as usual.
      went = set.length ? to : `/sign-in?said=confirmed&next=${encodeURIComponent(to)}`;
    }
  } catch {
    // Said on the sign-in page.
  }
  // Outside the try: a redirect is thrown, and must not be taken for a failure.
  redirect(went);
}
