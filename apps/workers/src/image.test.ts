// WORKER-MISSING: the worker stopped at once when the TeX image was not built yet ("No such image:
// paperweave-tex:latest"), and every build stayed queued. It now waits for the image
// (builder.ts `waitForImage`): it says once what is missing and how to make it, looks again every
// 15 s, and starts when it is there. Docker's answers here are the ones Docker 29 gives
// execFileSync: its stderr, or ENOENT when there is no `docker` to run.
import { expect, test } from 'vitest';
import { waitForImage } from './builder.ts';
import { IMAGE } from './compile.ts';

const failed = (stderr: string) =>
  Object.assign(new Error(`Command failed: docker image inspect ${IMAGE}\n${stderr}`), {
    status: 1,
    stderr,
  });
const NO_IMAGE = failed(`Error response from daemon: No such image: ${IMAGE}:latest\n`);
const NO_DOCKER = Object.assign(new Error('spawnSync docker ENOENT'), { code: 'ENOENT' });
const NO_DAEMON = failed(
  'failed to connect to the docker API at unix:///var/run/docker.sock; check if the path is correct and if the daemon is running: dial unix /var/run/docker.sock: connect: no such file or directory\n',
);

/** The worker waiting, with Docker answering these in turn (the last for ever); no real time. */
function waiting(answers: (string | Error)[]) {
  const said: string[] = [];
  const waits: number[] = [];
  let asked = 0;
  const id = waitForImage({
    inspect: () => {
      const a = answers[Math.min(asked++, answers.length - 1)]!;
      if (a instanceof Error) throw a;
      return a;
    },
    wait: async (ms) => void waits.push(ms),
    say: (line) => void said.push(line),
  });
  return { id, said, waits, asked: () => asked };
}

const MISSING = `The TeX image ${IMAGE} is not built yet, and no paper is built until it is. Build it from the repository's root with: docker build -t ${IMAGE} infra/tex (or, when Docker's current builder is not the default one: docker build --load -t ${IMAGE} infra/tex). Looking again every 15 s.`;

test('a TeX image not built yet is said once, with the command that builds it, and the worker starts once it is there', async () => {
  const w = waiting([NO_IMAGE, NO_IMAGE, NO_IMAGE, 'sha256:0123456789abcdef']);
  expect(await w.id).toBe('sha256:0123456789abcdef');
  expect(w.waits).toEqual([15_000, 15_000, 15_000]);
  expect(w.said).toEqual([MISSING, `Found the TeX image ${IMAGE}.`]);
});

test('an image that is there starts the worker at once, saying nothing', async () => {
  const w = waiting(['sha256:0123456789abcdef']);
  expect(await w.id).toBe('sha256:0123456789abcdef');
  expect(w.waits).toEqual([]);
  expect(w.said).toEqual([]);
});

test('no Docker to run, or none answering, is said as plainly, and each change of what is missing is said once', async () => {
  const w = waiting([
    NO_DOCKER,
    NO_DOCKER,
    NO_DAEMON,
    NO_DAEMON,
    NO_IMAGE,
    'sha256:0123456789abcdef',
  ]);
  expect(await w.id).toBe('sha256:0123456789abcdef');
  expect(w.waits).toEqual([15_000, 15_000, 15_000, 15_000, 15_000]);
  expect(w.said).toEqual([
    'Docker is not installed, or not on the PATH, and every build runs in it. Looking again every 15 s.',
    'Docker is not answering, so nothing can be built: is it running? Looking again every 15 s. (Docker said: failed to connect to the docker API at unix:///var/run/docker.sock; check if the path is correct and if the daemon is running: dial unix /var/run/docker.sock: connect: no such file or directory)',
    MISSING,
    `Found the TeX image ${IMAGE}.`,
  ]);
});
