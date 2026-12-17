import { redirect } from 'next/navigation';
import { SmallPage } from '../../components/small-page';
import { currentSession, safePath } from '../../lib/server';
import { Terms } from '../sign-in/fields';
import SignUpForm from './SignUpForm';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Create an account' };

export default async function SignUp({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const to = safePath((await searchParams).next);
  if (await currentSession({ fresh: true })) redirect(to);
  return (
    <SmallPage className="auth">
      <SignUpForm next={to} />
      <Terms />
    </SmallPage>
  );
}
