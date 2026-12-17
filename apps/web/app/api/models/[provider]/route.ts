import {
  AppError,
  deleteKey,
  listKeys,
  redactModelError,
  reserveKeyCheck,
  saveKey,
} from '@paperweave/server';
import { currentUser, db, readJson, sameOrigin } from '../../../../lib/server';

type Context = { params: Promise<{ provider: string }> };

export async function PUT(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return new Response('Forbidden', { status: 403 });
  const user = await currentUser();
  if (!user) return Response.json({ message: 'Sign in first.' }, { status: 401 });
  if ((await params).provider !== 'anthropic') return new Response(null, { status: 404 });
  const body = await readJson(request, 4096);
  try {
    // saveKey asks the provider about whatever key it is given: not without limit.
    await reserveKeyCheck(db(), user.id);
    await saveKey(db(), user.id, 'anthropic', body?.apiKey);
  } catch (error) {
    const message =
      error instanceof AppError
        ? redactModelError(error.message)
        : 'Could not save the API key. Try again.';
    return Response.json({ message }, { status: 422 });
  }
  return Response.json(await listKeys(db(), user.id));
}

export async function DELETE(request: Request, { params }: Context) {
  if (!sameOrigin(request)) return new Response('Forbidden', { status: 403 });
  const user = await currentUser();
  if (!user) return Response.json({ message: 'Sign in first.' }, { status: 401 });
  const { provider } = await params;
  if (provider !== 'anthropic' && provider !== 'openrouter')
    return new Response(null, { status: 404 });
  await deleteKey(db(), user.id, provider);
  return Response.json(await listKeys(db(), user.id));
}
