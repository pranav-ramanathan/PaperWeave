// What the compose files promise about the data and what faces the internet, as Docker Compose
// itself reads them (`docker compose config`). The local one once kept the database and the store
// in unnamed volumes that `down` and `volume prune` threw away, and restarted nothing.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';

const INFRA = join(import.meta.dirname, '../../../infra');
type Service = {
  image?: string;
  volumes?: { type: string; source: string; target: string }[];
  restart?: string;
  ports?: unknown[];
  networks?: Record<string, unknown>;
  mem_limit?: unknown;
  healthcheck?: unknown;
  command?: string[];
  environment?: Record<string, string>;
};
type Config = {
  services: Record<string, Service>;
  networks: Record<string, { internal?: boolean }>;
};
const config = (args: string[]) =>
  JSON.parse(
    execFileSync('docker', ['compose', ...args, 'config', '--format', 'json'], {
      encoding: 'utf8',
    }),
  ) as Config;

test('the local services keep their data in named volumes and start again with Docker', () => {
  const { services } = config(['-f', join(INFRA, 'compose.yaml')]);
  expect(services.postgres.volumes).toEqual([
    expect.objectContaining({
      type: 'volume',
      source: 'postgres',
      target: '/var/lib/postgresql/data',
    }),
  ]);
  expect(services.s3.volumes).toEqual([
    expect.objectContaining({ type: 'volume', source: 's3', target: '/data' }),
  ]);
  for (const [name, s] of Object.entries(services)) expect(s.restart, name).toBe('unless-stopped');
});

// The server's settings as an operator starts them: the example with its secrets filled in.
function prodConfig() {
  const dir = mkdtempSync(join(tmpdir(), 'paperweave-prod-'));
  try {
    const secret = 'x'.repeat(32);
    const filled = [
      'POSTGRES_PASSWORD',
      'S3_SECRET_KEY',
      'BETTER_AUTH_SECRET',
      'NEXT_SERVER_ACTIONS_ENCRYPTION_KEY',
      'BACKUP_PASSPHRASE',
      'BACKUP_S3_SECRET_KEY',
    ]
      .map((k) => `${k}=${secret}\n`)
      .join('');
    writeFileSync(
      join(dir, '.env'),
      readFileSync(join(INFRA, 'prod/app.env.example'), 'utf8') + filled,
    );
    return config(['-f', join(INFRA, 'prod/compose.yaml'), '--project-directory', dir]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('on the server only Caddy is reachable, and the data is in named volumes', () => {
  const { services, networks } = prodConfig();
  expect(Object.keys(services).filter((name) => services[name].ports?.length)).toEqual(['caddy']);
  expect(networks.internal.internal).toBe(true);
  expect(Object.keys(services.postgres.networks!)).toEqual(['internal']);
  expect(Object.keys(services.grammar.networks!)).toEqual(['internal']);
  expect(services.postgres.volumes).toEqual([
    expect.objectContaining({ type: 'volume', source: 'postgres' }),
  ]);
  expect(services.s3.volumes).toEqual([
    expect.objectContaining({ type: 'volume', source: 'store' }),
  ]);
  // The store checks signatures: it is started with its key file.
  expect(services.s3.command!.join(' ')).toContain('-s3.config=');
  // The largest import (16 files of up to 50 MB put at once, beside a 100 MB upload) killed
  // the store at 512m and the web app at 1.5g: the store bounds what it holds, and both have
  // the room it measured to need (docs/deploy-server.md).
  expect(services.s3.environment!.GOMEMLIMIT).toBeTruthy();
  expect(services.s3.command!.join(' ')).toContain('-s3.concurrentUploadLimitMB=');
  expect(Number(services.s3.mem_limit)).toBeGreaterThanOrEqual(512 * 2 ** 20);
  expect(Number(services.web.mem_limit)).toBeGreaterThanOrEqual(2 * 2 ** 30);
  // The backups' keys are for backup.sh and restore.sh only, not the services facing the internet.
  for (const name of ['web', 'sync', 'workers']) {
    expect(services[name].environment!.BACKUP_PASSPHRASE, name).toBe('');
    expect(services[name].environment!.BACKUP_S3_SECRET_KEY, name).toBe('');
  }
  for (const [name, s] of Object.entries(services)) {
    if (name === 'migrate') continue;
    expect(s.restart, name).toBe('unless-stopped');
    expect(s.mem_limit, name).toBeTruthy();
    expect(s.healthcheck, name).toBeTruthy();
  }
});

// Caddy compresses, once: the web app sends its answers plain (next.config.ts), and Next's built
// files are sent as compressed when the image was built. Caddy used to pass the browser's
// Accept-Encoding to the app, which gzipped every answer itself, so Caddy's own `encode` never
// ran. And it marked a 404 under /_next/static as kept for a year, so a deploy or a rollback
// could leave browsers with a missing file for good.
test("Caddy sends the built files precompressed, compresses the app's answers, and keeps no 404", () => {
  const { services } = prodConfig();
  const caddy = services.caddy;
  const mount = (end: string) => caddy.volumes!.find((v) => v.source.endsWith(end))!;
  const dir = mkdtempSync(join(tmpdir(), 'paperweave-caddy-'));
  const name = `paperweave-caddy-${process.pid}`;
  const docker = (...args: string[]) =>
    execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  try {
    // A built file, as the image's build leaves it.
    const chunks = join(dir, 'static/_next/static/chunks');
    mkdirSync(chunks, { recursive: true });
    writeFileSync(join(chunks, 'app.js'), 'export const words = "a paper, woven";\n'.repeat(200));
    execFileSync('node', [join(INFRA, 'prod/precompress.mjs'), join(dir, 'static/_next/static')]);
    // The web app: plain answers, and a 404 not to be kept for a file it does not have.
    writeFileSync(
      join(dir, 'web.Caddyfile'),
      `:8080 {
        header Content-Type "text/html; charset=utf-8"
        header /_next/static/* Cache-Control "private, no-cache, no-store, max-age=0, must-revalidate"
        respond /_next/static/* 404
        respond "<!doctype html>${'<p>A page of the paper.</p>'.repeat(100)}"
      }`,
    );
    docker('network', 'create', name);
    docker(
      'run',
      '-d',
      '--rm',
      '--name',
      `${name}-web`,
      '--network',
      name,
      '--network-alias',
      'web',
      '-v',
      `${join(dir, 'web.Caddyfile')}:/etc/caddy/Caddyfile:ro`,
      caddy.image!,
    );
    docker(
      'run',
      '-d',
      '--rm',
      '--name',
      name,
      '--network',
      name,
      '-p',
      '127.0.0.1::443',
      '-e',
      'APP_DOMAIN=app.test',
      '-e',
      'SYNC_DOMAIN=sync.test',
      '-e',
      'FILES_DOMAIN=files.test',
      '-e',
      'CADDY_TLS=internal',
      '-v',
      `${resolve(INFRA, 'prod/Caddyfile')}:${mount('/Caddyfile').target}:ro`,
      '-v',
      `${join(dir, 'static')}:${mount('/static').target}:ro`,
      caddy.image!,
    );
    const port = docker('port', name, '443').split(':').pop()!;
    // The status and headers of a GET, as lower-case lines.
    const get = (path: string, encodings: string) =>
      execFileSync(
        'curl',
        [
          '-sk',
          '-o',
          '/dev/null',
          '-D',
          '-',
          '--retry',
          '20',
          '--retry-all-errors',
          '--retry-delay',
          '1',
          '--resolve',
          `app.test:${port}:127.0.0.1`,
          '-H',
          `accept-encoding: ${encodings}`,
          `https://app.test:${port}${path}`,
        ],
        { encoding: 'utf8' },
      ).toLowerCase();

    const built = get('/_next/static/chunks/app.js', 'gzip, deflate, br, zstd');
    expect(built).toMatch(/^http\/\S+ 200/);
    expect(built).toContain('content-encoding: br');
    expect(built).toContain('cache-control: public, max-age=31536000, immutable');
    expect(built).toContain('x-content-type-options: nosniff');
    expect(get('/_next/static/chunks/app.js', 'gzip')).toContain('content-encoding: gzip');

    const missing = get('/_next/static/chunks/gone.js', 'gzip, br, zstd');
    expect(missing).toMatch(/^http\/\S+ 404/);
    expect(missing).not.toContain('immutable');
    expect(missing).toContain('no-store');

    // The app's own answer, compressed by Caddy.
    const page = get('/', 'gzip, deflate, br, zstd');
    expect(page).toMatch(/^http\/\S+ 200/);
    expect(page).toContain('content-encoding: zstd');
  } finally {
    for (const c of [name, `${name}-web`]) spawnSync('docker', ['rm', '-f', c]);
    spawnSync('docker', ['network', 'rm', name]);
    rmSync(dir, { recursive: true, force: true });
  }
});
