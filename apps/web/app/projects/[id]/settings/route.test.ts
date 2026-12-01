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
  setCompiler: vi.fn(async () => undefined),
  setRootFile: vi.fn(async () => undefined),
  setModelProcessing: vi.fn(async () => undefined),
  setLanguageSettings: vi.fn(async () => undefined),
  renameProject: vi.fn(async () => ({ name: 'Updated Paper' })),
}));

vi.mock('@paperweave/server', async (original) => ({
  ...(await original<typeof import('@paperweave/server')>()),
  setCompiler: mocks.setCompiler,
  setRootFile: mocks.setRootFile,
  setModelProcessing: mocks.setModelProcessing,
  setLanguageSettings: mocks.setLanguageSettings,
  renameProject: mocks.renameProject,
}));

vi.mock('../../../../lib/server', async (original) => ({
  ...(await original<typeof import('../../../../lib/server')>()),
  currentUser: mocks.currentUser,
  db: () => ({}),
  sameOrigin: mocks.sameOrigin,
}));

const { PATCH } = await import('./route.ts');

const ctx = (id = PROJECT_ID) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.sameOrigin.mockReturnValue(true);
  mocks.currentUser.mockResolvedValue({ id: 'user-1', email: 'a@example.com' });
  mocks.renameProject.mockResolvedValue({ name: 'Updated Paper' });
});

test('PATCH enforces sameOrigin (403), authentication (401), and project UUID (404)', async () => {
  mocks.sameOrigin.mockReturnValueOnce(false);
  const crossOrigin = await PATCH(
    new Request(`http://localhost/projects/${PROJECT_ID}/settings`, {
      method: 'PATCH',
      body: JSON.stringify({ compiler: 'xelatex' }),
    }),
    ctx(),
  );
  expect(crossOrigin.status).toBe(403);

  mocks.currentUser.mockResolvedValueOnce(null);
  const unauth = await PATCH(
    new Request(`http://localhost/projects/${PROJECT_ID}/settings`, {
      method: 'PATCH',
      body: JSON.stringify({ compiler: 'xelatex' }),
    }),
    ctx(),
  );
  expect(unauth.status).toBe(401);

  const badId = await PATCH(
    new Request('http://localhost/projects/not-a-uuid/settings', {
      method: 'PATCH',
      body: JSON.stringify({ compiler: 'xelatex' }),
    }),
    ctx('not-a-uuid'),
  );
  expect(badId.status).toBe(404);
});

test('PATCH rejects empty or non-object JSON bodies with 400', async () => {
  const empty = await PATCH(
    new Request(`http://localhost/projects/${PROJECT_ID}/settings`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    }),
    ctx(),
  );
  expect(empty.status).toBe(400);

  const malformed = await PATCH(
    new Request(`http://localhost/projects/${PROJECT_ID}/settings`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: 'not-json',
    }),
    ctx(),
  );
  expect(malformed.status).toBe(400);
});

test('PATCH updates compiler, rootFileId, allowModel, language settings, and name', async () => {
  const res = await PATCH(
    new Request(`http://localhost/projects/${PROJECT_ID}/settings`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: '  Updated Paper  ',
        compiler: 'xelatex',
        rootFileId: FILE_ID,
        allowModel: true,
        language: 'en-GB',
        glossary: ['PaperWeave'],
        off: ['PASSIVE_VOICE'],
      }),
    }),
    ctx(),
  );

  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({
    ok: true,
    name: 'Updated Paper',
    compiler: 'xelatex',
    rootFileId: FILE_ID,
    allowModel: true,
    language: 'en-GB',
    glossary: ['PaperWeave'],
    off: ['PASSIVE_VOICE'],
  });
  expect(mocks.renameProject).toHaveBeenCalledWith({}, 'user-1', PROJECT_ID, '  Updated Paper  ');
  expect(mocks.setModelProcessing).toHaveBeenCalledWith({}, 'user-1', PROJECT_ID, true);
  expect(mocks.setCompiler).toHaveBeenCalledWith({}, 'user-1', PROJECT_ID, 'xelatex');
  expect(mocks.setRootFile).toHaveBeenCalledWith({}, 'user-1', PROJECT_ID, FILE_ID);
  expect(mocks.setLanguageSettings).toHaveBeenCalledWith({}, 'user-1', PROJECT_ID, {
    language: 'en-GB',
    glossary: ['PaperWeave'],
    off: ['PASSIVE_VOICE'],
  });
});

test('PATCH propagates AppError status codes for ACL and validation failures', async () => {
  mocks.setModelProcessing.mockRejectedValueOnce(
    new AppError('permission_denied', 'An editor cannot do that.'),
  );
  const denied = await PATCH(
    new Request(`http://localhost/projects/${PROJECT_ID}/settings`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ allowModel: true, compiler: 'xelatex' }),
    }),
    ctx(),
  );
  expect(denied.status).toBe(403);
  expect(await denied.json()).toEqual({
    error: 'An editor cannot do that.',
    code: 'permission_denied',
  });
  expect(mocks.setCompiler).not.toHaveBeenCalled();

  mocks.setCompiler.mockRejectedValueOnce(
    new AppError('invalid_input', 'The compiler is one of pdflatex, xelatex, lualatex.'),
  );
  const invalid = await PATCH(
    new Request(`http://localhost/projects/${PROJECT_ID}/settings`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ compiler: 'badtex' }),
    }),
    ctx(),
  );
  expect(invalid.status).toBe(400);
  expect(await invalid.json()).toEqual({
    error: 'The compiler is one of pdflatex, xelatex, lualatex.',
    code: 'invalid_input',
  });
});
