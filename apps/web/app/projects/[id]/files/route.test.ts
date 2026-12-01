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
  createFile: vi.fn(async () => FILE_ID),
  replaceFile: vi.fn(async () => FILE_ID),
  addUploaded: vi.fn(async () => FILE_ID),
  listFiles: vi.fn(async () => [
    { id: FILE_ID, path: 'notes.tex', size: 12, digest: 'dig', readonly: null as string | null },
  ]),
  restoreThatRemoved: vi.fn(async () => null),
}));

vi.mock('@paperweave/server', async (original) => ({
  ...(await original<typeof import('@paperweave/server')>()),
  createFile: mocks.createFile,
  replaceFile: mocks.replaceFile,
  addUploaded: mocks.addUploaded,
  listFiles: mocks.listFiles,
  restoreThatRemoved: mocks.restoreThatRemoved,
}));

vi.mock('../../../../lib/server', async (original) => ({
  ...(await original<typeof import('../../../../lib/server')>()),
  blobs: () => ({}),
  currentUser: mocks.currentUser,
  db: () => ({}),
  sameOrigin: mocks.sameOrigin,
}));

const { GET, POST } = await import('./route.ts');

const ctx = { params: Promise.resolve({ id: PROJECT_ID }) };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.sameOrigin.mockReturnValue(true);
  mocks.currentUser.mockResolvedValue({ id: 'user-1', email: 'a@example.com' });
  mocks.createFile.mockResolvedValue(FILE_ID);
  mocks.replaceFile.mockResolvedValue(FILE_ID);
  mocks.addUploaded.mockResolvedValue(FILE_ID);
  mocks.listFiles.mockResolvedValue([
    { id: FILE_ID, path: 'notes.tex', size: 12, digest: 'dig', readonly: null },
  ]);
});

test('POST enforces sameOrigin for both HTML form and JSON requests', async () => {
  mocks.sameOrigin.mockReturnValue(false);

  const htmlRes = await POST(
    new Request(`http://localhost/projects/${PROJECT_ID}/files`, { method: 'POST' }),
    ctx,
  );
  expect(htmlRes.status).toBe(403);

  const jsonRes = await POST(
    new Request(`http://localhost/projects/${PROJECT_ID}/files`, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({ path: 'notes.tex' }),
    }),
    ctx,
  );
  expect(jsonRes.status).toBe(403);
  expect(await jsonRes.json()).toEqual({ error: 'Forbidden', code: 'permission_denied' });
});

test('POST redirects HTML submits and returns 401 JSON when unauthenticated', async () => {
  mocks.currentUser.mockResolvedValue(null);

  const htmlRes = await POST(
    new Request(`http://localhost/projects/${PROJECT_ID}/files`, { method: 'POST' }),
    ctx,
  );
  expect(htmlRes.status).toBe(303);
  expect(htmlRes.headers.get('location')).toBe(`/sign-in?next=%2Fprojects%2F${PROJECT_ID}`);

  const jsonRes = await POST(
    new Request(`http://localhost/projects/${PROJECT_ID}/files`, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({ path: 'notes.tex' }),
    }),
    ctx,
  );
  expect(jsonRes.status).toBe(401);
  expect(await jsonRes.json()).toEqual({ error: 'Sign in first.' });
});

test('POST preserves 303 redirect for plain HTML form submission', async () => {
  const form = new FormData();
  form.set('path', 'sections/intro.tex');
  mocks.listFiles.mockResolvedValue([
    { id: FILE_ID, path: 'sections/intro.tex', size: 0, digest: 'd', readonly: null },
  ]);

  const res = await POST(
    new Request(`http://localhost/projects/${PROJECT_ID}/files`, {
      method: 'POST',
      body: form,
    }),
    ctx,
  );

  expect(res.status).toBe(303);
  expect(res.headers.get('location')).toBe(`/projects/${PROJECT_ID}?added=sections%2Fintro.tex`);
  expect(mocks.createFile).toHaveBeenCalledWith(
    {},
    {},
    'user-1',
    PROJECT_ID,
    'sections/intro.tex',
    undefined,
  );
});

test('POST JSON creates text file with default empty UTF-8 content and returns file JSON', async () => {
  const res = await POST(
    new Request(`http://localhost/projects/${PROJECT_ID}/files`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: 'notes.tex' }),
    }),
    ctx,
  );

  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({
    file: { id: FILE_ID, path: 'notes.tex', readonly: false },
  });
  expect(mocks.createFile).toHaveBeenCalledWith(
    {},
    {},
    'user-1',
    PROJECT_ID,
    'notes.tex',
    new Uint8Array(),
  );
});

test('POST JSON supports content and replace=true', async () => {
  const res = await POST(
    new Request(`http://localhost/projects/${PROJECT_ID}/files`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: 'notes.tex', content: 'Hello', replace: true }),
    }),
    ctx,
  );

  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({
    file: { id: FILE_ID, path: 'notes.tex', readonly: false },
  });
  expect(mocks.replaceFile).toHaveBeenCalledWith(
    {},
    {},
    'user-1',
    PROJECT_ID,
    'notes.tex',
    new TextEncoder().encode('Hello'),
  );
});

test('POST FormData with Accept: application/json returns JSON and boolean readonly', async () => {
  const form = new FormData();
  form.set('path', 'figs/plot.png');
  form.set('file', new File([new Uint8Array([1, 2, 3])], 'plot.png', { type: 'image/png' }));
  mocks.listFiles.mockResolvedValue([
    { id: FILE_ID, path: 'figs/plot.png', size: 3, digest: 'dig', readonly: 'binary' },
  ]);

  const res = await POST(
    new Request(`http://localhost/projects/${PROJECT_ID}/files`, {
      method: 'POST',
      headers: { accept: 'application/json' },
      body: form,
    }),
    ctx,
  );

  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({
    file: { id: FILE_ID, path: 'figs/plot.png', readonly: true },
  });
});

test('POST FormData with upload key and Accept: application/json uses addUploaded', async () => {
  const form = new FormData();
  form.set('key', 'tmp/u/k');
  form.set('name', 'big.pdf');
  form.set('replace', 'on');
  mocks.listFiles.mockResolvedValue([
    { id: FILE_ID, path: 'big.pdf', size: 5000, digest: 'dig', readonly: 'binary' },
  ]);

  const res = await POST(
    new Request(`http://localhost/projects/${PROJECT_ID}/files`, {
      method: 'POST',
      headers: { accept: 'application/json' },
      body: form,
    }),
    ctx,
  );

  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({
    file: { id: FILE_ID, path: 'big.pdf', readonly: true },
  });
  expect(mocks.addUploaded).toHaveBeenCalledWith(
    {},
    {},
    'user-1',
    PROJECT_ID,
    'tmp/u/k',
    'big.pdf',
    expect.any(Object),
    true,
  );
});

test('POST returns AppError JSON with err.status for JSON requests and 303 for HTML forms', async () => {
  mocks.createFile.mockRejectedValueOnce(new AppError('conflict', 'Already exists.'));
  const jsonRes = await POST(
    new Request(`http://localhost/projects/${PROJECT_ID}/files`, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({ path: 'notes.tex' }),
    }),
    ctx,
  );
  expect(jsonRes.status).toBe(409);
  expect(await jsonRes.json()).toEqual({ error: 'Already exists.', code: 'conflict' });

  mocks.createFile.mockRejectedValueOnce(new AppError('conflict', 'Already exists.'));
  const form = new FormData();
  form.set('path', 'notes.tex');
  const htmlRes = await POST(
    new Request(`http://localhost/projects/${PROJECT_ID}/files`, { method: 'POST', body: form }),
    ctx,
  );
  expect(htmlRes.status).toBe(303);
  expect(htmlRes.headers.get('location')).toBe(`/projects/${PROJECT_ID}?error=Already%20exists.`);
});

test('GET requires authentication and returns file list', async () => {
  mocks.currentUser.mockResolvedValueOnce(null);
  const unauth = await GET(new Request(`http://localhost/projects/${PROJECT_ID}/files`), ctx);
  expect(unauth.status).toBe(401);

  const ok = await GET(new Request(`http://localhost/projects/${PROJECT_ID}/files`), ctx);
  expect(ok.status).toBe(200);
  expect(await ok.json()).toEqual({
    user: 'a@example.com',
    files: [{ id: FILE_ID, path: 'notes.tex', readonly: null }],
    restore: null,
  });
});
