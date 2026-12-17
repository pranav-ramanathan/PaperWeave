import { beforeEach, expect, test, vi } from 'vitest';
import { AppError } from '@paperweave/server';

const PAPER = '11111111-1111-4111-8111-111111111111';

const mocks = vi.hoisted(() => ({
  on: vi.fn(() => true),
  currentUser: vi.fn<() => Promise<{ id: string } | null>>(async () => ({ id: 'user-1' })),
  begin: vi.fn(async () => ({ job: 'job-1', url: 'https://github.example/login/oauth/authorize' })),
  unlink: vi.fn(async () => undefined),
  confirmPublic: vi.fn(async () => undefined),
}));

vi.mock('@paperweave/server', async (original) => ({
  ...(await original<typeof import('@paperweave/server')>()),
  unlink: mocks.unlink,
  confirmPublic: mocks.confirmPublic,
}));
vi.mock('../../../../lib/github', () => ({ githubOn: mocks.on, beginGithubJob: mocks.begin }));
vi.mock('../../../../lib/server', () => ({ currentUser: mocks.currentUser, db: () => ({}) }));

const { confirmPublicGithub, githubJob, startGithub, unlinkGithub } = await import('./actions.ts');

const link = { installationId: 1, repoId: 2, branch: 'main', folder: '', publicOk: false };
/** next's notFound(): thrown, and answered as a page that does not exist. */
const notFound = (p: Promise<unknown>) =>
  p.then(
    () => 'answered',
    (e) => String((e as { digest?: string }).digest),
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocks.on.mockReturnValue(true);
  mocks.currentUser.mockResolvedValue({ id: 'user-1' });
});

test('with GitHub sync off every action answers as for a page that does not exist', async () => {
  mocks.on.mockReturnValue(false);
  for (const p of [
    startGithub(PAPER, 'repos'),
    startGithub(PAPER, 'link', link),
    githubJob('job-1'),
    unlinkGithub(PAPER),
    confirmPublicGithub(PAPER),
  ])
    expect(await notFound(p)).toContain('404');
  expect(mocks.currentUser).not.toHaveBeenCalled();
  expect(mocks.begin).not.toHaveBeenCalled();
  expect(mocks.unlink).not.toHaveBeenCalled();
  expect(mocks.confirmPublic).not.toHaveBeenCalled();
});

test('nobody signed in starts nothing', async () => {
  mocks.currentUser.mockResolvedValue(null);
  expect(await startGithub(PAPER, 'repos')).toEqual({ error: 'Sign in first.' });
  expect(await unlinkGithub(PAPER)).toEqual({ error: 'Sign in first.' });
  expect(mocks.begin).not.toHaveBeenCalled();
  expect(mocks.unlink).not.toHaveBeenCalled();
});

test('starting answers with the job and where at GitHub to go', async () => {
  expect(await startGithub(PAPER, 'repos', { ignored: true })).toEqual({
    job: 'job-1',
    url: 'https://github.example/login/oauth/authorize',
  });
  expect(mocks.begin).toHaveBeenLastCalledWith('user-1', PAPER, 'repos', {});
  await startGithub(PAPER, 'link', { ...link, branch: ' main ', more: 'no' });
  expect(mocks.begin).toHaveBeenLastCalledWith('user-1', PAPER, 'link', link);
});

test('the forms are checked before the trip to GitHub, and only the four kinds start here', async () => {
  expect(await startGithub(PAPER, 'link', { ...link, folder: '../up' })).toEqual({
    error: 'A folder is a path inside the repository, such as paper or docs/paper.',
  });
  expect(await startGithub(PAPER, 'link', {})).toEqual({ error: 'Choose a repository.' });
  expect(await startGithub(PAPER, 'unlink' as 'link', link)).toEqual({
    error: 'No such kind of job.',
  });
  expect(await startGithub(PAPER, 'push', { message: '  ' })).toEqual({
    error: 'Say what changed: the commit needs a message.',
  });
  expect(await startGithub(PAPER, 'push', { message: 'x'.repeat(501) })).toEqual({
    error: 'A message is at most 500 characters.',
  });
  expect(mocks.begin).not.toHaveBeenCalled();
});

test('a pull starts with nothing to say, a push with its message and nothing else', async () => {
  await startGithub(PAPER, 'pull', { message: 'ignored' });
  expect(mocks.begin).toHaveBeenLastCalledWith('user-1', PAPER, 'pull', {});
  await startGithub(PAPER, 'push', { message: ' Fix the proof ', email: 'a@example.org' });
  expect(mocks.begin).toHaveBeenLastCalledWith('user-1', PAPER, 'push', {
    message: 'Fix the proof',
  });
});

test('what the service refuses comes back as its sentence', async () => {
  mocks.begin.mockRejectedValueOnce(new AppError('permission_denied', 'A viewer cannot do that.'));
  expect(await startGithub(PAPER, 'repos')).toEqual({ error: 'A viewer cannot do that.' });
  mocks.unlink.mockRejectedValueOnce(new AppError('conflict', 'A push or pull is under way.'));
  expect(await unlinkGithub(PAPER)).toEqual({ error: 'A push or pull is under way.' });
  expect(await unlinkGithub(PAPER)).toEqual({ ok: true });
  expect(await confirmPublicGithub(PAPER)).toEqual({ ok: true });
  expect(mocks.confirmPublic).toHaveBeenCalledWith({}, 'user-1', PAPER);
  // Anything else is a bug, and surfaces as one.
  mocks.unlink.mockRejectedValueOnce(new Error('boom'));
  await expect(unlinkGithub(PAPER)).rejects.toThrow('boom');
});
