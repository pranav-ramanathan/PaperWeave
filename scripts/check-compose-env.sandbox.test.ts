// Needs the docker CLI (not its daemon): Docker Compose itself resolves infra/prod/compose.yaml.
import { expect, test } from 'vitest';
import { checkComposeEnv, composeEnvironments } from './check-compose-env.ts';

const services = composeEnvironments();

test('the GitHub client secret reaches gitsync and no other service', () => {
  expect(checkComposeEnv(services)).toEqual([]);
  expect(services.gitsync.GITHUB_APP_CLIENT_SECRET).toBe('value-of-GITHUB_APP_CLIENT_SECRET');
  for (const [name, env] of Object.entries(services))
    if (name !== 'gitsync')
      expect(JSON.stringify(env), name).not.toContain('GITHUB_APP_CLIENT_SECRET');
});

test('gitsync is given none of the stack’s other secrets', () => {
  const env = services.gitsync;
  // The web app has them, so the check below is of something real.
  expect(services.web.BETTER_AUTH_SECRET).toBe('value-of-BETTER_AUTH_SECRET');
  expect(services.web.SMTP_URL).toBe('value-of-SMTP_URL');
  for (const key of Object.keys({ ...services.web, ...services.workers, ...services.sync }))
    if (
      /SECRET|PASSPHRASE|TOKEN|_KEY|KEK|SMTP|EMAIL|BACKUP|MODEL|ANTHROPIC|OPENAI|OPENROUTER/.test(
        key,
      ) &&
      !['S3_ACCESS_KEY', 'S3_SECRET_KEY', 'GITHUB_TOKEN_CACHE'].includes(key)
    )
      expect(env[key] ?? '', key).toBe('');
  expect(env.DATABASE_URL).toContain('@postgres:5432/');
  expect(env.GITHUB_SYNC).toBe('1');
});

test('the check notices a secret that leaks, either way', () => {
  expect(
    checkComposeEnv({
      ...services,
      web: { ...services.web, GITHUB_APP_CLIENT_SECRET: 'value-of-GITHUB_APP_CLIENT_SECRET' },
    }),
  ).toEqual(['web is given the GitHub client secret (GITHUB_APP_CLIENT_SECRET)']);
  expect(
    checkComposeEnv({ ...services, gitsync: { ...services.gitsync, BETTER_AUTH_SECRET: 'x' } }),
  ).toEqual(['gitsync is given BETTER_AUTH_SECRET, which it has no use for']);
});
