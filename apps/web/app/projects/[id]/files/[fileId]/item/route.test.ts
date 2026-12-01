import { beforeEach, expect, test, vi } from 'vitest';
import { AppError } from '@paperweave/server';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const FILE_ID = '22222222-2222-4222-8222-222222222222';

const mocks = vi.hoisted(() => ({
  sameOrigin: vi.fn(() => true),
  currentUser: vi.fn<() => Promise<{ id: string; email: string } | null>>(async () => ({
    id: 'user-1',
    email: 'a@example.com',
  })),
  authorize: vi.fn(async () => 'owner' as const),
  listFiles: vi.fn(async () => [
    { id: FILE_ID, path: 'main.tex', size: 120, digest: 'dig-1', readonly: null as string | null },
  ]),
  loadUpdates: vi.fn(async () => [] as Uint8Array[]),
  blobGet: vi.fn(async () => null as Uint8Array | null),
  sendBlob: vi.fn(
    async (_req: Request, _digest: string, headers: Record<string, string>) =>
      new Response('blob-bytes', { headers }),
  ),
  proposeFileRename: vi.fn(async () => ({
    from: 'old.tex',
    to: 'new.tex',
    changes: [
      { fileId: 'f0', path: 'main.tex', line: 3, before: '\\input{old}', after: '\\input{new}' },
    ],
    digest: 'prop-digest',
  })),
  renameFileAndReferences: vi.fn(async () => ({ places: 1 })),
  setRootFile: vi.fn(async () => undefined),
  fileUses: vi.fn(async () => ({
    path: 'sec.tex',
    root: false,
    lines: [] as { path: string; line: number; text: string }[],
  })),
  deleteFile: vi.fn(async () => ({ path: 'sec.tex', revision: 4 })),
}));

vi.mock('@paperweave/server', async (original) => ({
  ...(await original<typeof import('@paperweave/server')>()),
  authorize: mocks.authorize,
  listFiles: mocks.listFiles,
  loadUpdates: mocks.loadUpdates,
  proposeFileRename: mocks.proposeFileRename,
  renameFileAndReferences: mocks.renameFileAndReferences,
  setRootFile: mocks.setRootFile,
  fileUses: mocks.fileUses,
  deleteFile: mocks.deleteFile,
}));

vi.mock('../../../../../../lib/server', async (original) => ({
  ...(await original<typeof import('../../../../../../lib/server')>()),
  blobs: () => ({ get: mocks.blobGet }),
  currentUser: mocks.currentUser,
  db: () => ({}),
  sameOrigin: mocks.sameOrigin,
  sendBlob: mocks.sendBlob,
}));

const { GET, PATCH, DELETE } = await import('./route.ts');

const ctx = (id = PROJECT_ID, fileId = FILE_ID) => ({
  params: Promise.resolve({ id, fileId }),
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.sameOrigin.mockReturnValue(true);
  mocks.currentUser.mockResolvedValue({ id: 'user-1', email: 'a@example.com' });
  mocks.authorize.mockResolvedValue('owner');
  mocks.listFiles.mockResolvedValue([
    { id: FILE_ID, path: 'main.tex', size: 120, digest: 'dig-1', readonly: null },
  ]);
  mocks.loadUpdates.mockResolvedValue([]);
  mocks.blobGet.mockResolvedValue(null);
  mocks.fileUses.mockResolvedValue({ path: 'sec.tex', root: false, lines: [] });
  mocks.deleteFile.mockResolvedValue({ path: 'sec.tex', revision: 4 });
});

test('enforces authentication (401) and sameOrigin (403) and UUID validation (404)', async () => {
  mocks.currentUser.mockResolvedValue(null);
  expect(
    (await GET(new Request(`http://localhost/projects/${PROJECT_ID}/files/${FILE_ID}/item`), ctx()))
      .status,
  ).toBe(401);
  expect(
    (
      await PATCH(
        new Request(`http://localhost/projects/${PROJECT_ID}/files/${FILE_ID}/item`, {
          method: 'PATCH',
          body: '{}',
        }),
        ctx(),
      )
    ).status,
  ).toBe(401);
  expect(
    (
      await DELETE(
        new Request(`http://localhost/projects/${PROJECT_ID}/files/${FILE_ID}/item`, {
          method: 'DELETE',
        }),
        ctx(),
      )
    ).status,
  ).toBe(401);

  mocks.currentUser.mockResolvedValue({ id: 'user-1', email: 'a@example.com' });
  mocks.sameOrigin.mockReturnValue(false);
  expect(
    (
      await PATCH(
        new Request(`http://localhost/projects/${PROJECT_ID}/files/${FILE_ID}/item`, {
          method: 'PATCH',
          body: '{}',
        }),
        ctx(),
      )
    ).status,
  ).toBe(403);
  expect(
    (
      await DELETE(
        new Request(`http://localhost/projects/${PROJECT_ID}/files/${FILE_ID}/item`, {
          method: 'DELETE',
        }),
        ctx(),
      )
    ).status,
  ).toBe(403);

  mocks.sameOrigin.mockReturnValue(true);
  expect(
    (
      await GET(
        new Request(`http://localhost/projects/bad/files/${FILE_ID}/item`),
        ctx('bad', FILE_ID),
      )
    ).status,
  ).toBe(404);
  expect(
    (
      await PATCH(
        new Request(`http://localhost/projects/${PROJECT_ID}/files/bad/item`, {
          method: 'PATCH',
          body: '{}',
        }),
        ctx(PROJECT_ID, 'bad'),
      )
    ).status,
  ).toBe(404);
  expect(
    (
      await DELETE(
        new Request(`http://localhost/projects/${PROJECT_ID}/files/bad/item`, { method: 'DELETE' }),
        ctx(PROJECT_ID, 'bad'),
      )
    ).status,
  ).toBe(404);
});

test('GET returns 404 when file is missing or unauthorized', async () => {
  mocks.listFiles.mockResolvedValueOnce([]);
  const missing = await GET(
    new Request(`http://localhost/projects/${PROJECT_ID}/files/${FILE_ID}/item`),
    ctx(),
  );
  expect(missing.status).toBe(404);

  mocks.authorize.mockRejectedValueOnce(new AppError('not_found', 'No such project.'));
  const denied = await GET(
    new Request(`http://localhost/projects/${PROJECT_ID}/files/${FILE_ID}/item`),
    ctx(),
  );
  expect(denied.status).toBe(404);
});

test('GET serves ?raw=1 for images and PDFs with security headers', async () => {
  mocks.listFiles.mockResolvedValueOnce([
    { id: FILE_ID, path: 'figs/chart.png', size: 2048, digest: 'png-digest', readonly: 'binary' },
  ]);
  const pngRes = await GET(
    new Request(`http://localhost/projects/${PROJECT_ID}/files/${FILE_ID}/item?raw=1`),
    ctx(),
  );
  expect(pngRes.status).toBe(200);
  expect(pngRes.headers.get('content-type')).toBe('image/png');
  expect(pngRes.headers.get('x-content-type-options')).toBe('nosniff');
  expect(pngRes.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");

  mocks.listFiles.mockResolvedValueOnce([
    { id: FILE_ID, path: 'figs/figure.pdf', size: 4096, digest: 'pdf-digest', readonly: 'binary' },
  ]);
  const pdfRes = await GET(
    new Request(`http://localhost/projects/${PROJECT_ID}/files/${FILE_ID}/item?raw=1`),
    ctx(),
  );
  expect(pdfRes.status).toBe(200);
  expect(pdfRes.headers.get('content-type')).toBe('application/pdf');
});

test('GET returns bounded CSV preview and metadata previews for image/pdf/binary/text', async () => {
  const rows = Array.from({ length: 30 }, (_, i) => `${i + 1},val${i + 1}`).join('\n');
  const csvBytes = new TextEncoder().encode(`id,label\n${rows}\n`);
  mocks.listFiles.mockResolvedValueOnce([
    {
      id: FILE_ID,
      path: 'data/metrics.csv',
      size: csvBytes.length,
      digest: 'csv-dig',
      readonly: null,
    },
  ]);
  mocks.blobGet.mockResolvedValueOnce(csvBytes);

  const csvRes = await GET(
    new Request(`http://localhost/projects/${PROJECT_ID}/files/${FILE_ID}/item`),
    ctx(),
  );
  expect(csvRes.status).toBe(200);
  const csvJson = await csvRes.json();
  expect(csvJson).toMatchObject({
    id: FILE_ID,
    path: 'data/metrics.csv',
    kind: 'csv',
    readonly: false,
    headers: ['id', 'label'],
    totalRows: 30,
  });
  expect(csvJson.rows).toHaveLength(25);
  expect(csvJson.rows[0]).toEqual(['1', 'val1']);

  mocks.listFiles.mockResolvedValueOnce([
    { id: FILE_ID, path: 'figs/a.webp', size: 100, digest: 'd', readonly: 'binary' },
  ]);
  const imgJson = await (
    await GET(new Request(`http://localhost/projects/${PROJECT_ID}/files/${FILE_ID}/item`), ctx())
  ).json();
  expect(imgJson).toEqual({
    id: FILE_ID,
    path: 'figs/a.webp',
    size: 100,
    readonly: true,
    kind: 'image',
    rawUrl: `/projects/${PROJECT_ID}/files/${FILE_ID}/item?raw=1`,
  });

  mocks.listFiles.mockResolvedValueOnce([
    { id: FILE_ID, path: 'figs/a.pdf', size: 200, digest: 'd', readonly: 'binary' },
  ]);
  const pdfJson = await (
    await GET(new Request(`http://localhost/projects/${PROJECT_ID}/files/${FILE_ID}/item`), ctx())
  ).json();
  expect(pdfJson.kind).toBe('pdf');
  expect(pdfJson.rawUrl).toBe(`/projects/${PROJECT_ID}/files/${FILE_ID}/item?raw=1`);

  mocks.listFiles.mockResolvedValueOnce([
    { id: FILE_ID, path: 'font.ttf', size: 300, digest: 'd', readonly: 'binary' },
  ]);
  const binJson = await (
    await GET(new Request(`http://localhost/projects/${PROJECT_ID}/files/${FILE_ID}/item`), ctx())
  ).json();
  expect(binJson).toEqual({
    id: FILE_ID,
    path: 'font.ttf',
    size: 300,
    readonly: true,
    kind: 'binary',
  });

  const texJson = await (
    await GET(new Request(`http://localhost/projects/${PROJECT_ID}/files/${FILE_ID}/item`), ctx())
  ).json();
  expect(texJson).toEqual({
    id: FILE_ID,
    path: 'main.tex',
    size: 120,
    readonly: false,
    kind: 'text',
  });
});

test('PATCH supports preview-rename, rename with/without digest, set-root, and AppError', async () => {
  const previewRes = await PATCH(
    new Request(`http://localhost/projects/${PROJECT_ID}/files/${FILE_ID}/item`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'preview-rename', path: 'new.tex' }),
    }),
    ctx(),
  );
  expect(previewRes.status).toBe(200);
  expect(await previewRes.json()).toMatchObject({ proposal: { from: 'old.tex', to: 'new.tex' } });
  expect(mocks.proposeFileRename).toHaveBeenCalledWith(
    {},
    expect.any(Object),
    'user-1',
    PROJECT_ID,
    FILE_ID,
    'new.tex',
  );

  const renameRes = await PATCH(
    new Request(`http://localhost/projects/${PROJECT_ID}/files/${FILE_ID}/item`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: 'new.tex', digest: 'prop-digest' }),
    }),
    ctx(),
  );
  expect(renameRes.status).toBe(200);
  expect(await renameRes.json()).toEqual({ path: 'new.tex', places: 1 });
  expect(mocks.renameFileAndReferences).toHaveBeenCalledWith(
    {},
    expect.any(Object),
    'user-1',
    PROJECT_ID,
    FILE_ID,
    'new.tex',
    'prop-digest',
  );

  const rootRes = await PATCH(
    new Request(`http://localhost/projects/${PROJECT_ID}/files/${FILE_ID}/item`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'set-root' }),
    }),
    ctx(),
  );
  expect(rootRes.status).toBe(200);
  expect(await rootRes.json()).toEqual({ ok: true, rootFileId: FILE_ID });
  expect(mocks.setRootFile).toHaveBeenCalledWith({}, 'user-1', PROJECT_ID, FILE_ID);

  mocks.setRootFile.mockRejectedValueOnce(
    new AppError('permission_denied', 'A viewer cannot do that.'),
  );
  const denied = await PATCH(
    new Request(`http://localhost/projects/${PROJECT_ID}/files/${FILE_ID}/item`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ root: true }),
    }),
    ctx(),
  );
  expect(denied.status).toBe(403);
  expect(await denied.json()).toEqual({
    error: 'A viewer cannot do that.',
    code: 'permission_denied',
  });
});

test('DELETE refuses root file (400), warns with 409 when referenced unless ?confirm=1, and deletes cleanly', async () => {
  mocks.fileUses.mockResolvedValueOnce({ path: 'main.tex', root: true, lines: [] });
  const rootDel = await DELETE(
    new Request(`http://localhost/projects/${PROJECT_ID}/files/${FILE_ID}/item`, {
      method: 'DELETE',
    }),
    ctx(),
  );
  expect(rootDel.status).toBe(400);
  expect(mocks.deleteFile).not.toHaveBeenCalled();

  const lines = [{ path: 'main.tex', line: 5, text: '\\input{sec}' }];
  mocks.fileUses.mockResolvedValueOnce({ path: 'sec.tex', root: false, lines });
  const warnDel = await DELETE(
    new Request(`http://localhost/projects/${PROJECT_ID}/files/${FILE_ID}/item`, {
      method: 'DELETE',
    }),
    ctx(),
  );
  expect(warnDel.status).toBe(409);
  expect(await warnDel.json()).toEqual({
    confirmRequired: true,
    path: 'sec.tex',
    root: false,
    lines,
  });
  expect(mocks.deleteFile).not.toHaveBeenCalled();

  mocks.fileUses.mockResolvedValueOnce({ path: 'sec.tex', root: false, lines });
  const confirmedDel = await DELETE(
    new Request(`http://localhost/projects/${PROJECT_ID}/files/${FILE_ID}?confirm=1`, {
      method: 'DELETE',
    }),
    ctx(),
  );
  expect(confirmedDel.status).toBe(200);
  expect(await confirmedDel.json()).toEqual({ ok: true, path: 'sec.tex', revision: 4 });
  expect(mocks.deleteFile).toHaveBeenCalledWith(
    {},
    expect.any(Object),
    'user-1',
    PROJECT_ID,
    FILE_ID,
  );
});
