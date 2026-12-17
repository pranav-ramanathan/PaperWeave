import { beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  reviewPassage: vi.fn(),
  sameOrigin: vi.fn(),
  currentUser: vi.fn(),
  db: vi.fn(() => ({ tag: 'db' })),
  blobs: vi.fn(() => ({ tag: 'blobs' })),
}));

vi.mock('@paperweave/server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@paperweave/server')>();
  return {
    ...actual,
    reviewPassage: mocks.reviewPassage,
  };
});

vi.mock('../../../../lib/server', () => ({
  sameOrigin: mocks.sameOrigin,
  currentUser: mocks.currentUser,
  db: mocks.db,
  blobs: mocks.blobs,
  readJson: async (request: Request) => request.json().catch(() => null),
}));

import { AppError } from '@paperweave/server';
import { POST } from './route';

const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const FILE_ID = '22222222-2222-4222-8222-222222222222';
const params = Promise.resolve({ id: PROJECT_ID });

function makeRequest(body: unknown) {
  return new Request(`http://localhost:3000/projects/${PROJECT_ID}/review`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.sameOrigin.mockReturnValue(true);
  mocks.currentUser.mockResolvedValue({ id: 'user-1', email: 'author@example.org' });
});

describe('POST /projects/[id]/review', () => {
  test('enforces sameOrigin and returns 403 when cross-origin', async () => {
    mocks.sameOrigin.mockReturnValue(false);
    const res = await POST(makeRequest({}), { params });
    expect(res.status).toBe(403);
    expect(await res.text()).toBe('Forbidden');
    expect(mocks.currentUser).not.toHaveBeenCalled();
    expect(mocks.reviewPassage).not.toHaveBeenCalled();
  });

  test('returns 401 when unauthenticated', async () => {
    mocks.currentUser.mockResolvedValue(null);
    const res = await POST(makeRequest({}), { params });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'Sign in first.' });
    expect(mocks.reviewPassage).not.toHaveBeenCalled();
  });

  test('forwards instruction and decoded positions to reviewPassage', async () => {
    mocks.reviewPassage.mockResolvedValue({ proposed: 1, asked: 0, left: 0 });
    const fromB64 = Buffer.from([1, 2, 3]).toString('base64');
    const toB64 = Buffer.from([4, 5, 6]).toString('base64');

    const res = await POST(
      makeRequest({
        file: FILE_ID,
        from: fromB64,
        to: toB64,
        instruction: 'Shorten passive sentences.',
      }),
      { params },
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ proposed: 1, asked: 0, left: 0 });
    expect(mocks.reviewPassage).toHaveBeenCalledWith(
      { tag: 'db' },
      { tag: 'blobs' },
      'user-1',
      PROJECT_ID,
      FILE_ID,
      {
        from: new Uint8Array([1, 2, 3]),
        to: new Uint8Array([4, 5, 6]),
        instruction: 'Shorten passive sentences.',
      },
    );
  });

  test('maps AppError status and message to JSON response', async () => {
    mocks.reviewPassage.mockRejectedValue(
      new AppError('invalid_input', 'Review instruction must be text.'),
    );

    const res = await POST(
      makeRequest({
        file: FILE_ID,
        from: Buffer.from([1]).toString('base64'),
        to: Buffer.from([2]).toString('base64'),
        instruction: 123,
      }),
      { params },
    );

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Review instruction must be text.' });
  });

  test('redacts provider keys from review errors', async () => {
    const error = new AppError('unavailable', 'Rejected sk-or-v1-example.');
    mocks.reviewPassage.mockRejectedValueOnce(error);
    const response = await POST(makeRequest({ file: FILE_ID }), { params });
    expect(response.status).toBe(error.status);
    expect(await response.json()).toEqual({ error: 'Rejected [redacted].' });
  });

  test('maps permission_denied and conflict AppErrors accurately', async () => {
    mocks.reviewPassage.mockRejectedValueOnce(new AppError('permission_denied', 'Not allowed.'));
    const denied = await POST(makeRequest({ file: FILE_ID }), { params });
    expect(denied.status).toBe(403);
    expect(await denied.json()).toEqual({ error: 'Not allowed.' });

    mocks.reviewPassage.mockRejectedValueOnce(new AppError('conflict', 'Rate limited.'));
    const conflict = await POST(makeRequest({ file: FILE_ID }), { params });
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toEqual({ error: 'Rate limited.' });
  });
});
