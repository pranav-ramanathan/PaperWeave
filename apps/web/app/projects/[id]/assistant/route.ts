// Manuscript-aware AI assistant endpoint: answers questions with bounded project context and
// converts suggested edits into PaperWeave Proposals without silently modifying source files.
import { AppError, askAssistant, proposeAssistantEdit, redactModelError } from '@paperweave/server';
import { blobs, currentUser, db, readJson, sameOrigin } from '../../../../lib/server';

const decodeBytes = (v: unknown) =>
  v instanceof Uint8Array
    ? v
    : typeof v === 'string' && v.length <= 200
      ? new Uint8Array(Buffer.from(v, 'base64'))
      : v === undefined || v === null
        ? undefined
        : null;

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!sameOrigin(request)) return new Response('Forbidden', { status: 403 });
  const user = await currentUser();
  if (!user) return Response.json({ error: 'Sign in first.' }, { status: 401 });
  try {
    const body = await readJson(request);
    if (!body || typeof body !== 'object')
      throw new AppError('invalid_input', 'Invalid request body.');
    const projectId = (await params).id;
    const payload = body as Record<string, unknown>;

    if (payload.action === 'propose') {
      const rawEdit =
        payload.edit && typeof payload.edit === 'object'
          ? (payload.edit as Record<string, unknown>)
          : payload;
      const result = await proposeAssistantEdit(db(), blobs(), user.id, projectId, {
        fileId: String(rawEdit.fileId ?? ''),
        before: typeof rawEdit.before === 'string' ? rawEdit.before : '',
        after: typeof rawEdit.after === 'string' ? rawEdit.after : '',
        reason: typeof rawEdit.reason === 'string' ? rawEdit.reason : '',
        model:
          typeof rawEdit.model === 'string'
            ? rawEdit.model
            : typeof payload.model === 'string'
              ? payload.model
              : undefined,
      });
      return Response.json(result);
    }

    const result = await askAssistant(db(), blobs(), user.id, projectId, {
      prompt: payload.prompt,
      fileId: payload.fileId,
      from: decodeBytes(payload.from),
      to: decodeBytes(payload.to),
      includeContext: payload.includeContext,
      diagnostic: payload.diagnostic,
      history: payload.history,
    });
    return Response.json(result);
  } catch (err) {
    if (err instanceof AppError)
      return Response.json(
        { error: redactModelError(err.message), code: err.code },
        { status: err.status },
      );
    throw err;
  }
}
