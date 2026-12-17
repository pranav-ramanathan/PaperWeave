// What each service of the one-server stack is given in its environment, as Docker Compose itself
// resolves it (infra/prod/compose.yaml with the profile `github`). GitHub sync's rule: the App's
// client secret reaches `gitsync` and nothing else, and `gitsync`, which reads repositories other
// people control, is given no secret of the rest of the stack. Run: node scripts/check-compose-env.ts
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PROD = join(import.meta.dirname, '../infra/prod');

/** Everything `gitsync` may be given: the database, the store, and its own settings. */
export const GITSYNC_MAY_HAVE = [
  'NODE_ENV',
  'DATABASE_URL',
  'S3_ENDPOINT',
  'S3_BUCKET',
  'S3_ACCESS_KEY',
  'S3_SECRET_KEY',
  'BETTER_AUTH_URL',
  'VERSIONS',
  'GITHUB_SYNC',
  'GITHUB_APP_CLIENT_ID',
  'GITHUB_APP_CLIENT_SECRET',
  'GITHUB_TOKEN_CACHE',
];

/** Every setting an example names (but the memory sizes), set to a value that says which it is. */
function filled(example: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const m of readFileSync(join(PROD, example), 'utf8').matchAll(
    /^(?:# )?([A-Z][A-Z0-9_]*)=/gm,
  ))
    if (!m[1].startsWith('MEM_')) env[m[1]] = `value-of-${m[1]}`;
  return env;
}

/** Each service's environment with the profile `github` on, by service name. */
export function composeEnvironments(): Record<string, Record<string, string | null>> {
  const dir = mkdtempSync(join(tmpdir(), 'compose-env-'));
  try {
    copyFileSync(join(PROD, 'compose.yaml'), join(dir, 'compose.yaml'));
    const env = {
      ...filled('app.env.example'),
      // Secrets the examples leave out because the app's default is none.
      ...Object.fromEntries(
        ['OPENAI_API_KEY', 'OPENROUTER_API_KEY', 'RESEND_API_KEY'].map((k) => [k, `value-of-${k}`]),
      ),
      COMPOSE_PROFILES: 'grammar,github',
      COMPOSE_PROJECT_NAME: 'paperweave',
      HTTP_PORT: '80',
      HTTPS_PORT: '443',
      PUBLISH_IP: '127.0.0.1',
      URL_PORT: '',
      GITHUB_SYNC: '1',
      WORK_DIR: '/var/lib/paperweave/work',
      BACKUP_DIR: '/var/backups/paperweave',
    };
    const lines = (e: Record<string, string>) =>
      Object.entries(e)
        .map(([k, v]) => `${k}=${v}\n`)
        .join('');
    writeFileSync(join(dir, '.env'), lines(env));
    writeFileSync(join(dir, 'github.env'), lines(filled('github.env.example')), { mode: 0o600 });
    const out = execFileSync('docker', ['compose', 'config', '--format', 'json'], {
      cwd: dir,
      encoding: 'utf8',
      // Nothing of the caller's environment: only the files above decide.
      env: { PATH: process.env.PATH, HOME: process.env.HOME },
    });
    const { services } = JSON.parse(out) as {
      services: Record<string, { environment?: Record<string, string | null> }>;
    };
    return Object.fromEntries(Object.entries(services).map(([n, s]) => [n, s.environment ?? {}]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** What is wrong, one sentence each; empty when the stack keeps the rule. */
export function checkComposeEnv(services = composeEnvironments()): string[] {
  const wrong: string[] = [];
  const gitsync = services.gitsync;
  if (!gitsync) return ['there is no gitsync service under the profile github'];
  if (gitsync.GITHUB_APP_CLIENT_SECRET !== 'value-of-GITHUB_APP_CLIENT_SECRET')
    wrong.push('gitsync is not given GITHUB_APP_CLIENT_SECRET from github.env');
  for (const [name, env] of Object.entries(services))
    for (const [key, value] of Object.entries(env)) {
      if (
        name !== 'gitsync' &&
        (key === 'GITHUB_APP_CLIENT_SECRET' || value === gitsync.GITHUB_APP_CLIENT_SECRET)
      )
        wrong.push(`${name} is given the GitHub client secret (${key})`);
      if (name === 'gitsync' && value && !GITSYNC_MAY_HAVE.includes(key))
        wrong.push(`gitsync is given ${key}, which it has no use for`);
    }
  return wrong;
}

if (import.meta.main) {
  const wrong = checkComposeEnv();
  for (const w of wrong) console.error(w);
  if (wrong.length) process.exit(1);
  console.log(
    'compose: the GitHub client secret reaches gitsync only, and gitsync gets nothing else secret',
  );
}
