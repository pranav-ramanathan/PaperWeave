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
      <p>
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
      <form action="/account/manage" method="post">
        <Label htmlFor="name">Display name</Label>
        <Input
          id="name"
          name="name"
          autoComplete="name"
          defaultValue={name}
          required
          maxLength={100}
        />
        <Button name="action" value="rename" type="submit">
          Save name
        </Button>
      </form>
      <form action="/account/manage" method="post">
        <Button name="action" value="revoke" type="submit" variant="outline">
          Sign out of all devices
        </Button>
      </form>
      <DeleteAccount email={email} />
    </FormPage>
  );
}
