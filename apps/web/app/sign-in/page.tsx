import { invitationToken, invitedAddress } from '@paperweave/server';
import { redirect } from 'next/navigation';
import { Notice } from '../../components/notice';
import { SmallPage } from '../../components/small-page';
import { currentSession, db, safePath } from '../../lib/server';
import { Terms } from './fields';
import SignInForm from './SignInForm';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Sign in' };

/** What the pages that lead back here say, by the flag they leave in the address. */
const SAID = {
  reset: { kind: 'success', words: 'Your password is changed. Sign in with it below.' },
  confirmed: { kind: 'success', words: 'Your email address is confirmed. Sign in below.' },
  unconfirmed: {
    kind: 'error',
    words:
      'That confirmation link has expired or is not valid. Choose “Forgot password?” below: resetting the password confirms the address too.',
  },
} as const;

export default async function SignIn({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string; link?: string; said?: string }>;
}) {
  const { next, error, link, said } = await searchParams;
  const to = safePath(next);
  // Sign-in sends a link that does not work back here with a code for what was wrong. The
  // code is not shown, nor left in the address: it is swapped for a plain flag.
  if (error) redirect(`/sign-in?link=used&next=${encodeURIComponent(to)}`);
  if (await currentSession({ fresh: true })) redirect(to);
  // Someone following an invitation before signing in is told that this is where it led, and
  // which address to use: any other address ends, two emails later, at "for someone else".
  // Undefined: not an invitation, or it could not be read, and the page is as for anyone.
  const token = invitationToken(to);
  const invited = token ? await invitedAddress(db(), token).catch(() => undefined) : undefined;
  const used = 'That sign-in link has been used or has expired. Ask for a new one below.';
  const flag = SAID[said as keyof typeof SAID] as (typeof SAID)[keyof typeof SAID] | undefined;
  return (
    <SmallPage className="auth">
      <SignInForm next={invited === null ? '/projects' : to}>
        {link === 'used' && <Notice kind="error">{used}</Notice>}
        {flag && <Notice kind={flag.kind}>{flag.words}</Notice>}
        {invited && (
          <p className="sheet-text">
            You have been invited to a paper on PaperWeave. The invitation is for{' '}
            <strong>{invited}</strong>: sign in with that address, and the next page lets you join
            the paper.
          </p>
        )}
        {invited === null && (
          <p className="sheet-text">
            This invitation is not valid any more. It may have been used already or have expired. If
            you have already joined the paper, sign in to open it; if not, ask the paper&rsquo;s
            owner for a new invitation.
          </p>
        )}
      </SignInForm>
      <Terms />
    </SmallPage>
  );
}
