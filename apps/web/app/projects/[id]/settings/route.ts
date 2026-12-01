// Update project settings in place: compiler, root file, AI opt-in, language, and paper name.
import {
  AppError,
  renameProject,
  setCompiler,
  setLanguageSettings,
  setModelProcessing,
  setRootFile,
  withScope,
} from '@paperweave/server';
import { currentUser, db, readJson, sameOrigin } from '../../../../lib/server';

type Params = { params: Promise<{ id: string }> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function PATCH(request: Request, { params }: Params) {
  if (!sameOrigin(request))
    return Response.json({ error: 'Forbidden', code: 'permission_denied' }, { status: 403 });
  const user = await currentUser();
  if (!user) return Response.json({ error: 'Sign in first.' }, { status: 401 });
  const { id } = await params;
  if (!UUID.test(id))
    return Response.json({ error: 'No such project.', code: 'not_found' }, { status: 404 });

  try {
    const input = await readJson(request);
    if (!input || typeof input !== 'object' || Array.isArray(input))
      throw new AppError('invalid_input', 'Invalid settings payload.');
    const body = input as {
      compiler?: unknown;
      rootFileId?: unknown;
      allowModel?: unknown;
      language?: unknown;
      glossary?: unknown;
      off?: unknown;
      name?: unknown;
    };

    const hasLanguage =
      body.language !== undefined || body.glossary !== undefined || body.off !== undefined;
    if (
      body.compiler === undefined &&
      body.rootFileId === undefined &&
      body.allowModel === undefined &&
      body.name === undefined &&
      !hasLanguage
    ) {
      throw new AppError('invalid_input', 'No settings to update.');
    }

    return await withScope(async () => {
      const updated: Record<string, unknown> = {};

      // Owner-only settings first so unauthorized callers fail before modifying editor-writable fields.
      if (body.name !== undefined) {
        const renamed = await renameProject(db(), user.id, id, body.name);
        updated.name = renamed.name;
      }
      if (body.allowModel !== undefined) {
        await setModelProcessing(db(), user.id, id, body.allowModel);
        updated.allowModel = body.allowModel;
      }
      if (body.compiler !== undefined) {
        if (typeof body.compiler !== 'string')
          throw new AppError('invalid_input', 'Choose a compiler.');
        await setCompiler(db(), user.id, id, body.compiler);
        updated.compiler = body.compiler;
      }
      if (body.rootFileId !== undefined) {
        if (typeof body.rootFileId !== 'string')
          throw new AppError('invalid_input', 'Choose a root file.');
        await setRootFile(db(), user.id, id, body.rootFileId);
        updated.rootFileId = body.rootFileId;
      }
      if (hasLanguage) {
        await setLanguageSettings(db(), user.id, id, {
          ...(body.language !== undefined ? { language: body.language } : {}),
          ...(body.glossary !== undefined ? { glossary: body.glossary } : {}),
          ...(body.off !== undefined ? { off: body.off } : {}),
        });
        if (body.language !== undefined) updated.language = body.language;
        if (body.glossary !== undefined) updated.glossary = body.glossary;
        if (body.off !== undefined) updated.off = body.off;
      }

      return Response.json({ ok: true, ...updated });
    });
  } catch (err) {
    if (err instanceof AppError)
      return Response.json({ error: err.message, code: err.code }, { status: err.status });
    throw err;
  }
}
