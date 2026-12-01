// Add a file to a paper: an empty text file, or an upload. A route handler, not a form action,
// because uploads are larger than a form action may be. The browser puts an upload into the store
// itself (app/api/uploads) and posts only its `key` and the file's name here, because a function
// takes no more than 4.5 MB in a request. A file posted whole, as `file`, is still taken, up to
// the same limit: for a browser with no scripts, and for local work.
import {
  AppError,
  addUploaded,
  createFile,
  fileMeta,
  LIMITS,
  listFiles,
  replaceFile,
  restoreThatRemoved,
} from '@paperweave/server';
import { blobs, bounded, currentUser, db, sameOrigin, seeOther } from '../../../../lib/server';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const isJson = (request.headers.get('content-type') ?? '')
    .toLowerCase()
    .includes('application/json');
  const wantsJson =
    isJson || (request.headers.get('accept') ?? '').toLowerCase().includes('application/json');

  if (!sameOrigin(request)) {
    return wantsJson
      ? Response.json({ error: 'Forbidden', code: 'permission_denied' }, { status: 403 })
      : new Response('Forbidden', { status: 403 });
  }
  const { id } = await params;
  const back = `/projects/${encodeURIComponent(id)}`;
  const user = await currentUser();
  if (!user) {
    return wantsJson
      ? Response.json({ error: 'Sign in first.' }, { status: 401 })
      : seeOther(`/sign-in?next=${encodeURIComponent(back)}`);
  }
  const failed = (message: string, status = 400, code: AppError['code'] = 'invalid_input') =>
    wantsJson
      ? Response.json({ error: message, code }, { status })
      : seeOther(`${back}?error=${encodeURIComponent(message)}`);

  // Refuse an oversized upload before reading it. The file itself is checked again inside.
  if (Number(request.headers.get('content-length') ?? 0) > LIMITS.fileBytes + 1_000_000)
    return failed('That file is too large.');
  // And while reading it: the length a request claims is only a claim.
  const body = await bounded(request, LIMITS.fileBytes + 1_000_000);
  if (!body) return failed('That file is too large.');

  let path: string;
  let replace: boolean;
  let key: FormDataEntryValue | null = null;
  let file: File | null = null;
  let knownBytes: Uint8Array | undefined;

  if (isJson) {
    const input = await body.json().catch(() => null);
    if (!input || typeof input !== 'object' || Array.isArray(input))
      return failed('Give the file a name, or choose a file to upload.');
    const raw = input as { path?: unknown; content?: unknown; replace?: unknown };
    path = typeof raw.path === 'string' ? raw.path.trim() : '';
    if (!path) return failed('Give the file a name, or choose a file to upload.');
    if (raw.content !== undefined && typeof raw.content !== 'string')
      return failed('File content must be text.');
    const content = typeof raw.content === 'string' ? raw.content : '';
    replace = raw.replace === true;
    knownBytes = new TextEncoder().encode(content);
  } else {
    const form = await body.formData().catch(() => null);
    const upload = form?.get('file');
    file = upload instanceof File && upload.size ? upload : null;
    key = form?.get('key') ?? null;
    path =
      String(form?.get('path') ?? '').trim() ||
      (typeof key === 'string' ? String(form?.get('name') ?? '').trim() : (file?.name ?? ''));
    if (!path) return failed('Give the file a name, or choose a file to upload.');
    // Ticked: the upload takes the place of the file of this name, and keeps that file's ID.
    const rawReplace = form?.get('replace');
    replace = rawReplace !== null && rawReplace !== undefined && rawReplace !== 'false';
    if (replace && typeof key !== 'string' && !file)
      return failed('Choose the file that is to take the place of the old one.');
  }

  try {
    let fileId: string;
    if (typeof key === 'string') {
      fileId = await addUploaded(db(), blobs(), user.id, id, key, path, LIMITS, replace);
    } else if (replace) {
      knownBytes ??= new Uint8Array(await file!.arrayBuffer());
      fileId = await replaceFile(db(), blobs(), user.id, id, path, knownBytes);
    } else {
      if (!knownBytes && file) knownBytes = new Uint8Array(await file.arrayBuffer());
      fileId = await createFile(db(), blobs(), user.id, id, path, knownBytes);
    }

    if (!wantsJson)
      return seeOther(`${back}?added=${encodeURIComponent(path)}${replace ? '&replaced=1' : ''}`);

    const normPath = path.normalize('NFC');
    let listed: { id: string; path: string; readonly: string | null } | undefined;
    try {
      listed = (await listFiles(db(), user.id, id)).find((f) => f.id === fileId);
    } catch {
      // Fall back to fileMeta when listFiles is unavailable (e.g. minimal route test mocks).
    }
    const readonly = listed
      ? Boolean(listed.readonly)
      : Boolean(fileMeta(normPath, knownBytes ?? new Uint8Array()).readonly);
    return Response.json({
      file: {
        id: listed?.id ?? fileId,
        path: listed?.path ?? normPath,
        readonly,
      },
    });
  } catch (err) {
    if (!(err instanceof AppError)) throw err;
    if (wantsJson)
      return Response.json({ error: err.message, code: err.code }, { status: err.status });
    // Not a member, or no such paper: the page itself answers that with "not found".
    return err.code === 'not_found' ? seeOther(back) : failed(err.message);
  }
}

/**
 * The paper's files, for an open editor that was told the list changed: each file's ID, path and
 * whether it can be opened as text; and who is asking, so that a page left open by one person
 * shows nothing of what the next person to sign in on the browser may see. An editor whose file
 * is no longer served names it (`gone`), and is told of the restore that took it out, if one did.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return Response.json({ error: 'Sign in first.' }, { status: 401 });
  const { id } = await params;
  try {
    // Refuses anyone who is not on the paper, before anything of it is read.
    const files = await listFiles(db(), user.id, id);
    const gone = new URL(request.url).searchParams.get('gone');
    return Response.json(
      {
        user: user.email,
        files: files.map((f) => ({ id: f.id, path: f.path, readonly: f.readonly })),
        restore: gone ? await restoreThatRemoved(db(), id, gone) : null,
      },
      { headers: { 'cache-control': 'no-store' } },
    );
  } catch (err) {
    if (!(err instanceof AppError)) throw err;
    return Response.json({ error: 'No such paper.' }, { status: 404 });
  }
}
