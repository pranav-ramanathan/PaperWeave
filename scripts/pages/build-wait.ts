export type BuildStatus = { id: string; status: string };

type PollForSuccess = (
  readStatus: () => Promise<string>,
  options: { message: string; timeout: number; intervals: number[] },
) => PromiseLike<void>;

export async function waitForSuccessfulBuild(
  readLatest: () => Promise<BuildStatus | null>,
  pollForSuccess: PollForSuccess,
  previous?: string,
) {
  let id = '';
  await pollForSuccess(
    async () => {
      const build = await readLatest();
      if (!build || build.id === previous) return 'waiting for a build';
      if (build.status === 'succeeded') id = build.id;
      return build.status;
    },
    previous === undefined
      ? { message: 'the paper is built', timeout: 180_000, intervals: [500] }
      : { message: 'the last edit is built', timeout: 120_000, intervals: [100, 250, 500] },
  );
  return id;
}
