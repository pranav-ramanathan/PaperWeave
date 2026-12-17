import { confirmationAddress } from '@paperweave/server';
import { redirect } from 'next/navigation';
import Once from '../../Once';
import { SmallPage } from '../../../components/small-page';
import { safePath } from '../../../lib/server';
import { confirmEmailAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Confirm your email address', robots: { index: false } };

/**
 * Where the link in the email sent at sign-up leads. Showing this page changes nothing: mail
 * gateways open links before the person does, and must not confirm an address its owner has not
 * seen. Pressing the button confirms it and signs the person in.
 */
export default async function Confirm({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; next?: string }>;
}) {
  const { token, next } = await searchParams;
  if (!token) redirect('/sign-in?said=unconfirmed');
  // Whose account it is, so that someone sent another person's link sees it before they are
  // signed in to an account that is not theirs.
  const who = confirmationAddress(token);
  return (
    <SmallPage>
      <h1>Confirm your email address</h1>
      {who ? (
        <p id="who" className="text-muted-foreground">
          This confirms <strong>{who}</strong> and signs you in to its PaperWeave account. If that
          is not your address, do not press the button.
        </p>
      ) : (
        <p className="text-muted-foreground">
          Press the button to confirm your address and sign in on this device.
        </p>
      )}
      <form action={confirmEmailAction}>
        <input type="hidden" name="token" value={token} />
        <input type="hidden" name="next" value={safePath(next)} />
        <Once type="submit" autoFocus aria-describedby={who ? 'who' : undefined}>
          Confirm and sign in
        </Once>
      </form>
    </SmallPage>
  );
}
