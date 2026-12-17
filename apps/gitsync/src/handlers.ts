// What each kind of job does, once the runner (jobs.ts) has the person's token, has asked their
// role again and has checked the linked repository with it.
import { AppError, type JobKind, link, listRepos, pull, push } from '@paperweave/server';
import type { Handler } from './jobs.ts';

const NOT_LINKED = 'This paper is not linked to GitHub.';

export const handlers: Partial<Record<JobKind, Handler>> = {
  repos: (ctx) => listRepos(ctx),
  // Linking ends in the first pull, with the same token.
  link: (ctx) => {
    const sync = { ...ctx, userId: ctx.job.requestedBy };
    return link(sync, ctx.job.projectId, ctx.job.params, (made, repo) => pull(sync, made, repo));
  },
  pull: async (ctx) => {
    if (!ctx.link || !ctx.repo) throw new AppError('not_found', NOT_LINKED);
    return pull({ ...ctx, userId: ctx.job.requestedBy }, ctx.link, ctx.repo);
  },
  push: async (ctx) => {
    if (!ctx.link || !ctx.repo) throw new AppError('not_found', NOT_LINKED);
    return push({ ...ctx, userId: ctx.job.requestedBy }, ctx.link, ctx.repo, {
      id: ctx.job.id,
      message: ctx.job.params.message as string,
      me: ctx.me,
    });
  },
};
