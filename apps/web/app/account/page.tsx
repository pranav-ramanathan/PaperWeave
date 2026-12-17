import { redirect } from 'next/navigation';
import { FormPage, Say } from '../../components/form-page';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { currentSession } from '../../lib/server';
import DeleteAccount from './DeleteAccount';

export const metadata = { title: 'Account' };

export default async function Account({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const session = await currentSession({ fresh: true });
  if (!session) redirect('/sign-in?next=%2Faccount');
  const { email, name } = session.user;
  const { error, saved } = await searchParams;
  return (
    <FormPage title="Account" back={<a href="/projects">All papers</a>}>
      <div className="account">
        <p className="sheet-text">
          Signed in as <strong>{email}</strong>
        </p>
        {error && (
          <Say role="alert">
            {error === 'rename'
              ? 'Enter a display name.'
              : error === 'delete'
                ? 'Check your email address and make sure each shared paper you own has an editor.'
                : 'Your changes couldn’t be saved. Please try again.'}
          </Say>
        )}
        {saved && (
          <Say role="status" tone="success">
            Display name saved.
          </Say>
        )}
        <section aria-labelledby="account-name">
          <h2 id="account-name" className="sheet-subsection">
            Your name
          </h2>
          <form action="/account/manage" method="post" className="blanks">
            <div className="field">
              <Label htmlFor="name">Display name</Label>
              {/* One rule under both: the button stands at the end of the blank. */}
              <div className="blank-row">
                <Input
                  id="name"
                  name="name"
                  autoComplete="name"
                  defaultValue={name}
                  required
                  maxLength={100}
                  aria-describedby="name-note"
                />
                <Button name="action" value="rename" type="submit" variant="link">
                  Save name
                </Button>
              </div>
            </div>
            <p id="name-note" className="sheet-note">
              Shown to co-authors beside your comments and edits.
            </p>
          </form>
        </section>
        <section aria-labelledby="account-devices">
          <h2 id="account-devices" className="sheet-subsection">
            Devices
          </h2>
          <p className="sheet-text">
            Signing out of all devices ends every session of this account, this one included. You
            sign in again afterwards.
          </p>
          <form action="/account/manage" method="post">
            <Button name="action" value="revoke" type="submit" variant="link">
              Sign out of all devices
            </Button>
          </form>
        </section>
        <section aria-labelledby="account-leaving">
          <h2 id="account-leaving" className="sheet-subsection">
            Leaving
          </h2>
          <p className="sheet-text">
            Deleting your account removes it and the papers you own alone, for good. A shared paper
            you own passes to the editor who joined it first.
          </p>
          <DeleteAccount email={email} />
        </section>
      </div>
    </FormPage>
  );
}
