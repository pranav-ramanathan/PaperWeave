// A short-lived ticket that tells the sync server who is connecting, and to which file. The sync
// server may live on another host, where the session cookie would not reach it. The answer also
// says when that file's paper was last restored, so that a client coming back online can tell
// that the text it was editing has been replaced.
import { AppError, openFile, restoreNote, syncTicket } from '@paperweave/server';
import { currentSession, db } from '../../../lib/server';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  // Not from the cookie cache: a sign-in that has ended may not be given a ticket.
  const signedIn = await currentSession({ fresh: true });
  if (!signedIn) return Response.json({ error: 'Sign in first.' }, { status: 401 });
  const { user, session } = signedIn;
  const fileId = new URL(request.url).searchParams.get('file');
  if (!fileId) return Response.json({ error: 'Say which file.' }, { status: 400 });
  // Not on the paper, or not a file that is edited live: no ticket. Answered as for a file that
  // does not exist, so that file IDs cannot be probed.
  const file = await openFile(db(), user.id, fileId).catch((err) => {
    if (err instanceof AppError) return null;
    throw err;
  });
  if (!file)
    return Response.json(
      { error: 'No such file.' },
      { status: 404, headers: { 'cache-control': 'no-store' } },
    );
  // The ticket names the sign-in it is given under: when that ends, so do its connections. And
  // the role it is given for: the sync server takes no edit from a role that cannot write.
  const ticket = syncTicket(
    process.env.BETTER_AUTH_SECRET!,
    user.id,
    fileId,
    60,
    session.id,
    file.role,
  );
  const restore = await restoreNote(db(), file.projectId);
  // The number alone says whether the paper was restored since this page last asked (0: never).
  // The rest is for telling the person who restored it, and to what.
  const restored = restore?.number ?? 0;
  // Who it is for, so that a page left open by one person does not carry on as the next person
  // to sign in on the same browser.
  return Response.json(
    { ticket, restored, restore, user: user.email },
    { headers: { 'cache-control': 'no-store' } },
  );
}
