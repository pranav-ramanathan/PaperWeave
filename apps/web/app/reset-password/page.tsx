import { resetLinkGood } from '@paperweave/server';
import { SmallPage } from '../../components/small-page';
import { auth } from '../../lib/server';
import { Terms } from '../sign-in/fields';
import { ChoosePassword, RequestReset } from './ResetForms';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Reset your password', robots: { index: false } };

/**
 * Two steps at one address. Without a token: ask for the email. With the token from the email:
 * choose the new password. Showing either changes nothing; the link is used up only when a new
 * password is saved.
 */
export default async function ResetPassword({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; email?: string }>;
}) {
  const { token, email } = await searchParams;
  if (!token)
    return (
      <SmallPage className="auth">
        <RequestReset email={typeof email === 'string' ? email.slice(0, 254) : ''} />
        <Terms />
      </SmallPage>
    );
  const good = await resetLinkGood(auth(), token).catch(() => false);
  return (
    <SmallPage className="auth">
      <ChoosePassword token={token} spent={!good} />
      <Terms />
    </SmallPage>
  );
}
