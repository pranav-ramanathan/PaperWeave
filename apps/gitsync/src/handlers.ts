// What each kind of job does, once the runner (jobs.ts) has the person's token, has asked their
// role again and has checked the linked repository with it.
import { AppError, type JobKind, pull } from '@paperweave/server';
import type { Handler } from './jobs.ts';

const NOT_LINKED = 'This paper is not linked to GitHub.';

export const handlers: Partial<Record<JobKind, Handler>> = {
  pull: async (ctx) => {
    if (!ctx.link || !ctx.repo) throw new AppError('not_found', NOT_LINKED);
    return pull({ ...ctx, userId: ctx.job.requestedBy }, ctx.link, ctx.repo);
  },
};
