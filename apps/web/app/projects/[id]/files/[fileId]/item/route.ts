// Single-file JSON & raw preview route: inspect/preview a file, rename or make it root, or delete it.
import { decodeFile } from '@paperweave/latex';
import {
  AppError,
  authorize,
  deleteFile,
  fileUses,
  listFiles,
  loadUpdates,
  parseCsv,
  proposeFileRename,
  renameFileAndReferences,
  setRootFile,
  TEXT,
  withScope,
} from '@paperweave/server';
import * as Y from 'yjs';
import {
  blobs,
  currentUser,
  db,
  readJson,
  sameOrigin,
  sendBlob,
} from '../../../../../../lib/server';

type Params = { params: Promise<{ id: string; fileId: string }> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CSV_PREVIEW_ROWS = 25;

const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  webp: 'image/webp',
};

const RAW_TYPES: Record<string, string> = {
  ...IMAGE_TYPES,
  pdf: 'application/pdf',
};

const failed = (err: unknown) => {
  if (err instanceof AppError)
    return Response.json({ error: err.message, code: err.code }, { status: err.status });
  throw err;
};

function validateUuids(id: string, fileId: string): Response | null {
  if (!UUID.test(id))
    return Response.json({ error: 'No such project.', code: 'not_found' }, { status: 404 });
  if (!UUID.test(fileId))
    return Response.json({ error: 'No such file.', code: 'not_found' }, { status: 404 });
  return null;
}

async function read(request: Request, { params }: Params) {
  const user = await currentUser();
  if (!user) return Response.json({ error: 'Sign in first.' }, { status: 401 });
  const { id, fileId } = await params;
  const badId = validateUuids(id, fileId);
  if (badId) return badId;

  try {
    await authorize(db(), user.id, id, 'project.read');
    const files = await listFiles(db(), user.id, id);
    const file = files.find((f) => f.id === fileId);
    if (!file) throw new AppError('not_found', 'No such file.');

    const ext = file.path.split('.').pop()?.toLowerCase() ?? '';
    const url = new URL(request.url);

    if (url.searchParams.get('raw') === '1') {
      const contentType = RAW_TYPES[ext];
      if (!contentType)
        throw new AppError('invalid_input', 'Raw preview is only available for images and PDFs.');
      return await sendBlob(request, file.digest, {
        'content-type': contentType,
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; sandbox",
      });
    }

    const rawUrl = `/projects/${encodeURIComponent(id)}/files/${encodeURIComponent(fileId)}/item?raw=1`;

    if (ext in IMAGE_TYPES) {
      return Response.json(
        {
          id: file.id,
          path: file.path,
          size: file.size,
          readonly: Boolean(file.readonly),
          kind: 'image' as const,
          rawUrl,
        },
        { headers: { 'cache-control': 'no-store' } },
      );
    }

    if (ext === 'pdf') {
      return Response.json(
        {
          id: file.id,
          path: file.path,
          size: file.size,
          readonly: Boolean(file.readonly),
          kind: 'pdf' as const,
          rawUrl,
        },
        { headers: { 'cache-control': 'no-store' } },
      );
    }

    if (ext === 'csv' || ext === 'tsv') {
      if (file.readonly) {
        return Response.json(
          {
            id: file.id,
            path: file.path,
            size: file.size,
            readonly: true,
            kind: 'binary' as const,
          },
          { headers: { 'cache-control': 'no-store' } },
        );
      }
      let text: string | null = null;
      try {
        const updates = await loadUpdates(db(), blobs(), file.id);
        if (updates.length > 0) {
          const doc = new Y.Doc();
          for (const u of updates) Y.applyUpdate(doc, u);
          text = doc.getText(TEXT).toString();
        }
      } catch {
        // Fall back to stored blob digest below.
      }
      if (text === null) {
        const bytes = await blobs().get(file.digest);
        if (!bytes) throw new AppError('not_found', 'No such file.');
        const decoded = decodeFile(bytes);
        if (!decoded.editable) {
          return Response.json(
            {
              id: file.id,
              path: file.path,
              size: file.size,
              readonly: true,
              kind: 'binary' as const,
            },
            { headers: { 'cache-control': 'no-store' } },
          );
        }
        text = decoded.text;
      }
      try {
        const csv = parseCsv(text);
        return Response.json(
          {
            id: file.id,
            path: file.path,
            size: file.size,
            readonly: false,
            kind: 'csv' as const,
            headers: csv.header,
            rows: csv.rows.slice(0, CSV_PREVIEW_ROWS),
            totalRows: csv.rows.length,
          },
          { headers: { 'cache-control': 'no-store' } },
        );
      } catch (err) {
        return Response.json(
          {
            id: file.id,
            path: file.path,
            size: file.size,
            readonly: false,
            kind: 'csv' as const,
            headers: [],
            rows: [],
            totalRows: 0,
            parseError: (err as Error).message,
          },
          { headers: { 'cache-control': 'no-store' } },
        );
      }
    }

    if (file.readonly) {
      return Response.json(
        {
          id: file.id,
          path: file.path,
          size: file.size,
          readonly: true,
          kind: 'binary' as const,
        },
        { headers: { 'cache-control': 'no-store' } },
      );
    }

    return Response.json(
      {
        id: file.id,
        path: file.path,
        size: file.size,
        readonly: false,
        kind: 'text' as const,
      },
      { headers: { 'cache-control': 'no-store' } },
    );
  } catch (err) {
    return failed(err);
  }
}

export const GET: typeof read = (request, context) => withScope(() => read(request, context));

export async function PATCH(request: Request, { params }: Params) {
  if (!sameOrigin(request))
    return Response.json({ error: 'Forbidden', code: 'permission_denied' }, { status: 403 });
  const user = await currentUser();
  if (!user) return Response.json({ error: 'Sign in first.' }, { status: 401 });
  const { id, fileId } = await params;
  const badId = validateUuids(id, fileId);
  if (badId) return badId;

  try {
    const input = await readJson(request);
    if (!input || typeof input !== 'object' || Array.isArray(input))
      throw new AppError('invalid_input', 'Invalid request body.');
    const body = input as {
      action?: unknown;
      preview?: unknown;
      root?: unknown;
      path?: unknown;
      digest?: unknown;
    };

    if (body.action === 'set-root' || body.root === true) {
      await setRootFile(db(), user.id, id, fileId);
      return Response.json({ ok: true, rootFileId: fileId });
    }

    if (body.action === 'preview-rename' || body.preview === true) {
      const proposal = await proposeFileRename(db(), blobs(), user.id, id, fileId, body.path);
      return Response.json({ proposal });
    }

    if (body.path !== undefined) {
      const digest = body.digest === undefined ? undefined : body.digest;
      const { places } = await renameFileAndReferences(
        db(),
        blobs(),
        user.id,
        id,
        fileId,
        body.path,
        digest,
      );
      const path = typeof body.path === 'string' ? body.path.normalize('NFC') : String(body.path);
      return Response.json({ path, places });
    }

    throw new AppError('invalid_input', 'Specify an action or new path.');
  } catch (err) {
    return failed(err);
  }
}

export async function DELETE(request: Request, { params }: Params) {
  if (!sameOrigin(request))
    return Response.json({ error: 'Forbidden', code: 'permission_denied' }, { status: 403 });
  const user = await currentUser();
  if (!user) return Response.json({ error: 'Sign in first.' }, { status: 401 });
  const { id, fileId } = await params;
  const badId = validateUuids(id, fileId);
  if (badId) return badId;

  try {
    const confirm = new URL(request.url).searchParams.get('confirm') === '1';
    const uses = await fileUses(db(), blobs(), user.id, id, fileId);
    if (uses.root) {
      return Response.json(
        {
          error: 'This is the root file. Make another file the root first.',
          code: 'invalid_input',
        },
        { status: 400 },
      );
    }
    if (uses.lines.length > 0 && !confirm) {
      return Response.json(
        {
          confirmRequired: true,
          path: uses.path,
          root: uses.root,
          lines: uses.lines,
        },
        { status: 409 },
      );
    }
    const { path, revision } = await deleteFile(db(), blobs(), user.id, id, fileId);
    return Response.json({ ok: true, path, revision });
  } catch (err) {
    return failed(err);
  }
}
