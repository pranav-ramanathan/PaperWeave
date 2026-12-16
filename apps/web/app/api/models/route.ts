import { listKeys } from '@paperweave/server';
import { currentUser, db, notCrossSite } from '../../../lib/server';

export async function GET(request: Request) {
  if (!notCrossSite(request)) return new Response('Forbidden', { status: 403 });
  const user = await currentUser();
  if (!user) return Response.json({ message: 'Sign in first.' }, { status: 401 });
  return Response.json(await listKeys(db(), user.id), { headers: { 'Cache-Control': 'no-store' } });
}
