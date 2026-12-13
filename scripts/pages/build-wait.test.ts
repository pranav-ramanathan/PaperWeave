import { expect, test } from 'vitest';
import { waitForSuccessfulBuild } from './build-wait';

test('the build wait returns the ID of the build it saw succeed', async () => {
  const builds = [
    { id: 'previous', status: 'succeeded' },
    { id: 'edit', status: 'queued' },
    { id: 'edit', status: 'succeeded' },
    { id: 'next', status: 'queued' },
  ];
  const readLatest = async () => {
    const build = builds.shift();
    if (!build) throw new Error('no build response left');
    return build;
  };
  const built = await waitForSuccessfulBuild(
    readLatest,
    (readStatus) => expect.poll(readStatus, { interval: 1 }).toBe('succeeded'),
    'previous',
  );
  expect(built).toBe('edit');
  expect(builds).toEqual([{ id: 'next', status: 'queued' }]);
});
