import { confirmationAddress } from '@paperweave/server';
import { redirect } from 'next/navigation';
import Once from '../../Once';
import { Notice } from '../../../components/notice';
import { SmallPage } from '../../../components/small-page';
import { safePath } from '../../../lib/server';
import { PasswordField, Terms } from '../../sign-in/fields';
import { confirmEmailAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Confirm your email address', robots: { index: false } };

/** What the action says when it comes back here, by the flag it leaves in the address. */
const SAID = {
  wrong:
    'That is not the password this account was created with, so nothing is confirmed. Check it and try again.',
  held: 'Too many wrong passwords for this address. Nothing is confirmed. Try again in a few minutes.',
} as const;

/**
 * Where the link in the email sent at sign-up leads. Showing this page changes nothing: mail
 * gateways open links before the person does, and must not confirm an address its owner has not
 * seen. The button confirms it and signs the person in, and only with the password chosen at
 * sign-up: anyone can sign up with someone else's address, and its owner pressing a button must
 * not make a stranger's password work.
 */
export default async function Confirm({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; next?: string; said?: string }>;
}) {
  const { token, next, said } = await searchParams;
  if (!token) redirect('/sign-in?said=unconfirmed');
  // Whose account it is, so that someone sent another person's link sees it.
  const who = confirmationAddress(token);
  const problem = SAID[said as keyof typeof SAID] as string | undefined;
  return (
    <SmallPage className="auth">
      <h1>Confirm your email address</h1>
      {who ? (
        <p id="who" className="sheet-text">
          Enter the password you chose when you created the account. This confirms{' '}
          <strong>{who}</strong> and signs you in. If you did not create a PaperWeave account, close
          this page: nothing has been confirmed.
        </p>
      ) : (
        <p className="sheet-text">
          Enter the password you chose when you created the account, to confirm your address and
          sign in on this device.
        </p>
      )}
      {problem && (
        <Notice kind="error" id="confirm-problem">
          {problem}
        </Notice>
      )}
      <form action={confirmEmailAction} className="blanks">
        <input type="hidden" name="token" value={token} />
        <input type="hidden" name="next" value={safePath(next)} />
        <PasswordField
          autoComplete="current-password"
          autoFocus
          problem={problem ? 'confirm-problem' : undefined}
        />
        <div className="slip-foot">
          <Once type="submit" aria-describedby={who ? 'who' : undefined}>
            Confirm and sign in
          </Once>
        </div>
      </form>
      <Terms />
    </SmallPage>
  );
}
