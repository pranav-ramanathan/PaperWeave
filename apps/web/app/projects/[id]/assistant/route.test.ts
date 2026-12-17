import { beforeEach, expect, test, vi } from 'vitest';
import { AppError } from '@paperweave/server';

const mocks = vi.hoisted(() => ({
  sameOrigin: vi.fn(() => true),
  currentUser: vi.fn<() => Promise<{ id: string } | null>>(async () => ({ id: 'user-1' })),
  askAssistant: vi.fn(),
  proposeAssistantEdit: vi.fn(),
}));

vi.mock('@paperweave/server', async (original) => ({
  ...(await original<typeof import('@paperweave/server')>()),
  askAssistant: mocks.askAssistant,
  proposeAssistantEdit: mocks.proposeAssistantEdit,
}));

vi.mock('../../../../lib/server', () => ({
  sameOrigin: mocks.sameOrigin,
  currentUser: mocks.currentUser,
  db: () => ({ tag: 'db' }),
  blobs: () => ({ tag: 'blobs' }),
  readJson: async (req: Request) => req.json().catch(() => null),
}));

const { POST } = await import('./route.ts');

const post = (body: unknown, origin = 'http://localhost:3000') =>
  POST(
    new Request('http://localhost:3000/projects/proj-1/assistant', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: 'proj-1' }) },
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocks.sameOrigin.mockReturnValue(true);
  mocks.currentUser.mockResolvedValue({ id: 'user-1' });
});

test('enforces sameOrigin (403) and authentication (401)', async () => {
  mocks.sameOrigin.mockReturnValue(false);
  const res403 = await post({ prompt: 'Hello' }, 'https://evil.example');
  expect(res403.status).toBe(403);
  expect(mocks.askAssistant).not.toHaveBeenCalled();

  mocks.sameOrigin.mockReturnValue(true);
  mocks.currentUser.mockResolvedValue(null);
  const res401 = await post({ prompt: 'Hello' });
  expect(res401.status).toBe(401);
  expect(mocks.askAssistant).not.toHaveBeenCalled();
});

test('calls askAssistant and returns reply, edits, model, and provider', async () => {
  const payload = {
    reply: 'Consider tightening the sentence.',
    edits: [
      {
        fileId: 'file-1',
        path: 'main.tex',
        before: 'old',
        after: 'new',
        reason: 'clearer',
        flags: [],
      },
    ],
    model: 'claude-opus-5-5',
    provider: 'your-anthropic',
  };
  mocks.askAssistant.mockResolvedValue(payload);

  const fromB64 = Buffer.from([1, 2, 3]).toString('base64');
  const toB64 = Buffer.from([4, 5, 6]).toString('base64');
  const res = await post({
    prompt: 'Tighten prose',
    fileId: 'file-1',
    from: fromB64,
    to: toB64,
    includeContext: false,
    diagnostic: { severity: 'error', message: 'Undefined control sequence' },
    history: [{ role: 'user', content: 'Hi' }],
  });

  expect(res.status).toBe(200);
  expect(await res.json()).toEqual(payload);
  expect(mocks.askAssistant).toHaveBeenCalledWith(
    { tag: 'db' },
    { tag: 'blobs' },
    'user-1',
    'proj-1',
    expect.objectContaining({
      prompt: 'Tighten prose',
      fileId: 'file-1',
      from: new Uint8Array([1, 2, 3]),
      to: new Uint8Array([4, 5, 6]),
      includeContext: false,
      diagnostic: { severity: 'error', message: 'Undefined control sequence' },
      history: [{ role: 'user', content: 'Hi' }],
    }),
  );
});

test('routes action=propose to proposeAssistantEdit', async () => {
  mocks.proposeAssistantEdit.mockResolvedValue({ id: 'prop-1' });
  const res = await post({
    action: 'propose',
    edit: {
      fileId: 'file-1',
      before: 'We think it scales.',
      after: 'We expect it to scale.',
      reason: 'Clearer',
      model: 'claude-opus-5-5',
    },
  });

  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ id: 'prop-1' });
  expect(mocks.proposeAssistantEdit).toHaveBeenCalledWith(
    { tag: 'db' },
    { tag: 'blobs' },
    'user-1',
    'proj-1',
    {
      fileId: 'file-1',
      before: 'We think it scales.',
      after: 'We expect it to scale.',
      reason: 'Clearer',
      model: 'claude-opus-5-5',
    },
  );
});

test('maps AppError to status with error message and code', async () => {
  mocks.askAssistant.mockRejectedValue(
    new AppError('permission_denied', 'Model processing is disabled.'),
  );
  const res = await post({ prompt: 'Hello' });
  expect(res.status).toBe(403);
  expect(await res.json()).toEqual({
    error: 'Model processing is disabled.',
    code: 'permission_denied',
  });

  const badJson = await post('not-json');
  expect(badJson.status).toBe(400);
  expect(await badJson.json()).toEqual({
    error: 'Invalid request body.',
    code: 'invalid_input',
  });
});

test('redacts model credentials from error messages', async () => {
  mocks.askAssistant.mockRejectedValue(new AppError('unavailable', 'Rejected sk-or-v1-example.'));
  const result = await post({ prompt: 'Help' });
  expect(result.status).toBe(503);
  expect(await result.json()).toEqual({ error: 'Rejected [redacted].', code: 'unavailable' });
});
